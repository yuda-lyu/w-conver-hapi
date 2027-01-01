import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { Readable } from 'stream'
import w from 'wsemi'
import mmg from '../src/managerMergeSlices.mjs'
import checkTotalHash from '../src/checkTotalHash.mjs'
import mergeSlices from '../src/mergeSlices.mjs'


/**
 * unit: 合併檔與狀態標記檔讀不到(權限、占用、開檔數過多)時, 合併佇列之處置(帳本 R39)
 *
 * 契約:
 *   - 讀不到不等於不存在: push 與 get 於走到該檔時以固定訊息拒絕(不含路徑, 系統錯誤碼於 code), 不落入狀態表之任何一態
 *   - 拒絕當下磁碟內容逐位不變、應用端未被呼叫、未登記合併進行中; 恢復可讀後同一呼叫得正確結果, 應用端至多被呼叫 1 次
 *   - 檔案真的不存在, 或存在而不是一般檔案者, 行為同以往
 *   - 只取走到之檔: 已能判定者不再取其後各檔之狀態
 *   - .error 之內容讀不到者同為讀不到, 不以失敗終結; 取得狀態之後才被刪除者不再是失敗態, 續走其後之判定
 *   - worker 之兩處(整檔去重、切片合併)讀不到時屬拒絕方向(重傳、該次合併失敗), 不動任何檔
 *
 *   - 合併完成後於取雜湊與改名前讀不到者, 切片已刪而前端重送接不上: 就地重試(同 retryOnBusy 之次數), 用盡才以失敗終結
 *   - worker 交回之拒絕原因, 其系統錯誤碼經結構化複製(postMessage)後仍在
 *   - 驗證途中: 讀不到與 .done 寫不進去者皆拒絕而不終結; 檔案被移走者為不存在
 *   - 合併完成後 .done 寫不進去: 就地重試(同上), 用盡者只記診斷而不寫 .error, 由其後之查詢或 push 驗證補寫
 *   - 上列重試之每一次皆先重新核對合併檔(首次不重算): 等待期間被改動者為不符(寫 .error 而終結), 被移走者為不存在, 讀不到者照常重試(帳本 R18)
 *   - 檔名過長(ENAMETOOLONG)為不存在
 *
 * 各站點 × 錯誤碼之 64 案, 與關於刪除標記、驗證途中、改名、取雜湊、合併後寫 .done 之 31 案, 於 2.1.87 之 src 皆紅; 其餘 8 案改動前即綠, 為對照(真的不存在、檔名過長、內容毀損、已被刪除)與防回歸(刻意不改之站點、只取走到之檔)。
 * 合併檔於寫 .done 之重試期間被改動之 5 案, 2.1.87 不重試而以寫入失敗終結, 紅在原因與診斷; 所擋者為「重試而不重新核對」, 其時得成功而應用端收到錯的內容。
 * .error 之內容之 5 案於 2.1.89 之 src 皆紅(該版以 merge slices failed 終結而原因為空, 前端不再查詢)。
 * 另 3 案(內層之取狀態、合併前先核對全部切片、合併目標為資料夾)之性質由 wsemi 1.9.128 以上提供, 依已安裝之版本自動啟用。
 *
 * 觀察面: wsemi 與本套件皆以 import fs from 'fs' 取得同一單例並於呼叫時才取方法, 於此置換 fs 之五個方法(見 names)即可攔截(mocha --parallel 下每檔獨立進程, 不影響他檔)。
 * push 所啟動之合併於 worker 執行緒內執行, 不受置換影響; 合併本身之案於同執行緒直接呼叫 src/mergeSlices.mjs。
 */
describe('unit-mergeUnreadable', function() {
    this.timeout(20000)

    let fd = path.resolve('./test/_tmp/unit-mergeUnreadable')
    let msg = 'can not read the state of the upload files'
    let extRo = '.q20260908000000abcdef.ro'

    //inj, 注入點: { fn, fp, n, code, run, when }, 對 fn 之該路徑第 n 次呼叫擲出 code(n 為 0 者每次皆擲出, 為函數者以其對次數之判定), null 為照常; hit 為該路徑之呼叫次數
    //run, 給者於該次呼叫之前執行而不擲出(真的移走檔案, 模擬他行程); when, 給者於其為真時才計次
    let inj = null
    let hit = 0

    //seen, 依序所取狀態之檔(以副檔名表示, 合併檔本身為 ''); opens, 依序於本執行緒開啟讀取之檔(同上)
    let seen = []
    let opens = []
    let names = ['lstatSync', 'readFileSync', 'writeFileSync', 'unlinkSync', 'createReadStream']
    let org = Object.fromEntries(names.map((name) => [name, fs[name]]))
    let _readFileSync = org.readFileSync

    before(function() {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        let wrap = (name) => function(p, ...args) {
            let fp = path.resolve(String(p))
            if (name === 'lstatSync' && path.dirname(fp) === fd) {
                seen.push(path.basename(fp).slice(16))
            }
            if (name === 'createReadStream' && path.dirname(fp) === fd) {
                opens.push(path.basename(fp).slice(16))
            }
            let j = inj //n 可於其內換上下一個注入點, 本次仍依原注入點
            if (j !== null && j.fn === name && j.fp === fp && (!j.when || j.when())) {
                hit += 1
                if (typeof j.n === 'function' ? j.n(hit) : (j.n === 0 || j.n === hit)) {
                    if (j.run) {
                        j.run()
                        return org[name].call(this, p, ...args)
                    }
                    let err = Object.assign(new Error(`${j.code}: injected, ${name} '${fp}'`), { code: j.code, syscall: name, path: fp })
                    if (name === 'createReadStream') { //開檔失敗以串流之 error 事件表達, 不同步擲出
                        return new Readable({
                            read() {
                                this.destroy(err)
                            },
                        })
                    }
                    throw err
                }
            }
            return org[name].call(this, p, ...args)
        }
        for (let name of names) {
            fs[name] = wrap(name)
        }
    })

    after(function() {
        Object.assign(fs, org)
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        inj = null
        hit = 0
    })

    afterEach(function() {
        inj = null
    })

    //mkTask, 於暫存夾造出指定之各檔(每次內容相異), 回傳該隊列之各項操作
    let nTask = 0
    let mkTask = async(files) => {
        nTask += 1
        let full = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7 + nTask) % 256))
        let h = await w.getFileXxHash(new Blob([full]))
        assert.equal(h.length, 16)
        let fp = path.resolve(fd, h)
        let make = {
            merged: () => fs.writeFileSync(fp, full),
            wrong: () => fs.writeFileSync(fp, `changed ${nTask}`), //合併檔之內容非 fileHash 所指
            slice: () => fs.writeFileSync(`${fp}_0`, full),
            done: () => fs.writeFileSync(`${fp}.done`, ''),
            error: () => fs.writeFileSync(`${fp}.error`, `reason ${nTask}`),
            ro: () => fs.writeFileSync(`${fp}${extRo}`, Buffer.from(w.obj2u8arr({ ro: `stored ${nTask}` }))),
        }
        for (let k of files) {
            make[k]()
        }
        let nApp = 0
        let logs = []
        let opt = {
            diag: Object.assign((label) => logs.push(label), { brief: (err) => ({ errCode: err.code }) }),
            funLog: (m) => logs.push(m),
            funConsume: async() => {
                nApp += 1
                return `app ${nTask}`
            },
        }
        return {
            n: nTask,
            h,
            fp,
            full,
            logs,
            push: (more = {}) => mmg.push(h, 1, fd, { ...opt, ...more }),
            get: (more = {}) => mmg.get(`20260908000000|abcdef|${h}`, fd, { ...opt, ...more }),
            nApp: () => nApp,
            //snap, 該隊列之全部檔案與其內容
            snap: () => Object.fromEntries(fs.readdirSync(fd).filter((v) => v.startsWith(h)).sort().map((v) => [v.slice(16), _readFileSync(path.resolve(fd, v)).toString('hex')])),
        }
    }

    //errOf, 取拒絕之原因, 未拒絕者回其值供斷言失敗時印出
    let errOf = (pm) => pm.then((v) => ({ resolved: v }), (err) => err)

    //waitFor, 等條件成立(每 5ms 判定), 逾時即失敗並印出等待對象
    let waitFor = async(f, name) => {
        let t0 = Date.now()
        while (!f()) {
            if (Date.now() - t0 > 10000) {
                assert.fail(`等待逾時: ${name}`)
            }
            await w.delay(5)
        }
    }

    //poll, 查詢至合併結束
    let poll = async(t) => {
        let r = await t.get()
        while (r.state === 'merging') {
            await w.delay(5)
            r = await t.get()
        }
        return r
    }

    //itNext, 需 wsemi 1.9.128 以上才成立之案: 其前之版本對內層取狀態之失敗不帶錯誤碼, 無從判定可否重試; 依已安裝之版本自動啟用
    let ver = JSON.parse(_readFileSync('node_modules/wsemi/package.json', 'utf8')).version
    let [v0, v1, v2] = ver.split('.').map((v) => parseInt(v, 10))
    let bNext = v0 > 1 || (v0 === 1 && (v1 > 9 || (v1 === 9 && v2 >= 128)))
    let itNext = (name, f) => (bNext ? it(name, f) : it.skip(`${name}(需 wsemi 1.9.128 以上, 已安裝者為 ${ver})`, f))

    //各站點: 注入於何檔(第幾次取用, 預設第 1 次)、當時磁碟上有哪些檔、恢復可讀後之正確結果與應用端呼叫次數
    //was, 修正前實測之後果, 供辨識各案所擋者
    let sites = [
        { act: 'push', name: '.error', ext: '.error', files: ['slice', 'merged', 'done', 'error'], was: '以為沒有失敗態而回已完成, 查詢卻得 merge slices failed', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'push', name: '合併檔', ext: '', files: ['merged', 'done'], was: '刪除 .done 並重新合併, 因切片已無而寫 .error', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'push', name: '.done(有失敗態)', ext: '.done', files: ['slice', 'done', 'error'], was: '以附路徑之訊息拒絕', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'push', name: '.done(合併檔之內容已變)', ext: '.done', files: ['slice', 'wrong', 'done'], was: '驗證已寫入 .error 之後才以附路徑之訊息拒絕', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'push', name: '驗證中之合併檔(取狀態)', ext: '', n: 2, files: ['merged', 'done'], was: '以附路徑之訊息拒絕', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'push', name: '驗證中之合併檔(內容)', fn: 'createReadStream', ext: '', files: ['merged'], was: '以附路徑之訊息拒絕', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'get', name: '驗證中之合併檔(取狀態)', ext: '', n: 2, files: ['merged'], was: '以 merge slices failed 終結', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'get', name: '驗證中之合併檔(內容)', fn: 'createReadStream', ext: '', files: ['merged'], was: '以 merge slices failed 終結', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'get', name: '儲存之結果', ext: extRo, files: ['merged', 'done', 'ro'], was: '再次呼叫應用端並覆寫儲存之結果', then: (t) => ['success', `stored ${t.n}`], nApp: 0 },
        { act: 'get', name: '儲存之結果之內容', fn: 'readFileSync', ext: extRo, files: ['merged', 'done', 'ro'], was: '再次呼叫應用端並覆寫儲存之結果', then: (t) => ['success', `stored ${t.n}`], nApp: 0 },
        { act: 'get', name: '.error(只有失敗態)', ext: '.error', files: ['slice', 'error'], was: '回 no merge task', then: () => ['error', 'merge slices failed'], nApp: 0 },
        { act: 'get', name: '.error(與合併檔並存)', ext: '.error', files: ['merged', 'done', 'error'], was: '略過失敗態而呼叫應用端', then: () => ['error', 'merge slices failed'], nApp: 0 },
        { act: 'get', name: '.error 之內容', fn: 'readFileSync', ext: '.error', files: ['slice', 'error'], was: '以 merge slices failed 終結而原因為空', then: () => ['error', 'merge slices failed'], nApp: 0 },
        { act: 'get', name: '合併檔(.done 在)', ext: '', files: ['merged', 'done'], was: '回 merged file already consumed', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'get', name: '合併檔(.done 不在)', ext: '', files: ['merged'], was: '回 no merge task', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'get', name: '.done(合併檔在)', ext: '.done', files: ['merged', 'done'], was: '重新驗證並改寫 .done', then: (t) => ['success', `app ${t.n}`], nApp: 1 },
        { act: 'get', name: '.done(合併檔已移走)', ext: '.done', files: ['done'], was: '回 no merge task', then: () => ['error', 'merged file already consumed'], nApp: 0 },
    ]
    for (let s of sites) {
        for (let code of ['EPERM', 'EBUSY', 'EACCES', 'EMFILE']) {
            it(`${s.act} 時${s.name}讀不到(${code}): 以固定訊息拒絕、檔案不變、應用端 0 次; 恢復後得正確結果(修正前: ${s.was})`, async function() {
                let t = await mkTask(s.files)
                let before = t.snap()
                inj = { fn: s.fn || 'lstatSync', fp: `${t.fp}${s.ext}`, n: s.n || 1, code }

                let err = await errOf(t[s.act]())
                assert.equal(hit >= (s.n || 1), true, '注入點須確被走到')
                assert.deepEqual([err instanceof Error, err.message, err.code], [true, msg, code], JSON.stringify(err))
                await w.delay(50) //否定觀察窗(合併以 setTimeout 1ms 脫勾; 負載只會漏抓不會誤判), 非同步點
                assert.deepEqual(t.snap(), before, '讀不到時磁碟內容不得改變')
                assert.deepEqual([t.nApp(), t.logs], [0, []])

                //恢復可讀: push 者重送後查詢至合併結束, get 者重送查詢(登記若殘留即回 merging 而不合)
                if (s.act === 'push') {
                    assert.equal(typeof await t.push(), 'string')
                }
                let r = s.act === 'push' ? await poll(t) : await t.get()
                assert.deepEqual([r.state, r.msg], s.then(t))
                assert.equal((await t.get()).state, r.state, '再查詢須得同一結果')
                assert.equal(t.nApp(), s.nApp)
                if (s.files.includes('merged')) {
                    assert.equal(_readFileSync(t.fp).equals(t.full), true, '合併檔內容須不變')
                }
            })
        }
    }

    it('失敗態之內容讀得到者照舊: 回失敗態並附原因, 含內容為空者', async function() {
        let t = await mkTask(['error'])
        assert.deepEqual(await t.get(), { state: 'error', msg: 'merge slices failed', reason: `reason ${t.n}`, path: t.fp })
        fs.writeFileSync(`${t.fp}.error`, '')
        assert.deepEqual(await t.get(), { state: 'error', msg: 'merge slices failed', reason: '', path: t.fp })
        assert.equal(t.nApp(), 0)
    })

    it('失敗態於取得狀態之後才被刪除(ENOENT, 他方重新合併): 不再是失敗態, 依其餘各檔判定', async function() {
        for (let [files, want, nApp] of [
            [['merged', 'done', 'error'], (t) => ['success', `app ${t.n}`], 1],
            [['error'], () => ['error', 'no merge task'], 0],
        ]) {
            let t = await mkTask(files)
            hit = 0
            inj = { fn: 'readFileSync', fp: `${t.fp}.error`, n: 1, code: 'ENOENT' }
            let r = await t.get()
            assert.deepEqual([hit, r.state, r.msg, t.nApp()], [1, ...want(t), nApp])
        }
    })

    it('儲存之結果於取得狀態之後才被刪除(ENOENT): 為未儲存, 記錄一則並消費一次', async function() {
        let t = await mkTask(['merged', 'done', 'ro'])
        inj = { fn: 'readFileSync', fp: `${t.fp}${extRo}`, n: 1, code: 'ENOENT' }
        let r = await t.get()
        assert.deepEqual([hit, r.state, r.msg, r.from, t.nApp()], [1, 'success', `app ${t.n}`, 'consumed', 1])
        assert.equal(t.logs.length, 1)
        assert.equal(t.logs[0].startsWith(`can not read stored result ${t.fp}${extRo}: `), true, t.logs[0])
    })

    it('儲存之結果內容毀損(讀得到): 為未儲存, 記錄一則並消費一次, 其後查詢得同一結果', async function() {
        let t = await mkTask(['merged', 'done'])
        fs.writeFileSync(`${t.fp}${extRo}`, 'not a packet')
        let r = await t.get()
        assert.deepEqual([r.state, r.msg, r.from, t.nApp(), t.logs.length], ['success', `app ${t.n}`, 'consumed', 1, 1])
        r = await t.get()
        assert.deepEqual([r.state, r.msg, r.from, t.nApp(), t.logs.length], ['success', `app ${t.n}`, 'stored', 1, 1])

        //已讀得內容而其後之處置拋錯(此處為記錄函數首次即拋): 不是讀不到, 仍為未儲存
        t = await mkTask(['merged', 'done'])
        fs.writeFileSync(`${t.fp}${extRo}`, 'not a packet')
        let nLog = 0
        r = await t.get({
            funLog: () => {
                nLog += 1
                if (nLog === 1) {
                    throw new Error('log failed')
                }
            },
        })
        assert.deepEqual([r.state, r.msg, r.from, t.nApp(), nLog], ['success', `app ${t.n}`, 'consumed', 1, 2])
    })

    it('檔案真的不存在, 或同名者為資料夾: 皆為不在, 各態之回答同以往', async function() {
        let states = [
            { files: [], want: ['error', 'no merge task'] },
            { files: ['done'], want: ['error', 'merged file already consumed'] },
            { files: [], dirs: ['', '.done', '.error', extRo], want: ['error', 'no merge task'] },
            { files: ['done'], dirs: [''], want: ['error', 'merged file already consumed'] },
        ]
        for (let s of states) {
            let t = await mkTask(s.files)
            for (let ext of s.dirs || []) {
                fs.mkdirSync(`${t.fp}${ext}`)
            }
            let r = await t.get()
            assert.deepEqual([r.state, r.msg, t.nApp(), t.logs], [...s.want, 0, []], JSON.stringify(s))
        }

        //push: 皆不存在者照常合併
        let t = await mkTask(['slice'])
        await t.push()
        await waitFor(() => fs.existsSync(`${t.fp}.done`), '.done')
        assert.deepEqual([_readFileSync(t.fp).equals(t.full), t.logs], [true, []])
    })

    it('只取走到之檔: 已能判定者不再取其後各檔之狀態, 故其後各檔讀不到亦不影響', async function() {
        //已儲存 → 只取儲存之結果
        let t = await mkTask(['merged', 'done', 'error', 'ro'])
        seen = []
        assert.equal((await t.get()).msg, `stored ${t.n}`)
        assert.deepEqual(seen, [extRo])

        //失敗態 → 其後之合併檔與 .done 不取
        t = await mkTask(['merged', 'done', 'error'])
        seen = []
        assert.equal((await t.get()).state, 'error')
        assert.deepEqual(seen, [extRo, '.error'])

        //可消費 → 依序取四者
        t = await mkTask(['merged', 'done'])
        seen = []
        assert.equal((await t.get()).state, 'success')
        assert.deepEqual(seen, [extRo, '.error', '', '.done'])

        //合併進行中 → 只取儲存之結果; 其餘讀不到仍回 merging
        t = await mkTask(['slice'])
        await t.push() //返回時合併尚未開始(脫勾), 而登記已在
        inj = { fn: 'lstatSync', fp: `${t.fp}.error`, n: 0, code: 'EPERM' }
        seen = []
        assert.equal((await t.get()).state, 'merging')
        assert.deepEqual([seen, hit], [[extRo], 0])
        inj = null
        await waitFor(() => fs.existsSync(`${t.fp}.done`), '.done')
    })

    it('整檔去重(checkTotalHash)之合併檔讀不到: 回報整檔不在並列出既有切片(由前端重傳), 不動任何檔; 恢復後確認整檔已在', async function() {
        for (let code of ['EPERM', 'EBUSY']) {
            let t = await mkTask(['merged', 'done', 'slice'])
            let before = t.snap()
            inj = { fn: 'lstatSync', fp: t.fp, n: 0, code }
            hit = 0
            let r = await checkTotalHash(t.full.length, t.full.length, t.h, fd)
            assert.equal(hit >= 1, true)
            assert.deepEqual([r.bAllExist, r.bAllHash, r.slks], [false, false, [0]])
            assert.deepEqual(t.snap(), before)
            inj = null
            assert.equal((await checkTotalHash(t.full.length, t.full.length, t.h, fd)).bAllHash, true)
        }
    })

    it('合併(mergeSlices)之切片讀不到: 該次合併失敗, 切片與其他檔不變且無暫存檔; 恢復後合併成功', async function() {
        for (let code of ['EPERM', 'EBUSY']) {
            let t = await mkTask(['slice'])
            let before = t.snap()
            inj = { fn: 'lstatSync', fp: `${t.fp}_0`, n: 1, code }
            hit = 0
            let err = await errOf(mergeSlices(t.h, 1, fd, `${t.fp}.merging`))
            assert.deepEqual([hit, err.message], [1, `fpIn[${t.fp}_0] is not a file`])
            assert.deepEqual(t.snap(), before)
            inj = null
            assert.equal((await mergeSlices(t.h, 1, fd, `${t.fp}.merging`)).hash, t.h)
        }
    })

    it('push 之 .error 與 .done 一直讀不到: 取一次即以固定訊息拒絕, 不刪任何標記, 亦不為此等待重試', async function() {
        for (let ext of ['.error', '.done']) {
            let t = await mkTask(['slice', 'done', 'error'])
            let before = t.snap()
            inj = { fn: 'lstatSync', fp: `${t.fp}${ext}`, n: 0, code: 'EPERM' }
            hit = 0
            let err = await errOf(t.push())
            assert.deepEqual([err.message, err.code, hit], [msg, 'EPERM', 1])
            assert.deepEqual(t.snap(), before)
            inj = null
        }
    })

    it('push 於刪除標記時才讀不到: 暫時者重試而照常合併; 一直讀不到者以固定訊息拒絕(帶碼、不附路徑), 登記已解除, 恢復後重送即合併', async function() {
        let t = await mkTask(['slice', 'done', 'error'])
        inj = { fn: 'lstatSync', fp: `${t.fp}.error`, n: 2, code: 'EMFILE' } //第 1 次為刪除前之取狀態
        assert.equal(typeof await t.push(), 'string')
        assert.equal(hit > 2, true, '刪除須重試')
        assert.deepEqual([(await poll(t)).msg, t.nApp()], [`app ${t.n}`, 1])

        t = await mkTask(['slice', 'done', 'error'])
        hit = 0
        inj = { fn: 'lstatSync', fp: `${t.fp}.done`, n: (k) => k >= 2, code: 'EBUSY' }
        let before = t.snap()
        let err = await errOf(t.push())
        assert.deepEqual([err instanceof Error, err.message, err.code], [true, msg, 'EBUSY'])
        assert.deepEqual([hit >= 8, t.snap(), t.nApp()], [true, before, 0], '重試用盡前後皆不得改動檔案')
        inj = null
        await t.push()
        assert.deepEqual([(await poll(t)).msg, t.nApp()], [`app ${t.n}`, 1])
    })

    it('push 於標記讀得到而刪不掉: 以附路徑與原因之訊息拒絕(與讀不到者分辨), 並帶錯誤碼', async function() {
        let t = await mkTask(['slice', 'done', 'error'])
        let before = t.snap()
        inj = { fn: 'unlinkSync', fp: `${t.fp}.done`, n: 0, code: 'EPERM' }
        let err = await errOf(t.push())
        assert.deepEqual([hit, err.message.startsWith(`can not remove ${t.fp}.done: `), err.code], [7, true, 'EPERM'], err.message)
        assert.deepEqual(t.snap(), before)
    })

    it('驗證途中合併檔被移走(真的刪除, 於取狀態之前或開檔之前): 為不存在 —— 查詢得 no merge task 而不寫任何檔, push 者重新合併', async function() {
        for (let [fn, n] of [['lstatSync', 2], ['createReadStream', 1]]) {
            let t = await mkTask(['merged'])
            hit = 0
            inj = { fn, fp: t.fp, n, run: () => fs.rmSync(t.fp) }
            let r = await t.get()
            assert.deepEqual([hit >= n, r.state, r.msg], [true, 'error', 'no merge task'], fn)
            assert.deepEqual([t.snap(), t.nApp(), t.logs], [{}, 0, []])

            t = await mkTask(['merged', 'slice'])
            hit = 0
            inj = { fn, fp: t.fp, n, run: () => fs.rmSync(t.fp) }
            await t.push()
            inj = null
            r = await poll(t)
            assert.deepEqual([r.state, r.msg, t.nApp()], ['success', `app ${t.n}`, 1], fn)
            assert.equal(_readFileSync(t.fp).equals(t.full), true)
        }
    })

    it('驗證相符而 .done 寫不進去: 不終結, 以附路徑與原因之訊息拒絕並帶錯誤碼, 不寫 .error; 恢復後重送得正確結果', async function() {
        for (let act of ['get', 'push']) {
            let t = await mkTask(['merged'])
            let before = t.snap()
            hit = 0
            inj = { fn: 'writeFileSync', fp: `${t.fp}.done`, n: 1, code: 'EPERM' }
            let err = await errOf(t[act]())
            assert.deepEqual([hit, err.code, err.message.startsWith(`verify merged file[${t.fp}] error: `)], [1, 'EPERM', true], JSON.stringify(err))
            assert.deepEqual([t.snap(), t.nApp()], [before, 0])
            let r = await t[act]()
            if (act === 'push') {
                r = await t.get()
            }
            assert.deepEqual([r.state, r.msg, t.nApp()], ['success', `app ${t.n}`, 1])
        }
    })

    for (let code of ['EPERM', 'EBUSY', 'EACCES', 'EMFILE', 'ENFILE']) {
        it(`合併完成而改名前暫存檔讀不到 1 次(${code}): 重試即完成, 不須重傳(修正前: 以 merge slices failed 終結而切片已刪)`, async function() {
            let t = await mkTask(['slice'])
            inj = { fn: 'lstatSync', fp: `${t.fp}.merging`, n: 1, code }
            await t.push()
            let r = await poll(t)
            assert.deepEqual([hit >= 2, r.state, r.msg, t.nApp(), t.logs], [true, 'success', `app ${t.n}`, 1, []])
            assert.deepEqual(Object.keys(t.snap()), ['', '.done', extRo])
            assert.equal(_readFileSync(t.fp).equals(t.full), true)
        })

        it(`合併結果取雜湊時讀不到 1 次(${code}; 取狀態與開檔): 重試即得雜湊`, async function() {
            for (let fn of ['lstatSync', 'createReadStream']) {
                let t = await mkTask(['slice'])
                hit = 0
                inj = { fn, fp: `${t.fp}.merging`, n: 1, code, when: () => !fs.existsSync(`${t.fp}_0`) } //切片已刪即已合併完成
                let r = await mergeSlices(t.h, 1, fd, `${t.fp}.merging`)
                assert.deepEqual([hit >= 2, r.hash], [true, t.h], fn)
            }
        })

        it(`合併完成而 .done 寫不進去(${code}): 解除前查詢為進行中、合併檔已就位、無 .error; 解除後重試即完成(修正前: 以 merge slices failed 終結)`, async function() {
            let t = await mkTask(['slice'])
            let bHold = true
            inj = { fn: 'writeFileSync', fp: `${t.fp}.done`, n: () => bHold, code }
            await t.push()
            await waitFor(() => hit >= 1, '寫 .done')
            assert.equal((await t.get()).state, 'merging')
            assert.deepEqual(Object.keys(t.snap()), [''], '只有合併檔: 暫存檔已改名, 不得有 .error')
            bHold = false
            let r = await poll(t)
            assert.deepEqual([hit >= 2, r.state, r.msg, t.nApp(), t.logs], [true, 'success', `app ${t.n}`, 1, []])
            assert.deepEqual(Object.keys(t.snap()), ['', '.done', extRo])
            assert.equal(_readFileSync(t.fp).equals(t.full), true)
        })
    }

    it('合併完成而 .done 一直寫不進去: 占用者共試 7 次、非占用與開檔數類(EROFS)者只試 1 次, 其後只記一則診斷(帶碼)而不寫 .error; 仍寫不進去時查詢與 push 皆拒絕而不終結, 恢復後得正確結果', async function() {
        for (let [code, times] of [['EBUSY', 7], ['EROFS', 1]]) {
            let t = await mkTask(['slice'])
            let diags = []
            hit = 0
            inj = { fn: 'writeFileSync', fp: `${t.fp}.done`, n: 0, code }
            await t.push({ diag: Object.assign((label, safe, detail) => diags.push([label, safe, detail().path]), { brief: (err) => ({ errCode: err.code }) }) })
            await waitFor(() => diags.length > 0, '診斷')
            assert.deepEqual([hit, diags], [times, [['can not write .done file', { errCode: code }, `${t.fp}.done`]]])
            for (let act of ['get', 'push']) {
                let err = await errOf(t[act]()) //登記若殘留則為 merging 或 no-op 而不拒絕
                assert.deepEqual([err.code, String(err.message).startsWith(`verify merged file[${t.fp}] error: `)], [code, true], JSON.stringify(err))
            }
            assert.deepEqual([Object.keys(t.snap()), t.nApp()], [[''], 0], '不得寫 .error, 合併檔保留')
            inj = null
            let r = await t.get()
            assert.deepEqual([r.state, r.msg, t.nApp()], ['success', `app ${t.n}`, 1])
            assert.equal(_readFileSync(t.fp).equals(t.full), true)
        }
    })

    //重試期間合併檔被他方改動: 於第 k 次寫 .done 失敗之後、下一次嘗試之前改動; k 為 7 者重試已用盡, 由其後之查詢驗證
    let changes = [
        { name: '改動 1 個位元組', k: 1, change: (full) => Buffer.from(full.map((v, i) => (i === 100 ? v ^ 255 : v))) },
        { name: '截短', k: 1, change: (full) => full.subarray(0, 1000) },
        { name: '改動 1 個位元組', k: 3, change: (full) => Buffer.from(full.map((v, i) => (i === 100 ? v ^ 255 : v))) },
        { name: '截短', k: 6, change: (full) => full.subarray(0, 1000) },
        { name: '改動 1 個位元組', k: 7, change: (full) => Buffer.from(full.map((v, i) => (i === 100 ? v ^ 255 : v))) },
    ]
    for (let { name, k, change } of changes) {
        it(`合併完成而 .done 寫不進去 ${k} 次後, 合併檔被${name}: 不得以 .done 證明其為完成, 以 merge slices failed 終結, 應用端 0 次; 重傳切片後重送即得正確結果${k < 7 ? '(核對前即重試者: 得成功而應用端收到錯的內容)' : ''}`, async function() {
            let t = await mkTask(['slice'])
            let diags = []
            let n = (i) => {
                if (i === k) {
                    fs.writeFileSync(t.fp, change(t.full))
                }
                return i <= k
            }
            inj = { fn: 'writeFileSync', fp: `${t.fp}.done`, n, code: 'EBUSY' }
            await t.push({ diag: Object.assign((label, safe) => diags.push([label, safe]), { brief: (err) => ({ errCode: err.code }) }) })
            let r = await poll(t)
            assert.deepEqual([hit, r.state, r.msg, t.nApp()], [k, 'error', 'merge slices failed', 0], '不符者不得再寫 .done')
            assert.equal(r.reason.includes(`!= fileHash[${t.h}]`), true, r.reason)
            assert.deepEqual(diags, k < 7 ? [['merge slices error', { errCode: undefined }]] : [['can not write .done file', { errCode: 'EBUSY' }]])
            assert.deepEqual(Object.keys(t.snap()), ['', '.error'])
            r = await t.get()
            assert.deepEqual([r.state, r.msg, t.nApp()], ['error', 'merge slices failed', 0], '終結態須穩定')

            //重傳
            inj = null
            fs.writeFileSync(`${t.fp}_0`, t.full)
            await t.push()
            r = await poll(t)
            assert.deepEqual([r.state, r.msg, t.nApp()], ['success', `app ${t.n}`, 1], JSON.stringify([r, t.logs]))
            assert.equal(_readFileSync(t.fp).equals(t.full), true)
        })
    }

    it('合併完成後寫 .done: 首次即成功者不於主執行緒重算合併檔之雜湊, 重試者每次各重算一次; 重算與等待期間查詢仍為進行中、push 不另啟動合併', async function() {
        let t = await mkTask(['slice'])
        opens = []
        await t.push()
        let r = await poll(t)
        assert.deepEqual([r.state, r.msg, opens], ['success', `app ${t.n}`, []])

        t = await mkTask(['slice'])
        let bHold = true
        opens = []
        inj = { fn: 'writeFileSync', fp: `${t.fp}.done`, n: () => bHold, code: 'EBUSY' }
        await t.push()
        await waitFor(() => hit >= 3, '第 3 次寫 .done')
        assert.deepEqual([opens, (await t.get()).state, typeof await t.push(), Object.keys(t.snap())], [['', ''], 'merging', 'string', ['']])
        bHold = false
        r = await poll(t)
        assert.deepEqual([r.state, r.msg, t.nApp(), t.logs, opens.length], ['success', `app ${t.n}`, 1, [], hit - 1])
    })

    it('重試寫 .done 之前合併檔讀不到(取狀態與開檔): 不是不符, 照常重試而完成; 一直讀不到者只記一則診斷而不寫 .error, 恢復後查詢得正確結果', async function() {
        for (let fn of ['lstatSync', 'createReadStream']) {
            for (let bAlways of [false, true]) {
                let t = await mkTask(['slice'])
                let diags = []
                let nRead = 0
                let next = {
                    fn,
                    fp: t.fp,
                    n: () => {
                        nRead += 1
                        return bAlways || nRead === 1
                    },
                    code: 'EMFILE',
                }
                hit = 0
                inj = {
                    fn: 'writeFileSync',
                    fp: `${t.fp}.done`,
                    n: () => {
                        inj = next
                        return true
                    },
                    code: 'EBUSY',
                }
                await t.push({ diag: Object.assign((label, safe) => diags.push([label, safe]), { brief: (err) => ({ errCode: err.code }) }) })
                if (bAlways) {
                    await waitFor(() => diags.length > 0, '診斷')
                    assert.deepEqual(diags, [['can not write .done file', { errCode: 'EMFILE' }]], fn)
                    assert.deepEqual([nRead >= 6, Object.keys(t.snap()), t.nApp()], [true, [''], 0], '首次寫入之後另試 6 次, 不得寫 .error')
                    inj = null
                }
                let r = await poll(t)
                assert.deepEqual([nRead >= 1, r.state, r.msg, t.nApp()], [true, 'success', `app ${t.n}`, 1], fn)
                assert.equal(diags.length, bAlways ? 1 : 0)
                assert.equal(_readFileSync(t.fp).equals(t.full), true)
            }
        }
    })

    it('重試寫 .done 之前合併檔被移走(真的刪除): 不寫任何檔亦不記診斷, 查詢得 no merge task; 重傳切片後重送即合併', async function() {
        let t = await mkTask(['slice'])
        let n = (i) => {
            if (i === 1) {
                fs.rmSync(t.fp)
            }
            return i === 1
        }
        inj = { fn: 'writeFileSync', fp: `${t.fp}.done`, n, code: 'EBUSY' }
        await t.push()
        let r = await poll(t)
        assert.deepEqual([hit, r.state, r.msg, t.nApp(), t.logs, t.snap()], [1, 'error', 'no merge task', 0, [], {}])
        inj = null
        fs.writeFileSync(`${t.fp}_0`, t.full)
        await t.push()
        assert.deepEqual([(await poll(t)).msg, t.nApp()], [`app ${t.n}`, 1])
    })

    it('合併完成而改名前暫存檔一直讀不到: 共試 7 次, 該次合併失敗(原因為固定文字與錯誤碼、診斷帶碼), 暫存檔已刪; 重傳切片後重送即合併', async function() {
        let t = await mkTask(['slice'])
        let codes = []
        inj = { fn: 'lstatSync', fp: `${t.fp}.merging`, n: (k) => k <= 7, code: 'EMFILE' }
        await t.push({ diag: Object.assign((label, safe) => codes.push([label, safe]), { brief: (err) => ({ errCode: err.code }) }) })
        let r = await poll(t)
        assert.deepEqual([r.state, r.msg, r.reason, t.nApp()], ['error', 'merge slices failed', 'operation failed (code EMFILE)', 0])
        assert.deepEqual(codes, [['merge slices error', { errCode: 'EMFILE' }]])
        assert.deepEqual(Object.keys(t.snap()), ['.error'], '切片於合併時已刪, 前端須重傳')
        inj = null
        fs.writeFileSync(`${t.fp}_0`, t.full)
        await t.push()
        assert.deepEqual([(await poll(t)).msg, t.nApp()], [`app ${t.n}`, 1])
    })

    it('合併結果取雜湊時一直讀不到: 共試 7 次後拒絕, 原因之錯誤碼經結構化複製(worker 交回主執行緒)後仍在; 非占用與開檔數類(EIO)者只試 1 次', async function() {
        for (let [code, times] of [['EBUSY', 7], ['EIO', 1]]) {
            let t = await mkTask(['slice'])
            hit = 0
            inj = { fn: 'createReadStream', fp: `${t.fp}.merging`, n: 0, code }
            let err = structuredClone(await errOf(mergeSlices(t.h, 1, fd, `${t.fp}.merging`)))
            assert.deepEqual([hit, err], [times, { message: `operation failed (code ${code})`, code }])
        }
    })

    it('沒有錯誤碼之拒絕原因(缺片)為 Error 而訊息原樣', async function() {
        let t = await mkTask([])
        let err = await errOf(mergeSlices(t.h, 1, fd, `${t.fp}.merging`))
        assert.deepEqual([err instanceof Error, err.message, err.code], [true, `fpIn[${t.fp}_0] is not a file`, undefined])
    })

    itNext('改名與取雜湊時取狀態讀不到 1 次(由 wsemi 之函數取得者): 亦重試而完成', async function() {
        let t = await mkTask(['slice'])
        inj = { fn: 'lstatSync', fp: `${t.fp}.merging`, n: 1, code: 'EBUSY' }
        await t.push()
        let r = await poll(t)
        assert.deepEqual([hit >= 2, r.state, r.msg, t.nApp()], [true, 'success', `app ${t.n}`, 1])

        t = await mkTask(['slice'])
        hit = 0
        inj = { fn: 'lstatSync', fp: `${t.fp}.merging`, n: 1, code: 'EBUSY', when: () => !fs.existsSync(`${t.fp}_0`) }
        r = await mergeSlices(t.h, 1, fd, `${t.fp}.merging`)
        assert.deepEqual([hit >= 2, r.hash], [true, t.h])
    })

    itNext('第 2 片以後之切片讀不到: 於併入任何切片之前即失敗, 切片皆在', async function() {
        let t = await mkTask(['slice'])
        fs.writeFileSync(`${t.fp}_1`, 'slice 1')
        let before = t.snap()
        inj = { fn: 'lstatSync', fp: `${t.fp}_1`, n: 2, code: 'EBUSY' }
        let err = structuredClone(await errOf(mergeSlices(t.h, 2, fd, `${t.fp}.merging`)))
        assert.deepEqual([hit >= 2, err.code], [true, 'EBUSY'], JSON.stringify(err))
        assert.deepEqual(t.snap(), before)
    })

    itNext('合併目標為資料夾: 該次合併失敗, 原因之錯誤碼(EISDIR)經結構化複製後仍在, 切片與該資料夾皆在', async function() {
        let t = await mkTask(['slice'])
        let fpm = `${t.fp}.merging`
        fs.mkdirSync(fpm)
        fs.writeFileSync(path.join(fpm, 'keep.txt'), 'keep')
        let err = structuredClone(await errOf(mergeSlices(t.h, 1, fd, fpm)))
        assert.equal(err.code, 'EISDIR', JSON.stringify(err))
        assert.deepEqual([typeof err.message, err.message.includes(fd)], ['string', false])
        assert.deepEqual([_readFileSync(path.join(fpm, 'keep.txt'), 'utf8'), _readFileSync(`${t.fp}_0`).equals(t.full)], ['keep', true])
        fs.rmSync(fpm, { recursive: true })
    })

    it('檔名過長(ENAMETOOLONG)為不存在: 查詢得終結之回答而非可重送之失敗; 其餘各檔照常判定', async function() {
        //真檔案系統: 隊列段皆合於 isSafeId 而組成之檔名逾單一檔名之上限(所回之碼依平台而異: Linux 為 ENAMETOOLONG, Windows 為 ENOENT)
        let t = await mkTask([])
        let r = await mmg.get(`${'a'.repeat(128)}|${'b'.repeat(128)}|${t.h}`, fd, {})
        assert.deepEqual([r.state, r.msg], ['error', 'no merge task'])

        //注入: 各平台皆得 ENAMETOOLONG
        for (let [ext, files, want] of [
            [extRo, [], ['error', 'no merge task']],
            [extRo, ['error'], ['error', 'merge slices failed']],
            [extRo, ['merged', 'done'], ['success', null]],
            ['', ['done'], ['error', 'merged file already consumed']],
        ]) {
            t = await mkTask(files)
            hit = 0
            inj = { fn: 'lstatSync', fp: `${t.fp}${ext}`, n: 0, code: 'ENAMETOOLONG' }
            r = await t.get()
            assert.deepEqual([hit, r.state, r.msg], [1, want[0], want[1] === null ? `app ${t.n}` : want[1]])
        }
    })

})
