import assert from 'assert'
import fs from 'fs'
import http from 'http'
import path from 'path'
import stream from 'stream'
import zlib from 'zlib'
import { fork } from 'child_process'
import { fileURLToPath } from 'url'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import axes from './tools/api-axes.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts
let { allRoutes } = axes


/**
 * api: 驗證通過前不得讀入、解壓、解析請求本體, 亦不得發事件(規則帳本 R38)
 *
 * why: 控制類之三條路由(/ulctr、/dwgfn、/dw)原由 hapi 於 handler 之前讀入、解壓並解析本體, verifyConn 在其後才被呼叫 ——
 * 未通過驗證之請求仍耗用伺服器之記憶體與運算, 解析失敗者並先發 error 事件。/main 與 /slc 早已是先驗證後收取, 三者為同一規則之未套站點。
 *
 * 判定方式: 於 verifyConn 被呼叫當下(以及其非同步等待之後)檢視請求串流是否被讀過(readableDidRead), 不以時間判定。
 * 路由之成員由伺服器之路由表列舉而與 allRoutes 比對, 日後新增路由而未列入軸者即失敗。
 *
 * 本體超過上限者亦先驗證: 未通過者 permission denied, 通過者 413(2026-12-24 起; 原帶 Content-Length 者由 hapi 於驗證前收下並丟棄本體)。收取與丟棄之細節見 test/api-overLimit.test.mjs。
 */
describe('api-verifyBeforeBody', function() {
    this.timeout(60000)

    let fdRoot = './test/_tmp/api-verifyBeforeBody'
    let keys = Object.keys(allRoutes)
    let jsonKeys = keys.filter((k) => allRoutes[k].reqBody === 'json')
    let SIZE_MSG = 2048
    let SIZE_SLICE = 1024

    //modes, 兩種建立方式: own 為套件自建伺服器, ext 為外掛於外部 serverHapi
    let modes = {
        own: { port: portOf('api-verifyBeforeBody', 0) },
        ext: { port: portOf('api-verifyBeforeBody', 1) },
    }

    //look, 請求串流之現況; GET 無本體故 payload 非串流
    let look = (req) => ({ isStream: req.payload instanceof stream.Readable, didRead: req.raw.req.readableDidRead })

    //mk, 建立伺服器與其觀察值; 帶 x-pass 標頭者通過驗證(對照組), 其餘一律拒絕
    let mk = async(name) => {
        let m = modes[name]
        m.seen = []
        m.errs = []
        m.handlers = []
        m.apps = []
        let opt = {
            pathUploadTemp: `${fdRoot}/${name}`,
            sizeMsg: SIZE_MSG,
            sizeSlice: SIZE_SLICE,
            funLog: () => {},
            verifyConn: async({ apiType, headers, req }) => {
                let first = look(req)
                m.req = req
                await w.delay(20) //有限之授權等待, 其間亦不得有人讀取本體
                m.seen.push({ apiType, first, then: look(req) })
                m.table = req.server.table().map((r) => `${r.method.toUpperCase()} ${r.path}`)
                return headers['x-pass'] === '1'
            },
        }
        if (name === 'ext') {
            m.server = Hapi.server({ port: m.port, host: '127.0.0.1' })
            m.wsv = new WConverhpServer({ ...opt, pathUploadTemp: opt.pathUploadTemp, serverHapi: m.server })
        }
        else {
            m.wsv = new WConverhpServer({ ...opt, pathUploadTemp: opt.pathUploadTemp, port: m.port, useInert: false })
        }
        m.wsv.on('error', (e) => {
            m.errs.push(String(e))
            m.atErr = m.req ? look(m.req) : null
        })
        m.wsv.on('handler', (d) => m.handlers.push(d.api))
        for (let ev of ['execute', 'upload', 'download']) {
            m.wsv.on(ev, (...args) => {
                m.apps.push(ev)
                args[args.length - 1].reject('no')
            })
        }
        await m.wsv.ready
        if (name === 'ext') {
            await m.server.start()
        }
    }

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        for (let name of Object.keys(modes)) {
            await mk(name)
        }
    })

    after(async function() {
        await modes.own.wsv.stop()
        await modes.ext.server.stop()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    //send, 以 http 送出; chunked 為 true 時不給 Content-Length
    let send = ({ url, method, headers, body, chunked = false }) => {
        return new Promise((resolve, reject) => {
            let hd = { ...headers, ...(chunked ? { 'Transfer-Encoding': 'chunked' } : { 'Content-Length': body.length }) }
            let t0 = performance.now()
            let req = http.request(url, { method, headers: hd, agent: false }, (res) => {
                let bs = []
                res.on('data', (b) => bs.push(b))
                res.on('end', () => {
                    let buf = Buffer.concat(bs)
                    let rt = res.headers['return-type']
                    resolve({ status: res.statusCode, error: rt === 'error' ? u8arr2obj(new Uint8Array(buf)).error : undefined, ms: performance.now() - t0 })
                })
                res.on('error', reject)
            })
            req.on('error', reject)
            req.end(body)
        })
    }

    //reqOf, 某路由之合法請求(取自軸)拆為 send 之引數; GET 亦附本體, 以證明不會被讀取
    let reqOf = (k, port) => {
        let { url, init } = allRoutes[k].requestOf(port, 'f1')
        return { url, method: init.method, headers: init.headers, body: init.body === undefined ? Buffer.from('{"fileId":"f1"}') : Buffer.from(init.body) }
    }

    //bodies, 本體之種類; over 為逾該伺服器各路由上限者
    let bodies = {
        '小本體': (r) => r,
        '超過上限(帶 Content-Length)': (r) => ({ ...r, body: Buffer.concat([r.body, Buffer.alloc(SIZE_MSG * 2, 32)]) }),
        '超過上限(無 Content-Length)': (r) => ({ ...r, body: Buffer.concat([r.body, Buffer.alloc(SIZE_MSG * 2, 32)]), chunked: true }),
        '壓縮本體': (r) => ({ ...r, headers: { ...r.headers, 'Content-Encoding': 'gzip' }, body: zlib.gzipSync(r.body) }),
        '非 JSON': (r) => ({ ...r, body: Buffer.from('{"mode":') }),
    }

    let reset = (m) => {
        m.seen.length = 0
        m.errs.length = 0
        m.handlers.length = 0
        m.apps.length = 0
    }

    for (let name of Object.keys(modes)) {

        it(`${name}: 實際註冊之路由須與 allRoutes 之成員完全相同(漏列即失敗)`, async function() {
            let m = modes[name]
            reset(m)
            await send(reqOf('main', m.port))
            let expect = keys.map((k) => {
                let { url, init } = allRoutes[k].requestOf(m.port, 'f1')
                return `${init.method} ${new URL(url).pathname}`
            })
            assert.strict.deepEqual([...m.table].sort(), expect.sort())
        })

        for (let k of keys) {

            it(`${name} /${k}: 未通過驗證者一律 permission denied、0 則事件, 且 verifyConn 被呼叫時本體尚未被讀取(${Object.keys(bodies).join('、')})`, async function() {
                let m = modes[name]
                let df = allRoutes[k]
                for (let kind of Object.keys(bodies)) {
                    reset(m)
                    let r = await send(bodies[kind](reqOf(k, m.port)))
                    let tag = `${kind}: ${JSON.stringify(r)}`
                    assert.strict.deepEqual(r.status, df.errorStatus.permission, tag)
                    assert.strict.deepEqual(r.error, 'permission denied', tag)
                    let unread = { isStream: df.reqBody !== 'none', didRead: false }
                    assert.strict.deepEqual(m.seen, [{ apiType: df.apiType, first: unread, then: unread }], tag)
                    assert.strict.deepEqual({ errs: m.errs, handlers: m.handlers, apps: m.apps }, { errs: [], handlers: [], apps: [] }, tag)
                }
            })

        }

        it(`${name}: 通過驗證而本體超過上限者(帶與不帶 Content-Length)回 413, 驗證時本體尚未被讀取, 0 則 error 事件且不觸發應用端(五條 POST 路由相同)`, async function() {
            let m = modes[name]
            for (let k of keys.filter((v) => allRoutes[v].reqBody !== 'none')) {
                for (let chunked of [false, true]) {
                    reset(m)
                    let rq = reqOf(k, m.port)
                    let r = await send({ ...rq, headers: { ...rq.headers, 'x-pass': '1' }, body: Buffer.concat([rq.body, Buffer.alloc(SIZE_MSG * 2, 32)]), chunked })
                    assert.strict.deepEqual(r.status, 413, `${k}: ${JSON.stringify(r)}`)
                    let unread = { isStream: true, didRead: false }
                    assert.strict.deepEqual({ seen: m.seen, errs: m.errs, handlers: m.handlers, apps: m.apps }, { seen: [{ apiType: allRoutes[k].apiType, first: unread, then: unread }], errs: [], handlers: [allRoutes[k].api], apps: [] }, `${k} chunked[${chunked}]`)
                }
            }
        })

        it(`${name}: 不合格式之 Content-Type 於五條 POST 路由亦先驗證(未通過者 permission denied, 不洩漏本體之判定結果)`, async function() {
            let m = modes[name]
            for (let k of keys.filter((v) => allRoutes[v].reqBody !== 'none')) {
                reset(m)
                let rq = reqOf(k, m.port)
                let r = await send({ ...rq, headers: { ...rq.headers, 'Content-Type': 'abc' } })
                assert.strict.deepEqual({ status: r.status, error: r.error, nVerify: m.seen.length, errs: m.errs }, { status: 200, error: 'permission denied', nVerify: 1, errs: [] }, k)
            }
        })

        it(`${name}: 對照組 —— 同一非 JSON 本體於通過驗證後恰發一則 error 事件, 且其時本體已讀取; 證明上列之 0 則事件與尚未讀取皆非觀察不到`, async function() {
            let m = modes[name]
            for (let k of jsonKeys) {
                reset(m)
                m.atErr = null
                let rq = bodies['非 JSON'](reqOf(k, m.port))
                let r = await send({ ...rq, headers: { ...rq.headers, 'x-pass': '1' } })
                assert.strict.deepEqual(r.error, 'invalid request packet', k)
                assert.strict.deepEqual({ errs: m.errs, handlers: m.handlers }, { errs: [`invalid request packet for ${allRoutes[k].api}: body is not a valid JSON text`], handlers: [allRoutes[k].api] }, k)
                assert.strict.deepEqual({ inVerify: m.seen[0].then, atErr: m.atErr }, { inVerify: { isStream: true, didRead: false }, atErr: { isStream: true, didRead: true } }, k)
            }
        })

        it(`${name}: 被拒之前端於本體未送完時中斷, 伺服器仍可服務且不發事件`, async function() {
            let m = modes[name]
            for (let k of keys.filter((v) => allRoutes[v].reqBody !== 'none')) {
                reset(m)
                let rq = reqOf(k, m.port)
                await new Promise((resolve, reject) => {
                    let req = http.request(rq.url, { method: 'POST', headers: { ...rq.headers, 'Transfer-Encoding': 'chunked' }, agent: false }, (res) => {
                        res.resume()
                        req.destroy() //已得回應而本體仍未送完
                        resolve(res.statusCode)
                    })
                    req.on('error', reject)
                    req.write('{') //只送第一個位元組, 不結束
                })
                let r = await send(rq)
                assert.strict.deepEqual(r.error, 'permission denied', k)
                assert.strict.deepEqual(m.errs, [], k)
            }
        })

    }

    //withLimited, 起限制記憶體之伺服器子行程並於結束前確實終止之; 子行程另於 IPC 中斷時自行結束
    let withLimited = async(fun) => {
        let port = portOf('api-verifyBeforeBody', 2)
        let fp = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools', 'limitedServer.mjs')
        let cp = fork(fp, [], { execArgv: ['--max-old-space-size=512'], env: { ...process.env, NODE_OPTIONS: '', W_PORT: String(port), W_FD: `${fdRoot}/limited` }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
        let closed = new Promise((resolve) => cp.once('close', (code) => resolve(code)))
        let killer = setTimeout(() => cp.kill(), 40000) //上限僅防懸置
        let next = () => new Promise((resolve, reject) => {
            cp.once('message', resolve)
            closed.then((code) => reject(new Error(`子行程已結束, 離開碼[${code}]`)))
        })
        try {
            let msg = await next()
            assert.strict.deepEqual(msg, { ready: true })
            await fun({
                port,
                closed,
                stat: async() => {
                    let p = next()
                    cp.send('stat')
                    return (await p).stat
                },
            })
        }
        finally {
            clearTimeout(killer)
            cp.kill()
            await closed
        }
        assert.strict.deepEqual(cp.exitCode !== null || cp.signalCode !== null, true, '子行程須已結束')
    }

    for (let k of jsonKeys) {

        it(`/${k}: 壓縮後很小而內容元素極多之本體, 限制記憶體之伺服器仍存活並立即回應(未通過者 permission denied, 通過者 invalid request packet)`, async function() {
            let items = Buffer.alloc(14 * 1000 * 1000 * 3, '{},') //約 40MB
            let body = zlib.gzipSync(Buffer.concat([Buffer.from('['), items, Buffer.from('{}]')]))
            await withLimited(async({ port, closed, stat }) => {
                let rq = reqOf(k, port)
                let headers = { ...rq.headers, 'Content-Encoding': 'gzip' }
                //hit, 子行程結束時連線先中斷, 故斷線者待其離開碼一併列出(至多 5 秒)
                let hit = (hd) => send({ ...rq, headers: { ...headers, ...hd }, body }).catch(async(err) => {
                    let code = await Promise.race([closed, w.delay(5000).then(() => '仍在執行')])
                    throw new Error(`${err.message}; 子行程離開碼[${code}]`)
                })
                let r1 = await hit({})
                assert.strict.deepEqual({ status: r1.status, error: r1.error }, { status: 200, error: 'permission denied' })
                assert.strict.deepEqual(r1.ms < 1000, true, `回應耗時 ${r1.ms}ms`)
                assert.strict.deepEqual(await stat(), { nVerify: 1, nErrs: 0 })
                let r2 = await hit({ 'x-pass': '1' })
                assert.strict.deepEqual({ status: r2.status, error: r2.error }, { status: 200, error: 'invalid request packet' })
                assert.strict.deepEqual(r2.ms < 1000, true, `回應耗時 ${r2.ms}ms`)
                assert.strict.deepEqual(await stat(), { nVerify: 2, nErrs: 1 })
            })
        })

    }

})
