import assert from 'assert/strict'
import fs from 'fs'
import net from 'net'
import path from 'path'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import axes from './tools/api-axes.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts
let { allRoutes } = axes


/**
 * api: 超過上限之請求本體(規則帳本 R38)
 *
 *   未通過驗證 → 立即 permission denied, 不收本體(不論大小、是否送完、Content-Type 之寫法)
 *   Content-Length 大於 2^53−1 → 於驗證之前即回 413 並關閉連線, 不收本體
 *   已通過驗證 → 收下並丟棄, 收完即回 413; 滿 60 秒仍未收完亦回 413. 不觸發應用端事件, 不留暫存檔
 *   丟棄期間斷線 → 處理函數終結, 無未處理之 rejection; 以標頭判定者 0 則事件, 以計數判定者一則
 *   外部 serverHapi 於 routes 層之 payload 設定不影響上列各項; 其 routes.ext.onPreAuth 照常執行; 其他路由不受影響
 *   外部 serverHapi 以 server.rules 之處理函數回傳 ext.onPreAuth 者不作用於五條 POST 路由(現況, 須改以 routes.ext 或 server.ext)
 *
 * 修正前帶 Content-Length 而超限者、Content-Type 不合格式或不為外部伺服器所收者, 由 hapi 於 verifyConn 之前收下並丟棄: 未通過驗證者亦得以占用連線至送完為止
 *
 * 時限以攔截計時器縮短, 不實際等待 60 秒; 請求以 socket 自組, 使本體可停在中途
 */
describe('api-overLimit', function() {
    this.timeout(60000)

    let fdRoot = './test/_tmp/api-overLimit'
    let MS_DRAIN = 60000
    let SIZE_MSG = 2048
    let SIZE_SLICE = 1024
    let keys = Object.keys(allRoutes).filter((k) => allRoutes[k].reqBody !== 'none')
    let maxOf = (k) => (k === 'slc' ? SIZE_SLICE : SIZE_MSG)
    let over = (k) => ({ statusCode: 413, error: 'Request Entity Too Large', message: `Payload content length greater than maximum allowed: ${maxOf(k)}` })

    //svs, 兩種建立方式; ext 另記下各處理函數之終結
    let svs = {
        own: { port: portOf('api-overLimit', 0) },
        ext: { port: portOf('api-overLimit', 1) },
    }

    //hosts, 外部伺服器於 routes 層設有會影響本體處理之設定者
    let hostCalls = []
    let hosts = {
        ignore: { port: portOf('api-overLimit', 2), routes: { payload: { failAction: 'ignore' } } },
        log: { port: portOf('api-overLimit', 3), routes: { payload: { failAction: 'log' } } },
        allow: { port: portOf('api-overLimit', 4), routes: { payload: { allow: 'application/json' } } },
        ext: {
            port: portOf('api-overLimit', 5),
            routes: {
                ext: {
                    onPreAuth: {
                        method: (req, h) => {
                            hostCalls.push(req.path)
                            return req.headers['x-host-deny'] === '1' ? h.response('denied by host').code(403).takeover() : h.continue
                        },
                    },
                },
            },
        },
    }
    let all = [...Object.entries(svs), ...Object.entries(hosts).map(([k, v]) => [`host-${k}`, v])]
    let setTimeoutOrig = globalThis.setTimeout
    let clearTimeoutOrig = globalThis.clearTimeout

    //drains, 攔截到之丟棄時限計時器; msDrain 有給者以之取代 60 秒
    let drains = []
    let msDrain = null

    let unhandled = []
    let onUnhandled = (reason) => unhandled.push(reason)

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        for (let [name, sv] of all) {
            sv.fd = path.join(fdRoot, name)
            sv.bPass = true
            sv.outs = []
            let o = {
                pathUploadTemp: sv.fd,
                sizeMsg: SIZE_MSG,
                sizeSlice: SIZE_SLICE,
                delayForSlice: 0,
                funLog: () => {},
                verifyConn: ({ req }) => {
                    sv.nVerify += 1
                    sv.req = req
                    return sv.gate ? sv.gate.then(() => sv.bPass) : sv.bPass
                },
            }
            if (name !== 'own') {
                sv.hs = Hapi.server({ port: sv.port, host: '127.0.0.1', ...(sv.routes ? { routes: sv.routes } : {}) })
                sv.hs.route({ method: 'POST', path: '/host', handler: () => 'host' }) //外部伺服器自己之路由
                let routeOrig = sv.hs.route.bind(sv.hs)
                sv.hs.route = (rs) => routeOrig([rs].flat().map((r) => ({
                    ...r,
                    handler: async(req, res) => {
                        try {
                            let v = await r.handler(req, res)
                            sv.outs.push(v.statusCode)
                            await sv.hold //有給者, 處理函數已得結果而回應尚未送出
                            return v
                        }
                        catch (err) {
                            sv.outs.push(String(err))
                            throw err
                        }
                    },
                })))
                sv.wsv = new WConverhpServer({ ...o, pathUploadTemp: sv.fd, serverHapi: sv.hs })
            }
            else {
                sv.wsv = new WConverhpServer({ ...o, pathUploadTemp: sv.fd, port: sv.port, useInert: false })
            }
            sv.wsv.on('error', (e) => sv.errs.push(e))
            sv.wsv.on('handler', (d) => sv.handlers.push(d.api))
            for (let ev of ['execute', 'upload', 'download']) {
                sv.wsv.on(ev, (...args) => {
                    sv.apps.push(ev)
                    args[args.length - 1].resolve(ev === 'download' ? { streamRead: Buffer.from('abc'), filename: 'a.txt', fileSize: 3, fileType: 'text/plain' } : { ok: 1 })
                })
            }
            reset(sv)
            assert.equal(await sv.wsv.ready, true)
            if (sv.hs) {
                await sv.hs.start()
            }
        }
        process.on('unhandledRejection', onUnhandled)
        globalThis.setTimeout = (f, ms, ...a) => {
            if (ms !== MS_DRAIN) {
                return setTimeoutOrig(f, ms, ...a)
            }
            let d = { fired: false, cleared: false }
            d.timer = setTimeoutOrig(() => {
                d.fired = true
                f()
            }, msDrain === null ? ms : msDrain)
            drains.push(d)
            return d.timer
        }
        globalThis.clearTimeout = (t) => {
            let d = drains.find((v) => v.timer === t)
            if (d) {
                d.cleared = true
            }
            return clearTimeoutOrig(t)
        }
    })

    after(async function() {
        globalThis.setTimeout = setTimeoutOrig
        globalThis.clearTimeout = clearTimeoutOrig
        process.off('unhandledRejection', onUnhandled)
        await svs.own.wsv.stop()
        for (let [, sv] of all.filter(([, v]) => v.hs)) {
            await sv.hs.stop()
        }
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    let reset = (sv) => {
        sv.bPass = true
        sv.gate = null
        sv.hold = null
        sv.nVerify = 0
        sv.errs = []
        sv.handlers = []
        sv.apps = []
        sv.outs.length = 0
        drains = []
        msDrain = null
    }

    beforeEach(function() {
        for (let [, sv] of all) {
            reset(sv)
        }
        unhandled = []
        hostCalls.length = 0
    })

    //until, 等待條件成立(上限僅防懸置)
    let until = async(f, what) => {
        for (let i = 0; i < 1000; i++) {
            if (f()) {
                return
            }
            await new Promise((resolve) => setTimeoutOrig(resolve, 10))
        }
        assert.fail(`等不到: ${what}`)
    }

    //open, 以 socket 送出請求: length 為所宣告之 Content-Length, 未給者以 chunked 送出; body 為先送出之本體, 其後由呼叫端決定續送、停住或斷線
    let open = (k, sv, { length, body, headers = {} }) => {
        let { url, init } = allRoutes[k].requestOf(sv.port, 'f1')
        let bChunked = length === undefined
        let hd = { Host: '127.0.0.1', ...init.headers, ...headers, ...(bChunked ? { 'Transfer-Encoding': 'chunked' } : { 'Content-Length': length }) }
        let c = { text: '', closed: false }
        let frame = (b) => (bChunked ? Buffer.concat([Buffer.from(`${b.length.toString(16)}\r\n`), b, Buffer.from('\r\n')]) : b)
        c.s = net.connect(sv.port, '127.0.0.1')
        c.s.on('error', () => {})
        c.s.on('close', () => {
            c.closed = true
        })
        c.s.on('data', (b) => {
            c.text += b.toString('latin1')
        })
        c.write = (b) => c.s.write(frame(b))
        c.end = () => (bChunked ? c.s.write('0\r\n\r\n') : null)
        c.s.write(`POST ${new URL(url).pathname} HTTP/1.1\r\n${Object.entries(hd).map(([a, b]) => `${a}: ${b}`).join('\r\n')}\r\n\r\n`)
        c.write(body)

        //res, 等待回應收齊(依其 Content-Length)
        c.res = async() => {
            let parsed = null
            await until(() => {
                let i = c.text.indexOf('\r\n\r\n')
                if (i < 0) {
                    return false
                }
                let head = c.text.slice(0, i)
                let n = Number((/\r\ncontent-length: (\d+)/i.exec(head) || [])[1])
                let b = Buffer.from(c.text.slice(i + 4), 'latin1')
                if (b.length < n) {
                    return false
                }
                let bErr = /\r\nreturn-type: error/i.test(head)
                parsed = {
                    status: Number(/^HTTP\/1\.1 (\d+)/.exec(head)[1]),
                    connection: (/\r\nconnection: ([\w-]+)/i.exec(head) || [])[1],
                    out: bErr ? u8arr2obj(new Uint8Array(b)) : (/content-type: application\/json/i.test(head) ? JSON.parse(b.toString('utf8')) : b),
                }
                return true
            }, `${k} 之回應`)
            return parsed
        }
        return c
    }
    let pad = (n) => Buffer.alloc(n, 32)
    let ls = (sv) => fs.readdirSync(sv.fd)

    //oddTypes, hapi 不能解讀之 Content-Type(原於驗證之前即收下本體並回裸 400): 無斜線、multipart 無 boundary、重複之 charset
    let oddTypes = ['x', 'binary', 'multipart/form-data', 'application/json; charset=utf-8; charset=utf-8']

    //denyWithoutBody, 未通過驗證者以指定之 Content-Type 送出而本體未送完(帶與不帶 Content-Length): 立即 permission denied 並關閉連線
    let denyWithoutBody = async(sv, k, type) => {
        for (let length of [1e12, undefined]) {
            reset(sv)
            sv.bPass = false
            let tag = `${k} ${type} ${length}`
            let c = open(k, sv, { length, body: pad(1), headers: { 'Content-Type': type } })
            let r = await c.res()
            assert.deepEqual(r, { status: 200, connection: 'close', out: { error: 'permission denied' } }, tag)
            await until(() => c.closed, `${tag} 連線關閉`)
            assert.deepEqual([sv.nVerify, sv.handlers, sv.errs, sv.apps, drains.length], [1, [], [], [], 0], tag)
        }
    }

    //passWithType, 已通過驗證者以指定之 Content-Type 送出正常之請求(帶與不帶 Content-Length): /main 與 /slc 照常受理; 控制類路由由套件判定, bJson 為其是否為 JSON 之類型
    let passWithType = async(sv, k, type, bJson = false) => {
        for (let bLength of [true, false]) {
            reset(sv)
            let tag = `${k} ${type} ${bLength}`
            let body = Buffer.from(allRoutes[k].requestOf(sv.port, 'f1').init.body)
            let c = open(k, sv, { length: bLength ? body.length : undefined, body, headers: { 'Content-Type': type } })
            c.end()
            let r = await c.res()
            c.s.destroy()
            assert.equal(r.status, 200, tag)
            let bPacket = allRoutes[k].reqBody === 'json' && !bJson
            assert.equal(get(r.out, 'error'), bPacket ? 'invalid request packet' : undefined, `${tag} ${JSON.stringify(r.out)}`)
            assert.deepEqual([sv.nVerify, sv.handlers, sv.errs.length], [1, [allRoutes[k].api], bPacket ? 1 : 0], tag)
            let ev = bPacket ? null : allRoutes[k].appEvent
            assert.deepEqual(sv.apps, ev === null ? [] : [ev], tag)
        }
    }

    //clean, 清除已受理之切片
    let clean = (sv) => {
        for (let fn of ls(sv)) {
            fs.rmSync(path.join(sv.fd, fn), { recursive: true, force: true })
        }
    }

    for (let name of Object.keys(svs)) {
        let sv = svs[name]

        it(`${name}: 未通過驗證者不收本體 —— 本體超限而只送出一部分時即得 permission denied, 0 則事件`, async function() {
            for (let k of keys) {
                for (let length of [maxOf(k) + 1, 1e12, Number.MAX_SAFE_INTEGER]) {
                    reset(sv)
                    sv.bPass = false
                    let c = open(k, sv, { length, body: pad(1) })
                    let r = await c.res()
                    c.s.destroy()
                    assert.deepEqual(r, { status: 200, connection: 'close', out: { error: 'permission denied' } }, `${k} ${length}`)
                    assert.deepEqual([sv.nVerify, sv.handlers, sv.errs, sv.apps, drains.length], [1, [], [], [], 0], `${k} ${length}`)
                }
            }
        })

        it(`${name}: 未通過驗證者不收本體 —— 不論 Content-Type 之寫法(${oddTypes.join('、')}), 帶與不帶 Content-Length, 五條 POST 路由`, async function() {
            for (let k of keys) {
                for (let type of oddTypes) {
                    await denyWithoutBody(sv, k, type)
                }
            }
        })

        it(`${name}: 已通過驗證者: /main 與 /slc 不看 Content-Type 而照常受理; 控制類路由為 invalid request packet 與一則事件`, async function() {
            for (let k of keys) {
                for (let type of oddTypes) {
                    await passWithType(sv, k, type)
                }
            }
            clean(sv)
        })

        it(`${name}: Content-Length 大於 2^53−1 者: 不論是否通過驗證, 立即 413 並關閉連線, 不呼叫 verifyConn, 0 則事件`, async function() {
            for (let k of keys) {
                //2^53、2^53+1(轉為數值即 2^53)、2^64−1(Node 所收之最大值)
                for (let length of ['9007199254740992', '9007199254740993', '18446744073709551615']) {
                    for (let bPass of [true, false]) {
                        reset(sv)
                        sv.bPass = bPass
                        let tag = `${k} ${length} ${bPass}`
                        let c = open(k, sv, { length, body: pad(1) })
                        let r = await c.res()
                        assert.deepEqual(r, { status: 413, connection: 'close', out: { statusCode: 413, error: 'Request Entity Too Large', message: 'Payload content length greater than maximum allowed: 9007199254740991' } }, tag)
                        await until(() => c.closed, `${tag} 連線關閉`)
                        assert.deepEqual([sv.nVerify, sv.handlers, sv.errs, sv.apps, drains.length, ls(sv)], [0, [], [], [], 0, []], tag)
                    }
                }

                //逾 2^64−1 者由 Node 於解析標頭時即回 400 並關閉連線, 不進入 hapi
                reset(sv)
                let c = open(k, sv, { length: '99999999999999999999', body: pad(1) })
                await until(() => c.closed, `${k} 連線關閉`)
                assert.equal(c.text.startsWith('HTTP/1.1 400 '), true, c.text)
                assert.deepEqual([sv.nVerify, sv.errs, drains.length], [0, [], 0], k)
            }
        })

        it(`${name}: 已通過驗證而超限(帶與不帶 Content-Length): 收完才回 413, verifyConn 與 handler 各一次, 0 則事件, 不觸發應用端; 連線得以沿用, 時限計時器已清除`, async function() {
            for (let k of keys) {
                for (let bLength of [true, false]) {
                    reset(sv)
                    let tag = `${k} ${bLength}`
                    let n = maxOf(k) + 1
                    let c = open(k, sv, { length: bLength ? n + 10 : undefined, body: pad(n) })
                    await until(() => drains.length === 1, `${tag} 開始丟棄`)
                    assert.equal(c.text, '', `${tag}: 本體未送完前不得回應`)
                    c.write(pad(10))
                    c.end()
                    let r = await c.res()
                    c.s.destroy()
                    assert.deepEqual(r, { status: 413, connection: 'keep-alive', out: over(k) }, tag)
                    assert.deepEqual([sv.nVerify, sv.handlers, sv.errs, sv.apps, ls(sv)], [1, [allRoutes[k].api], [], [], []], tag)
                    assert.deepEqual(drains.map((d) => [d.fired, d.cleared]), [[false, true]], tag)
                }
            }
        })

        it(`${name}: 已通過驗證而超限, 本體停在中途者: 滿時限即回 413 並關閉連線, 其後 0 則事件, 不留暫存檔`, async function() {
            for (let k of keys) {
                for (let bLength of [true, false]) {
                    reset(sv)
                    msDrain = 30
                    let tag = `${k} ${bLength}`
                    let n = maxOf(k) + 1
                    let c = open(k, sv, { length: bLength ? n + 10 : undefined, body: pad(n) })
                    let r = await c.res()
                    assert.deepEqual(r, { status: 413, connection: 'close', out: over(k) }, tag)
                    await until(() => c.closed, `${tag} 連線關閉`)
                    await until(() => ls(sv).length === 0, `${tag} 暫存檔刪除`)
                    assert.deepEqual([sv.nVerify, sv.handlers, sv.errs, sv.apps], [1, [allRoutes[k].api], [], []], tag)
                    assert.deepEqual(drains.map((d) => d.fired), [true], tag)
                }
            }
            assert.deepEqual(unhandled, [])
        })

        it(`${name}: 恰等於上限者照常受理, 不進入丟棄`, async function() {
            for (let k of keys) {
                reset(sv)
                let { init } = allRoutes[k].requestOf(sv.port, 'f1')
                let max = maxOf(k)
                let b0 = Buffer.from(init.body)
                let body = k === 'main' ? pad(max) : Buffer.concat([b0, pad(max - b0.length)]) //main 之封包格式不容補白, 以「進入解析」為受理之證
                let c = open(k, sv, { length: max, body })
                let r = await c.res()
                c.s.destroy()
                assert.equal(r.status, 200, k)
                assert.equal(drains.length, 0, k)
                if (k === 'main') {
                    assert.deepEqual(r.out, { error: 'invalid request packet' })
                }
                else {
                    assert.equal(get(r.out, 'error'), undefined, `${k} ${JSON.stringify(r.out)}`)
                }
            }
            clean(sv)
        })
    }

    //get, 取物件之鍵(非物件者為 undefined)
    let get = (o, k) => (o !== null && typeof o === 'object' ? o[k] : undefined)

    //cs, 外部伺服器之各設定與其原會改變之情形
    let cs = [
        ['ignore', 'routes.payload.failAction 為 ignore'],
        ['log', 'routes.payload.failAction 為 log'],
        ['allow', 'routes.payload.allow 為 application/json'],
    ]
    for (let [name, title] of cs) {

        it(`外部伺服器之 ${title}: 五條 POST 路由之結果與未設定者相同, 未通過驗證者不收本體, 通過者照常受理, 不留暫存檔`, async function() {
            let sv = hosts[name]

            //各鍵由本套件明給, 不取外部伺服器之設定; 外部伺服器自己之路由則仍取其設定
            for (let rt of sv.hs.table().filter((v) => v.method === 'post')) {
                let { failAction, allow } = rt.settings.payload
                let bHost = rt.path === '/host'
                assert.equal(failAction, bHost ? (sv.routes.payload.failAction || 'error') : 'error', rt.path)
                assert.equal(String(allow), String(bHost ? sv.routes.payload.allow : rt.settings.payload.override), rt.path)
            }

            for (let k of keys) {
                let { init } = allRoutes[k].requestOf(sv.port, 'f1')
                for (let type of [init.headers['Content-Type'], 'x', 'text/plain']) {
                    await denyWithoutBody(sv, k, type)
                    await passWithType(sv, k, type, type === 'application/json')
                }
                reset(sv)
                let c = open(k, sv, { length: '9007199254740993', body: pad(1) })
                let r = await c.res()
                assert.deepEqual([r.status, r.connection, sv.nVerify, sv.errs, drains.length], [413, 'close', 0, [], 0], k)
            }
            assert.deepEqual(ls(sv), [`${allRoutes.slc.requestOf(sv.port, 'f1').init.headers['package-id']}_0`]) //只有已受理之切片, 無接收中之暫存檔
            clean(sv)
        })

    }

    it('外部伺服器以 routes.ext.onPreAuth 設定者: 五條 POST 路由照常執行恰一次且排在前面, 其所拒絕者不進入本套件', async function() {
        let sv = hosts.ext
        for (let k of keys) {
            await passWithType(sv, k, 'application/json', true)
            assert.deepEqual(hostCalls.splice(0), [`/api/${k}`, `/api/${k}`], k) //帶與不帶 Content-Length 各一次

            //宿主拒絕者先於本套件之任何判定(含宣告值過大者)
            for (let length of [1, '9007199254740993']) {
                reset(sv)
                let c = open(k, sv, { length, body: pad(1), headers: { 'x-host-deny': '1' } })
                let r = await c.res()
                c.s.destroy()
                assert.deepEqual([r.status, String(r.out), sv.nVerify, sv.errs, hostCalls.splice(0)], [403, 'denied by host', 0, [], [`/api/${k}`]], `${k} ${length}`)
            }

            //宿主放行而宣告值過大者
            reset(sv)
            let c = open(k, sv, { length: '9007199254740993', body: pad(1) })
            let r = await c.res()
            c.s.destroy()
            assert.deepEqual([r.status, r.connection, sv.nVerify, hostCalls.splice(0)], [413, 'close', 0, [`/api/${k}`]], k)
        }
        clean(sv)
    })

    it('外部伺服器以 server.rules 之處理函數回傳 ext.onPreAuth 者: 不作用於五條 POST 路由, 仍作用於 GET 下載路由與宿主自己之路由; 改以 routes.ext 或 server.ext 者作用於全部', async function() {
        //釘住現況: hapi 以路由自身之 ext 整組取代其規則所給者, 而規則之結果於註冊前無從取得故不併入
        let ways = {
            'server.rules': [{}, (hs, onPreAuth) => hs.rules(() => ({ ext: { onPreAuth } })), ['GET /api/dwgf', 'POST /host']],
            'server.ext': [{}, (hs, onPreAuth) => hs.ext('onPreAuth', onPreAuth.method), null],
            'routes.ext': [(onPreAuth) => ({ routes: { ext: { onPreAuth } } }), () => {}, null],
        }
        for (let [way, [optOf, setup, exp]] of Object.entries(ways)) {
            let calls = []
            let onPreAuth = {
                method: (req, h) => {
                    calls.push(`${req.method.toUpperCase()} ${req.path}`)
                    return h.continue
                },
            }
            let hs = Hapi.server(typeof optOf === 'function' ? optOf(onPreAuth) : optOf)
            setup(hs, onPreAuth)
            let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: path.join(fdRoot, 'rules'), verifyConn: () => false, funLog: () => {} })
            wsv.on('error', () => {})
            assert.equal(await wsv.ready, true, way)
            hs.route({ method: 'POST', path: '/host', handler: () => 'host' })
            let all = [...Object.keys(allRoutes).map((k) => `${allRoutes[k].requestOf(1, 'f1').init.method} /api/${k}`), 'POST /host']
            assert.equal(all.length, 7)
            for (let v of all) {
                let [method, url] = v.split(' ')
                await hs.inject({ method, url, payload: method === 'POST' ? '{}' : undefined })
            }
            assert.deepEqual(calls.sort(), [...(exp || all)].sort(), way)
        }
    })

    it('外部伺服器之其他路由不受影響: 宣告值過大與 Content-Type 不合格式者仍由 hapi 依該伺服器之設定處置', async function() {
        let post = (sv, headers) => sv.hs.inject({ method: 'POST', url: '/host', headers, payload: 'x' })
        let over1mb = { statusCode: 413, error: 'Request Entity Too Large', message: 'Payload content length greater than maximum allowed: 1048576' }
        let r = await post(svs.ext, { 'content-type': 'text/plain', 'content-length': '9007199254740993' })
        assert.deepEqual([r.statusCode, r.result], [413, over1mb])
        r = await post(svs.ext, { 'content-type': 'x' })
        assert.deepEqual([r.statusCode, r.result.message], [400, 'Invalid content-type header'])
        r = await post(hosts.allow, { 'content-type': 'text/plain' })
        assert.equal(r.statusCode, 415)
        r = await post(hosts.ignore, { 'content-type': 'x' })
        assert.deepEqual([r.statusCode, r.payload], [200, 'host'])
        r = await post(hosts.ext, { 'content-type': 'text/plain' })
        assert.deepEqual([r.statusCode, r.payload, hostCalls.splice(0)], [200, 'host', ['/host']])
        for (let rt of svs.ext.hs.table()) {
            assert.equal('onPreAuth' in rt.settings.ext, rt.method === 'post' && rt.path !== '/host', rt.path) //只加於五條 POST 路由
        }
    })

    it('外部伺服器於 onPreResponse 所見之 413 為一般回應而不是 Boom; 狀態碼、本體、訊息不變', async function() {
        let hs = Hapi.server()
        let seen = []
        hs.ext('onPreResponse', (req, h) => {
            let r = req.response
            seen.push({ isBoom: r.isBoom === true, statusCode: r.isBoom === true ? r.output.statusCode : r.statusCode })
            return h.continue
        })
        hs.route({ method: 'POST', path: '/host', handler: () => 'host' })
        let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: path.join(fdRoot, 'boom'), sizeMsg: SIZE_MSG, sizeSlice: SIZE_SLICE, verifyConn: () => true, funLog: () => {} })
        wsv.on('error', () => {})
        await wsv.ready
        for (let k of keys) {
            let { url, init } = allRoutes[k].requestOf(1, 'f1')
            for (let [length, max] of [[maxOf(k) + 1, maxOf(k)], ['9007199254740993', Number.MAX_SAFE_INTEGER]]) {
                seen = []
                let r = await hs.inject({ method: 'POST', url: new URL(url).pathname, headers: { ...init.headers, 'content-length': String(length) }, payload: Buffer.from(init.body) })
                assert.deepEqual([r.statusCode, JSON.parse(r.payload)], [413, { statusCode: 413, error: 'Request Entity Too Large', message: `Payload content length greater than maximum allowed: ${max}` }], `${k} ${length}`)
                assert.deepEqual(seen, [{ isBoom: false, statusCode: 413 }], `${k} ${length}`)
            }
        }
        seen = []
        await hs.inject({ method: 'POST', url: '/host', headers: { 'content-length': '9007199254740993' }, payload: 'x' })
        assert.deepEqual(seen, [{ isBoom: true, statusCode: 413 }]) //對照: 外部伺服器自己之路由仍為 Boom
    })

    it('Cookie 標頭不合格式者由 hapi 於驗證之前回 400: 不收本體而關閉連線, 不呼叫 verifyConn, 0 則事件; 合格式者照常驗證', async function() {
        for (let sv of Object.values(svs)) {
            for (let k of keys) {
                reset(sv)
                let c = open(k, sv, { length: 1e12, body: pad(1), headers: { 'Cookie': 'a b' } })
                let r = await c.res()
                await until(() => c.closed, `${k} 連線關閉`)
                assert.deepEqual([r.status, r.connection, sv.nVerify, sv.handlers, sv.errs], [400, 'close', 0, [], []], k)

                reset(sv)
                sv.bPass = false
                c = open(k, sv, { length: 1e12, body: pad(1), headers: { 'Cookie': 'a=1; b=2' } })
                r = await c.res()
                c.s.destroy()
                assert.deepEqual([r.status, r.out, sv.nVerify], [200, { error: 'permission denied' }, 1], k)
            }
        }
    })

    it('丟棄期間斷線: 處理函數終結, 計時器已清除, 無未處理之 rejection, 不留暫存檔; 以標頭判定者 0 則事件, 以計數判定者恰一則', async function() {
        let sv = svs.ext
        for (let k of keys) {
            for (let bLength of [true, false]) {
                reset(sv)
                let tag = `${k} ${bLength}`
                let n = maxOf(k) + 1
                let c = open(k, sv, { length: bLength ? n + 10 : undefined, body: pad(n) })
                await until(() => drains.length === 1, `${tag} 開始丟棄`)
                c.s.destroy()
                await until(() => sv.outs.length === 1, `${tag} 處理函數終結`)
                await until(() => ls(sv).length === 0, `${tag} 暫存檔刪除`)
                assert.deepEqual(drains.map((d) => [d.fired, d.cleared]), [[false, true]], tag)
                assert.deepEqual([sv.nVerify, sv.apps], [1, []], tag)
                assert.equal(sv.errs.length, bLength ? 0 : 1, `${tag} ${JSON.stringify(sv.errs)}`)
                if (!bLength) {
                    let head = k === 'slc' ? 'receive chunk[1/1] of packageId[' : 'receive payload error: '
                    assert.equal(sv.errs[0].startsWith(head), true, `${tag} ${sv.errs[0]}`)
                }
            }
        }
        await new Promise((resolve) => setImmediate(resolve))
        assert.deepEqual(unhandled, [])
    })

    it('滿時限而丟棄已終結, 回應送出之前才斷線: 不視為接收中斷, 0 則事件, 無未處理之 rejection', async function() {
        //回應送出後 Node 不再對該請求串流發 error 與 close, 故以扣住回應製造此時點(應用端於 hapi 之 onPreResponse 等處等待者即為此形)
        let sv = svs.ext
        for (let k of keys) {
            for (let bLength of [true, false]) {
                reset(sv)
                msDrain = 30
                let tag = `${k} ${bLength}`
                let release = null
                sv.hold = new Promise((resolve) => {
                    release = resolve
                })
                let n = maxOf(k) + 1
                let c = open(k, sv, { length: bLength ? n + 10 : undefined, body: pad(n) })
                await until(() => sv.outs.length === 1, `${tag} 處理函數終結`)
                c.s.destroy()
                await until(() => sv.req.raw.req.closed, `${tag} 伺服器得知斷線`)
                await until(() => ls(sv).length === 0, `${tag} 暫存檔刪除`)
                assert.deepEqual([sv.outs, sv.errs, sv.apps, drains.map((d) => d.fired)], [[413], [], [], [true]], tag)
                release()
            }
        }
        await new Promise((resolve) => setImmediate(resolve))
        assert.deepEqual(unhandled, [])
    })

    it('等待 verifyConn 期間即斷線,其後以標頭判定超限者: 不等時限, 處理函數隨即終結而計時器已清除, 0 則事件', async function() {
        let sv = svs.ext
        for (let k of keys) {
            reset(sv)
            let open1 = null
            sv.gate = new Promise((resolve) => {
                open1 = resolve
            })
            let c = open(k, sv, { length: maxOf(k) + 1, body: pad(1) })
            await until(() => sv.nVerify === 1, `${k} 開始驗證`)
            c.s.destroy()
            await until(() => sv.req.raw.req.destroyed, `${k} 伺服器得知斷線`)
            assert.equal(sv.req.raw.req.readableEnded, false, k) //前提: 斷線先於丟棄, 其後不再有 end、error、close 事件
            open1()
            await until(() => sv.outs.length === 1, `${k} 處理函數終結`)
            assert.deepEqual(drains.map((d) => [d.fired, d.cleared]), [[false, true]], k)
            assert.deepEqual([sv.nVerify, sv.errs, sv.apps, ls(sv)], [1, [], [], []], k)
        }
    })

    it('超限先於其餘判定:參數不合、無接聽者、暫存夾選項無效者皆仍為 413; 未超限者各依其原因回覆', async function() {
        //以 inject 驗判定順序, 不佔埠
        let mk = async(o, bUpload) => {
            let hs = Hapi.server()
            let errs = []
            let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: path.join(fdRoot, 'order'), sizeMsg: SIZE_MSG, sizeSlice: SIZE_SLICE, verifyConn: () => true, funLog: () => {}, ...o })
            wsv.on('error', (e) => errs.push(e))
            if (bUpload) {
                wsv.on('upload', (input, pm) => pm.resolve({ ok: 1 }))
            }
            await wsv.ready
            errs.length = 0
            let post = async(url, headers, payload) => {
                let r = await hs.inject({ method: 'POST', url, headers: { authorization: 'Bearer t', ...headers }, payload })
                return r.statusCode === 200 ? u8arr2obj(new Uint8Array(r.rawPayload)).error : r.statusCode
            }
            let slc = (n, hd = { 'chunk-index': '0', 'chunk-total': '1', 'package-id': 'abcdef0123456789' }) => post('/api/slc', { 'content-type': 'application/octet-stream', ...hd }, pad(n))
            let ulctr = (n, mode = 'check-total-hash') => post('/api/ulctr', { 'content-type': 'application/json' }, Buffer.concat([Buffer.from(JSON.stringify({ mode, fileHash: 'abcdef0123456789', filename: 'a', fileSize: 1 })), pad(n)]))
            return { errs, slc, ulctr }
        }

        let st = await mk({}, true)
        assert.deepEqual([await st.slc(SIZE_SLICE + 1, {}), await st.slc(1, {})], [413, 'invalid chunkIndex in headers'])
        assert.deepEqual([await st.ulctr(SIZE_MSG, 'x'), await st.ulctr(1, 'x')], [413, 'invalid mode in payload'])
        assert.deepEqual(st.errs, [])

        st = await mk({}, false)
        assert.deepEqual([await st.slc(SIZE_SLICE + 1), await st.ulctr(SIZE_MSG)], [413, 413])
        assert.deepEqual(st.errs, [])
        assert.deepEqual(await st.slc(1), 'no listener for event[upload]')

        st = await mk({ pathUploadTemp: 123 }, true)
        assert.deepEqual([await st.slc(SIZE_SLICE + 1), await st.ulctr(SIZE_MSG)], [413, 413])
        assert.deepEqual([await st.slc(1), await st.ulctr(1)], ['upload is unavailable', 'upload is unavailable'])
        assert.deepEqual(fs.readdirSync(path.join(fdRoot, 'order')), [])
    })

    it('Content-Length 之判定值域: 大於 2^53−1 者 413 而不呼叫 verifyConn(含 Node 之解析所不收而只能以 inject 到達者); 恰為 2^53−1 者仍先驗證', async function() {
        let hs = Hapi.server()
        let nVerify = 0
        let wsv = new WConverhpServer({
            serverHapi: hs,
            pathUploadTemp: path.join(fdRoot, 'range'),
            funLog: () => {},
            verifyConn: () => {
                nVerify += 1
                return false
            },
        })
        wsv.on('error', () => {})
        await wsv.ready
        for (let k of keys) {
            let { url, init } = allRoutes[k].requestOf(1, 'f1')
            let post = (length) => hs.inject({ method: 'POST', url: new URL(url).pathname, headers: { ...init.headers, 'content-length': length }, payload: Buffer.from(init.body) })
            for (let length of ['9007199254740992', '9007199254740993', '18446744073709551616', '99999999999999999999', '9'.repeat(400)]) {
                nVerify = 0
                let r = await post(length)
                assert.deepEqual([r.statusCode, nVerify], [413, 0], `${k} ${length}`)
            }
            for (let length of ['0', '1000000000000', '9007199254740991']) {
                nVerify = 0
                let r = await post(length)
                assert.deepEqual([r.statusCode, nVerify], [200, 1], `${k} ${length}`)
                assert.equal(u8arr2obj(new Uint8Array(r.rawPayload)).error, 'permission denied', `${k} ${length}`)
            }
        }
    })

    it('未給 sizeMsg、sizeSlice 時各路由之預設上限: main 100MB、slc 1MB、ulctr 16MB、dwgfn 與 dw 64KB; 恰等於者受理, 多 1 byte 者 413', async function() {
        //以 inject 只宣告 Content-Length 而不真的送出該大小之本體
        let maxDef = { main: 104857600, slc: 1048576, ulctr: 16777216, dwgfn: 65536, dw: 65536 }
        assert.deepEqual(Object.keys(maxDef).sort(), [...keys].sort())
        let hs = Hapi.server()
        let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: path.join(fdRoot, 'def'), verifyConn: () => true, funLog: () => {} })
        wsv.on('error', () => {})
        await wsv.ready
        for (let k of keys) {
            let { url, init } = allRoutes[k].requestOf(1, 'f1')
            let post = (length) => hs.inject({ method: 'POST', url: new URL(url).pathname, headers: { ...init.headers, 'content-length': String(length) }, payload: Buffer.from(init.body) })
            let r = await post(maxDef[k] + 1)
            assert.equal(r.statusCode, 413, k)
            assert.equal(JSON.parse(r.payload).message, `Payload content length greater than maximum allowed: ${maxDef[k]}`, k)
            r = await post(maxDef[k])
            assert.equal(r.statusCode, 200, k)
        }
    })

    it('前端: 未通過驗證而本體超限者照重試原則重試(回應或連線中斷皆然); 已通過者為 Payload Too Large 且不重試', async function() {
        let sv = svs.own
        let evs = []
        let wo = new WConverhpClient({ url: `http://127.0.0.1:${sv.port}`, getToken: () => 't', retryMain: 1 })
        wo.on('error', (e) => evs.push(e))
        let run = () => wo.execute('f', { s: 'x'.repeat(100 * 1000) }).then(() => 'resolve', (err) => err)

        assert.equal(await run(), 'Payload Too Large')
        assert.deepEqual([sv.nVerify, sv.apps, evs], [1, [], ['Payload Too Large']])

        reset(sv)
        evs = []
        sv.bPass = false
        assert.notEqual(await run(), 'Payload Too Large')
        assert.deepEqual([sv.nVerify, sv.apps, evs.length], [2, [], 2])
        assert.equal(evs.every((e) => w.isestr(e) && e !== 'Payload Too Large'), true, JSON.stringify(evs))
    })

})
