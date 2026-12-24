/**
 * e2e 共用層 (不帶 .test. 中綴, 避免被 runner 當測試檔抓取)
 *
 * 本專案之 e2e 定位說明(技能[role-coder-for-test-e2e] §0 勘查結果):
 *   w-conver-hapi 於瀏覽器端**沒有 UI**, 它是傳輸函式庫, 對外只有 execute / upload / download 三個 JS API。
 *   故技能中「標準圖 / 紅框 / pixel baseline / 操作手冊用圖」(§7)、「截圖穩定性 / 假時鐘 / 遮罩」(§8)、
 *   「真鍵盤滑鼠 act」(§4)、「多語覆蓋」(§2.1 第4維) 皆不適用, 只採通用原則:
 *   §2.1 第1/3/5/6 維、§5 assert 走使用者觀察、§6 每 case fresh browser、§9 lifecycle 對稱性、§9.3 端點常數。
 *   對應之條件式 adapter C4/C5/C6/C7/C8/C9/C10/C12/C13/C15 一律不適用。
 *
 * e2e 存在的理由: 「前端對後端」是本套件兩大模式之一, 而瀏覽器端走的是 rollup 打包後之 UMD,
 * 其相依解析(package.json browser 欄位)與 node 端不同, api-*.test.mjs 測不到該路徑。
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import wpw from 'w-playwright'
import rollupFile from 'w-package-tools/src/rollupFile.mjs'
import WConverhpServer from '../../src/WConverhpServer.mjs'


//projRoot, 以模組所在位置推導專案根, 不依賴 cwd
//(輸出落在模組所在資料夾之情境, 須用 fileURLToPath, 不可用 new URL().pathname)
let projRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

//fdTmp, 測試中介資料一律落 test/_tmp/ (已 gitignore), 不可用專案 ./tmp/ (該處為代理暫存區, 隨時會被清除)
let fdTmp = path.resolve(projRoot, 'test', '_tmp')

//fdTmpProc, 本行程專屬之中介夾; 本模組產生之 bundle 與頁面一律落於此
//why: mocha 之 --parallel 使測試檔分散於數個 worker process 執行, 各 worker 同時打包到同一路徑會互相覆蓋
//  (實測頁面載入到寫入中之半成品, 報 window.tUpload is not a function), 刪除整個 test/_tmp 亦會清掉他人正在使用者;
//故各行程各用一個子夾, 收尾只刪自己的
//同一 worker 會依序執行多個測試檔, 而本模組於一個行程內只載入一次: 子夾與打包結果由這些檔共用, 收尾則須由每個檔各自登記(見 registerCleanup)
let fdTmpProc = path.resolve(fdTmp, `e2e-${process.pid}`)

//host, 一律用 127.0.0.1 不用 localhost
//(localhost 先試 IPv6 ::1, 而 server 常只綁 IPv4, 瀏覽器每次連線會多數百 ms)
let HOST = '127.0.0.1'

//nameBundle, 打包後之 UMD 檔名與其 window 全域名
let nameBundle = 'w-conver-hapi-client-e2e'


/**
 * 唯一啟動瀏覽器出口 (契約 C1): 一律經 w-playwright, 不直接用 playwright / playwright-core (帳本 R31)
 * 本專案無 pixel 比對, 故不需確定性渲染旗標組(技能 §8.4 之適用前提是像素比對)
 *
 * why 經 w-playwright: Windows 上 Chromium 153 起每啟動一個新根行程即替目前使用者呼叫一次 LogonUser (錯誤密碼次數 +1, 10 分鐘內 10 次鎖帳號);
 *   w-playwright 於每次啟動把 Playwright 預設與守門功能合併為恰一串 --disable-features。
 * 無頭且不指定通道/執行檔 => Playwright 受管之 headless shell (本即不觸發); 不得改為 channel:'chrome' 等真瀏覽器 (每 case 啟動一次, 全套約 43 次)。
 * 受管瀏覽器未安裝時 E_BROWSER_MISSING, 取得: `await wpw.ensureChromium()` (不用 `npx playwright install`); 離線以 PLAYWRIGHT_BROWSERS_PATH (須在載入前設定)。
 * 接線與盤點由 test/unit-pwWiring.test.mjs 鎖定。
 */
async function launchBrowser() {
    return await wpw.launchChromium({ headless: true })
}


/**
 * 由現行 src 打包出瀏覽器可載入之 UMD (契約: 專案特化)
 *
 * why 打包而不用 dist/: dist 是另行產製之發佈產物, 與當前 src 可能不同步;
 * e2e 要驗的是「現在 src 在瀏覽器環境的行為」, 故每輪測試自 src 打包。
 * 以 module 層 promise 快取, 產物仍在時沿用; --parallel 下前一個檔收尾時已刪除產物, 同一行程之下一個檔即重新打包(約數秒)。
 */
let pmBundle = null
function buildClientBundle() {

    //fpBundle, 落於本行程專屬之中介夾(見 fdTmpProc)
    let fpBundle = path.resolve(fdTmpProc, `${nameBundle}.umd.js`)

    //check, 已在打包或已打包完成則直接沿用
    //須同時確認產物仍存在, 否則若中介資料夾被清除, 沿用快取會讓頁面載入不到 bundle
    if (pmBundle !== null && fs.existsSync(fpBundle)) {
        return pmBundle
    }

    let core = async() => {

        //mkdir
        fs.mkdirSync(fdTmpProc, { recursive: true })

        //於本行程之中介夾產生 re-export 入口後打包, 不複製 src 檔案: 複製會使 client 內之相對 import(./sanitizeFilename.mjs 等)解析不到;
        //入口檔名決定 UMD 之全域名, 故沿用 nameBundle。相對層數為 test/_tmp/e2e-<pid>/ 回專案根, 故為三層
        let fnTmp = `${nameBundle}.mjs`
        fs.writeFileSync(path.resolve(fdTmpProc, fnTmp), `export { default } from '../../../src/WConverhpClient.mjs'\n`, 'utf8')

        //rollup, runin 須為 browser, 與 toolg/gDistRollup.mjs 之 client 設定一致
        await rollupFile({
            fn: fnTmp,
            fdSrc: fdTmpProc,
            fdTar: fdTmpProc,
            globals: { path: 'path', fs: 'fs', stream: 'stream' },
            external: ['worker_threads', 'path', 'fs', 'stream'],
            runin: 'browser',
            bLog: false,
        })

        //check
        if (!fs.existsSync(fpBundle)) {
            throw new Error(`打包失敗, 找不到 ${fpBundle}`)
        }

        return fpBundle
    }

    pmBundle = core()

    return pmBundle
}


/**
 * 產生測試頁面, 內含已載入之 client bundle
 * 頁面由伺服器之靜態路由供應, 與 API 同源, 故無 CORS 與 <a download> 之限制
 */
function writePage(fnPage, scriptBody) {

    //mkdir
    fs.mkdirSync(fdTmpProc, { recursive: true })

    //dirUrl, 頁面與 bundle 皆落於本行程之子夾, 故 URL 亦帶該層(見 fdTmpProc)
    let dirUrl = `/test/_tmp/e2e-${process.pid}`

    let html = `<!DOCTYPE html>
<html lang="zh-tw">
<head>
<meta charset="utf-8">
<title>${fnPage}</title>
<script src="${dirUrl}/${nameBundle}.umd.js"></script>
</head>
<body>
<script>
let WConverhpClient = window['${nameBundle}']
${scriptBody}
</script>
</body>
</html>
`
    let fp = path.resolve(fdTmpProc, fnPage)
    fs.writeFileSync(fp, html, 'utf8')

    return `${dirUrl}/${fnPage}`
}


/**
 * 啟動測試用伺服器 (契約 C2)
 * 每個 e2e 檔各自起停自己的 server 與 port, 不共用, 故不需 reuse 偵測
 */
async function startServer(opt = {}) {

    //new
    let wsv = new WConverhpServer({
        pathStaticFiles: '.', //須供應 test/_tmp 下之頁面與 bundle
        ...opt,
    })

    //待伺服器就緒: 以其 ready(已開始監聽且建構期事件已派發; 啟動失敗為 false)為同步點, 不以固定毫秒等待(帳本 R30)
    let bReady = await wsv.ready
    if (bReady !== true) {
        throw new Error('startServer: 伺服器未能啟動(埠被占用或選項無效, 見其 error 事件)')
    }

    return wsv
}


/**
 * 收集頁面之 console 訊息 (契約: 專案特化)
 *
 * 每則記 { type, text, args }: text 為 Playwright 之 msg.text()(隨版本而異之文字化表示, 不用於斷言引數內容),
 * args 為各引數之 jsonValue()(原始值為其值, 物件為其結構化內容; 序列化失敗者為 null)——斷言一律依 args 判定「物件引數有哪些鍵與值」,
 * 不依 text 對物件之展開寫法(該寫法隨 Playwright／Chromium 版本改變)。
 * settle(): 回傳全部已到達之訊息; 先以一次頁內往返作同步點(CDP 事件依序到達, 此往返之前已發出之 console 事件皆已收到, 不以固定毫秒等待), 再等各 jsonValue 完成。
 * 須在頁面載入前呼叫(page.on 於 goto 之前掛)。
 */
function collectConsole(page) {
    let msgs = []
    let pend = []
    page.on('console', (m) => {
        let rec = { type: m.type(), text: m.text(), args: null }
        msgs.push(rec)
        pend.push(Promise.all(m.args().map((a) => a.jsonValue())).then((vs) => {
            rec.args = vs
        }, () => {
            rec.args = null
        }))
    })
    let settle = async() => {
        await page.evaluate(() => 0)
        await Promise.all(pend)
        return msgs
    }
    return { settle }
}


/**
 * 清除本行程之中介資料
 * 只刪本模組於本行程建立者(test/_tmp/e2e-<pid>/), 不動 fixture (test/1mb.7z 等), 亦不動他人之中介資料
 *
 * why 不刪整個 test/_tmp: `--parallel` 下數個 worker process 同時執行不同之測試檔 ——
 * 刪整個資料夾會使先結束者清掉他人正在使用之 bundle 與頁面, 連 api 測試之上傳暫存夾(同在 test/_tmp 下)亦一併刪除
 */
function cleanup() {
    try {
        fs.rmSync(fdTmpProc, { recursive: true, force: true })
    }
    catch (err) {}
}


/**
 * 登記收尾: 每個 e2e-*.test.mjs 於檔案頂層各呼叫一次(由 test/unit-ruleSites.test.mjs 鎖住)
 *
 * why 由測試檔呼叫而非於本模組載入時登記: --parallel 下每個測試檔各有自己的 root suite, 而同一 worker 依序執行多個檔時本模組只載入一次,
 * 載入時登記者只屬第一個 e2e 檔; 其後之檔重新打包所產生之子夾無人清除(實測每輪殘留數個 e2e-<pid>)
 */
function registerCleanup() {
    globalThis.after(function() {
        cleanup()
    })
}


//r, 本檔對 e2e 測試提供之能力(各成員之用途)
//  HOST             伺服器與頁面所用之主機位址(一律 127.0.0.1)
//  projRoot         專案根目錄之絕對路徑, 供測試組出 test/pics 等資產路徑
//  launchBrowser    取一個經 w-playwright 啟動之無頭 chromium(headless shell, 含守門參數; 每 case 各開一個)
//  buildClientBundle 打包瀏覽器端 client 供頁面載入(首次呼叫才真的打包)
//  writePage        寫出一個載入 client 之測試頁, 回傳其網址路徑
//  startServer      起一個 WConverhpServer 並等其就緒(wsv.ready, 不以固定毫秒等待)
//  collectConsole   收集頁面之 console 訊息(含各引數之 jsonValue), 回 { settle }
//  registerCleanup  登記本行程中介夾之收尾, 每個 e2e 檔於檔案頂層各呼叫一次
//why cleanup 不在此列: 其只由 registerCleanup 使用, 測試檔不需自行呼叫(帳本 R23)
let r = {
    HOST,
    projRoot,
    launchBrowser,
    buildClientBundle,
    writePage,
    startServer,
    collectConsole,
    registerCleanup,
}


export default r
