import assert from 'assert'
import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import mmg from '../src/managerMergeSlices.mjs'


/**
 * unit: 合併之狀態檔刪除與合併檔改名遇占用(防毒、索引)時之處置(帳本 R18、R37)
 *
 * 契約:
 *   - 刪除與改名之失敗必被看見: 占用類有限重試, 用盡或非占用類即依各站點之失敗路徑處置, 不得當成做成了
 *   - 等待以計時器為之, 不得同步阻塞(Atomics.wait 為 0 次): 本檔於伺服器主執行緒執行
 *   - 不變式「.done 存在 ⇒ 合併檔之雜湊 = fileHash」於任何時點成立: 改名成功之後才寫 .done; 舊 .done 刪不掉者不得開始新一代合併
 *   - 等待期間屬「合併進行中」: 查詢回 merging(不得回上一代之失敗), 重複推送為 no-op
 *   - 失敗者 .merging 刪除完成(或確定刪不掉)之後才寫 .error: .error 一出現前端即可重新推送
 *
 * 觀察面: wsemi 之 fsDeleteFileSafe、fsRenameFileSafe 以 import fs from 'fs' 取得同一單例, 於此置換 fs.unlinkSync、fs.rmSync、fs.renameSync 即可攔截(mocha --parallel 下每檔獨立進程, 不影響他檔)。
 */
describe('unit-mergeBusy', function() {
    this.timeout(20000)

    let fd = path.resolve('./test/_tmp/unit-mergeBusy')

    //注入點: hookDel(第幾次, 檔名)、hookRename(第幾次, 新檔名), null 為照常; 只攔截落在本檔資料夾者
    let hookDel = null
    let hookRename = null
    let nDel = 0
    let nRename = 0
    let nWait = 0
    let _unlinkSync = fs.unlinkSync
    let _rmSync = fs.rmSync
    let _renameSync = fs.renameSync
    let _wait = Atomics.wait
    let mine = (p) => String(p).startsWith(fd + path.sep)

    //mkErr, 帶錯誤碼之底層錯誤
    let mkErr = (code) => Object.assign(new Error(`${code}: injected`), { code })

    //diags, 診斷出口之紀錄; detail 為細節函數之結果(正式出口只於開啟細節時呼叫)
    let diags = []
    let diag = Object.assign((label, safe, detail) => {
        diags.push({ label, safe, detail: w.isfun(detail) ? detail() : detail })
    }, { brief: (err) => ({ errCode: err.code || '' }) })

    //waitFor, 等條件成立(每 5ms 判定), 逾時即失敗並印出等待對象
    let waitFor = async(f, msg) => {
        let t0 = Date.now()
        while (!f()) {
            if (Date.now() - t0 > 10000) {
                assert.fail(`等待逾時: ${msg}`)
            }
            await w.delay(5)
        }
    }

    //mkGate, 注入點之抵達通知: hit 由注入點呼叫, reached 等其抵達(未抵達者於上限後失敗並印出等待對象, 不懸置)
    let mkGate = (msg) => {
        let b = false
        return {
            hit: () => {
                b = true
            },
            reached: () => waitFor(() => b, msg),
        }
    }

    before(function() {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        let del = (org) => function(p, ...args) {
            if (mine(p)) {
                nDel += 1
                if (hookDel) {
                    hookDel(nDel, path.basename(String(p)))
                }
            }
            return org.call(this, p, ...args)
        }
        fs.unlinkSync = del(_unlinkSync)
        fs.rmSync = del(_rmSync)
        fs.renameSync = function(a, b) {
            if (mine(b)) {
                nRename += 1
                if (hookRename) {
                    hookRename(nRename, path.basename(String(b)))
                }
            }
            return _renameSync.call(this, a, b)
        }
        Atomics.wait = function(...args) {
            nWait += 1
            return _wait.apply(this, args)
        }
    })

    after(function() {
        fs.unlinkSync = _unlinkSync
        fs.rmSync = _rmSync
        fs.renameSync = _renameSync
        Atomics.wait = _wait
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        nDel = 0
        nRename = 0
        nWait = 0
        diags.length = 0
    })

    afterEach(function() {
        hookDel = null
        hookRename = null
    })

    //mkTask, 備妥單一切片(內容依 seed 相異); bad 為真者切片內容與雜湊不符(合併後核對失敗)
    let mkTask = async(seed, { bad = false } = {}) => {
        let full = Buffer.alloc(50000)
        for (let i = 0; i < full.length; i++) {
            full[i] = (i * 17 + seed) % 256
        }
        let h = await w.getFileXxHash(new Blob([full]))
        let fp = path.resolve(fd, h)
        let putSlice = () => fs.writeFileSync(`${fp}_0`, bad ? full.subarray(0, 100) : full)
        putSlice()
        return { full, h, fp, putSlice }
    }
    let push = (h) => mmg.push(h, 1, fd, { diag })
    let query = (id) => mmg.get(id, fd, { diag })

    //has, 各狀態檔之有無
    let has = (fp) => ({ fp: fs.existsSync(fp), merging: fs.existsSync(`${fp}.merging`), done: fs.existsSync(`${fp}.done`), error: fs.existsSync(`${fp}.error`) })

    //fastWaits, 把占用重試之等待(間隔本身見 unit-retryOnBusy)縮為 1ms 並記錄所用之間隔, 供「用盡」之案
    let waits = [50, 100, 200, 400, 800, 1600]
    let fastWaits = async(fun) => {
        let _setTimeout = globalThis.setTimeout
        let ms = []
        globalThis.setTimeout = (f, t, ...args) => {
            if (waits.includes(t)) {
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

    it('合併檔改名遇占用: 期間無 .done 且查詢回 merging, 解除後改名成功才寫 .done, 合併檔內容正確; 不同步阻塞', async function() {
        let t = await mkTask(1)
        let gate = mkGate('合併檔改名')
        let bHold = true
        hookRename = () => {
            if (bHold) {
                gate.hit()
                throw mkErr('EPERM')
            }
        }
        let id = await push(t.h)
        await gate.reached()
        assert.strict.deepEqual(await query(id), { state: 'merging', msg: '', path: t.fp })
        assert.strict.deepEqual(has(t.fp), { fp: false, merging: true, done: false, error: false })
        bHold = false
        await waitFor(() => fs.existsSync(`${t.fp}.done`), '.done 寫出')
        assert.strict.deepEqual(has(t.fp), { fp: true, merging: false, done: true, error: false })
        assert.strict.deepEqual(fs.readFileSync(t.fp).equals(t.full), true)
        assert.strict.deepEqual((await query(id)).state, 'success')
        assert.strict.deepEqual(nRename >= 2, true, String(nRename))
        assert.strict.deepEqual([nWait, diags], [0, []])
    })

    it('合併檔改名之占用始終未解除: 共 7 次嘗試, 其後 .merging 已刪、寫 .error(含原因)、無 .done 與合併檔, 查詢回失敗', async function() {
        let t = await mkTask(2)
        hookRename = () => {
            throw mkErr('EBUSY')
        }
        let id = null
        let ms = await fastWaits(async() => {
            id = await push(t.h)
            await waitFor(() => fs.existsSync(`${t.fp}.error`), '.error 寫出')
        })
        assert.strict.deepEqual([nRename, ms, nWait], [7, waits, 0])
        assert.strict.deepEqual(has(t.fp), { fp: false, merging: false, done: false, error: true })
        assert.strict.deepEqual(fs.readFileSync(`${t.fp}.error`, 'utf8').includes('EBUSY'), true, fs.readFileSync(`${t.fp}.error`, 'utf8'))
        await waitFor(() => diags.length === 1, '診斷')
        assert.strict.deepEqual(diags.map((d) => d.label), ['merge slices error'])
        let r = await query(id)
        assert.strict.deepEqual([r.state, r.msg], ['error', 'merge slices failed'])
    })

    it('正式名已有內容不符之舊合併檔(與舊 .done 並存): 重新合併後以改名取代為正確內容, 遇占用時重試; 不因正式名已存在而失敗', async function() {
        let t = await mkTask(9)
        fs.writeFileSync(t.fp, 'stale content', 'utf8')
        fs.writeFileSync(`${t.fp}.done`, '', 'utf8')
        let olds = []
        hookRename = (n) => {
            olds.push(fs.readFileSync(t.fp, 'utf8') === 'stale content')
            if (n === 1) {
                throw mkErr('EPERM')
            }
        }
        let id = await push(t.h) //回傳時舊 .done 與驗證不符所寫之 .error 皆已刪, 其後出現者即本代之結果
        await waitFor(() => fs.existsSync(`${t.fp}.done`) || fs.existsSync(`${t.fp}.error`), '本代合併終結')
        assert.strict.deepEqual(has(t.fp), { fp: true, merging: false, done: true, error: false })
        assert.strict.deepEqual(fs.readFileSync(t.fp).equals(t.full), true)
        assert.strict.deepEqual([olds, (await query(id)).state, diags], [[true, true], 'success', []])
    })

    it('正式名為既有資料夾(非占用, 永遠不會成功): 不重試即寫 .error, 資料夾保留, .merging 已刪', async function() {
        let t = await mkTask(3)
        fs.mkdirSync(t.fp)
        let ms = await fastWaits(async() => {
            await push(t.h)
            await waitFor(() => fs.existsSync(`${t.fp}.error`), '.error 寫出')
        })
        assert.strict.deepEqual([ms, nRename], [[], 0])
        assert.strict.deepEqual(has(t.fp), { fp: true, merging: false, done: false, error: true })
        assert.strict.deepEqual(fs.statSync(t.fp).isDirectory(), true)
    })

    for (let ext of ['done', 'error']) {
        it(`新一代合併前刪除舊 .${ext} 遇占用: 期間不開始合併、重複推送為 no-op、查詢回 merging(不得回上一代之結果); 解除後照常合併一次`, async function() {
            let t = await mkTask(ext === 'done' ? 4 : 5)
            fs.writeFileSync(`${t.fp}.${ext}`, ext === 'done' ? '' : 'failed by last generation', 'utf8')
            let gate = mkGate(`刪除舊 .${ext}`)
            let bHold = true
            hookDel = (n, name) => {
                if (bHold && name === `${t.h}.${ext}`) {
                    gate.hit()
                    throw mkErr('EPERM')
                }
            }
            let bPushed = false
            let pm = push(t.h).then((v) => {
                bPushed = true
                return v
            })
            await gate.reached()
            let id2 = await push(t.h)
            assert.strict.deepEqual(w.isestr(id2), true)
            assert.strict.deepEqual((await query(id2)).state, 'merging')
            assert.strict.deepEqual([bPushed, nRename, fs.existsSync(`${t.fp}.merging`)], [false, 0, false], '舊狀態檔刪除之前不得開始合併')
            bHold = false
            let id = await pm
            assert.strict.deepEqual(fs.existsSync(`${t.fp}.${ext}`), false, '推送完成時舊狀態檔須已刪')
            await waitFor(() => fs.existsSync(`${t.fp}.done`), '.done 寫出')
            assert.strict.deepEqual(has(t.fp), { fp: true, merging: false, done: true, error: false })
            assert.strict.deepEqual(fs.readFileSync(t.fp).equals(t.full), true)
            assert.strict.deepEqual([(await query(id)).state, (await query(id2)).state, nRename, nWait], ['success', 'success', 1, 0])
        })
    }

    it('舊 .done 始終刪不掉: 推送以例外拒絕(交由前端重送), 不開始合併、切片保留; 解除後再推送即成功', async function() {
        let t = await mkTask(6)
        fs.writeFileSync(`${t.fp}.done`, '', 'utf8')
        hookDel = (n, name) => {
            if (name === `${t.h}.done`) {
                throw mkErr('EACCES')
            }
        }
        let e = null
        let ms = await fastWaits(async() => {
            e = await push(t.h).then(() => 'resolved', (err) => err)
        })
        assert.strict.deepEqual(e instanceof Error && e.message.startsWith(`can not remove ${t.fp}.done: `) && e.message.includes('EACCES'), true, String(e))
        assert.strict.deepEqual([ms, nDel, nWait], [waits, 7, 0])
        await w.delay(50) //否定觀察窗(合併以 setTimeout 1ms 脫勾; 負載只會漏抓不會誤判), 非同步點
        assert.strict.deepEqual([nRename, has(t.fp), fs.existsSync(`${t.fp}_0`)], [0, { fp: false, merging: false, done: true, error: false }, true])

        hookDel = null
        await push(t.h) //登記須已解除, 否則此處為 no-op 而永不合併
        await waitFor(() => fs.existsSync(t.fp) && fs.existsSync(`${t.fp}.done`), '合併完成')
        assert.strict.deepEqual(fs.readFileSync(t.fp).equals(t.full), true)
    })

    it('合併後核對不符: .merging 遇占用時先重試刪除, 刪除之後才寫 .error', async function() {
        let t = await mkTask(7, { bad: true })
        let seen = []
        hookDel = (n, name) => {
            if (name === `${t.h}.merging`) {
                seen.push(fs.existsSync(`${t.fp}.error`))
                if (seen.length <= 2) {
                    throw mkErr('EBUSY')
                }
            }
        }
        let id = await push(t.h)
        await waitFor(() => fs.existsSync(`${t.fp}.error`), '.error 寫出')
        assert.strict.deepEqual(seen, [false, false, false], '刪除完成之前不得寫 .error')
        assert.strict.deepEqual(has(t.fp), { fp: false, merging: false, done: false, error: true })
        assert.strict.deepEqual(diags.map((d) => d.label), ['merge slices error'])
        assert.strict.deepEqual([(await query(id)).state, nRename, nWait], ['error', 0, 0])
    })

    it('合併後核對不符而 .merging 刪不掉: 只記錄一則診斷(固定詞彙與錯誤碼), 仍寫 .error 使查詢終結; 其後補正切片再推送即成功', async function() {
        let t = await mkTask(8, { bad: true })
        hookDel = (n, name) => {
            if (name === `${t.h}.merging`) {
                throw mkErr('EROFS')
            }
        }
        let id = await push(t.h)
        await waitFor(() => fs.existsSync(`${t.fp}.error`), '.error 寫出')
        assert.strict.deepEqual(diags.map((d) => d.label), ['merge slices error', 'can not remove .merging file'])
        assert.strict.deepEqual(diags[1].safe.errCode, 'EROFS')
        assert.strict.deepEqual([Object.keys(diags[1].detail).sort(), diags[1].detail.path, diags[1].detail.err.code], [['err', 'path'], `${t.fp}.merging`, 'EROFS'], '細節須指明是哪一個檔與原因')
        assert.strict.deepEqual((await query(id)).msg, 'merge slices failed')
        assert.strict.deepEqual(has(t.fp), { fp: false, merging: true, done: false, error: true })

        //殘留之 .merging 由下次合併覆蓋
        hookDel = null
        fs.writeFileSync(`${t.fp}_0`, t.full)
        let id2 = await push(t.h)
        await waitFor(() => fs.existsSync(`${t.fp}.done`), '.done 寫出')
        assert.strict.deepEqual(fs.readFileSync(t.fp).equals(t.full), true)
        assert.strict.deepEqual([(await query(id2)).state, fs.existsSync(`${t.fp}.merging`)], ['success', false])
    })

})
