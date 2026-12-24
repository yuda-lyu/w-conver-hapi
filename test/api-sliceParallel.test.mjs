import assert from 'assert'
import fs from 'fs'
import http from 'http'
import path from 'path'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import obj2u8arr from 'wsemi/src/obj2u8arr.mjs'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: 同一檔案並行上傳時, 切片之正式名只由「各請求自己之暫存檔收妥 → 改名」產生(帳本 R37)
 *
 * 切片正式名為 <packageId>_<序號>, 而 packageId 即整檔雜湊, 故兩人(或同一人兩個分頁)同時上傳同一檔時共用同一正式名。
 * 修正前各請求直接以寫入模式開正式名: 後到者開檔即截斷前者已完成之片; 後到者中途斷線、超限或寫入失敗時更把該片刪掉 —— 前者明明全部傳完, 合併卻失敗。
 *
 * 契約:
 *   - 請求只寫自己之暫存檔(slc-<packageId>_<序號>-<隨機>.tmp, 排他建立), 收妥(本體已 end 且寫入串流已 finish)才改名為正式名, 改名成功才回成功
 *   - 中斷、超限、寫入失敗、改名失敗: 只刪自己之暫存檔, 正式名(可能為他方已完成之片)不動
 *   - 改名之目標被占用時以計時器等待重試, 等待期間伺服器照常服務; 用盡依寫入失敗處置(恰一則事件、固定訊息不含路徑)
 *   - 等待期間前端斷線: 本體已收完, 照常發布(0 則事件); 用盡者恰一則事件; 請求皆終結而不懸置
 *
 * 觀察面: 伺服器以 import fs from 'fs' 取得同一單例並於呼叫時才取方法, 於此置換 createWriteStream、promises.rename、promises.unlink 即可攔截(mocha --parallel 下每檔獨立進程, 不影響他檔)。
 * 請求之終結以外部 serverHapi 之 response 事件觀察(斷線之請求前端收不到回應)。同步一律以事件或注入點為之, 不以固定毫秒。
 */
describe('api-sliceParallel', function() {
    this.timeout(60000)

    let port = portOf('api-sliceParallel')
    let base = `http://127.0.0.1:${port}`
    let fd = path.resolve('./test/_tmp/api-sliceParallel')
    let sizeSlice = 64 * 1024
    let hs = null
    let wsv = null

    //errs, 伺服器 error 事件; diags, 診斷輸出(funLog); ups, 應用端 upload 事件所見合併檔; nRes, 已終結之 /slc 請求數
    let errs = []
    let diags = []
    let ups = []
    let nRes = 0

    //伺服器建立之寫入串流; 注入點(null 為照常)
    let tracked = []
    let hookOpen = null
    let hookRename = null
    let hookUnlink = null
    let nRename = 0
    let nUnlink = 0

    //msDelay, 伺服器之 delayForSlice: 取本檔他處未用之值, 使其計時器可由毫秒值辨識
    let msDelay = 7

    //diagsOf, 某詞彙之診斷: [錯誤碼, 第幾片, 共幾片, 細節之 packageId, 細節之原錯誤碼]
    let diagsOf = (label) => diags.filter((d) => d.label === label).map((d) => [d.safe.errCode, d.safe.chunkNo, d.safe.chunkTotal, d.detail.packageId, d.detail.err.code])
    let _cws = fs.createWriteStream
    let _rename = fs.promises.rename
    let _unlink = fs.promises.unlink

    //mkErr, 帶錯誤碼與路徑之底層錯誤(路徑供驗「回前端之訊息不含伺服器路徑」)
    let mkErr = (code) => Object.assign(new Error(`${code}: injected, '${fd}'`), { code })

    //waitFor, 等條件成立(每 5ms 判定), 逾時即失敗並印出等待對象; msWait 只是失敗時之上限, 通過者於條件成立當下即續行
    //須大於刪除暫存檔之背景重試合計(25550ms, 見 unit-retryOnBusy): 防毒真的占用該檔者, 於重試期間內仍屬正常
    let msWait = 40000
    let waitFor = async(f, msg) => {
        let t0 = Date.now()
        while (!f()) {
            if (Date.now() - t0 > msWait) {
                assert.fail(`等待逾時: ${msg}`)
            }
            await w.delay(5)
        }
    }

    before(async function() {
        fs.rmSync(fd, { recursive: true, force: true })

        fs.createWriteStream = function(...args) {
            if (hookOpen) {
                let r = hookOpen(...args)
                if (r) {
                    tracked.push({ path: String(args[0]), ws: r })
                    return r
                }
            }
            let ws = _cws.apply(this, args)
            tracked.push({ path: String(args[0]), ws })
            return ws
        }
        fs.promises.rename = async(...args) => {
            nRename += 1
            if (hookRename) {
                await hookRename(nRename, ...args)
            }
            return _rename(...args)
        }
        fs.promises.unlink = async(...args) => {
            nUnlink += 1
            if (hookUnlink) {
                await hookUnlink(nUnlink, ...args)
            }
            return _unlink(...args)
        }

        hs = Hapi.server({ port, host: '127.0.0.1' })
        hs.events.on('response', (req) => {
            if (req.path === '/api/slc') {
                nRes += 1
            }
        })
        wsv = new WConverhpServer({
            serverHapi: hs,
            apiName: 'api',
            pathUploadTemp: fd,
            sizeSlice,
            delayForSlice: msDelay,
            funLog: (label, safe, detail) => {
                diags.push({ label, safe, detail })
            },
        })
        wsv.on('execute', (func, input, pm) => pm.resolve({ func }))
        wsv.on('upload', (input, pm) => {
            ups.push({ from: input.from, u8a: fs.readFileSync(input.path) })
            pm.resolve({ size: fs.statSync(input.path).size })
        })
        wsv.on('error', (e) => errs.push(String(e)))
        await wsv.ready
        await hs.start()
    })

    after(async function() {
        fs.createWriteStream = _cws
        fs.promises.rename = _rename
        fs.promises.unlink = _unlink
        await hs.stop({ timeout: 1000 })
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        errs.length = 0
        diags.length = 0
        ups.length = 0
        tracked.length = 0
        nRes = 0
        nRename = 0
        nUnlink = 0
    })

    afterEach(async function() {
        hookOpen = null
        hookRename = null
        hookUnlink = null

        //各案互不影響: 前一案失敗而留下之在途請求與暫存片不得使後續各案連帶失敗
        for (let s of opened) {
            s.destroy()
        }
        opened.length = 0
        await waitFor(() => tracked.every((t) => t.ws.closed === true), '寫入串流皆已關閉')
        for (let v of temps()) {
            fs.rmSync(path.resolve(fd, v), { force: true })
        }
    })

    //opened, 本案已開始之請求
    let opened = []

    //openSlice, 開始一個 /slc 請求而不送本體; declared 為 undefined 者不帶 Content-Length(chunked)
    //回傳 { req, done }; done 之結果為 { aborted } 或 { status, returnType, out }
    let openSlice = ({ packageId, chunkIndex, chunkTotal, declared }) => {
        let headers = {
            'Authorization': 'Bearer t',
            'Content-Type': 'application/octet-stream',
            'chunk-index': String(chunkIndex),
            'chunk-total': String(chunkTotal),
            'package-id': packageId,
            'Connection': 'close',
        }
        if (declared !== undefined) {
            headers['Content-Length'] = String(declared)
        }
        let req = http.request(`${base}/api/slc`, { method: 'POST', headers, agent: false })
        opened.push(req)
        let done = new Promise((resolve) => {
            req.on('response', (res) => {
                let bs = []
                res.on('data', (d) => bs.push(d))
                res.on('end', () => {
                    let buf = Buffer.concat(bs)
                    let returnType = res.headers['return-type']
                    resolve({ aborted: false, status: res.statusCode, returnType, out: returnType ? u8arr2obj(new Uint8Array(buf)) : JSON.parse(buf.toString('utf8')) })
                })
                res.on('error', () => resolve({ aborted: true }))
            })
            req.on('error', () => resolve({ aborted: true }))
            req.on('close', () => resolve({ aborted: true })) //已收到回應者其 end 先於此
        })
        return { req, done }
    }

    //sendSlice, 送完整切片並回傳結果
    let sendSlice = ({ packageId, chunkIndex, chunkTotal, body }) => {
        let s = openSlice({ packageId, chunkIndex, chunkTotal, declared: body.length })
        s.req.end(body)
        return s.done
    }

    //halfSlice, 送出切片之前半並確認伺服器已寫入磁碟(同步點: 該請求之寫入串流已收到位元組), 回傳後續控制; 須於沒有其他切片請求開始之時呼叫
    let halfSlice = async({ packageId, chunkIndex, chunkTotal, body }) => {
        let k = tracked.length
        let s = openSlice({ packageId, chunkIndex, chunkTotal, declared: body.length })
        let n = Math.floor(body.length / 2)
        s.req.write(body.subarray(0, n))
        await waitFor(() => tracked.length > k && tracked[k].ws.bytesWritten >= n, '伺服器寫入切片之前半')
        return { ...s, track: tracked[k], finish: () => s.req.end(body.subarray(n)) }
    }

    //postJson, /ulctr 之控制請求
    let postJson = async(o) => {
        let r = await fetch(`${base}/api/ulctr`, { method: 'POST', headers: { 'Authorization': 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(o) })
        return u8arr2obj(new Uint8Array(await r.arrayBuffer()))
    }

    //execMain, 一般請求(/main): 供驗伺服器於等待期間照常服務
    let execMain = async() => {
        let r = await fetch(`${base}/api/main`, { method: 'POST', headers: { 'Authorization': 'Bearer t', 'Content-Type': 'application/octet-stream' }, body: Buffer.from(obj2u8arr({ func: 'ping', input: {} })) })
        return u8arr2obj(new Uint8Array(await r.arrayBuffer())).success.output
    }

    //merge, 推送合併並查詢至終結, 回傳終結之封包
    let merge = async(fileHash, chunkTotal) => {
        let rp = await postJson({ mode: 'merge-slices-push', fileHash, chunkTotal })
        let queueId = rp.success.queueId
        let rg = null
        let t0 = Date.now()
        while (Date.now() - t0 < msWait) {
            rg = await postJson({ mode: 'merge-slices-get', fileHash, filename: 'a.bin', queueId })
            if (rg.error || rg.success.state !== 'merging') {
                return rg
            }
            await w.delay(10)
        }
        return rg
    }

    //mkFile, 造一個 nSlice 片之檔案, 各片內容相異; 回傳其整檔雜湊(即 packageId)
    let mkFile = async(seed, nSlice = 2, lenLast = 5000) => {
        let full = Buffer.alloc(sizeSlice * (nSlice - 1) + lenLast)
        for (let i = 0; i < full.length; i++) {
            full[i] = (i * 7 + (i >> 16) * 31 + seed * 13) % 256
        }
        let slices = []
        for (let i = 0; i < nSlice; i++) {
            slices.push(full.subarray(i * sizeSlice, (i + 1) * sizeSlice))
        }
        return { full, slices, chunkTotal: nSlice, packageId: await w.getFileXxHash(new Blob([full])) }
    }

    //fpOf, 切片正式名之路徑; temps, 夾內殘留之切片暫存檔
    let fpOf = (packageId, i) => path.resolve(fd, `${packageId}_${i}`)
    let temps = () => fs.readdirSync(fd).filter((v) => v.endsWith('.tmp'))

    it('他方已完成之片: 後到者重送同片中途斷線, 已完成之片須仍在且內容不變, 其後合併成功且交出之內容與原檔逐位相同', async function() {
        let f = await mkFile(1)
        for (let i = 0; i < f.chunkTotal; i++) {
            let r = await sendSlice({ packageId: f.packageId, chunkIndex: i, chunkTotal: f.chunkTotal, body: f.slices[i] })
            assert.strict.deepEqual(r.returnType, 'success', JSON.stringify(r))
        }

        //後到者: 同一片送到一半即斷線
        nRes = 0
        let b = await halfSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
        assert.strict.deepEqual(fs.readFileSync(fpOf(f.packageId, 0)).equals(f.slices[0]), true, '後到者上傳途中, 已完成之片不得被截斷或改寫')
        b.req.destroy()
        await waitFor(() => nRes === 1 && b.track.ws.closed === true && temps().length === 0, '後到者之請求終結且其暫存檔已刪')

        assert.strict.deepEqual(fs.existsSync(fpOf(f.packageId, 0)), true, '已完成之片不得因他方中斷而被刪')
        assert.strict.deepEqual(fs.readFileSync(fpOf(f.packageId, 0)).equals(f.slices[0]), true)
        assert.strict.deepEqual(errs.length, 1, `斷線恰一則事件: ${JSON.stringify(errs)}`)

        let rg = await merge(f.packageId, f.chunkTotal)
        assert.strict.deepEqual(rg.success && rg.success.state, 'success', JSON.stringify(rg))
        assert.strict.deepEqual(ups.length, 1)
        assert.strict.deepEqual(ups[0].u8a.equals(f.full), true, '合併檔須與原檔逐位相同')
    })

    it('交錯上傳: 甲全部傳完、乙同片寫到一半時甲推送合併, 甲須成功; 乙其後續傳並推送亦須成功; 兩次交出之內容皆與原檔逐位相同', async function() {
        let f = await mkFile(2)
        for (let i = 0; i < f.chunkTotal; i++) {
            await sendSlice({ packageId: f.packageId, chunkIndex: i, chunkTotal: f.chunkTotal, body: f.slices[i] })
        }
        let b = await halfSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })

        let ra = await merge(f.packageId, f.chunkTotal)
        assert.strict.deepEqual(ra.success && ra.success.state, 'success', `甲之合併: ${JSON.stringify(ra)}`)

        b.finish()
        let rs = await b.done
        assert.strict.deepEqual(rs.returnType, 'success', JSON.stringify(rs))
        rs = await sendSlice({ packageId: f.packageId, chunkIndex: 1, chunkTotal: f.chunkTotal, body: f.slices[1] })
        assert.strict.deepEqual(rs.returnType, 'success', JSON.stringify(rs))
        let rb = await merge(f.packageId, f.chunkTotal)
        assert.strict.deepEqual(rb.success && rb.success.state, 'success', `乙之合併: ${JSON.stringify(rb)}`)

        assert.strict.deepEqual(ups.length, 2)
        assert.strict.deepEqual(ups.map((u) => u.u8a.equals(f.full)), [true, true])
        assert.strict.deepEqual(errs, [])
        assert.strict.deepEqual(temps(), [])
    })

    it('兩個前端同時上傳同一檔: 皆成功, 應用端兩次所見之合併檔皆與原檔逐位相同, 無暫存片殘留', async function() {
        let f = await mkFile(3, 6)
        let mk = () => {
            let wo = new WConverhpClient({ url: base, apiName: 'api', sizeSlice, getToken: () => 't', retryUpload: 0, retryMain: 0 })
            wo.on('error', () => {})
            return wo
        }
        let up = (wo) => wo.upload('same.bin', new Uint8Array(f.full), () => {})
        let rs = await Promise.allSettled([up(mk()), up(mk())])
        assert.strict.deepEqual(rs.map((r) => r.status), ['fulfilled', 'fulfilled'], JSON.stringify(rs))
        assert.strict.deepEqual(ups.length >= 2, true, `應用端須兩次皆收到: ${ups.length}`)
        assert.strict.deepEqual(ups.every((u) => u.u8a.equals(f.full)), true)
        assert.strict.deepEqual(errs, [])
        assert.strict.deepEqual(temps(), [])
    })

    it('暫存名: 各請求互異、依固定格式、位於暫存夾內, 不以 <packageId>_ 起首; 上傳途中之暫存檔不被 check-slices-hash 當成已收妥之切片', async function() {
        let f = await mkFile(4)
        let a = await halfSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
        let b = await halfSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
        let ps = [a.track.path, b.track.path]
        assert.strict.deepEqual(ps[0] === ps[1], false, '同一片之兩個請求須各用一個暫存檔')
        for (let p of ps) {
            let name = path.basename(p)
            assert.strict.deepEqual(path.dirname(p), fd)
            assert.strict.deepEqual(new RegExp(`^slc-${f.packageId}_0-[A-Za-z0-9]{32}\\.tmp$`).test(name), true, name)
            assert.strict.deepEqual(fs.existsSync(p), true, '暫存檔須確實位於磁碟')
        }
        assert.strict.deepEqual(fs.existsSync(fpOf(f.packageId, 0)), false, '收妥之前不得有正式名')

        //兩個暫存檔皆已寫滿一片而改名未完成時查詢: 大小已等於 sizeSlice, 只有名稱能使其不被當成切片
        let gate = w.genPm()
        hookRename = () => gate
        a.finish()
        b.finish()
        await waitFor(() => nRename === 2, '兩個請求皆已收妥而待改名')
        assert.strict.deepEqual(ps.map((p) => fs.statSync(p).size), [sizeSlice, sizeSlice])
        let rc = await postJson({ mode: 'check-total-hash', fileHash: f.packageId, filename: 'a.bin', fileSize: f.full.length })
        assert.strict.deepEqual(rc.success && rc.success.slks, [], `暫存檔不得列為已上傳之切片: ${JSON.stringify(rc)}`)

        gate.resolve()
        let rs = await Promise.all([a.done, b.done])
        assert.strict.deepEqual(rs.map((r) => r.returnType), ['success', 'success'], JSON.stringify(rs))
        assert.strict.deepEqual(fs.readFileSync(fpOf(f.packageId, 0)).equals(f.slices[0]), true)
        assert.strict.deepEqual(temps(), [])
    })

    it('改名成功才回成功: 改名尚未完成之期間前端不得收到回應, 伺服器照常服務其他請求; 改名後依 delayForSlice 延遲一次才回應', async function() {
        let f = await mkFile(5)
        let gate = w.genPm()
        hookRename = async() => {
            await gate
        }
        let bRes = false

        //nDelay, 以 delayForSlice 之毫秒值起之計時器數
        let nDelay = 0
        let _setTimeout = globalThis.setTimeout
        globalThis.setTimeout = (fun, ms, ...args) => {
            nDelay += ms === msDelay ? 1 : 0
            return _setTimeout(fun, ms, ...args)
        }
        try {
            let pm = sendSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] }).then((r) => {
                bRes = true
                return r
            })
            await waitFor(() => nRename === 1, '已收妥而改名中')
            for (let i = 0; i < 3; i++) {
                assert.strict.deepEqual(await execMain(), { func: 'ping' })
            }
            assert.strict.deepEqual([bRes, nDelay], [false, 0], '改名完成前不得回成功')
            assert.strict.deepEqual(fs.existsSync(fpOf(f.packageId, 0)), false)
            gate.resolve()
            let r = await pm
            assert.strict.deepEqual(r, { aborted: false, status: 200, returnType: 'success', out: { success: `chunk[1/2] of packageId[${f.packageId}] done` } })
            assert.strict.deepEqual(nDelay, 1, '回應前依 delayForSlice 延遲一次')
        }
        finally {
            globalThis.setTimeout = _setTimeout
        }
        assert.strict.deepEqual(fs.readFileSync(fpOf(f.packageId, 0)).equals(f.slices[0]), true)
    })

    it('改名之目標被占用: 等待期間伺服器照常服務; 解除後該片成功且為新內容, 不發事件', async function() {
        let f = await mkFile(6)
        let fp = fpOf(f.packageId, 0)
        fs.writeFileSync(fp, Buffer.alloc(100, 1))
        let bHold = true
        hookRename = async() => {
            if (bHold) {
                throw mkErr('EPERM')
            }
        }
        let pm = sendSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
        await waitFor(() => nRename >= 1, '已嘗試改名而等待占用解除')
        assert.strict.deepEqual(await execMain(), { func: 'ping' }, '等待占用解除期間須仍可服務')
        bHold = false
        let r = await pm
        assert.strict.deepEqual(r.returnType, 'success', JSON.stringify(r))
        assert.strict.deepEqual(nRename >= 2, true, String(nRename))
        assert.strict.deepEqual(fs.readFileSync(fp).equals(f.slices[0]), true)
        assert.strict.deepEqual([errs, temps()], [[], []])
    })

    describe('正式片之狀態 × 該次請求之結局(3 × 5)', function() {

        //bFast, 只用於改名用盡之格: 把占用重試之等待(50~1600ms, 間隔本身見 unit-retryOnBusy)縮為 1ms, 並記錄所用之間隔; 等待仍走計時器
        let waits = [50, 100, 200, 400, 800, 1600]
        let msUsed = []
        let _setTimeout = globalThis.setTimeout
        let fastOn = () => {
            msUsed = []
            globalThis.setTimeout = (f, ms, ...args) => {
                if (waits.includes(ms)) {
                    msUsed.push(ms)
                    return _setTimeout(f, 1, ...args)
                }
                return _setTimeout(f, ms, ...args)
            }
        }
        let fastOff = () => {
            globalThis.setTimeout = _setTimeout
        }

        //old, 他方已完成之片(長度與內容皆異於本次, 被截斷、改寫、刪除皆看得出)
        let old = Buffer.alloc(4321, 9)
        let states = ['正式片不存在', '正式片已存在', '正式片正被讀取']
        let results = ['成功', '請求中斷', '超限', '寫入失敗', '改名失敗']

        let k = 10
        for (let state of states) {
            for (let result of results) {
                k += 1
                let seed = k
                it(`${state} × ${result}`, async function() {
                    let f = await mkFile(seed)
                    let { packageId, chunkTotal } = f
                    let body = f.slices[0]
                    let fp = fpOf(packageId, 0)
                    let hold = null
                    let release = () => {
                        if (hold !== null) {
                            fs.closeSync(hold)
                            hold = null
                        }
                    }
                    if (state !== '正式片不存在') {
                        fs.writeFileSync(fp, old)
                    }
                    if (state === '正式片正被讀取') {
                        hold = fs.openSync(fp, 'r')
                    }
                    let r = null
                    try {

                        if (result === '成功') {
                            //正被讀取者: 首次改名後才釋放(Windows 上首次必得 EPERM; 其他平台首次即成功)
                            let codes = []
                            let _r = fs.promises.rename
                            if (hold !== null) {
                                fs.promises.rename = async(...args) => {
                                    try {
                                        return await _r(...args)
                                    }
                                    catch (err) {
                                        codes.push(err.code)
                                        throw err
                                    }
                                    finally {
                                        release()
                                    }
                                }
                            }
                            try {
                                r = await sendSlice({ packageId, chunkIndex: 0, chunkTotal, body })
                            }
                            finally {
                                fs.promises.rename = _r
                            }
                            if (state === '正式片正被讀取' && process.platform === 'win32') {
                                assert.strict.deepEqual([codes, nRename], [['EPERM'], 2], '被占用時須重試')
                            }
                        }
                        if (result === '請求中斷') {
                            let s = await halfSlice({ packageId, chunkIndex: 0, chunkTotal, body })
                            s.req.destroy()
                            r = await s.done
                        }
                        if (result === '超限') {
                            //不帶 Content-Length 之 chunked 本體(帶者由 hapi 於寫入前即拒絕)
                            let s = openSlice({ packageId, chunkIndex: 0, chunkTotal })
                            s.req.write(body)
                            s.req.end(Buffer.alloc(100, 1))
                            r = await s.done
                        }
                        if (result === '寫入失敗') {
                            hookOpen = (...args) => {
                                let ws = _cws(...args)
                                ws._write = (c, enc, cb) => cb(mkErr('ENOSPC'))
                                ws._writev = null
                                return ws
                            }
                            r = await sendSlice({ packageId, chunkIndex: 0, chunkTotal, body })
                        }
                        if (result === '改名失敗') {
                            //正被讀取者於 Windows 以真持檔全程占用, 其餘以注入
                            if (!(state === '正式片正被讀取' && process.platform === 'win32')) {
                                hookRename = async() => {
                                    throw mkErr('EPERM')
                                }
                            }
                            fastOn()
                            try {
                                r = await sendSlice({ packageId, chunkIndex: 0, chunkTotal, body })
                            }
                            finally {
                                fastOff()
                            }
                            assert.strict.deepEqual([nRename, msUsed], [7, waits], '共 7 次嘗試, 以計時器等待')
                        }

                        //同步點: 請求已終結、寫入串流已關閉、本次之暫存檔已不在
                        await waitFor(() => nRes === 1 && tracked.every((t) => t.ws.closed === true) && temps().length === 0, `請求終結且無暫存片殘留(${nRes}, ${temps()})`)
                    }
                    finally {
                        release()
                    }

                    //正式片: 成功者為本次之內容; 其餘不存在者仍不存在、已存在(含正被讀取)者逐位不變
                    if (result === '成功') {
                        assert.strict.deepEqual(fs.readFileSync(fp).equals(body), true, '正式片須為本次之完整內容')
                    }
                    else if (state === '正式片不存在') {
                        assert.strict.deepEqual(fs.existsSync(fp), false, '失敗者不得產生正式片')
                    }
                    else {
                        assert.strict.deepEqual(fs.existsSync(fp) && fs.readFileSync(fp).equals(old), true, '他方已完成之片須逐位不變')
                    }

                    //前端所得與事件數; 回前端之訊息為固定字面(不含第幾片、識別、伺服器路徑與底層原因), 事件則帶之
                    let msgWrite = `write chunk[1/2] of packageId[${packageId}] error`
                    let exp = {
                        '成功': { res: { aborted: false, status: 200, returnType: 'success', out: { success: `chunk[1/2] of packageId[${packageId}] done` } }, ev: [] },
                        '請求中斷': { res: { aborted: true }, ev: [`receive chunk[1/2] of packageId[${packageId}] error: `] },
                        '超限': { res: { aborted: false, status: 413, returnType: undefined, out: { statusCode: 413, error: 'Request Entity Too Large', message: `Payload content length greater than maximum allowed: ${sizeSlice}` } }, ev: [] },
                        '寫入失敗': { res: { aborted: false, status: 200, returnType: 'error', out: { error: 'write chunk error' } }, ev: [`${msgWrite}: ENOSPC`] },
                        '改名失敗': { res: { aborted: false, status: 200, returnType: 'error', out: { error: 'write chunk error' } }, ev: [`${msgWrite}: EPERM`] },
                    }[result]
                    assert.strict.deepEqual(r, exp.res)
                    assert.strict.deepEqual(errs.length, exp.ev.length, JSON.stringify(errs))
                    for (let i = 0; i < exp.ev.length; i++) {
                        assert.strict.deepEqual(errs[i].startsWith(exp.ev[i]), true, errs[i])
                    }

                    //診斷: 未能落地者恰一則, 摘要為錯誤碼與片號, 細節指明是哪一個檔與原因
                    let code = { '寫入失敗': 'ENOSPC', '改名失敗': 'EPERM' }[result]
                    assert.strict.deepEqual(diagsOf('apiUploadSlice streamWrite err'), code ? [[code, 1, 2, packageId, code]] : [])
                })
            }
        }
    })

    describe('改名等待占用解除期間前端斷線', function() {

        //hangUp, 首次改名時中斷前端並等伺服器端確認連線已關閉, 其後之嘗試交由 rest
        let hangUp = async(f, rest) => {
            let closed = w.genPm()
            let onConn = (sock) => {
                sock.on('close', () => closed.resolve())
            }
            hs.listener.on('connection', onConn)
            try {
                let s = openSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, declared: f.slices[0].length })
                hookRename = async(n) => {
                    if (n === 1) {
                        s.req.destroy()
                        await closed
                        throw mkErr('EPERM')
                    }
                    await rest(n)
                }
                s.req.end(f.slices[0])
                assert.strict.deepEqual((await s.done).aborted, true)
                await waitFor(() => nRes === 1, '請求終結(不得懸置)')
            }
            finally {
                hs.listener.off('connection', onConn)
            }
        }

        it('占用解除: 本體已收完, 照常發布為正式片供續傳, 請求終結且不發事件', async function() {
            let f = await mkFile(40)
            await hangUp(f, async() => {})
            assert.strict.deepEqual(fs.readFileSync(fpOf(f.packageId, 0)).equals(f.slices[0]), true)
            assert.strict.deepEqual([nRename, errs, temps()], [2, [], []])
        })

        it('重試用盡: 請求終結, 恰一則事件, 暫存檔已刪, 無正式片', async function() {
            let f = await mkFile(41)
            await hangUp(f, async() => {
                throw mkErr('EBUSY')
            })
            await waitFor(() => temps().length === 0, '暫存檔已刪')
            assert.strict.deepEqual(nRename, 7)
            assert.strict.deepEqual(errs.length, 1, JSON.stringify(errs))
            assert.strict.deepEqual(errs[0].startsWith(`write chunk[1/2] of packageId[${f.packageId}] error: EBUSY`), true, errs[0])
            assert.strict.deepEqual(fs.existsSync(fpOf(f.packageId, 0)), false)
        })
    })

    it('正式名為既有資料夾(改名永遠不會成功): 只嘗試 1 次即失敗, 資料夾保留, 暫存檔已刪', async function() {
        let f = await mkFile(50)
        fs.mkdirSync(fpOf(f.packageId, 0))
        let r = await sendSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
        assert.strict.deepEqual(r.out, { error: 'write chunk error' })
        await waitFor(() => temps().length === 0, '暫存檔已刪')
        assert.strict.deepEqual(nRename, 1)
        assert.strict.deepEqual(errs.length, 1, JSON.stringify(errs))
        assert.strict.deepEqual(fs.statSync(fpOf(f.packageId, 0)).isDirectory(), true)
        fs.rmdirSync(fpOf(f.packageId, 0))
    })

    it('暫存名已被他方占用(排他建立): 該次失敗, 他方之檔不得被截斷、改名或刪除', async function() {
        let f = await mkFile(51)
        let other = Buffer.from('content of others')
        let fpOther = ''
        hookOpen = (p) => {
            fpOther = String(p)
            fs.writeFileSync(fpOther, other)
            return null
        }
        let r = await sendSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
        assert.strict.deepEqual(r.out, { error: 'write chunk error' })
        await waitFor(() => tracked.length === 1 && tracked[0].ws.closed === true, '寫入串流關閉')
        assert.strict.deepEqual(await execMain(), { func: 'ping' }) //close 事件之後續處理已執行完畢
        assert.strict.deepEqual([nUnlink, nRename], [0, 0], '非本請求建立者不得刪除或改名')
        assert.strict.deepEqual(fs.readFileSync(fpOther).equals(other), true)
        assert.strict.deepEqual(errs.length, 1, JSON.stringify(errs))
        assert.strict.deepEqual(errs[0].includes('EEXIST'), true, errs[0])
        fs.rmSync(fpOther)
    })

    it('刪除自己之暫存檔時遇占用: 有限重試, 解除後刪除且不輸出診斷', async function() {
        let f = await mkFile(52)
        hookUnlink = async(n) => {
            if (n <= 2) {
                throw mkErr('EBUSY')
            }
        }
        let b = await halfSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
        b.req.destroy()
        await waitFor(() => nRes === 1 && temps().length === 0, '暫存檔於占用解除後刪除')
        assert.strict.deepEqual(nUnlink, 3)
        assert.strict.deepEqual(diags.filter((d) => d.label === 'apiUploadSlice remove temp err'), [])
        assert.strict.deepEqual(errs.length, 1, JSON.stringify(errs))
    })

    it('刪除自己之暫存檔時占用久於一般之重試(7 次皆失敗): 於背景續試, 解除後刪除且不輸出診斷', async function() {
        let f = await mkFile(54)
        hookUnlink = async(n) => {
            if (n <= 7) {
                throw mkErr('EBUSY')
            }
        }
        let _setTimeout = globalThis.setTimeout
        globalThis.setTimeout = (f, t, ...args) => _setTimeout(f, [50, 100, 200, 400, 800, 1600, 3200].includes(t) ? 1 : t, ...args) //間隔本身見 unit-retryOnBusy
        try {
            let b = await halfSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: f.chunkTotal, body: f.slices[0] })
            b.req.destroy()
            await waitFor(() => nRes === 1 && (temps().length === 0 || diags.some((d) => d.label === 'apiUploadSlice remove temp err')), '暫存檔於占用解除後刪除')
        }
        finally {
            globalThis.setTimeout = _setTimeout
        }
        assert.strict.deepEqual(diags.filter((d) => d.label === 'apiUploadSlice remove temp err'), [])
        assert.strict.deepEqual([temps(), nUnlink], [[], 8])
        assert.strict.deepEqual(errs.length, 1, JSON.stringify(errs))
    })

    it('刪除自己之暫存檔始終失敗: 只記錄一則診斷(固定詞彙、錯誤碼、片號), 不另發事件, 伺服器照常服務', async function() {
        let f = await mkFile(53)
        hookUnlink = async() => {
            throw mkErr('EROFS')
        }
        let b = await halfSlice({ packageId: f.packageId, chunkIndex: 1, chunkTotal: 3, body: f.slices[0] })
        b.req.destroy()
        await waitFor(() => nRes === 1 && diags.some((d) => d.label === 'apiUploadSlice remove temp err'), '刪除失敗之診斷')
        assert.strict.deepEqual(diagsOf('apiUploadSlice remove temp err'), [['EROFS', 2, 3, f.packageId, 'EROFS']])
        assert.strict.deepEqual(nUnlink, 1, '非占用類錯誤不重試')
        assert.strict.deepEqual(errs.length, 1, JSON.stringify(errs))
        assert.strict.deepEqual(await execMain(), { func: 'ping' })
        fs.rmSync(b.track.path)
    })

    it('切片大小不同之兩方(前端於 check-total-hash 即以 sizeSlice mismatch 終止; 此處以原始請求繞過): 以最後改名者為準, 合併核對雜湊而失敗, 不交出錯誤內容', async function() {
        let f = await mkFile(60)
        let wo = new WConverhpClient({ url: base, apiName: 'api', sizeSlice: sizeSlice / 2, getToken: () => 't', retryUpload: 0, retryMain: 0 })
        wo.on('error', () => {})
        let e = await wo.upload('x.bin', new Uint8Array(f.full), () => {}).then(() => 'resolved', (err) => err)
        assert.strict.deepEqual(String(e).includes('sizeSlice mismatch'), true, String(e))

        for (let i = 0; i < f.chunkTotal; i++) {
            await sendSlice({ packageId: f.packageId, chunkIndex: i, chunkTotal: f.chunkTotal, body: f.slices[i] })
        }
        let half = f.full.subarray(0, sizeSlice / 2)
        let r = await sendSlice({ packageId: f.packageId, chunkIndex: 0, chunkTotal: 3, body: half })
        assert.strict.deepEqual(r.returnType, 'success')
        assert.strict.deepEqual(fs.readFileSync(fpOf(f.packageId, 0)).equals(half), true)
        let rg = await merge(f.packageId, f.chunkTotal)
        assert.strict.deepEqual([rg.success.state, rg.success.msg], ['error', 'merge slices failed'], JSON.stringify(rg))
        assert.strict.deepEqual(ups, [], '應用端不得收到錯誤內容')
    })

})
