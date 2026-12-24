import assert from 'assert/strict'
import fs from 'fs'
import net from 'net'
import path from 'path'
import { fork } from 'child_process'
import { fileURLToPath } from 'url'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import axes from './tools/api-axes.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts
let { allRoutes } = axes


/**
 * api: 回前端之錯誤訊息為固定文字, 不帶請求值、例外文字與路徑(規則帳本 R17); 細節只進 error 事件, 其文字不變
 *
 *   /ulctr 之 mode 不合者: invalid mode in payload
 *   切片寫入失敗: write chunk error
 *   切片接收中斷: receive chunk error(連線已斷而到不了前端, 以路由處理函數之回傳值驗)
 *   切片接收時拋出未預期之例外: 同 receive chunk error; 寫入串流已關閉、暫存檔不殘留
 *   收取本體時拋出未預期之例外而本體仍在傳送者: 收完才回應; 其後不再計數, 續傳逾上限亦不使行程結束(以不掛 unhandledRejection 監聽之子行程驗)
 */
describe('api-replyFixedMessage', function() {
    this.timeout(170000)

    let port = portOf('api-replyFixedMessage')
    let fd = './test/_tmp/api-replyFixedMessage'
    let id = 'abcdef0123456789'
    let hs = null
    let evs = []
    let nTry = 4000 //等暫存檔刪除之次數(每次至少 10ms): 合計須大於刪除之背景重試 25550ms(見 unit-retryOnBusy); 只是失敗時之上限
    let outs = [] //各次 /slc 處理函數之回傳值內容
    let tamper = null //有給者, 以其回傳值取代 /slc 處理函數所見之本體串流
    let fdws = [] //各次所建立之寫入串流
    let unhandled = []
    let onUnhandled = (reason) => unhandled.push(reason)
    let createWriteStreamOrig = fs.createWriteStream

    before(async function() {
        fs.rmSync(fd, { recursive: true, force: true })
        hs = Hapi.server({ host: '127.0.0.1', port, routes: { timeout: { server: false, socket: false } } })

        //包裝 /slc 之處理函數, 取其回傳之回應內容; 其餘照常
        let routeOrig = hs.route.bind(hs)
        hs.route = (rs) => routeOrig(rs.map((r) => {
            if (r.path !== '/api/slc') {
                return r
            }
            let handler = r.handler
            return {
                ...r,
                handler: async(req, h) => {
                    if (tamper !== null) {
                        req.payload = tamper(req.payload)
                    }
                    let res = await handler(req, h)
                    let b = res.source.read()
                    outs.push({ out: w.u8arr2obj(new Uint8Array(b)), returnType: res.headers['return-type'], returnMsg: res.headers['return-msg'] })
                    res.source.unshift(b)
                    return res
                },
            }
        }))

        let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: fd, delayForSlice: 0, verifyConn: () => true, funLog: () => {} })
        wsv.on('error', (e) => evs.push(e))
        wsv.on('upload', (input, pm) => pm.resolve({ ok: 1 }))
        assert.equal(await wsv.ready, true)
        await hs.start()
        fs.createWriteStream = (...args) => {
            let s = createWriteStreamOrig(...args)
            fdws.push(s)
            return s
        }
        process.on('unhandledRejection', onUnhandled)
    })

    after(async function() {
        fs.createWriteStream = createWriteStreamOrig
        process.off('unhandledRejection', onUnhandled)
        await hs.stop({ timeout: 1000 })
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        evs = []
        outs = []
        tamper = null
        fdws = []
        unhandled = []
        fs.mkdirSync(fd, { recursive: true })
    })

    it('/ulctr 之 mode 不合者: 任何值皆得同一固定訊息(本體與標頭), 0 則事件', async function() {
        let modes = [undefined, null, '', 'canary', '中文 canary', 'a\r\nX-Injected: canary', 123, true, ['canary'], { canary: 1 }, { toString: 1 }, { toString: 1, valueOf: 'canary' }, 'canary'.repeat(1000)]
        for (let mode of modes) {
            let r = await fetch(`http://127.0.0.1:${port}/api/ulctr`, {
                method: 'POST',
                headers: { 'authorization': 'Bearer t', 'content-type': 'application/json' },
                body: JSON.stringify({ mode, fileHash: id }),
            })
            let b = Buffer.from(await r.arrayBuffer())
            let tag = String(JSON.stringify(mode)).slice(0, 60)
            assert.equal(r.status, 200, tag)
            assert.deepEqual(w.u8arr2obj(new Uint8Array(b)), { error: 'invalid mode in payload', retryable: false }, tag)
            assert.equal(r.headers.get('return-msg'), 'invalid mode in payload', tag)
            assert.equal(b.includes('canary'), false, tag)
            assert.deepEqual(evs, [], tag)
        }
    })

    it('切片寫入失敗(暫存夾已不存在): 回固定訊息且可重試; 事件恰一則, 帶第幾片、識別與底層訊息', async function() {
        fs.rmSync(fd, { recursive: true, force: true })
        let r = await fetch(`http://127.0.0.1:${port}/api/slc`, {
            method: 'POST',
            headers: { 'authorization': 'Bearer t', 'content-type': 'application/octet-stream', 'chunk-index': '1', 'chunk-total': '3', 'package-id': id },
            body: Buffer.from('ab'),
        })
        let out = w.u8arr2obj(new Uint8Array(Buffer.from(await r.arrayBuffer())))
        assert.deepEqual(out, { error: 'write chunk error' })
        assert.equal(r.headers.get('return-retryable'), null)
        assert.equal(evs.length, 1, JSON.stringify(evs))
        assert.equal(evs[0].startsWith(`write chunk[2/3] of packageId[${id}] error: ENOENT`), true, evs[0])
    })

    it('切片接收中斷: 處理函數回固定訊息; 事件恰一則, 帶第幾片、識別與底層訊息; 暫存檔不殘留', async function() {
        let s = net.connect(port, '127.0.0.1')
        s.on('error', () => {})
        s.write(`POST /api/slc HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer t\r\nContent-Type: application/octet-stream\r\nchunk-index: 1\r\nchunk-total: 3\r\npackage-id: ${id}\r\nContent-Length: 1000\r\n\r\nab`)
        await w.waitFun(() => fs.readdirSync(fd).length === 1, { timeInterval: 10, attemptNum: 1000 }) //已開始接收
        s.destroy()
        await w.waitFun(() => outs.length === 1, { timeInterval: 10, attemptNum: 1000 })
        assert.deepEqual(outs, [{ out: { error: 'receive chunk error' }, returnType: 'error', returnMsg: 'need to parse' }])
        assert.equal(evs.length, 1, JSON.stringify(evs))
        assert.equal(evs[0].startsWith(`receive chunk[2/3] of packageId[${id}] error: `), true, evs[0])
        await w.waitFun(() => fs.readdirSync(fd).length === 0, { timeInterval: 10, attemptNum: nTry })
        assert.deepEqual(fs.readdirSync(path.resolve(fd)), [])
    })

    it('切片接收時拋出未預期之例外: 回固定訊息且可重試, 不帶例外文字; 事件恰一則而帶原文; 寫入串流已關閉、暫存檔不殘留', async function() {
        //mk, 於指定之時點拋錯之本體串流, 其餘照原串流
        let mk = (when, err) => (p) => ({
            destroyed: false,
            on: (ev, f) => {
                if (when === ev) {
                    throw err
                }
                return p.on(ev, f)
            },
            pipe: (d) => {
                if (when === 'pipe') {
                    throw err
                }
                return p.pipe(d)
            },
            unpipe: (d) => p.unpipe(d),
            resume: () => p.resume(),
        })
        let errHostile = {
            get message() {
                throw new Error('x')
            },
        }
        let kp = {
            '本體不存在': [() => null, 'Cannot read properties of null'],
            '開始寫入之前': [mk('data', new Error('canary C:/canary/x')), 'canary C:/canary/x'],
            '接上寫入串流時': [mk('pipe', new Error('canary')), 'canary'],
            '已開始寫入之後': [mk('end', new Error('canary')), 'canary'],
            '拋出者為字串': [mk('end', 'canary'), 'canary'],
            '拋出者為不可取訊息之物件': [mk('end', errHostile), ''],
        }
        for (let [tag, [f, msg]] of Object.entries(kp)) {
            evs = []
            outs = []
            fdws = []
            tamper = f
            let r = await fetch(`http://127.0.0.1:${port}/api/slc`, {
                method: 'POST',
                headers: { 'authorization': 'Bearer t', 'content-type': 'application/octet-stream', 'chunk-index': '1', 'chunk-total': '3', 'package-id': id },
                body: Buffer.from('ab'),
            })
            let b = Buffer.from(await r.arrayBuffer())
            assert.equal(r.status, 200, tag)
            assert.deepEqual(w.u8arr2obj(new Uint8Array(b)), { error: 'receive chunk error' }, tag)
            assert.deepEqual(outs, [{ out: { error: 'receive chunk error' }, returnType: 'error', returnMsg: 'need to parse' }], tag)
            assert.equal(r.headers.get('return-retryable'), null, tag)
            assert.equal(b.includes('canary'), false, tag)
            await w.waitFun(() => fdws.length === 1 && fdws[0].closed && fs.readdirSync(fd).length === 0, { timeInterval: 10, attemptNum: nTry })
            assert.deepEqual([fdws.length, fdws[0].closed, fs.readdirSync(fd)], [1, true, []], tag)
            assert.equal(evs.length, 1, `${tag} ${JSON.stringify(evs)}`)
            assert.equal(evs[0].startsWith(`receive chunk[2/3] of packageId[${id}] error: ${msg}`), true, `${tag} ${evs[0]}`)
        }
        assert.deepEqual(unhandled, [])

        //其後之切片照常受理
        tamper = null
        let r = await fetch(`http://127.0.0.1:${port}/api/slc`, {
            method: 'POST',
            headers: { 'authorization': 'Bearer t', 'content-type': 'application/octet-stream', 'chunk-index': '1', 'chunk-total': '3', 'package-id': id },
            body: Buffer.from('ab'),
        })
        assert.deepEqual(w.u8arr2obj(new Uint8Array(await r.arrayBuffer())), { success: `chunk[2/3] of packageId[${id}] done` })
        assert.deepEqual(fs.readdirSync(fd), [`${id}_1`])
    })

    //withFault, 起收取本體時拋錯之伺服器子行程, 結束前確實終止之
    let SIZE_FAULT = 1024
    let withFault = async(fun) => {
        let portFault = portOf('api-replyFixedMessage', 1)
        let fdFault = `${fd}-fault`
        fs.rmSync(fdFault, { recursive: true, force: true })
        let fp = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools', 'faultServer.mjs')
        let cp = fork(fp, [], { env: { ...process.env, NODE_OPTIONS: '', W_PORT: String(portFault), W_FD: fdFault, W_SIZE_MSG: String(SIZE_FAULT), W_SIZE_SLICE: String(SIZE_FAULT) }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
        let closed = new Promise((resolve) => cp.once('close', resolve))
        let killer = setTimeout(() => cp.kill(), 160000) //上限僅防懸置
        let ask = (cmd) => new Promise((resolve, reject) => {
            cp.once('message', resolve)
            closed.then((code) => reject(new Error(`子行程已結束, 離開碼[${code}]`)))
            if (cmd) {
                cp.send(cmd, () => {})
            }
        })
        try {
            assert.deepEqual(await ask(), { ready: true })
            await fun({
                port: portFault,
                fd: fdFault,
                stat: async() => (await ask({ cmd: 'stat' })).stat,
                reset: async(o = {}) => (await ask({ cmd: 'reset', ...o })).stat,
            })
        }
        finally {
            clearTimeout(killer)
            cp.kill()
            await closed
            fs.rmSync(fdFault, { recursive: true, force: true })
        }
    }

    //cleared, 等暫存檔刪除; 仍殘留者連同刪除失敗之診斷印出
    let cleared = async(sv, tag) => {
        await w.waitFun(() => fs.readdirSync(sv.fd).length === 0, { timeInterval: 10, attemptNum: nTry })
        let left = fs.readdirSync(sv.fd)
        assert.deepEqual(left, [], left.length === 0 ? tag : `${tag} 殘留 ${left.join()} 刪除失敗之診斷 ${JSON.stringify((await sv.stat()).rms)}`)
    }

    //openFault, 以 socket 送出 chunked 請求, 首段 n 位元組與標頭一併送出, 其餘由呼叫端分次送
    //why: 無從收完而即時回應者, 回應後才到達之本體會使前端得到連線重設而收不到回應
    let openFault = (sv, k, fault, n) => {
        let { url, init } = allRoutes[k].requestOf(sv.port, 'f1')
        let s = net.connect(sv.port, '127.0.0.1')
        let c = { text: '', closed: false }
        s.on('error', () => {})
        s.on('data', (b) => {
            c.text += b.toString('latin1')
        })
        s.on('close', () => {
            c.closed = true
        })
        let hd = { 'Host': '127.0.0.1', ...init.headers, 'Transfer-Encoding': 'chunked', 'x-fault': fault }
        let seg = (n) => `${n.toString(16)}\r\n${'x'.repeat(n)}\r\n`
        s.write(`POST ${new URL(url).pathname} HTTP/1.1\r\n${Object.entries(hd).map(([a, b]) => `${a}: ${b}`).join('\r\n')}\r\n\r\n${seg(n)}`)
        c.write = (n) => s.write(seg(n))
        c.end = () => s.write('0\r\n\r\n')
        c.destroy = () => s.destroy()
        c.res = async() => {
            await w.waitFun(() => c.closed || /\r\n\r\n[^]/.test(c.text), { timeInterval: 10, attemptNum: 1000 })
            let i = c.text.indexOf('\r\n\r\n')
            let b = Buffer.from(c.text.slice(i + 4), 'latin1')
            return {
                status: Number(c.text.slice(9, 12)),
                connection: (/\r\nconnection: ([\w-]+)/i.exec(c.text) || [])[1],
                out: k === 'slc' ? w.u8arr2obj(new Uint8Array(b)) : JSON.parse(b.toString('utf8')),
            }
        }
        return c
    }

    //routes, 五條收本體之路由; 切片回固定訊息與一則事件, 收進記憶體者由 hapi 回其 500 而 0 則事件
    let routes = Object.keys(allRoutes).filter((k) => allRoutes[k].reqBody !== 'none')
    let expOut = (k) => (k === 'slc' ? { status: 200, out: { error: 'receive chunk error' } } : { status: 500, out: { statusCode: 500, error: 'Internal Server Error', message: 'An internal server error occurred' } })
    let expEvs = (k, evs) => {
        assert.equal(evs.length, k === 'slc' ? 1 : 0, `${k} ${JSON.stringify(evs)}`)
        assert.equal(k !== 'slc' || /^receive chunk\[1\/1\] of packageId\[\w+\] error: canary$/.test(evs[0]), true, `${k} ${evs[0]}`)
    }

    it('收取本體時拋出未預期之例外而續傳逾上限(chunked): 行程不結束, 收完才回應, 事件至多一則, 不留計時器與暫存檔; 五條收本體之路由', async function() {
        assert.equal(routes.length, 5)
        await withFault(async(sv) => {
            for (let k of routes) {
                for (let fault of ['pipe', 'end-once', 'end-twice', 'destroyed-once']) {
                    let tag = `${k} ${fault}`
                    await sv.reset()
                    let c = openFault(sv, k, fault, SIZE_FAULT / 2)
                    let r = null
                    if (fault === 'end-twice') { //無從收完者即時回應
                        r = await c.res()
                    }
                    for (let i = 0; i < 3; i++) { //逐段到達: 首段即可能使處理函數拋錯, 其後者於拋錯之後才到, 合計逾上限
                        await w.delay(10)
                        c.write(SIZE_FAULT / 2)
                    }
                    await w.delay(10)
                    if (r === null) {
                        assert.equal(c.text, '', `${tag}: 本體未送完前不得回應`)
                    }
                    c.end()
                    r = r || await c.res()
                    c.destroy()
                    assert.deepEqual({ status: r.status, out: r.out }, expOut(k), tag)
                    assert.equal(c.text.includes('canary'), false, tag)
                    if (fault !== 'end-twice') {
                        assert.equal(r.connection, 'keep-alive', tag) //本體已收完, 連線得以沿用
                    }
                    let st = await sv.stat()
                    expEvs(k, st.evs)
                    assert.equal(st.timers, 0, `${tag} 留存之計時器`)
                    await cleared(sv, tag)
                }
            }

            //目的串流已接上而無從卸下, 首段即逾上限者: 例外之後才流入目的串流, 不得再計數
            for (let k of routes) {
                await sv.reset()
                let c = openFault(sv, k, 'destroyed-stuck', SIZE_FAULT * 2)
                let r = await c.res()
                c.destroy()
                assert.deepEqual({ status: r.status, out: r.out }, expOut(k), k)
                await w.delay(50) //斷線後才終結之丟棄, 其 rejection 晚於回應
                let st = await sv.stat()
                expEvs(k, st.evs)
                assert.equal(st.timers, 0, k)
            }

            //計數超限後收完時才拋錯: 行程不結束, 仍回 413, 0 則事件
            for (let k of routes) {
                await sv.reset()
                let c = openFault(sv, k, 'drain', SIZE_FAULT * 2)
                let r = await c.res()
                c.destroy()
                assert.equal(r.status, 413, k)
                assert.equal(c.text.includes('canary'), false, k)
                let st = await sv.stat()
                assert.deepEqual([st.evs, st.timers], [[], 0], k)
                await cleared(sv, k)
            }

            //停在中途者滿時限即回應; 例外之後才斷線者無事
            for (let k of routes) {
                await sv.reset({ msDrain: 30 })
                let c = openFault(sv, k, 'end-once', SIZE_FAULT / 2)
                let r = await c.res()
                c.destroy()
                assert.deepEqual([r.connection, { status: r.status, out: r.out }], ['close', expOut(k)], k)

                await sv.reset()
                c = openFault(sv, k, 'destroyed-once', SIZE_FAULT / 2)
                let st = await sv.stat()
                for (let i = 0; i < 1000 && st.timers === 0; i++) {
                    await w.delay(5)
                    st = await sv.stat() //已開始收完
                }
                assert.equal(st.timers, 1, k)
                c.destroy()
                for (let i = 0; i < 1000 && st.timers > 0; i++) {
                    await w.delay(5)
                    st = await sv.stat()
                }
                assert.equal(st.timers, 0, k)
                expEvs(k, st.evs)
            }

            //其後之請求照常受理
            await sv.reset()
            for (let k of routes) {
                let { url, init } = allRoutes[k].requestOf(sv.port, 'f1')
                assert.equal((await fetch(url, init)).status, 200, k)
            }
            assert.equal((await sv.stat()).timers, 0)
        })
    })

})
