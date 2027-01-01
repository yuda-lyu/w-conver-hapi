import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { pathToFileURL } from 'url'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'


let { portOf } = wPorts


/**
 * api: 停止伺服器時之背景工作(帳本 R42)
 *
 * 契約:
 *   - 等待 delayForSlice 中之切片回應立即照常送出, 不等滿延遲
 *   - 開始停止之後才受理之合併請求不啟動合併: 回可重試之錯誤封包與一則事件, 切片不動; 重新啟動後再送即合併
 *   - 進行中之合併結束後 stop 才返回; 逾時限(5 秒, 由開始停止起算)者發恰一則事件即返回, 合併不中斷而仍會完成
 *   - 在途之請求已用盡時限者: 等候以 0 毫秒之計時器為限(不是不限時), 於其到期前結束之合併仍算完成
 *   - 停止途中再次呼叫 stop 者失敗而發一則事件, 不影響前一次停止
 *   - 外部 serverHapi 於停止後可由宿主重新啟動, 上傳照常
 *   - 停止失敗之 error 事件: 第 1 引數為訊息字串, 第 2 引數為遮罩後之原錯誤(保留 code)
 *   - stop 返回後行程可自行結束
 *
 * 合併之時程以置換 fs.lstatSync 控制: 伺服器於改名、刪除 .merging 之前取其狀態, 得 EBUSY 者於主執行緒等待後重試(一階段合計約 3 秒)。
 */
describe('api-serverStop', function() {
    this.timeout(60000)

    let port = portOf('api-serverStop')
    let base = `http://127.0.0.1:${port}`
    let fdRoot = path.resolve('./test/_tmp/api-serverStop')
    let _lstatSync = fs.lstatSync

    //bHold, 為真時取 .merging 之狀態一律得 EBUSY; nHold, 其次數
    let bHold = false
    let nHold = 0

    let errs = []
    let stops = []

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        fs.lstatSync = function(p, ...args) {
            if (bHold && String(p).endsWith('.merging')) {
                nHold += 1
                throw Object.assign(new Error(`EBUSY: injected, lstat '${p}'`), { code: 'EBUSY', syscall: 'lstat' })
            }
            return _lstatSync.call(this, p, ...args)
        }
    })

    after(function() {
        fs.lstatSync = _lstatSync
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    beforeEach(function() {
        bHold = false
        nHold = 0
        errs = []
        stops = []
    })

    afterEach(async function() {
        bHold = false
        for (let f of stops) {
            await f()
        }
    })

    let waitFor = async(f, name) => {
        let t0 = Date.now()
        while (!f()) {
            if (Date.now() - t0 > 15000) {
                assert.fail(`等待逾時: ${name}`)
            }
            await w.delay(5)
        }
    }

    //mk, 建立並等伺服器就緒; 各案各用一個暫存夾
    let nFd = 0
    let mk = async(opt = {}) => {
        nFd += 1
        let up = path.join(fdRoot, `up${nFd}`)
        let ws = new WConverhpServer({ port, useInert: false, pathUploadTemp: up, sizeSlice: 65536, delayForSlice: 0, verifyConn: () => true, funLog: () => {}, ...opt })
        ws.on('error', (e) => errs.push(e))
        ws.on('upload', (input, pm) => pm.resolve(fs.statSync(input.path).size))
        await ws.ready
        return { ws, up }
    }

    //mkTask, 於暫存夾造出一片可合併之切片
    let nTask = 0
    let mkTask = async(up) => {
        nTask += 1
        let buf = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 13 + nTask) % 256))
        let h = await w.getFileXxHash(new Blob([buf]))
        let fp = path.join(up, h)
        fs.writeFileSync(`${fp}_0`, buf)
        return { h, fp, buf }
    }

    let read = async(r) => ({ type: r.headers.get('return-type'), body: w.u8arr2obj(new Uint8Array(await r.arrayBuffer())) })
    let push = (t) => fetch(`${base}/api/ulctr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Connection': 'close' },
        body: JSON.stringify({ mode: 'merge-slices-push', fileHash: t.h, filename: 'x.bin', chunkTotal: 1 }),
    }).then(read)

    //track, 記錄 Promise 是否已落定
    let track = (pm) => {
        let o = { done: false }
        o.pm = pm.then((v) => {
            o.done = true
            return v
        })
        return o
    }

    it('等待 delayForSlice 中之切片回應: 停止時立即照常送出, stop 隨即返回, 0 則事件', async function() {
        let a = await mk({ delayForSlice: 50000 })
        let nRes = 0
        let ps = [0, 1].map((i) => fetch(`${base}/api/slc`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'chunk-index': String(i), 'chunk-total': '2', 'package-id': 'pkgdelay' },
            body: Buffer.from([i]),
        }).then(read).then((r) => {
            nRes += 1
            return r
        }))
        await waitFor(() => [0, 1].every((i) => fs.existsSync(path.join(a.up, `pkgdelay_${i}`))), '兩片皆已收妥')
        await w.delay(100) //否定觀察窗(停止前不應已回應), 非同步點
        assert.deepEqual(nRes, 0)
        let t0 = performance.now()
        await a.ws.stop()
        let ms = performance.now() - t0
        assert.deepEqual((await Promise.all(ps)).map((r) => [r.type, r.body.success]), [0, 1].map((i) => ['success', `chunk[${i + 1}/2] of packageId[pkgdelay] done`]))
        assert.deepEqual(ms < 4000, true, `${ms}`) //須早於 hapi 之強制中斷(5 秒)
        assert.deepEqual(errs, [])
    })

    it('停止中才受理之切片: 同樣不等 delayForSlice', async function() {
        let release = null
        let nVerify = 0
        let a = await mk({
            delayForSlice: 50000,
            verifyConn: () => {
                nVerify += 1
                return new Promise((resolve) => {
                    release = resolve
                })
            }
        })
        let p = fetch(`${base}/api/slc`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'chunk-index': '0', 'chunk-total': '1', 'package-id': 'pkglate' },
            body: Buffer.from([1]),
        }).then(read)
        await waitFor(() => nVerify === 1, '請求已到達')
        let s = a.ws.stop()
        await w.delay(20)
        release(true)
        assert.deepEqual((await p).body, { success: 'chunk[1/1] of packageId[pkglate] done' })
        await s
        assert.deepEqual(errs, [])
    })

    it('停止中才受理之合併請求: 不啟動合併, 回可重試之錯誤封包與恰一則事件, 切片不動; 停止途中再次呼叫 stop 者不解除停止狀態; 宿主重新啟動後再送即合併', async function() {
        let release = null
        let nVerify = 0
        let bPass = false
        let hs = Hapi.server({ port, host: '127.0.0.1' })
        let a = await mk({
            serverHapi: hs,
            verifyConn: () => {
                nVerify += 1
                return bPass || new Promise((resolve) => {
                    release = resolve
                })
            }
        })
        await hs.start()
        let t = await mkTask(a.up)
        let p = push(t)
        await waitFor(() => nVerify === 1, '請求已到達')
        let s = a.ws.stop()
        await a.ws.stop()
        assert.deepEqual([errs.length, errs[0].startsWith('stop server error: ')], [1, true], JSON.stringify(errs))
        errs.length = 0
        release(true)
        assert.deepEqual(await p, { type: 'error', body: { error: 'merge-slices-push failed' } })
        await s
        assert.deepEqual(errs, ['upload-controller mode[merge-slices-push] push merge task error: server is stopping'])
        await w.delay(50) //否定觀察窗(合併以 setTimeout 1ms 脫勾), 非同步點
        assert.deepEqual(fs.readdirSync(a.up), [`${t.h}_0`])

        errs.length = 0
        bPass = true
        await hs.start()
        stops.push(() => hs.stop({ timeout: 1000 }))
        assert.deepEqual((await push(t)).type, 'success')
        await waitFor(() => fs.existsSync(`${t.fp}.done`), '合併完成')
        assert.deepEqual(fs.readFileSync(t.fp).equals(t.buf), true)
        let wo = new WConverhpClient({ url: base, retryMain: 0, retryUpload: 0, sizeSlice: 65536, funLog: () => {} })
        assert.deepEqual(await wo.upload('x.bin', Buffer.from('again')), 5)
        assert.deepEqual(errs, [])
    })

    it('停止失敗之 error 事件: 第 1 引數為訊息字串(不變), 第 2 引數為原錯誤之遮罩後副本, 保留 code, 去除帳號密碼', async function() {
        let err = Object.assign(new Error('can not stop: connect http://user:canary@127.0.0.1:1 failed'), { code: 'ESTOP', cause: new Error('canary cause http://user:canary@127.0.0.1:1') })
        let hs = Hapi.server({ port, host: '127.0.0.1' })
        let a = await mk({ serverHapi: hs })
        let evs = []
        a.ws.on('error', (...args) => evs.push(args))
        hs.stop = async() => {
            throw err
        }
        await a.ws.stop()
        assert.deepEqual([evs.length, evs[0].length, evs[0][0]], [1, 2, `stop server error: ${err.message}`])
        let e = evs[0][1]
        assert.deepEqual([e instanceof Error, e.code, e === err], [true, 'ESTOP', false])
        assert.deepEqual([e.message.startsWith('can not stop: connect http://'), e.message.endsWith('@127.0.0.1:1 failed')], [true, true], e.message)
        assert.deepEqual([e.message, String(e.stack), JSON.stringify(e), String(e.cause)].filter((v) => v.includes('canary@')), [])
        assert.deepEqual(err.message.includes('canary@'), true) //原錯誤不改動
    })

    it('停止失敗之原因不是 Error 者: 第 2 引數為可讀之值而不拋錯, 事件恰一則', async function() {
        let revoked = Proxy.revocable({}, {})
        revoked.revoke()
        for (let v of ['text reason', undefined, null, 123, { code: 'X' }, revoked.proxy]) {
            let hs = Hapi.server({ port, host: '127.0.0.1' })
            let a = await mk({ serverHapi: hs })
            let evs = []
            a.ws.on('error', (...args) => evs.push(args))
            hs.stop = () => Promise.reject(v)
            await a.ws.stop()
            assert.deepEqual([evs.length, evs[0].length, typeof evs[0][0], evs[0][0].startsWith('stop server error: ')], [1, 2, 'string', true])
            assert.deepEqual(typeof JSON.stringify([evs[0][1]]), 'string') //可讀
        }
    })

    it('外部 serverHapi 尚未啟動時呼叫 stop: 以 5 秒之時限停止宿主; 其後宿主啟動, 上傳照常', async function() {
        let hs = Hapi.server({ port, host: '127.0.0.1' })
        let a = await mk({ serverHapi: hs })
        let _stop = hs.stop
        let args = []
        hs.stop = function(...a) {
            args.push(a)
            return _stop.apply(hs, a)
        }
        await a.ws.stop()
        hs.stop = _stop
        assert.deepEqual(args, [[{ timeout: 5000 }]])
        await hs.start()
        stops.push(() => hs.stop({ timeout: 1000 }))
        let wo = new WConverhpClient({ url: base, retryMain: 0, retryUpload: 0, sizeSlice: 65536, funLog: () => {} })
        assert.deepEqual(await wo.upload('x.bin', Buffer.from('later')), 5)
    })

    it('在途請求已用盡時限而沒有進行中之合併: 0 則事件', async function() {
        let hs = Hapi.server({ port, host: '127.0.0.1' })
        let a = await mk({ serverHapi: hs })
        await hs.start()
        let _stop = hs.stop
        let _now = performance.now
        hs.stop = async function(...a) {
            await _stop.apply(hs, a)
            performance.now = () => _now.call(performance) + 6000 //停止伺服器一步已逾 5 秒時限
        }
        try {
            await a.ws.stop()
        }
        finally {
            delete performance.now
            hs.stop = _stop
        }
        assert.deepEqual(performance.now, _now)
        assert.deepEqual(errs, [])
    })

    //mkUsedUp, 造出「合併進行中而在途之請求已用盡時限」: hapi 之停止返回時, 時刻已為開始停止後 ms 毫秒; onStopped, hapi 之停止返回後執行
    let mkUsedUp = async(ms, onStopped = () => {}) => {
        let hs = Hapi.server({ port, host: '127.0.0.1' })
        let a = await mk({ serverHapi: hs })
        await hs.start()
        let t = await mkTask(a.up)
        bHold = true
        assert.deepEqual((await push(t)).type, 'success')
        await waitFor(() => nHold > 0, '合併已至改名')
        let _stop = hs.stop
        let now = 1000
        hs.stop = async function(...args) {
            await _stop.apply(hs, args)
            now += ms
            onStopped()
        }
        performance.now = () => now
        let s = track(a.ws.stop().finally(() => {
            delete performance.now
            hs.stop = _stop
        }))
        return { a, t, s }
    }

    for (let ms of [5000, 60000]) {
        it(`時限已用盡(停止開始後 ${ms} 毫秒)而合併於等候之計時器到期前完成: 不判為逾時, 0 則事件; 計時器為 0 毫秒而非不設`, async function() {
            let _setTimeout = globalThis.setTimeout
            let held = []
            try {
                let { a, t, s } = await mkUsedUp(ms, () => {
                    //替身計時器: 只扣住 0 毫秒者(其餘照常), 使其不到期
                    globalThis.setTimeout = (f, d, ...args) => {
                        if (d === 0) {
                            held.push(f)
                            return null
                        }
                        return _setTimeout(f, d, ...args)
                    }
                })
                await waitFor(() => held.length > 0 || s.done, '已開始等候合併')
                assert.deepEqual([held.length, s.done, errs], [1, false, []])
                bHold = false
                await s.pm
                assert.deepEqual(fs.readdirSync(a.up).sort(), [t.h, `${t.h}.done`])
                assert.deepEqual(errs, [])
            }
            finally {
                globalThis.setTimeout = _setTimeout
            }
        })

        it(`時限已用盡(停止開始後 ${ms} 毫秒)而合併仍在進行: 隨即返回並發恰一則事件, 合併其後仍完成`, async function() {
            let { t, s } = await mkUsedUp(ms)
            await waitFor(() => s.done, 'stop 返回')
            assert.deepEqual([errs, bHold, fs.existsSync(`${t.fp}.done`)], [['stop server error: merging slices is still in progress'], true, false])
            bHold = false
            await waitFor(() => fs.existsSync(`${t.fp}.done`), '合併完成')
            assert.deepEqual([errs.length, fs.readFileSync(t.fp).equals(t.buf)], [1, true])
        })
    }

    it('進行中之合併: 結束後 stop 才返回, 返回時合併檔與完成標記皆已就位, 0 則事件', async function() {
        let a = await mk()
        let t = await mkTask(a.up)
        bHold = true
        assert.deepEqual((await push(t)).type, 'success')
        await waitFor(() => nHold > 0, '合併已至改名')
        let s = track(a.ws.stop())
        await w.delay(300) //否定觀察窗(合併未結束者不得返回), 非同步點
        assert.deepEqual([s.done, fs.existsSync(`${t.fp}.done`)], [false, false])
        bHold = false
        await s.pm
        assert.deepEqual(fs.readdirSync(a.up).sort(), [t.h, `${t.h}.done`])
        assert.deepEqual(fs.readFileSync(t.fp).equals(t.buf), true)
        assert.deepEqual(errs, [])
    })

    it('合併於停止前即已失敗結束者: stop 不等候, 0 則事件', async function() {
        let a = await mk()
        let t = await mkTask(a.up)
        fs.writeFileSync(`${t.fp}_0`, 'changed') //內容與雜湊不符
        assert.deepEqual((await push(t)).type, 'success')
        await waitFor(() => fs.existsSync(`${t.fp}.error`), '合併失敗已落地')
        await a.ws.stop()
        assert.deepEqual(errs, [])
    })

    it('合併逾時限仍未結束: 恰一則事件而返回, 不中斷合併(其結果於返回後仍落地)', async function() {
        let a = await mk()
        let t = await mkTask(a.up)
        bHold = true
        assert.deepEqual((await push(t)).type, 'success')
        await waitFor(() => nHold > 0, '合併已至改名')
        let t0 = performance.now()
        await a.ws.stop()
        let ms = performance.now() - t0
        assert.deepEqual(errs, ['stop server error: merging slices is still in progress'])
        assert.deepEqual(ms > 4500, true, `${ms}`) //時限 5 秒
        assert.deepEqual(fs.existsSync(`${t.fp}.error`), false)
        await waitFor(() => fs.existsSync(`${t.fp}.error`), '改名與刪除之重試皆用盡後, 失敗仍落地') //兩階段合計約 6.3 秒
        assert.deepEqual(errs.length, 1)
    })

    it('stop 返回後行程自行結束: 有切片回應正等待 delayForSlice 者亦然', async function() {
        let fp = path.join(fdRoot, 'child.mjs')
        fs.writeFileSync(fp, `
import fs from 'fs'
let { default: WConverhpServer } = await import(${JSON.stringify(pathToFileURL(path.resolve('./src/WConverhpServer.mjs')).href)})
let ws = new WConverhpServer({ port: ${port}, useInert: false, pathUploadTemp: process.env.W_UP, delayForSlice: 50000, verifyConn: () => true, funLog: () => {} })
ws.on('upload', () => {})
await ws.ready
fetch('${base}/api/slc', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'chunk-index': '0', 'chunk-total': '1', 'package-id': 'pkgchild' }, body: Buffer.from([1]) }).then((r) => r.arrayBuffer()).catch(() => {})
while (!fs.existsSync(process.env.W_UP + '/pkgchild_0')) {
    await new Promise((resolve) => setTimeout(resolve, 10))
}
await new Promise((resolve) => setTimeout(resolve, 100))
await ws.stop()
fs.writeSync(1, 'STOPPED\\n')
`, 'utf8')
        let r = await new Promise((resolve) => {
            let cp = spawn(process.execPath, [fp], { env: { ...process.env, W_UP: path.join(fdRoot, 'upc') }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
            let o = ''
            let e = ''
            let killer = null
            cp.stdout.on('data', (b) => {
                o += b
                if (killer === null) {
                    killer = setTimeout(() => cp.kill(), 15000) //遠小於 delayForSlice: 計時器仍留著者不會自行結束
                }
            })
            cp.stderr.on('data', (b) => {
                e += b
            })
            let killerAll = setTimeout(() => cp.kill(), 40000)
            cp.on('close', (code, signal) => {
                clearTimeout(killer)
                clearTimeout(killerAll)
                resolve({ code, signal, o, e: e.slice(0, 400) })
            })
        })
        assert.deepEqual(r, { code: 0, signal: null, o: 'STOPPED\n', e: '' })
    })

})
