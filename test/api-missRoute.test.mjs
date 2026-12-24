import assert from 'assert/strict'
import dc from 'diagnostics_channel'
import fs from 'fs'
import net from 'net'
import path from 'path'
import Hapi from '@hapi/hapi'
import Inert from '@hapi/inert'
import WConverhpServer from '../src/WConverhpServer.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: 自建伺服器之未命中請求(規則帳本 R38)
 *
 *   方法或路徑未命中任何路由者 → 不收本體即回 404 並關閉連線; 路徑不合法者同樣即回 400
 *   狀態碼、本體與標頭(含 CORS)同 hapi 自身對同一請求之回應, 只有本體未收完者之 connection 為 close
 *   不呼叫 verifyConn, 0 則事件
 *   OPTIONS 帶本體者不是預檢, 同未命中者: 不收本體即回 404
 *   預檢(不帶本體)、HEAD、靜態檔、六條 API 之回應不變
 *   外部 serverHapi 之未命中請求仍由 hapi 處置; 只有請求目標不含路徑者由本套件回 400
 *
 * 修正前由 hapi 收下整個本體才回 404
 *
 * 對照組為設定相同之純 hapi 伺服器(本套件以 serverHapi 掛於其上, 另註冊同一靜態檔路由): 期望值取自 hapi 自身之回應, 不手寫
 */
describe('api-missRoute', function() {
    this.timeout(60000)

    let fdRoot = './test/_tmp/api-missRoute'
    let fdWeb = path.join(fdRoot, 'web')
    let exposed = ['Return-Type', 'Return-Msg', 'Return-Retryable', 'Content-Disposition']
    let corsOf = (origin) => ({ origin, credentials: false, additionalExposedHeaders: exposed })

    //cfgs, 自建伺服器之設定(o)與對照組之 hapi 設定(cors)
    let cfgs = {
        all: { o: {}, cors: corsOf(['*']), useInert: true },
        one: { o: { corsOrigins: ['http://a.test'] }, cors: corsOf(['http://a.test']), useInert: true },
        off: { o: { corsOrigins: false }, cors: false, useInert: false },
    }
    let names = Object.keys(cfgs)

    //socks, 伺服器端之連線, 供取其 bytesRead
    let socks = []
    let onSocket = ({ socket }) => socks.push(socket)

    let nVerify = 0
    let errs = []
    let unhandled = []
    let onUnhandled = (reason) => unhandled.push(reason)

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(path.join(fdWeb, 'sub'), { recursive: true })
        fs.mkdirSync(path.join(fdWeb, 'idx'), { recursive: true })
        fs.writeFileSync(path.join(fdWeb, 'a.txt'), 'hello')
        fs.writeFileSync(path.join(fdWeb, 'idx', 'index.html'), '<p>i</p>')
        fs.writeFileSync(path.join(fdRoot, 'secret.txt'), 'secret')
        for (let [i, name] of names.entries()) {
            let c = cfgs[name]
            let opt = {
                verifyConn: () => {
                    nVerify += 1
                    return false
                },
                funLog: () => {},
            }
            c.own = portOf('api-missRoute', i * 2)
            c.ref = portOf('api-missRoute', i * 2 + 1)
            c.wsv = new WConverhpServer({ ...opt, ...c.o, port: c.own, pathUploadTemp: path.join(fdRoot, `${name}-own`), useInert: c.useInert, pathStaticFiles: fdWeb })
            c.wsv.on('error', (e) => errs.push(e))
            assert.equal(await c.wsv.ready, true)

            c.hs = Hapi.server({ port: c.ref, routes: { timeout: { server: false, socket: false }, cors: c.cors } })
            if (c.useInert) {
                await c.hs.register(Inert)
                c.hs.route({ method: 'GET', path: '/{file*}', handler: { directory: { path: `${path.resolve(fdWeb)}/` } } })
            }
            let wsv = new WConverhpServer({ ...opt, serverHapi: c.hs, pathUploadTemp: path.join(fdRoot, `${name}-ref`) })
            wsv.on('error', (e) => errs.push(e))
            assert.equal(await wsv.ready, true)
            await c.hs.start()
        }
        process.on('unhandledRejection', onUnhandled)
        dc.subscribe('net.server.socket', onSocket)
    })

    after(async function() {
        dc.unsubscribe('net.server.socket', onSocket)
        process.off('unhandledRejection', onUnhandled)
        for (let c of Object.values(cfgs)) {
            await c.wsv.stop()
            await c.hs.stop({ timeout: 1000 })
        }
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    beforeEach(function() {
        nVerify = 0
        errs = []
        unhandled = []
        socks = []
    })

    let until = async(f, what) => {
        for (let i = 0; i < 1000; i++) {
            if (f()) {
                return
            }
            await new Promise((resolve) => setTimeout(resolve, 5))
        }
        assert.fail(`等不到: ${what}`)
    }

    //bodies, 本體之送法: none 不帶, small 送完之小本體, 其餘為宣告極大或 chunked 而停在中途
    let bodies = {
        none: [[], ''],
        small: [['Content-Length: 5', 'Content-Type: application/json'], '{"a"}'],
        long: [['Content-Length: 1000000000000', 'Content-Type: application/octet-stream'], 'ab'],
        chunked: [['Transfer-Encoding: chunked'], '2\r\nab\r\n'],
    }

    //parse, 收齊者回其狀態碼、標頭(去除隨時間變動者)與本體, 未收齊者回 null
    let parse = (buf, method) => {
        let i = buf.indexOf('\r\n\r\n')
        if (i < 0) {
            return null
        }
        let head = buf.subarray(0, i).toString('latin1').split('\r\n').filter((v) => !/^(date|etag|last-modified):/i.test(v))
        let status = Number(head[0].split(' ')[1])
        let n = method === 'HEAD' || status === 204 || status === 304 ? 0 : Number((head.map((v) => /^content-length: (\d+)/i.exec(v)).find((v) => v) || [])[1] || 0)
        let body = buf.subarray(i + 4).toString('latin1')
        return body.length >= n ? { status, head, body } : null
    }

    //open, 以新連線送出一個請求; res() 等待回應收齊
    let open = (port, method, target, kind, headers = []) => {
        let [hs, b] = bodies[kind]
        let tag = `${method} ${target} ${kind} ${headers.join('; ')}`
        let c = { closed: false, tag }
        let buf = Buffer.alloc(0)
        c.s = net.connect(port, '127.0.0.1')
        c.s.on('error', () => {})
        c.s.on('close', () => {
            c.closed = true
        })
        c.s.on('data', (d) => {
            buf = Buffer.concat([buf, d])
        })
        c.s.write(`${method} ${target} HTTP/1.1\r\n${['Host: h.test', ...headers, ...hs].join('\r\n')}\r\n\r\n${b}`)
        c.size = () => buf.length
        c.res = async() => {
            let r = null
            await until(() => {
                r = parse(buf, method)
                return r !== null
            }, `${tag} 之回應`)
            return r
        }
        return c
    }
    let noConn = (r) => ({ ...r, head: r.head.filter((v) => !/^(connection|keep-alive):/i.test(v)) })
    let connOf = (r) => (r.head.map((v) => /^connection: (.*)$/i.exec(v)).find((v) => v) || [])[1]

    //ask, 送出並取回應後即放掉連線
    let ask = async(...args) => {
        let c = open(...args)
        let r = await c.res()
        c.s.destroy()
        return r
    }

    //line, 沿用同一連線逐一送出不帶本體之請求(回應要求關閉者改用新連線), 使大量對照不各占一條連線
    let line = (port) => {
        let s = null
        let buf = Buffer.alloc(0)
        return {
            ask: async(method, target, headers) => {
                if (s === null) {
                    s = net.connect(port, '127.0.0.1')
                    s.on('error', () => {})
                    s.on('data', (d) => {
                        buf = Buffer.concat([buf, d])
                    })
                }
                buf = Buffer.alloc(0)
                s.write(`${method} ${target} HTTP/1.1\r\n${['Host: h.test', ...headers].join('\r\n')}\r\n\r\n`)
                let r = null
                await until(() => {
                    r = parse(buf, method)
                    return r !== null
                }, `${method} ${target} ${headers.join('; ')} 之回應`)
                if (connOf(r) === 'close') {
                    s.destroy()
                    s = null
                }
                return r
            },
            end: () => {
                if (s !== null) {
                    s.destroy()
                }
            },
        }
    }

    let origins = [[], ['Origin: http://a.test'], ['Origin: http://b.test']]

    //misses, 未命中任何路由者; 對六條 API 而言為方法不合、尾端斜線、名稱不存在、根路徑
    let misses = [['PUT', '/api/main'], ['POST', '/api/main/'], ['POST', '/api/zzz'], ['POST', '/']]

    //opts, 帶本體之 OPTIONS: 路徑命中與否、預檢標頭之有無, 皆同未命中者
    let opts = [
        ['/api/main', []],
        ['/api/zzz', []],
        ['/', ['Origin: http://a.test']],
        ['/api/main', ['Origin: http://a.test', 'Access-Control-Request-Method: POST']],
    ]

    //bads, 含無法解碼之跳脫碼者: 該方法有帶參數之路由(如靜態檔之 GET)時 hapi 為 400, 其餘為 404; noPath, 請求目標不含路徑者, 一律 400;
    //noUrl, 請求目標無法解析者, hapi 自身即不收本體而立即回 400, 其訊息與上列不同
    let bads = [['GET', '/%ff'], ['HEAD', '/%'], ['GET', '/api/%E0%A4%A'], ['POST', '/%E0%A4%A'], ['PUT', '/api/%ff']]
    let noPath = [['GET', 'x://h.test'], ['POST', 'x://h.test'], ['OPTIONS', 'x://h.test']]
    let noUrl = [['GET', '*'], ['POST', '*']]

    //refused, 於自建伺服器送出四種本體: 不帶本體者同對照組, 其餘亦得同一回應(停在中途者並關閉連線); 回狀態碼
    let refused = async(name, [method, target], headers, refGiven = null) => {
        let c = cfgs[name]
        let ref = refGiven || await ask(c.ref, method, target, 'none', headers)
        for (let kind of Object.keys(bodies)) {
            let q = open(c.own, method, target, kind, headers)
            let r = await q.res()
            let tag = `${name} ${q.tag}`
            if (kind === 'none' && refGiven === null) {
                assert.deepEqual(r, ref, tag) //含 connection, 逐位元組相同
            }
            else {
                assert.deepEqual(noConn(r), noConn(ref), tag)
            }
            if (kind === 'long' || kind === 'chunked') {
                assert.equal(connOf(r), 'close', tag)
                await until(() => q.closed, `${tag} 連線關閉`)
            }
            q.s.destroy()
        }
        return ref.status
    }

    for (let name of names) {

        it(`${name}: 未命中者 × 不帶本體、小本體、宣告極大、chunked: 本體未送完即得 404 並關閉連線, 內容同 hapi 自身; 不呼叫 verifyConn, 0 則事件`, async function() {
            for (let m of misses) {
                for (let hd of origins) {
                    assert.equal(await refused(name, m, hd), 404)
                }
            }
            assert.deepEqual([nVerify, errs, unhandled], [0, [], []])
        })

        it(`${name}: OPTIONS 帶本體者(小本體、宣告極大、chunked)即得 404, 內容同其他方法之未命中; Content-Length 為 0 者同不帶本體`, async function() {
            let c = cfgs[name]
            for (let [target, hd] of opts) {
                let ref = await ask(c.ref, 'PUT', '/api/zzz', 'none', hd)
                assert.equal(ref.status, 404)
                for (let kind of ['small', 'long', 'chunked']) {
                    let q = open(c.own, 'OPTIONS', target, kind, hd)
                    assert.deepEqual(noConn(await q.res()), noConn(ref), `${name} ${q.tag}`)
                    q.s.destroy()
                }
                assert.deepEqual(await ask(c.own, 'OPTIONS', target, 'none', [...hd, 'Content-Length: 0']), await ask(c.ref, 'OPTIONS', target, 'none', hd), `${name} ${target}`)
            }
            assert.deepEqual([nVerify, errs, unhandled], [0, [], []])
        })

        it(`${name}: 路徑不合法者亦於收取之前回應, 狀態碼(400 或 404)與內容同 hapi 自身`, async function() {
            let sts = []
            for (let m of bads) {
                sts.push(await refused(name, m, origins[1]))
            }
            assert.deepEqual(sts, cfgs[name].useInert ? [400, 400, 400, 404, 404] : [404, 404, 404, 404, 404])
            let ref = await ask(cfgs.all.ref, 'GET', '/%ff', 'none', origins[1])
            ref.head = ref.head.filter((v) => cfgs[name].cors !== false || !/^(vary|access-control-[\w-]+):/i.test(v))
            for (let m of noPath) {
                assert.equal(await refused(name, m, origins[1], ref), 400)
            }
            for (let m of noUrl) {
                assert.equal(await refused(name, m, origins[1]), 400)
            }
            assert.deepEqual([nVerify, errs, unhandled], [0, [], []])
        })

        it(`${name}: 預檢、HEAD、靜態檔、六條 API 之回應與 hapi 自身逐位元組相同`, async function() {
            let c = cfgs[name]
            let O = origins[1][0]
            let M = 'Access-Control-Request-Method: POST'
            let H = 'Access-Control-Request-Headers: authorization,content-type'
            let cases = []

            //預檢: 命中與未命中之路徑 × 必要標頭之有無、方法與標頭之合否
            for (let target of ['/api/main', '/api/dwgf', '/zzz', '/%ff']) {
                for (let hd of [[], [O], [M], [O, M], [O, M, H], [origins[2][0], M, H], [O, 'Access-Control-Request-Method: PUT'], [O, M, 'Access-Control-Request-Headers: x-foo']]) {
                    cases.push(['OPTIONS', target, hd])
                }
            }

            //HEAD 與 GET: 檔案、不存在、資料夾(含有 index 者)、目錄穿越、API
            for (let method of ['HEAD', 'GET']) {
                for (let target of ['/a.txt', '/none.txt', '/sub', '/sub/', '/idx', '/idx/', '/', '/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/api/dwgf?fileId=1&token=t', '/api/main', '/api/zzz']) {
                    cases.push([method, target, [O]])
                }
            }

            //六條 API 之 POST: 未通過驗證者
            for (let k of ['main', 'ulctr', 'slc', 'dwgfn', 'dw', 'dwgf']) {
                cases.push(['POST', `/api/${k}`, [O]])
            }

            let st = {}
            let own = line(c.own)
            let ref = line(c.ref)
            for (let v of cases) {
                let r = await own.ask(...v)
                assert.deepEqual(r, await ref.ask(...v), `${name} ${v.join(' ')}`)
                assert.equal(r.body.includes('secret'), false, v[1])
                st[`${v[0]} ${r.status}`] = true
            }
            own.end()
            ref.end()

            //帶小本體者, 依本體是否已隨標頭到齊而沿用或關閉連線, 其餘相同
            for (let v of [['GET', '/a.txt', 'small', [O]], ['HEAD', '/a.txt', 'small', [O]]]) {
                assert.deepEqual(noConn(await ask(c.own, ...v)), noConn(await ask(c.ref, ...v)), `${name} ${v.join(' ')}`)
            }

            //前提: 上列確有成功者與被拒者
            assert.equal(st['OPTIONS 404'], true)
            assert.equal(st['OPTIONS 200'] === true, c.cors !== false)
            assert.equal(st['GET 200'] === true, c.useInert)
            assert.equal(st['HEAD 200'] === true, c.useInert)
            assert.deepEqual([errs, unhandled], [[], []])
        })

    }

    it('收到之量不隨送出量增加: 未命中者 × 宣告極大與 chunked; 對照之 hapi 自身收下整個送出量', async function() {
        let chunk = Buffer.alloc(64 * 1024, 66)
        let total = 6 * 1024 * 1024

        //push, 持續送至指定之量或連線關閉, 回伺服器端收到之量
        let push = async(port, [method, target], kind) => {
            let n0 = socks.length
            let q = open(port, method, target, kind)
            let frame = kind === 'chunked' ? Buffer.concat([Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from('\r\n')]) : chunk
            for (let n = 0; n < total && !q.closed; n += chunk.length) {
                if (!q.s.write(frame)) {
                    await until(() => q.closed || q.s.writableNeedDrain === false, `${q.tag} 送出`)
                }
            }
            await until(() => q.closed || socks[n0].bytesRead >= total, `${q.tag} 收畢或關閉`)
            let n = socks[n0].bytesRead
            q.s.destroy()
            return n
        }

        for (let m of [...misses, ['POST', '/%ff'], ['OPTIONS', '/api/main'], ['OPTIONS', '/api/zzz']]) {
            for (let kind of ['long', 'chunked']) {
                let n = await push(cfgs.all.own, m, kind)
                assert.equal(n < total / 2, true, `${m.join(' ')} ${kind} 收到 ${n}`)
            }
        }
        for (let kind of ['long', 'chunked']) {
            let n = await push(cfgs.all.ref, misses[2], kind)
            assert.equal(n >= total, true, `對照組收到 ${n}`)
        }
    })

    it('外部 serverHapi: 請求目標不含路徑者即回 400, 任何方法皆然, 伺服器續行; 無法解析者仍為 hapi 自身之 400', async function() {
        for (let name of names) {
            for (let method of ['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS']) {
                for (let target of ['x://h.test', 'x://h.test?a=1']) {
                    let r = await ask(cfgs[name].ref, method, target, 'none', [])
                    assert.equal(r.status, 400, `${name} ${method} ${target}`)
                    if (method !== 'HEAD') {
                        assert.deepEqual(JSON.parse(r.body), { statusCode: 400, error: 'Bad Request', message: 'Bad Request' })
                    }
                }
            }
            for (let v of noUrl) {
                assert.equal((await ask(cfgs[name].ref, ...v, 'none', [])).status, 400)
            }
            assert.equal((await ask(cfgs[name].ref, 'PUT', '/api/zzz', 'none', [])).status, 404)
        }
        assert.deepEqual([nVerify, errs, unhandled], [0, [], []])
    })

    it('外部 serverHapi 之未命中請求不受影響: 仍由 hapi 收完本體才回 404, 連線得以沿用', async function() {
        for (let name of names) {
            for (let [method, target] of misses) {
                let c = open(cfgs[name].ref, method, target, 'chunked')
                await until(() => socks.length > 0 && socks[socks.length - 1].bytesRead > 0, `${c.tag} 送達`)
                await new Promise((resolve) => setTimeout(resolve, 20))
                assert.equal(c.size(), 0, c.tag)
                c.s.write('0\r\n\r\n')
                let r = await c.res()
                c.s.destroy()
                assert.deepEqual([r.status, connOf(r)], [404, 'keep-alive'], `${name} ${c.tag}`)
            }
        }
    })

})
