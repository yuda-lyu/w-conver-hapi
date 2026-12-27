import get from 'lodash-es/get.js'
import isfun from 'wsemi/src/isfun.mjs'
import pmRetry from 'wsemi/src/pmRetry.mjs'


//codesBusy, 暫時性錯誤碼(稍後再試即可能成功者), 兩類:
//  占用: Windows 上目標或原檔被他行程開著(防毒、索引、合併中之 worker)時改名、刪除、讀取與寫入暫時失敗之碼, 同 wsemi 之 Safe 系
//  開檔數過多: 行程(EMFILE)或系統(ENFILE)之開檔數達上限, 他處關檔後即解除
let codesBusy = ['EPERM', 'EBUSY', 'EACCES', 'EMFILE', 'ENFILE']

//waits, 第 n 次失敗後之等待毫秒: 合計 3150ms, 共 7 次嘗試; 有人等待其結果者(改名、合併結果之雜湊、合併完成標記之寫入)以此為限, 用盡即依各站點之失敗處置
let waits = [50, 100, 200, 400, 800, 1600]

//waitsBackground, 無人等待其結果者(刪除暫存檔)於 waits 用盡後續等之毫秒: 再 22400ms、3 次嘗試
//why: 防毒於主機忙碌時可占用新檔達數秒, 以 waits 為限即放棄者, 該暫存檔永久留在使用端之資料夾; 多等不影響任何回應
let waitsBackground = [3200, 6400, 12800]


//delayBackground, 等待而不使行程因此延後結束(瀏覽器之 setTimeout 回傳數字, 無 unref)
let delayBackground = (ms) => {
    return new Promise((resolve) => {
        let t = setTimeout(resolve, ms)
        if (isfun(get(t, 'unref'))) {
            t.unref()
        }
    })
}


/**
 * 檔案操作(改名、刪除、讀取、寫入)遇占用或開檔數過多之錯誤時, 以非同步等待有上限地重試
 *
 * why 不直接用 wsemi 之 fsRenameFileSafe / fsDeleteFileSafe 之內建重試: 其等待為同步阻塞(預設 3 次重試實測約 325ms, 1 次約 63ms),
 * 於伺服器主執行緒即擋住全部請求; 故等待一律移到此處之計時器, 單次嘗試由呼叫端給(使用該二函數者須給 retries: 0)。
 * 重試之流程(次數上限、最後一次之原因原樣拒絕)由 wsemi 之 pmRetry 持有, 此處只給本套件之判定與間隔。
 *
 * 本檔會隨 client 打包給瀏覽器, 不得匯入 Node 內建模組, 亦不得匯入 wsemi 之 fs* 函數。
 * 首次嘗試於呼叫當下同步執行(client 之中止須於 abort() 之同步期間刪除暫存檔, 依賴此性質; test/unit-retryOnBusy.test.mjs 鎖住)。
 *
 * @param {Function} fun 輸入單次嘗試函數, 格式為(n)=>{}, n 為第幾次嘗試(由 1 起算), 可為同步或 async 函數; 失敗以拋錯或 reject 表達, 錯誤物件之 code 供判定
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {Function} [opt.canRetry=()=>true] 輸入遇上述錯誤時是否重試之判定函數, 供呼叫端排除「同碼而非占用」者(如 Windows 上目標為資料夾時改名亦回 EPERM)
 * @param {Function} [opt.wait=null] 輸入等待函數(ms)=>Promise, 供呼叫端以可中止之延遲代之; 其 reject 即停止重試並以該原因 reject
 * @param {Boolean} [opt.background=false] 輸入是否無人等待其結果, 為 true 者於 7 次嘗試用盡後續試 3 次(其等待之計時器不使行程延後結束)
 * @returns {Promise} 回傳 Promise, resolve 為成功之該次之值, reject 為最後一次之原因(原樣)
 */
function retryOnBusy(fun, { canRetry = () => true, wait = null, background = false } = {}) {
    let ws = background ? [...waits, ...waitsBackground] : waits
    return pmRetry(fun, {
        maxAttempts: ws.length + 1,
        shouldRetry: (r) => codesBusy.includes(get(r, 'reason.code')) && canRetry(),
        delayMs: async(n) => {
            let ms = ws[n - 1]
            let f = wait === null && n > waits.length ? delayBackground : wait
            if (f === null) {
                return ms
            }
            await f(ms)
            return 0
        },
    })
}


export default retryOnBusy
