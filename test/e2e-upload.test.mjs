import assert from 'assert'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import w from 'wsemi'
import setup from './tools/e2e-setup.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts

let { HOST, projRoot, launchBrowser, buildClientBundle, writePage, startServer, registerCleanup } = setup

registerCleanup()


/**
 * e2e: 瀏覽器端 upload (切片上傳)
 *
 * 真實 user path (技能 §2.3):
 *   ①開啟載入 w-conver-hapi client 之頁面
 *   ②使用者取得 File(此處以 File 建構子造出, 等同 <input type=file> 選檔之結果)
 *   ③呼叫 wo.upload(filename, file, cbProgress)
 *   ④觀察進度序列
 *   ⑤觀察 promise 之 resolve/reject
 *   ⑥後端副作用: 伺服器 upload 事件收到合併後之檔案
 *
 * 變體覆蓋 (技能 §2.1 第6維): 單切片 / 多切片 / 中文檔名 / 重複內容去重
 *   檔案於磁碟上之變動(帳本 R29; 經 <input type=file> 選真實檔案): 選檔後未改動(含空檔);
 *   選檔後、上傳途中兩個時點 × 刪除 / 清空 / 縮短 / 增長 / 同長改寫; 對照: 檔案未改動而切片請求斷線
 */
describe('e2e-upload', function() {

    let port = portOf('e2e-upload')
    let baseUrl = `http://${HOST}:${port}`
    let sizeSlice = 64 * 1024 //縮小切片, 使小檔亦能造出多切片情境
    let pathUploadTemp = path.resolve(projRoot, 'test', '_tmp', 'uploadTemp-e2e-upload')
    let wsv = null
    let browser = null
    let urlPage = ''

    //rsv, 記錄伺服器端收到的上傳結果
    let rsv = []

    //reqs, 記錄伺服器端收到之請求(handler 事件之 api); onHandler, 收到請求當下之觸發
    let reqs = []
    let onHandler = null

    //md5
    let md5 = (buf) => {
        return crypto.createHash('md5').update(buf).digest('hex')
    }

    //mkU8a, 與頁面內造法一致
    let mkU8a = (n, seed) => {
        let u8a = new Uint8Array(n)
        for (let i = 0; i < n; i++) {
            u8a[i] = (i + seed) % 251
        }
        return u8a
    }

    before(async function() {
        this.timeout(180000) //首次須打包 bundle

        await buildClientBundle()

        urlPage = writePage('e2e-upload.html', `
let mk = (o) => new WConverhpClient({
    url: location.origin,
    apiName: 'api',
    sizeSlice: ${sizeSlice},
    getToken: () => 'token-for-test',
    ...o,
})

let cat = async (fn) => {
    try {
        return { state: 'resolve', msg: await fn() }
    }
    catch (e) {
        return { state: 'reject', msg: e }
    }
}

//mkFile, 以 File 建構子造出等同使用者選檔之結果
let mkFile = (n, seed, name) => {
    let u8a = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
        u8a[i] = (i + seed) % 251
    }
    return new File([u8a], name)
}

window.tUpload = async (n, seed, name, o) => {
    let wo = mk(o || {})
    wo.on('error', () => {})
    let evs = []
    let file = mkFile(n, seed, name)
    let r = await cat(() => wo.upload(file.name, file, (m) => evs.push({ prog: Math.floor(m.prog), p: m.p, m: m.m })))
    return { state: r.state, msg: r.state === 'resolve' ? r.msg : String(r.msg), evs }
}

//tUploadPicked, 上傳由檔案輸入框選入之 File; 呼叫 upload 前不讀 size 與 lastModified(瀏覽器於首次讀取時才記下檔案之大小與修改時間, 先讀即測不出選檔後之改動)
window.tUploadPicked = async (o) => {
    let traces = []
    let wo = mk({ onTrace: (e) => traces.push(e.type), ...o })
    let errs = []
    wo.on('error', (e) => errs.push(e))
    let r = await cat(() => wo.upload('picked.bin', document.querySelector('#picked').files[0]))
    return { ...r, errs, nWait: traces.filter((v) => v === 'retry-wait').length, nRetry: traces.filter((v) => v === 'retry').length }
}
`)

        wsv = await startServer({
            port,
            apiName: 'api',
            pathUploadTemp,
            sizeSlice,
            verifyConn: async({ authorization }) => {
                let token = w.strdelleft(authorization, 7) //刪除 Bearer
                return w.isestr(token)
            },
        })

        wsv.on('upload', (input, pm) => {
            try {
                //讀取合併後檔案, 記錄其內容雜湊供比對
                //注意: 此處不刪除檔案, 因去重測試須依賴伺服器已存在該檔
                let b = fs.readFileSync(input.path)
                rsv.push({
                    from: input.from,
                    filename: input.filename,
                    size: b.length,
                    hash: md5(b),
                })
                pm.resolve({ filename: input.filename, size: b.length })
            }
            catch (err) {
                pm.reject('upload error')
            }
        })
        wsv.on('error', () => {})
        wsv.on('handler', (d) => {
            reqs.push(d.api)
            if (onHandler) {
                onHandler(d)
            }
        })

    })

    after(function() {
        if (wsv) {
            wsv.stop()
        }

        //清除本檔之上傳暫存夾
        //why 於 after 而非 beforeEach: 末條「重複上傳須去重」依賴同一次執行內之殘留
        //why 本檔自己清: e2e-setup 之收尾只刪該行程之子夾 e2e-<pid>(--parallel 下不可刪整個 test/_tmp, 會清掉他人正在用者), 不含此夾;
        //  不清則**下一次執行**時合併檔仍在, 多切片案例改走去重路徑而斷言失敗(實測 from 得 check-total-hash)
        try {
            fs.rmSync(pathUploadTemp, { recursive: true, force: true })
        }
        catch (err) {}
    })

    //每 case fresh browser (技能 §6)
    beforeEach(async function() {
        browser = await launchBrowser()
    })

    afterEach(async function() {
        if (browser) {
            await browser.close()
            browser = null
        }
    })

    //openPage
    let openPage = async() => {
        let page = await browser.newPage()
        await page.goto(`${baseUrl}${urlPage}`, { waitUntil: 'load' })
        return page
    }

    //assertProgress, 進度序列之共同檢核
    let assertProgress = (evs) => {
        assert.strict.deepEqual(evs.length > 0, true)
        assert.strict.deepEqual([...new Set(evs.map((v) => v.m))], ['upload'])
        let bMono = true
        for (let i = 1; i < evs.length; i++) {
            if (evs[i].prog < evs[i - 1].prog) {
                bMono = false
            }
        }
        assert.strict.deepEqual(bMono, true)
        assert.strict.deepEqual(evs[evs.length - 1].prog, 100)
        assert.strict.deepEqual(evs.every((v) => typeof v.p === 'number'), true)
    }

    it('單一切片(小於sizeSlice)之File上傳後, 伺服器所得內容須與來源一致', async function() {
        let page = await openPage()

        let n = 10 * 1024
        let seed = 3
        let n0 = rsv.length
        let r = await page.evaluate(({ n, seed }) => window.tUpload(n, seed, 'small.bin'), { n, seed })

        assert.strict.deepEqual(r.state, 'resolve')
        assert.strict.deepEqual(rsv.length, n0 + 1)

        let last = rsv[rsv.length - 1]
        assert.strict.deepEqual(last.size, n)
        assert.strict.deepEqual(last.hash, md5(Buffer.from(mkU8a(n, seed))))
        assert.strict.deepEqual(r.msg.filename, 'small.bin')
    })

    it('多切片(大於sizeSlice)之File上傳後, 伺服器所得內容須與來源一致且進度遞增至100', async function() {
        let page = await openPage()

        let n = sizeSlice * 5 + 123 //5片多一點, 確保切片與合併路徑被走到
        let seed = 7
        let n0 = rsv.length
        let r = await page.evaluate(({ n, seed }) => window.tUpload(n, seed, 'multi.bin'), { n, seed })

        assert.strict.deepEqual(r.state, 'resolve')
        assert.strict.deepEqual(rsv.length, n0 + 1)

        let last = rsv[rsv.length - 1]
        assert.strict.deepEqual(last.size, n)
        assert.strict.deepEqual(last.hash, md5(Buffer.from(mkU8a(n, seed))))
        assert.strict.deepEqual(last.from, 'merge-slices-get')

        assertProgress(r.evs)
    })

    it('中文檔名上傳須可正常處理', async function() {
        let page = await openPage()

        let n = sizeSlice * 2
        let seed = 13
        let r = await page.evaluate(({ n, seed }) => window.tUpload(n, seed, '中文檔名 測試.bin'), { n, seed })

        assert.strict.deepEqual(r.state, 'resolve')
        let last = rsv[rsv.length - 1]
        assert.strict.deepEqual(last.filename, '中文檔名 測試.bin')
        assert.strict.deepEqual(last.hash, md5(Buffer.from(mkU8a(n, seed))))
    })

    it('重複上傳相同內容時, 伺服器須以既有檔案去重', async function() {
        let page = await openPage()

        let n = sizeSlice * 3
        let seed = 17

        let r1 = await page.evaluate(({ n, seed }) => window.tUpload(n, seed, 'dup.bin'), { n, seed })
        let a1 = rsv[rsv.length - 1]

        let r2 = await page.evaluate(({ n, seed }) => window.tUpload(n, seed, 'dup.bin'), { n, seed })
        let a2 = rsv[rsv.length - 1]

        assert.strict.deepEqual(r1.state, 'resolve')
        assert.strict.deepEqual(r2.state, 'resolve')
        assert.strict.deepEqual(a1.hash, md5(Buffer.from(mkU8a(n, seed))))
        assert.strict.deepEqual(a2.hash, a1.hash)
        assert.strict.deepEqual(a2.from, 'check-total-hash') //第2次應走去重路徑
    })

    //waitRegistered, 選檔後即將改動磁碟上之檔案者, 改動前先呼叫: 讓頁面讀取該檔一次, 使瀏覽器確已登記其選檔當下之狀態
    //why: setInputFiles 返回時瀏覽器未必已登記檔案; 主機忙碌時可能於檔案被清空之後才登記, 等同使用者選了一個空檔, 照常上傳成功是正確行為而非缺陷
    //只讀內容, 不得碰 size 與 lastModified: 讀過者不再重現「new Blob([file]) 大小為 0 而讀取成功」之缺陷, 本檔各「檔案消失」案即失去鑑別力
    let waitRegistered = (page) => page.evaluate(async () => (await document.querySelector('#picked').files[0].arrayBuffer()).byteLength)

    //pick, 以真實檔案經檔案輸入框選檔後交 fun 處理, 結束即刪檔
    //不可改用 new File([...]) 造檔: 其內容在記憶體內, 不會因磁碟上之檔案改變而讀不到
    //修改時間設為過去: 使其後之改動必得不同之修改時間(大小與修改時間皆未變者, 瀏覽器視為未改動)
    let pick = async(buf, fun) => {
        let page = await openPage()
        await page.evaluate(() => {
            let ele = document.createElement('input')
            ele.type = 'file'
            ele.id = 'picked'
            document.body.appendChild(ele)
        })
        let fd = path.resolve(projRoot, 'test', '_tmp', `picked-e2e-upload-${process.pid}`)
        let fp = path.join(fd, 'picked.bin')
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(fp, buf)
        try {
            let t = new Date(Date.now() - 60 * 1000)
            fs.utimesSync(fp, t, t)
            await page.setInputFiles('#picked', fp)
            return await fun(page, fp)
        }
        finally {
            onHandler = null
            fs.rmSync(fd, { recursive: true, force: true })
        }
    }

    let kpDisk = {
        '刪除': (fp) => fs.rmSync(fp),
        '清空': (fp) => fs.writeFileSync(fp, ''),
        '縮短': (fp, buf) => fs.writeFileSync(fp, buf.subarray(0, buf.length / 2)),
        '增長': (fp, buf) => fs.writeFileSync(fp, Buffer.concat([buf, buf])),
        '同長改寫': (fp, buf) => fs.writeFileSync(fp, Buffer.alloc(buf.length, 251)),
    }

    //排在下列「檔案消失」各案之前: 若其以 0 位元組上傳成功(改前之缺陷), 留下之空檔會使本案之空檔走去重
    it('選檔後未改動之檔案(含真正之空檔)須照常上傳, 空檔第二次上傳走去重', async function() {
        for (let [n, from] of [[1000, 'merge-slices-get'], [0, 'merge-slices-get'], [0, 'check-total-hash']]) {
            let n0 = rsv.length
            let buf = Buffer.from(mkU8a(n, 29))
            let r = await pick(buf, (page) => page.evaluate(() => window.tUploadPicked()))
            assert.strict.deepEqual(r.state, 'resolve')
            assert.strict.deepEqual(r.errs, [])
            assert.strict.deepEqual(rsv.length, n0 + 1)
            let last = rsv[rsv.length - 1]
            assert.strict.deepEqual({ size: last.size, hash: last.hash, from: last.from }, { size: n, hash: md5(buf), from })
        }
    })

    for (let k of Object.keys(kpDisk)) {
        it(`選檔後檔案被${k}時, 上傳須以訊息字串拒絕且恰發一則 error 事件, 伺服器不得收到任何請求`, async function() {
            let n0 = rsv.length
            let buf = Buffer.from(mkU8a(1000, 23))
            let r = await pick(buf, async(page, fp) => {
                assert.strict.deepEqual(await waitRegistered(page), buf.length)
                kpDisk[k](fp, buf)
                reqs = []
                return await page.evaluate(() => window.tUploadPicked({ retryUpload: 1 }))
            })
            assert.strict.deepEqual(r.state, 'reject')
            assert.strict.deepEqual(typeof r.msg === 'string' && r.msg !== '', true)
            assert.strict.deepEqual(r.errs, [r.msg])
            assert.strict.deepEqual(r.nWait, 0)
            assert.strict.deepEqual(reqs, [])
            assert.strict.deepEqual(rsv.length, n0)
        })
    }

    for (let k of Object.keys(kpDisk)) {
        it(`上傳途中(第一片抵達伺服器時)檔案被${k}: 恰一則 error 事件、不重試, 訊息為檔案讀取之錯誤而非網路錯誤`, async function() {
            let n0 = rsv.length
            let buf = Buffer.from(mkU8a(sizeSlice * 8 + 5, 31 + Object.keys(kpDisk).indexOf(k)))
            let bDone = false
            let r = await pick(buf, async(page, fp) => {
                onHandler = (d) => {
                    if (d.api === 'apiUploadSlice' && !bDone) {
                        bDone = true
                        kpDisk[k](fp, buf)
                    }
                }
                return await page.evaluate(() => window.tUploadPicked({ retryUpload: 2 }))
            })
            assert.strict.deepEqual(bDone, true, '前提: 切片已開始送出')
            assert.strict.deepEqual(r.state, 'reject')
            assert.strict.deepEqual(typeof r.msg, 'string')
            assert.strict.deepEqual(/Network Error/i.test(r.msg), false, r.msg)
            assert.strict.deepEqual(/could not be read|could not be found/i.test(r.msg), true, r.msg)
            assert.strict.deepEqual(r.errs, [r.msg])
            assert.strict.deepEqual({ nWait: r.nWait, nRetry: r.nRetry }, { nWait: 0, nRetry: 0 })
            assert.strict.deepEqual(rsv.length, n0)
        })
    }

    it('上傳途中斷線而檔案未改動: 照常重試 retryUpload 次、每次嘗試一則, 訊息為網路錯誤', async function() {
        let buf = Buffer.from(mkU8a(sizeSlice * 4 + 5, 41))
        let r = await pick(buf, async(page) => {
            await page.route('**/api/slc', (route) => route.abort('connectionreset')) //只使切片請求斷線
            return await page.evaluate(() => window.tUploadPicked({ retryUpload: 1 }))
        })
        assert.strict.deepEqual(r.state, 'reject')
        assert.strict.deepEqual(/^Network Error/.test(r.msg), true, r.msg)
        assert.strict.deepEqual(r.errs, [r.msg, r.msg])
        assert.strict.deepEqual({ nWait: r.nWait, nRetry: r.nRetry }, { nWait: 1, nRetry: 1 })
    })

})
