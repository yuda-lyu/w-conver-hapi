import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: 上傳暫存夾內之合併檔與狀態標記檔讀不到(權限、占用、開檔數過多)時, 伺服器之回應與前端之行為(帳本 R39、R5、R17)
 *
 * 契約:
 *   - merge-slices-push 與 merge-slices-get: 回錯誤封包 `<mode> failed`(固定文字, 不含路徑, 不標示不可重試), 伺服器恰一則 error 事件而以固定訊息結尾, 檔案不變、應用端 0 次;
 *     系統錯誤碼不入事件與封包, 只見於診斷輸出之安全摘要(errCode)
 *   - 合併完成後於改名前讀不到 1 次者, 伺服器自行重試, 前端首次 upload() 即成功; 檔名過長者為不存在, 查詢得終結之回答
 *   - 合併完成後 .done 寫不進去者同樣自行重試; 用盡亦不終結, 前端重送查詢而由驗證補寫, 不須重傳
 *   - 上列重試期間合併檔被他方改動者: 該次 upload() 以 merge slices failed 拒絕, 應用端 0 次; 再次 upload() 即得正確結果(帳本 R18)
 *   - 應用端於 upload 事件之拒絕值照舊原樣交回前端、0 則事件, 含與套件自身之失敗同形者與併發共用同一次呼叫者
 *   - 前端依重試原則重送, 恢復可讀後 upload() 以正確結果 resolve, 應用端只被呼叫 1 次
 *   - 建構期之暫存夾、/slc 之目標讀不到時, 既有之檔案與資料夾不變
 *
 * 封包 4 案、前端 8 案於 2.1.87 之 src 皆紅(末案紅在原因: 該版不重試而以寫入失敗終結); 檔名過長、應用端之拒絕值、併發共用、建構期、/slc 之 5 案改動前即綠, 為防回歸(檔名過長者守住例外, 應用端二者守住本項新增之拒絕值辨識, 後二者為刻意不改之站點)。
 *
 * 觀察面: wsemi 與本套件皆以 import fs from 'fs' 取得同一單例並於呼叫時才取方法, 於此置換 fs.lstatSync、fs.readFileSync、fs.writeFileSync 即可攔截(mocha --parallel 下每檔獨立進程, 不影響他檔)。
 */
describe('api-mergeUnreadable', function() {
    this.timeout(60000)

    let port = portOf('api-mergeUnreadable')
    let base = `http://127.0.0.1:${port}`
    let fd = path.resolve('./test/_tmp/api-mergeUnreadable')
    let sizeSlice = 64 * 1024
    let msg = 'can not read the state of the upload files'
    let hs = null
    let wsv = null

    //errs, 伺服器 error 事件; ups, 應用端 upload 事件之輸入; onUpload, 應用端之回覆
    let errs = []
    let ups = []
    let onUpload = null

    //logs, 伺服器診斷輸出之 [固定詞彙, 安全摘要](funLog)
    let logs = []

    //inj, 注入點: (fs 函數名, 路徑)=>錯誤碼, 空字串為照常; hits, 已擲出者
    let inj = null
    let hits = []
    let _lstatSync = fs.lstatSync
    let _readFileSync = fs.readFileSync
    let _writeFileSync = fs.writeFileSync

    //bDrop, 下一則 merge-slices-get 之回應於送出前斷線(應用端已處理而前端收不到)
    let bDrop = false
    let nDrop = 0

    //waitFor, 等條件成立, 逾時即返回, 是否成立由其後之斷言判定
    let waitFor = async(f) => {
        let t0 = Date.now()
        while (!f() && Date.now() - t0 < 10000) {
            await w.delay(10)
        }
    }

    let start = (hapi, pathUploadTemp) => {
        let r = new WConverhpServer({ serverHapi: hapi, apiName: 'api', pathUploadTemp, sizeSlice, delayForSlice: 1, verifyConn: () => true, funLog: (label, safe) => logs.push([label, safe]) })
        r.on('error', (e) => errs.push(e))
        r.on('handler', () => {})
        r.on('upload', (input, pm) => {
            ups.push(input)
            onUpload(pm, input)
        })
        return r
    }

    before(async function() {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        let wrap = (name, org) => function(p, ...args) {
            let code = inj === null ? '' : inj(name, path.resolve(String(p)))
            if (code !== '') {
                hits.push(path.basename(String(p)))
                throw Object.assign(new Error(`${code}: injected, ${name} '${p}'`), { code, syscall: name, path: p })
            }
            return org.call(this, p, ...args)
        }
        fs.lstatSync = wrap('lstatSync', _lstatSync)
        fs.readFileSync = wrap('readFileSync', _readFileSync)
        fs.writeFileSync = wrap('writeFileSync', _writeFileSync)

        hs = Hapi.server({ port, host: '127.0.0.1' })
        wsv = start(hs, fd)
        hs.ext('onPreResponse', (req, res) => {
            if (bDrop && req.path === '/api/ulctr' && ups.length > 0) {
                bDrop = false
                nDrop += 1
                req.raw.res.destroy()
                return res.abandon
            }
            return res.continue
        })
        await wsv.ready
        await hs.start()
    })

    after(async function() {
        fs.lstatSync = _lstatSync
        fs.readFileSync = _readFileSync
        fs.writeFileSync = _writeFileSync
        await hs.stop({ timeout: 1000 })
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        inj = null
        hits = []
        errs = []
        ups = []
        logs = []
        bDrop = false
        nDrop = 0
        onUpload = (pm) => pm.resolve('handled')
    })

    afterEach(function() {
        inj = null
        bDrop = false
    })

    //once, 對該路徑該函數之第 nth 次呼叫擲出 code, 其餘照常; 檔案不在者不計(合併完成前之取狀態)
    let once = (name, isTarget, code, nth = 1) => {
        let k = 0
        return (n, fp) => {
            if (k >= nth || n !== name || !isTarget(fp) || !fs.existsSync(fp)) {
                return ''
            }
            k += 1
            return k === nth ? code : ''
        }
    }

    //mkBuf, mkTask, 各次內容相異; mkTask 直接於暫存夾造出指定之各檔
    let nBuf = 0
    let mkBuf = (n = 5000) => {
        nBuf += 1
        return Buffer.from(Array.from({ length: n }, (_, i) => (i * 11 + nBuf) % 256))
    }
    let mkTask = async(files) => {
        let full = mkBuf()
        let h = await w.getFileXxHash(new Blob([full]))
        let fp = path.resolve(fd, h)
        for (let k of files) {
            fs.writeFileSync(k === 'merged' ? fp : `${fp}.${k}`, k === 'merged' ? full : '')
        }
        return { h, fp, full, queueId: `20260908000000|abcdef|${h}` }
    }
    let snap = (dir, pfx = '') => Object.fromEntries(fs.readdirSync(dir).filter((v) => v.startsWith(pfx)).sort().map((v) => {
        let p = path.resolve(dir, v)
        return [v, fs.statSync(p).isDirectory() ? snap(p) : _readFileSync(p).toString('hex')]
    }))

    //ask, 送出一則上傳控制請求, 回 { type, msg, body }
    let ask = async(mode, t) => {
        let r = await fetch(`${base}/api/ulctr`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode, fileHash: t.h, queueId: t.queueId, filename: 'x.bin', chunkTotal: 1 }),
        })
        return { status: r.status, type: r.headers.get('return-type'), body: w.u8arr2obj(new Uint8Array(await r.arrayBuffer())) }
    }

    for (let [mode, stage, name, files, nth] of [
        ['merge-slices-push', 'push merge task', '合併檔', ['merged', 'done'], 1],
        ['merge-slices-push', 'push merge task', '驗證中之合併檔', ['merged', 'done'], 2],
        ['merge-slices-get', 'get merge task', '合併檔', ['merged', 'done'], 1],
        ['merge-slices-get', 'get merge task', '驗證中之合併檔', ['merged'], 2],
    ]) {
        it(`${mode} 時${name}讀不到: 回固定之錯誤封包(可重試)、恰一則事件、診斷輸出恰一則而帶錯誤碼、檔案不變、應用端 0 次; 重送即得正確結果`, async function() {
            let t = await mkTask(files)
            let before = snap(fd, t.h)
            inj = once('lstatSync', (fp) => fp === t.fp, 'EPERM', nth)
            let r = await ask(mode, t)
            assert.deepEqual(hits, [t.h], '注入點須確被走到')
            assert.deepEqual(r, { status: 200, type: 'error', body: { error: `${mode} failed` } }, '不標示 retryable: false, 前端才會重送')
            assert.deepEqual(errs, [`upload-controller mode[${mode}] ${stage} error: ${msg}`])
            assert.deepEqual(logs, [[`upload-controller ${stage} error`, { errType: 'Error', errCode: 'EPERM' }]])
            assert.deepEqual([snap(fd, t.h), ups.length], [before, 0])

            errs = []
            logs = []
            r = await ask(mode, t)
            assert.deepEqual([r.type, errs, logs], ['success', [], []])
            r = await ask('merge-slices-get', t)
            assert.deepEqual([r.body.success.state, r.body.success.msg, ups.length, errs], ['success', 'handled', 1, []])
        })
    }

    it('merge-slices-get 時失敗標記之內容讀不到: 不終結(可重試之錯誤封包), 每次查詢恰一則事件; 恢復後得失敗態與其原因', async function() {
        let t = await mkTask(['error'])
        fs.writeFileSync(`${t.fp}.error`, 'reason of merge')
        let before = snap(fd, t.h)
        inj = (n, fp) => (n === 'readFileSync' && fp === `${t.fp}.error` ? 'EBUSY' : '')
        for (let i = 0; i < 2; i++) {
            errs = []
            logs = []
            let r = await ask('merge-slices-get', t)
            assert.deepEqual(r, { status: 200, type: 'error', body: { error: 'merge-slices-get failed' } }, '不標示 retryable: false, 前端才會再查')
            assert.deepEqual(errs, [`upload-controller mode[merge-slices-get] get merge task error: ${msg}`])
            assert.deepEqual(logs, [['upload-controller get merge task error', { errType: 'Error', errCode: 'EBUSY' }]])
        }
        assert.deepEqual([hits.length, snap(fd, t.h), ups.length], [2, before, 0])

        inj = null
        errs = []
        let r = await ask('merge-slices-get', t)
        assert.deepEqual([r.type, r.body.success.state, r.body.success.msg], ['success', 'error', 'merge slices failed'])
        assert.deepEqual([errs.length, errs[0].includes('reason of merge')], [1, true], JSON.stringify(errs))
    })

    it('查詢之隊列結果檔名過長(ENAMETOOLONG): 為不存在, 得終結之回答(前端不再輪詢)而非可重送之失敗', async function() {
        let t = await mkTask([])
        inj = (n, fp) => (n === 'lstatSync' && path.basename(fp).startsWith(`${t.h}.q`) ? 'ENAMETOOLONG' : '')
        let r = await ask('merge-slices-get', t)
        assert.deepEqual([hits.length, r.type, r.body.success.state, r.body.success.msg, ups.length], [1, 'success', 'error', 'no merge task', 0])
    })

    it('應用端之拒絕值原樣交回且 0 則事件: 含與套件自身之失敗同形之 Error、同包裝形狀之物件、null', async function() {
        let values = [
            { give: Object.assign(new Error(msg), { code: 'EPERM' }), want: `Error: ${msg}` },
            { give: { value: 'inner' }, want: { value: 'inner' } },
            { give: 'not yet', want: 'not yet' },
            { give: null, want: null },
        ]
        for (let v of values) {
            let t = await mkTask(['merged', 'done'])
            onUpload = (pm) => pm.reject(v.give)
            let r = await ask('merge-slices-get', t)
            assert.deepEqual([r.type, r.body], ['error', { error: v.want }])
            assert.deepEqual([errs, logs], [[], []])
        }
        assert.equal(ups.length, values.length)
    })

    it('併發查詢共用同一次應用端呼叫而被拒絕(含同行程內指向同一暫存夾之另一實例): 各查詢皆得同一拒絕值, 0 則事件, 應用端 1 次', async function() {
        let t = await mkTask(['merged', 'done'])
        let hs2 = Hapi.server() //不啟動, 以 inject 送請求, 不佔埠
        start(hs2, fd)
        let pms = []
        onUpload = (pm) => pms.push(pm)
        let ask2 = async() => {
            let r = await hs2.inject({ method: 'POST', url: '/api/ulctr', headers: { 'content-type': 'application/json' }, payload: { mode: 'merge-slices-get', fileHash: t.h, queueId: t.queueId, filename: 'x.bin' } })
            return { status: r.statusCode, type: r.headers['return-type'], body: w.u8arr2obj(new Uint8Array(r.rawPayload)) }
        }
        let nIn = 0
        inj = (n, fp) => { //各查詢取 .done 狀態者即將進入(或共用)消費
            nIn += (n === 'lstatSync' && fp === `${t.fp}.done`) ? 1 : 0
            return ''
        }
        let rs = [ask('merge-slices-get', t), ask('merge-slices-get', t), ask2()]
        await waitFor(() => nIn >= 3 && pms.length > 0)
        assert.deepEqual([nIn, pms.length], [3, 1])
        pms[0].reject('busy now')
        rs = await Promise.all(rs)
        assert.deepEqual(rs, [0, 1, 2].map(() => ({ status: 200, type: 'error', body: { error: 'busy now' } })))
        assert.deepEqual([errs, ups.length], [[], 1])
    })

    //前端實跑: 查詢途中狀態暫時讀不到 1 次; drop 為真者, 應用端已處理而首次回應遺失, 其後之重送才遇讀不到
    let runs = [
        { name: '合併檔', drop: false, fn: 'lstatSync', isTarget: (h) => (fp) => path.basename(fp) === h, was: '以 merged file already consumed 終止' },
        { name: '.done', drop: false, fn: 'lstatSync', isTarget: (h) => (fp) => path.basename(fp) === `${h}.done`, was: '重新驗證並改寫 .done' },
        { name: '儲存之結果', drop: true, fn: 'lstatSync', isTarget: (h) => (fp) => path.basename(fp).startsWith(`${h}.q`), was: '應用端被呼叫 2 次' },
        { name: '儲存之結果之內容', drop: true, fn: 'readFileSync', isTarget: (h) => (fp) => path.basename(fp).startsWith(`${h}.q`), was: '應用端被呼叫 2 次' },
    ]
    for (let s of runs) {
        it(`前端 upload() 查詢途中${s.name}暫時讀不到${s.drop ? '(首次回應已遺失)' : ''}: 重送後以正確結果 resolve, 應用端只被呼叫 1 次(當成不存在者: ${s.was})`, async function() {
            let full = mkBuf(sizeSlice + 100)
            let h = await w.getFileXxHash(new Blob([full]))
            onUpload = (pm, input) => pm.resolve({ n: ups.length, size: fs.statSync(input.path).size })
            bDrop = s.drop

            //推送(合併)之後才注入: 只驗查詢途中; 首次回應遺失者另待其已遺失
            let hook = once(s.fn, s.isTarget(h), 'EBUSY')
            inj = (n, fp) => ((s.drop ? nDrop === 1 : fs.existsSync(path.resolve(fd, `${h}.done`))) ? hook(n, fp) : '')

            let evs = []
            let wo = new WConverhpClient({ url: base, apiName: 'api', sizeSlice, retryMain: 0, retryUpload: 1, funLog: () => {} })
            wo.on('error', (e) => evs.push(e))
            let r = await wo.upload('client.bin', full, () => {})
            assert.equal(hits.length, 1, '注入點須確被走到恰 1 次')
            assert.deepEqual([r, ups.length], [{ n: 1, size: full.length }, 1])
            assert.deepEqual(errs, [`upload-controller mode[merge-slices-get] get merge task error: ${msg}`])
            assert.deepEqual([evs.length, evs.at(-1), nDrop], [s.drop ? 2 : 1, 'merge-slices-get failed', s.drop ? 1 : 0])
            assert.equal(_readFileSync(path.resolve(fd, h)).equals(full), true)
        })
    }

    it('前端 upload() 之合併完成而改名前暫存檔讀不到 1 次: 伺服器自行重試, 首次 upload() 即成功, 無任何錯誤事件(修正前: 以 merge slices failed 終止而切片已刪, 須重傳整檔)', async function() {
        for (let code of ['EPERM', 'EMFILE']) {
            let full = mkBuf(sizeSlice + 100)
            let h = await w.getFileXxHash(new Blob([full]))
            ups = []
            hits = []
            inj = once('lstatSync', (fp) => path.basename(fp) === `${h}.merging`, code)
            let evs = []
            let wo = new WConverhpClient({ url: base, apiName: 'api', sizeSlice, retryMain: 0, retryUpload: 0, funLog: () => {} })
            wo.on('error', (e) => evs.push(e))
            let r = await wo.upload('client.bin', full, () => {})
            assert.deepEqual([hits, r, ups.length, errs, evs], [[`${h}.merging`], 'handled', 1, [], []])
            assert.equal(_readFileSync(path.resolve(fd, h)).equals(full), true)
        }
    })

    for (let [name, times] of [[' 1 次', 1], ['至伺服器之重試用盡(7 次), 其後之查詢補寫時又 1 次', 8]]) {
        it(`前端 upload() 之合併完成而 .done 寫不進去${name}: 首次 upload() 即成功, 應用端只被呼叫 1 次(修正前: 以 merge slices failed 終止)`, async function() {
            let full = mkBuf(sizeSlice + 100)
            let h = await w.getFileXxHash(new Blob([full]))
            inj = (n, fp) => (n === 'writeFileSync' && path.basename(fp) === `${h}.done` && hits.length < times ? 'EBUSY' : '')
            let evs = []
            let wo = new WConverhpClient({ url: base, apiName: 'api', sizeSlice, retryMain: 0, retryUpload: 1, funLog: () => {} })
            wo.on('error', (e) => evs.push(e))
            let r = await wo.upload('client.bin', full, () => {})
            assert.deepEqual([hits.length, r, ups.length], [times, 'handled', 1])
            let b = times > 7 //用盡者另有合併內之診斷 1 則, 與該次查詢之事件、診斷各 1 則
            assert.deepEqual(evs, b ? ['merge-slices-get failed'] : [])
            assert.deepEqual(errs.map((e) => e.startsWith(`upload-controller mode[merge-slices-get] get merge task error: verify merged file[${path.resolve(fd, h)}] error: `)), b ? [true] : [])
            assert.deepEqual(logs, b ? ['can not write .done file', 'upload-controller get merge task error'].map((v) => [v, { errType: 'Error', errCode: 'EBUSY' }]) : [])
            assert.deepEqual([fs.existsSync(path.resolve(fd, `${h}.error`)), _readFileSync(path.resolve(fd, h)).equals(full)], [false, true])
        })
    }

    it('前端 upload() 之合併完成而 .done 寫不進去 1 次, 重試前合併檔被他方改動: 以 merge slices failed 拒絕而應用端 0 次(核對前即重試者: 得成功而應用端收到錯的內容); 再次 upload() 即得正確結果', async function() {
        let full = mkBuf(sizeSlice + 100)
        let h = await w.getFileXxHash(new Blob([full]))
        let fp = path.resolve(fd, h)
        let recv = []
        onUpload = (pm, input) => {
            recv.push(_readFileSync(input.path).equals(full))
            pm.resolve('handled')
        }
        inj = (n, p) => {
            if (n !== 'writeFileSync' || p !== `${fp}.done` || hits.length > 0) {
                return ''
            }
            let b = Buffer.from(full)
            b[100] ^= 255
            _writeFileSync(fp, b)
            return 'EBUSY'
        }
        let evs = []
        let wo = new WConverhpClient({ url: base, apiName: 'api', sizeSlice, retryMain: 0, retryUpload: 1, funLog: () => {} })
        wo.on('error', (e) => evs.push(e))
        let r = await wo.upload('client.bin', full, () => {}).then((v) => ({ resolved: v }), (e) => ({ rejected: e }))
        assert.deepEqual([hits, r, recv], [[`${h}.done`], { rejected: 'merge slices failed' }, []])
        assert.deepEqual(evs, ['merge slices failed'])
        assert.deepEqual([errs.length, errs[0].includes(`!= fileHash[${h}]`)], [1, true], JSON.stringify(errs))
        assert.deepEqual(logs, [['merge slices error', { errType: 'Error' }]])
        assert.deepEqual([fs.existsSync(`${fp}.done`), fs.existsSync(`${fp}.error`)], [false, true])

        inj = null
        r = await wo.upload('client.bin', full, () => {})
        assert.deepEqual([r, recv, evs.length, errs.length], ['handled', [true], 1, 1])
        assert.equal(_readFileSync(fp).equals(full), true)
    })

    it('建構期之暫存夾讀不到: 既有檔案不變, 其後之查詢照常得結果; 建構期間一直讀不到者另發恰一則事件', async function() {
        for (let [code, bAlways] of [['EPERM', false], ['EBUSY', false], ['EPERM', true]]) {
            let t = await mkTask(['merged', 'done'])
            let before = snap(fd)
            inj = bAlways ? (n, fp) => (n === 'lstatSync' && fp === fd ? code : '') : once('lstatSync', (fp) => fp === fd, code)
            hits = []
            errs = []
            let hs2 = Hapi.server()
            start(hs2, fd)
            assert.equal(bAlways ? hits.length > 1 : hits.length === 1, true, `${hits.length}`)
            await w.delay(50) //否定觀察窗(建構期事件以計時器派發), 非同步點
            inj = null
            assert.deepEqual(snap(fd), before)
            assert.deepEqual(errs.map((e) => e.startsWith(`create pathUploadTemp[${fd}] error: `)), bAlways ? [true] : [])
            let r = await ask('merge-slices-get', t)
            assert.equal(r.body.success.state, 'success')
        }
    })

    it('切片之目標為既有資料夾且其狀態讀不到: 改名重試用盡後以寫入失敗回覆, 資料夾與其內容不變, 本請求之暫存檔已刪', async function() {
        let h = 'aabbccdd00112233'
        let fdTar = path.resolve(fd, `${h}_0`)
        fs.mkdirSync(fdTar)
        fs.writeFileSync(path.resolve(fdTar, 'keep.txt'), 'keep')
        inj = (n, fp) => (n === 'lstatSync' && fp === fdTar ? 'EPERM' : '')
        let r = await fetch(`${base}/api/slc`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'chunk-index': '0', 'chunk-total': '1', 'package-id': h }, body: mkBuf(100) })
        let body = w.u8arr2obj(new Uint8Array(await r.arrayBuffer()))
        assert.equal(hits.length > 0, true)
        assert.deepEqual([r.headers.get('return-type'), body, errs.length], ['error', { error: 'write chunk error' }, 1])
        inj = null
        await waitFor(() => !fs.readdirSync(fd).some((v) => v.startsWith('slc-')))
        assert.deepEqual(snap(fd, h), { [`${h}_0`]: { 'keep.txt': Buffer.from('keep').toString('hex') } })
        assert.deepEqual(fs.readdirSync(fd).filter((v) => v.startsWith('slc-')), [])
        fs.rmSync(fdTar, { recursive: true, force: true })
    })

})
