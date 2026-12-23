import get from 'lodash-es/get.js'
import pmRetry from 'wsemi/src/pmRetry.mjs'


//codesBusy, 占用類錯誤碼: Windows 上目標或原檔被他行程開著(防毒、索引、合併中之 worker)時改名與刪除暫時失敗之碼, 同 wsemi 之 Safe 系
let codesBusy = ['EPERM', 'EBUSY', 'EACCES']

//waits, 第 n 次失敗後之等待毫秒: 合計 3150ms, 共 7 次嘗試; 防毒與索引之掃描、合併時讀取單一切片皆遠短於此
let waits = [50, 100, 200, 400, 800, 1600]


/**
 * 檔案之改名或刪除遇占用類錯誤時, 以非同步等待有上限地重試
 *
 * why 不直接用 wsemi 之 fsRenameFileSafe / fsDeleteFileSafe 之內建重試: 其等待為同步阻塞(預設 3 次重試實測約 325ms, 1 次約 63ms),
 * 於伺服器主執行緒即擋住全部請求; 故等待一律移到此處之計時器, 單次嘗試由呼叫端給(使用該二函數者須給 retries: 0)。
 * 重試之流程(次數上限、最後一次之原因原樣拒絕)由 wsemi 之 pmRetry 持有, 此處只給本套件之判定與間隔。
 *
 * 本檔會隨 client 打包給瀏覽器, 不得匯入 Node 內建模組, 亦不得匯入 wsemi 之 fs* 函數。
 * 首次嘗試於呼叫當下同步執行(client 之中止須於 abort() 之同步期間刪除暫存檔, 依賴此性質; test/unit-retryOnBusy.test.mjs 鎖住)。
 *
 * @param {Function} fun 輸入單次嘗試函數, 可為同步或 async 函數; 失敗以拋錯或 reject 表達, 錯誤物件之 code 供判定
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {Function} [opt.canRetry=()=>true] 輸入占用類錯誤時是否重試之判定函數, 供呼叫端排除「同碼而非占用」者(如 Windows 上目標為資料夾時改名亦回 EPERM)
 * @param {Function} [opt.wait=null] 輸入等待函數(ms)=>Promise, 供呼叫端以可中止之延遲代之; 其 reject 即停止重試並以該原因 reject
 * @returns {Promise} 回傳 Promise, resolve 為成功之該次之值, reject 為最後一次之原因(原樣)
 */
function retryOnBusy(fun, { canRetry = () => true, wait = null } = {}) {
    return pmRetry(fun, {
        maxAttempts: waits.length + 1,
        shouldRetry: (r) => codesBusy.includes(get(r, 'reason.code')) && canRetry(),
        delayMs: async(n) => {
            if (wait === null) {
                return waits[n - 1]
            }
            await wait(waits[n - 1])
            return 0
        },
    })
}


export default retryOnBusy
