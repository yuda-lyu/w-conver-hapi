import assert from 'assert'
import fs from 'fs'
import path from 'path'
import stream from 'stream'
import { syncBuiltinESMExports } from 'module'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: nodejs 端 download() 之落檔為「先寫暫存檔、收妥才改名」(帳本 R27)
 *
 * 修正前直接以寫入模式開正式名: 重新下載同名檔時開檔即截斷舊檔, 中途失敗或中止再刪除 —— 原本完整之舊檔消失。
 *
 * 契約:
 *   - 正式名於任何時點皆為完整檔(舊檔或新檔); 失敗(串流出錯、改名用盡)與中止時舊檔逐位不變, 且夾內不留暫存檔
 *   - 暫存名於同一資料夾、隨機、排他建立; 已被他方占用者該次失敗而不動他方之檔
 *   - 改名之目標被占用時有限重試; 等待期間中止者即以 reason 拒絕, 不再改名; 用盡即拒絕, 不退回就地覆寫
 *   - fdDownload 無效(空字串、只含空白、含 NUL、非字串)於入口以固定訊息拒絕: 不送請求、不重試、不建立資料夾
 *
 * client 以動態 import('fs') 取得 ESM namespace, 於此置換 CJS 物件後須 syncBuiltinESMExports 才會反映到 namespace(mocha --parallel 下每檔獨立進程, 不影響他檔)。
 * 同步一律以事件或注入點為之, 不以固定毫秒。
 */
describe('api-downloadAtomic', function() {
    this.timeout(60000)

    let port = portOf('api-downloadAtomic')
    let root = path.resolve('./test/_tmp/api-downloadAtomic')
    let wsv = null

    //full, 新內容; old, 夾內既有之同名舊檔(長度與內容皆異於新內容, 被截斷、改寫、刪除皆看得出)
    let full = Buffer.alloc(200000)
    for (let i = 0; i < full.length; i++) {
        full[i] = (i * 11) % 256
    }
    let nHalf = 100000
    let old = Buffer.alloc(54321, 9)

    //ctls, 各次 download 事件之串流控制: finish() 送完、fail() 以錯誤中止
    let ctls = []
    let nReq = 0

    //注入點(null 為照常)與紀錄
    let tracked = []
    let hookOpenSync = null
    let hookCreate = null
    let hookRename = null
    let hookUnlink = null
    let nRename = 0
    let nUnlink = 0
    let _openSync = fs.openSync
    let _cws = fs.createWriteStream
    let _renameSync = fs.renameSync
    let _unlinkSync = fs.unlinkSync

    //mkErr, 帶錯誤碼之底層錯誤
    let mkErr = (code) => Object.assign(new Error(`${code}: injected`), { code })

    //waitFor, 等條件成立(每 5ms 判定), 逾時即失敗並印出等待對象; 上限須大於刪除暫存檔之背景重試合計(25550ms, 見 unit-retryOnBusy)
    let waitFor = async(f, msg) => {
        let t0 = Date.now()
        while (!f()) {
            if (Date.now() - t0 > 40000) {
                assert.fail(`等待逾時: ${msg}`)
            }
            await w.delay(5)
        }
    }

    before(async function() {
        fs.rmSync(root, { recursive: true, force: true })
        fs.mkdirSync(root, { recursive: true })

        //只攔截落在本檔資料夾之操作, 伺服器端與測試本身之讀寫不受影響
        let mine = (p) => typeof p === 'string' && p.startsWith(root) && path.basename(p).endsWith('.tmp')
        fs.openSync = function(...args) {
            if (hookOpenSync && mine(args[0])) {
                hookOpenSync(...args)
            }
            return _openSync.apply(this, args)
        }
        fs.createWriteStream = function(...args) {
            let ws = _cws.apply(this, args)
            if (String(args[0]).startsWith(root)) {
                tracked.push({ path: String(args[0]), ws })
                if (hookCreate) {
                    hookCreate(ws)
                }
            }
            return ws
        }
        fs.renameSync = function(...args) {
            if (mine(args[0])) {
                nRename += 1
                if (hookRename) {
                    hookRename(nRename, ...args)
                }
            }
            return _renameSync.apply(this, args)
        }
        fs.unlinkSync = function(...args) {
            if (mine(args[0])) {
                nUnlink += 1
                if (hookUnlink) {
                    hookUnlink(nUnlink, ...args)
                }
            }
            return _unlinkSync.apply(this, args)
        }
        syncBuiltinESMExports()

        wsv = new WConverhpServer({ port, apiName: 'api', useInert: false, pathUploadTemp: path.resolve(root, 'uploadTemp') })
        wsv.on('download', (input, pm) => {
            nReq += 1
            let s = new stream.PassThrough()
            s.write(full.subarray(0, nHalf))
            ctls.push({
                finish: () => s.end(full.subarray(nHalf)),
                fail: () => s.destroy(new Error('source failed')),
            })
            pm.resolve({ streamRead: s, filename: 'a.bin', fileSize: full.length, fileType: 'application/octet-stream' })
        })
        wsv.on('error', () => {})
        await wsv.ready
    })

    after(async function() {
        fs.openSync = _openSync
        fs.createWriteStream = _cws
        fs.renameSync = _renameSync
        fs.unlinkSync = _unlinkSync
        syncBuiltinESMExports()
        await wsv.stop()
        fs.rmSync(root, { recursive: true, force: true })
    })

    beforeEach(function() {
        ctls.length = 0
        tracked.length = 0
        nReq = 0
        nRename = 0
        nUnlink = 0
    })

    afterEach(function() {
        hookOpenSync = null
        hookCreate = null
        hookRename = null
        hookUnlink = null
    })

    //start, 開始一次下載; 回傳 { fd, fp, errs, done }, done 必 resolve 為 { ok, v }(v 為落點路徑或拒絕值)
    let nCase = 0
    let start = ({ fd, bOld = true, signal } = {}) => {
        nCase += 1
        fd = fd || path.resolve(root, `c${nCase}`)
        let fp = path.resolve(fd, 'a.bin')
        if (bOld) {
            fs.mkdirSync(fd, { recursive: true })
            fs.writeFileSync(fp, old)
        }
        let errs = []
        let wo = new WConverhpClient({ url: `http://127.0.0.1:${port}`, apiName: 'api', getToken: () => 't', retryDownload: 0 })
        wo.on('error', (e) => errs.push(e))
        let done = wo.download('f1', () => {}, { fdDownload: fd, signal })
            .then((v) => ({ ok: true, v }), (v) => ({ ok: false, v }))
        return { fd, fp, errs, done }
    }

    //half, 等第 k 次落檔已把前半寫入磁碟
    let half = async(k = 0) => {
        await waitFor(() => tracked.length > k && tracked[k].ws.bytesWritten >= nHalf, '前半已寫入磁碟')
        return tracked[k]
    }

    //isSame, 夾內恰只有正式檔且內容為 exp
    let checkOnly = (o, exp, msg) => {
        assert.strict.deepEqual(fs.readdirSync(o.fd), ['a.bin'], `${msg}: 夾內不得有暫存檔`)
        assert.strict.deepEqual(fs.readFileSync(o.fp).equals(exp), true, `${msg}: 內容`)
    }

    //fastWaits, 把占用重試之等待(間隔本身見 unit-retryOnBusy)縮為 1ms 並記錄所用之間隔, 供「用盡」之案
    let waits = [50, 100, 200, 400, 800, 1600]
    let fastWaits = async(fun, ws = waits) => {
        let _setTimeout = globalThis.setTimeout
        let ms = []
        globalThis.setTimeout = (f, t, ...args) => {
            if (ws.includes(t)) {
                ms.push(t)
                return _setTimeout(f, 1, ...args)
            }
            return _setTimeout(f, t, ...args)
        }
        try {
            await fun()
        }
        finally {
            globalThis.setTimeout = _setTimeout
        }
        return ms
    }

    it('舊檔存在而重新下載成功: 傳輸途中舊檔逐位不變(寫入同夾之隨機暫存檔), 完成後為新內容, 無暫存檔殘留', async function() {
        let o = start()
        let t = await half()
        assert.strict.deepEqual(path.dirname(t.path), fs.realpathSync(o.fd))
        assert.strict.deepEqual(/^w-conver-hapi-[A-Za-z0-9]{32}\.tmp$/.test(path.basename(t.path)), true, t.path)
        assert.strict.deepEqual(fs.readFileSync(o.fp).equals(old), true, '傳輸途中舊檔不得被截斷')
        ctls[0].finish()
        let r = await o.done
        assert.strict.deepEqual(r, { ok: true, v: path.resolve(fs.realpathSync(o.fd), 'a.bin') })
        checkOnly(o, full, '成功')
        assert.strict.deepEqual([nRename, nUnlink], [1, 0])
    })

    it('舊檔存在而重新下載「中途失敗」: 拒絕, 舊檔逐位不變, 無暫存檔殘留', async function() {
        let o = start()
        await half()
        ctls[0].fail()
        let r = await o.done
        assert.strict.deepEqual(r.ok, false)
        checkOnly(o, old, '中途失敗')
        assert.strict.deepEqual(nRename, 0)
        assert.strict.deepEqual(o.errs.length, 1, JSON.stringify(o.errs))
    })

    it('舊檔存在而重新下載「中止」: 以 reason 拒絕, 拒絕當下暫存檔已刪且舊檔逐位不變, 寫入串流關閉後亦然', async function() {
        let ac = new AbortController()
        let o = start({ signal: ac.signal })
        let t = await half()
        ac.abort()
        assert.strict.deepEqual(fs.existsSync(t.path), false, 'abort() 返回時暫存檔須已刪(同步)')
        let r = await o.done
        assert.strict.deepEqual([r.ok, r.v === ac.signal.reason], [false, true])
        checkOnly(o, old, '中止')
        await waitFor(() => t.ws.closed === true, '寫入串流關閉')
        checkOnly(o, old, '中止且寫入串流已關閉')
        assert.strict.deepEqual([nRename, nUnlink], [0, 1])
    })

    it('舊檔存在而重新下載「改名失敗」(目標始終被占用): 共 7 次嘗試後拒絕, 舊檔逐位不變, 無暫存檔殘留, 不退回就地覆寫', async function() {
        let o = start()
        await half()
        let hold = process.platform === 'win32' ? fs.openSync(o.fp, 'r') : null //Windows 以真持檔, 其他平台(持檔不擋改名)以注入
        if (hold === null) {
            hookRename = () => {
                throw mkErr('EPERM')
            }
        }
        let r = null
        let ms = []
        try {
            ms = await fastWaits(async() => {
                ctls[0].finish()
                r = await o.done
            })
        }
        finally {
            if (hold !== null) {
                fs.closeSync(hold)
            }
        }
        assert.strict.deepEqual(r.ok, false)
        assert.strict.deepEqual(String(r.v).includes('EPERM'), true, String(r.v))
        assert.strict.deepEqual([nRename, ms], [7, waits])
        checkOnly(o, old, '改名失敗')
        assert.strict.deepEqual(o.errs.length, 1, JSON.stringify(o.errs))
    })

    it('改名遇占用而後解除: 重試後成功為新內容(未給 signal 與給 signal 皆同)', async function() {
        for (let signal of [undefined, new AbortController().signal]) {
            nRename = 0
            ctls.length = 0
            tracked.length = 0
            hookRename = (n) => {
                if (n <= 2) {
                    throw mkErr(n === 1 ? 'EPERM' : 'EBUSY')
                }
            }
            let o = start({ signal })
            await half()
            ctls[0].finish()
            let r = await o.done
            assert.strict.deepEqual(r.ok, true, String(r.v))
            assert.strict.deepEqual(nRename, 3)
            checkOnly(o, full, '占用解除後')
        }
    })

    it('改名等待占用解除期間中止: 當下結束等待(不殘留計時器)並以 reason 拒絕, 不再改名, 舊檔逐位不變, 暫存檔已刪', async function() {
        let ac = new AbortController()
        let o = start({ signal: ac.signal })
        await half()
        hookRename = () => {
            throw mkErr('EPERM')
        }

        //held, 占用重試之等待計時器(以間隔辨識); 本案不使其到期: 中止須當下清除, 而非等到期後才發現已中止
        let held = []
        let _setTimeout = globalThis.setTimeout
        let _clearTimeout = globalThis.clearTimeout
        globalThis.setTimeout = (f, t, ...args) => {
            if (!waits.includes(t)) {
                return _setTimeout(f, t, ...args)
            }
            let h = _setTimeout(() => {}, 60000)
            held.push({ h, cleared: false })
            return h
        }
        globalThis.clearTimeout = (h) => {
            for (let v of held) {
                v.cleared = v.cleared || v.h === h
            }
            return _clearTimeout(h)
        }
        let r = null
        try {
            ctls[0].finish()
            await waitFor(() => held.length === 1, '已嘗試改名而等待占用解除')
            ac.abort()
            assert.strict.deepEqual(held.map((v) => v.cleared), [true], '中止當下即清除等待之計時器')
            r = await o.done
        }
        finally {
            globalThis.setTimeout = _setTimeout
            globalThis.clearTimeout = _clearTimeout
            for (let v of held) {
                _clearTimeout(v.h)
            }
        }
        assert.strict.deepEqual([r.ok, r.v === ac.signal.reason], [false, true])
        assert.strict.deepEqual(nRename, 1)
        checkOnly(o, old, '等待中中止')

        //否定觀察: 其後以同一資料夾重新下載成功, 期間不得有前一次之改名或刪除介入
        let n = nRename
        hookRename = null
        let o2 = start({ fd: o.fd })
        await half(1)
        ctls[1].finish()
        assert.strict.deepEqual((await o2.done).ok, true)
        assert.strict.deepEqual([nRename - n, nUnlink], [1, 1])
        checkOnly(o2, full, '重新下載')
    })

    it('落檔完成後才中止: 已完成之檔不變, 且不再有任何改名或刪除', async function() {
        let ac = new AbortController()
        let o = start({ signal: ac.signal })
        await half()
        ctls[0].finish()
        assert.strict.deepEqual((await o.done).ok, true)
        ac.abort() //監聽若仍在, 其處理為同步執行, 返回時即看得到
        checkOnly(o, full, '完成後中止')
        assert.strict.deepEqual([nRename, nUnlink], [1, 0])
    })

    it('首次改名當下已中止(本體收妥與中止同時): 不改名, 舊檔逐位不變', async function() {
        //以寫入串流之 finish 事件為中止時點: 早於 pipeline 之完成回呼, 故改名之前已中止
        let ac = new AbortController()
        hookCreate = (ws) => {
            ws.on('finish', () => ac.abort())
        }
        let o = start({ signal: ac.signal })
        await half()
        ctls[0].finish()
        let r = await o.done
        assert.strict.deepEqual([r.ok, r.v === ac.signal.reason], [false, true])
        assert.strict.deepEqual(nRename, 0, '已中止者不得改名')
        await waitFor(() => tracked[0].ws.closed === true, '寫入串流關閉')
        checkOnly(o, old, '收妥當下中止')
    })

    it('暫存檔已完整寫入並關閉、改名之前中止: 不改名, 以 reason 拒絕, 舊檔逐位不變, 暫存檔已刪', async function() {
        //以寫入串流之 close 事件為中止時點(於 pipeline 註冊其監聽之前註冊, 故先執行): 本體已收妥且無錯誤, 只剩改名
        let ac = new AbortController()
        let st = null
        hookCreate = (ws) => {
            ws.on('close', () => {
                st = { finished: ws.writableFinished, err: ws.errored }
                ac.abort()
            })
        }
        let o = start({ signal: ac.signal })
        await half()
        ctls[0].finish()
        let r = await o.done
        assert.strict.deepEqual(st, { finished: true, err: null }, '中止時本體須已完整寫入')
        assert.strict.deepEqual([r.ok, r.v === ac.signal.reason], [false, true])
        await new Promise((resolve) => setImmediate(resolve)) //拒絕由入口競速先行交出; 落檔之續行(改名)於其後之微任務執行, 至此皆已結束
        assert.strict.deepEqual([nRename, nUnlink], [0, 1], '已中止者不得改名')
        checkOnly(o, old, '改名之前中止')
    })

    it('建立暫存檔後立即中止(同一輪事件迴圈內): 不留孤兒檔', async function() {
        let ac = new AbortController()
        hookCreate = () => {
            queueMicrotask(() => ac.abort())
        }
        let o = start({ signal: ac.signal })
        let r = await o.done
        assert.strict.deepEqual([r.ok, r.v === ac.signal.reason], [false, true])
        await waitFor(() => tracked.length === 1 && tracked[0].ws.closed === true, '寫入串流關閉')
        checkOnly(o, old, '建檔後立即中止')
    })

    it('同名檔同時下載兩次: 各用自己之暫存檔, 皆成功且為完整新內容', async function() {
        let o1 = start()
        await half(0)
        let o2 = start({ fd: o1.fd, bOld: false })
        await half(1)
        assert.strict.deepEqual(tracked[0].path === tracked[1].path, false)
        ctls[1].finish()
        assert.strict.deepEqual((await o2.done).ok, true)
        assert.strict.deepEqual(fs.readFileSync(o1.fp).equals(full), true)
        ctls[0].fail()
        assert.strict.deepEqual((await o1.done).ok, false)
        checkOnly(o1, full, '他次失敗不得刪除已完成之檔')
    })

    it('暫存名已被他方占用(排他建立): 該次拒絕, 他方之檔與舊檔皆不變', async function() {
        let other = Buffer.from('content of others')
        let fpOther = ''
        hookOpenSync = (p) => {
            hookOpenSync = null
            fpOther = p
            fs.writeFileSync(fpOther, other)
        }
        let o = start()
        let r = await o.done
        assert.strict.deepEqual(r.ok, false)
        assert.strict.deepEqual(String(r.v).includes('EEXIST'), true, String(r.v))
        assert.strict.deepEqual(fs.readFileSync(fpOther).equals(other), true)
        assert.strict.deepEqual(fs.readFileSync(o.fp).equals(old), true)
        assert.strict.deepEqual(nUnlink, 0, '非本次建立者不得刪除')
        fs.rmSync(fpOther)
    })

    it('刪除暫存檔時遇占用: 於背景有限重試至刪除, 不影響拒絕值', async function() {
        hookUnlink = (n) => {
            if (n <= 2) {
                throw mkErr('EBUSY')
            }
        }
        let o = start()
        await half()
        ctls[0].fail()
        let r = await o.done
        assert.strict.deepEqual(r.ok, false)
        assert.strict.deepEqual(String(r.v).includes('EBUSY'), false, `拒絕值須為傳輸失敗之原因: ${String(r.v)}`)
        await waitFor(() => fs.readdirSync(o.fd).length === 1, '暫存檔於占用解除後刪除')
        checkOnly(o, old, '刪除重試後')
        assert.strict.deepEqual(nUnlink, 3)
    })

    it('刪除暫存檔時占用久於一般之重試(7 次皆失敗): 於背景續試, 解除後刪除, 不影響拒絕值', async function() {
        hookUnlink = (n) => {
            if (n <= 7) {
                throw mkErr('EBUSY')
            }
        }
        let o = null
        let ms = await fastWaits(async() => {
            o = start()
            await half()
            ctls[0].fail()
            let r = await o.done
            assert.strict.deepEqual(r.ok, false)
            assert.strict.deepEqual(String(r.v).includes('EBUSY'), false, `拒絕值須為傳輸失敗之原因: ${String(r.v)}`)
            await waitFor(() => fs.readdirSync(o.fd).length === 1, '暫存檔於占用解除後刪除')
        }, [...waits, 3200])
        checkOnly(o, old, '背景續試後')
        assert.strict.deepEqual([ms, nUnlink], [[...waits, 3200], 8])
    })

    it('刪除暫存檔始終失敗: 仍以傳輸失敗之原因拒絕, 不成未處理之 rejection', async function() {
        let un = []
        let onUn = (e) => un.push(e)
        process.on('unhandledRejection', onUn)
        try {
            hookUnlink = () => {
                throw mkErr('EROFS')
            }
            let o = start()
            let t = await half()
            ctls[0].fail()
            let r = await o.done
            assert.strict.deepEqual(r.ok, false)
            assert.strict.deepEqual(String(r.v).includes('EROFS'), false, String(r.v))
            await new Promise((resolve) => setImmediate(resolve)) //unhandledRejection 於微任務佇列清空後派發, 早於下一輪之 setImmediate
            assert.strict.deepEqual(un, [])
            assert.strict.deepEqual(fs.readFileSync(o.fp).equals(old), true)
            hookUnlink = null
            fs.rmSync(t.path)
        }
        finally {
            process.off('unhandledRejection', onUn)
        }
    })

    it('正式名為既有資料夾: 於建立暫存檔之前即拒絕, 資料夾與其內容不變', async function() {
        let fd = path.resolve(root, 'dir')
        fs.mkdirSync(path.resolve(fd, 'a.bin'), { recursive: true })
        fs.writeFileSync(path.resolve(fd, 'a.bin', 'keep.txt'), 'keep')
        let o = start({ fd, bOld: false })
        let r = await o.done
        assert.strict.deepEqual(r.ok, false)
        assert.strict.deepEqual(String(r.v).includes('invalid filename from server'), true, String(r.v))
        assert.strict.deepEqual([tracked.length, nRename], [0, 0])
        assert.strict.deepEqual(fs.readdirSync(fd), ['a.bin'])
        assert.strict.deepEqual(fs.readFileSync(path.resolve(fd, 'a.bin', 'keep.txt'), 'utf8'), 'keep')
    })

    it('fdDownload 無效(空字串、只含空白、含 NUL、非字串、未給): 入口以固定訊息拒絕, 恰一則 error 事件, 不送請求、不重試、不建立任何資料夾', async function() {
        let before = fs.readdirSync('.')
        for (let v of ['', '   ', '\t', '\n ', '\u3000', 'a\0b', 123, true, [], {}, null, undefined]) {
            let evs = []
            let wo = new WConverhpClient({ url: `http://127.0.0.1:${port}`, apiName: 'api', getToken: () => 't', retryDownload: 3 })
            wo.on('error', (e) => evs.push(e))
            let r = await wo.download('f1', () => {}, { fdDownload: v }).then(() => 'resolved', (e) => e)
            assert.strict.deepEqual(r, 'invalid fdDownload for download in nodejs', JSON.stringify(v))
            assert.strict.deepEqual(evs.length, 1, `${JSON.stringify(v)}: ${JSON.stringify(evs)}`)
        }
        assert.strict.deepEqual(nReq, 0, '入口拒絕者不得送出請求')
        assert.strict.deepEqual(fs.readdirSync('.'), before, '不得於工作目錄建立以空白命名之資料夾')
    })

})
