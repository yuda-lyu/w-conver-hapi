import axios from 'axios'
import get from 'lodash-es/get.js'
import size from 'lodash-es/size.js'
import isWindow from 'wsemi/src/isWindow.mjs'
import evem from 'wsemi/src/evem.mjs'
import evEmitBase from 'wsemi/src/evEmit.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import getDiagShape from 'wsemi/src/getDiagShape.mjs'
import haskey from 'wsemi/src/haskey.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import ispint from 'wsemi/src/ispint.mjs'
import isp0int from 'wsemi/src/isp0int.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import cint from 'wsemi/src/cint.mjs'
import dig from 'wsemi/src/dig.mjs'
import strright from 'wsemi/src/strright.mjs'
import b642str from 'wsemi/src/b642str.mjs'
import blob2u8arr from 'wsemi/src/blob2u8arr.mjs'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import getFileXxHash from 'wsemi/src/getFileXxHash.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import genID from 'wsemi/src/genID.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import pickDiagOpt from 'wsemi/src/pickDiagOpt.mjs'
import sanitizeFileName from 'wsemi/src/sanitizeFileName.mjs'
import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'
import isAbortSignal from 'wsemi/src/isAbortSignal.mjs'
import isHttpUrl from 'wsemi/src/isHttpUrl.mjs'
import chkOrmStr from 'wsemi/src/chkOrmStr.mjs'
import o2j from 'wsemi/src/o2j.mjs'
import retryDelay from './retryDelay.mjs'
import retryOnBusy from './retryOnBusy.mjs'
import encodeStrict from './encodeStrict.mjs'
import genAbortScope from './genAbortScope.mjs'


/**
 * 將 upload 之輸入正規化為兩種表示之一: Blob(含 File)或位元組視圖(Uint8Array, Buffer 原樣保留)
 *
 * why: 原本 upload 不正規化, 而大小、切片、雜湊三者對同一輸入各自解讀 —— 大小以 bb.size、bb.length 依序猜, 切片以 bb.slice, 雜湊以 new Blob([inp]);
 * 實測(第十輪 D2): ArrayBuffer 兩個屬性皆無而大小取 1, 雜湊卻以整個 ArrayBuffer 計, 應用端以 success 收到 **1 byte**;
 * DataView 無 slice 而拋 TypeError; Uint16Array 之 length 為元素數而切出之位元組為 2 倍 → Payload Too Large; 非 ASCII 字串以字元數切、以 UTF-8 送 → 同;
 * null 等不支援之輸入則以看不出原因之 TypeError 失敗且 0 則事件。
 *
 * 位元組語意與 fetch / axios 之 BodyInit 一致: ArrayBuffer 與所有 ArrayBufferView 取其位元組, 字串取其 UTF-8 位元組。
 * 判定 Blob 以 instanceof(File 為 true)。wsemi 之 isblob 對 File 亦為 true, 自 1.9.96 起以內建之 size 存取器判定, 二者之收拒不完全相同,
 * 例如他 realm 之 Blob(瀏覽器之 iframe: isblob 為 true、instanceof 為 false)、以 Blob.prototype 為原型之非 Blob 物件(instanceof 為 true、isblob 為 false),
 * 以及不做品牌檢查之 polyfill(isblob 一律 false); 本函數沿用 instanceof, 不改既有之收拒。
 * 非 Buffer 之視圖以 new Uint8Array(buffer, byteOffset, byteLength) 表達, 其後切片須用會複製之 slice(使 axios 送出之 data.buffer 恰為該片;
 * axios 對非 Buffer 之視圖送 data.buffer, 以 subarray 切出之視圖會連同底層其餘位元組一併送出)。
 *
 * @param {*} v 輸入 upload 之輸入
 * @returns {Blob|Uint8Array|null} 回傳正規化後之輸入; 不支援者回 null
 */
function normalizeUploadInput(v) {
    try {
        if (typeof Blob !== 'undefined' && v instanceof Blob) {
            return v
        }
        if (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)) {
            return v
        }
        if (v instanceof ArrayBuffer) {
            return new Uint8Array(v)
        }
        if (ArrayBuffer.isView(v)) {
            return new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
        }
        if (typeof v === 'string') {
            return new TextEncoder().encode(v)
        }
    }
    catch (err) {}
    return null
}


//decodeFilenameFromHeader, /dw 之協定解碼: Content-Disposition 之 filename="<base64>" → 還原 → 淨化
//why 與落檔分開(B 卷 §③-3.5): 解碼是協定, 落檔是 I/O; 混在一起使 'unknow' 拼字錯藏了多輪(N12)。取不到者為 unknown(b642str('unknown') 為空字串, 再經 sanitizeFileName 回 unknown, 行為自洽)
//淨化(wsemi 之 sanitizeFileName): 檔名來自伺服器不可信, 只取最末路徑段並去除非法字元(含可逸出之 Windows 磁碟機相對路徑 C:x)與保留裝置名 ——
//本值由套件自己拿去 path.resolve 落地, 故就地淨化(帳本 R19: 誰要拿它做危險操作, 誰處理; 只轉交者不得改寫)
function decodeFilenameFromHeader(contentDisposition) {
    let fn = 'unknown'
    try {
        let matches = /filename="(.+?)"/.exec(contentDisposition)
        fn = matches ? matches[1] : 'unknown'
    }
    catch (err) {}
    return sanitizeFileName(b642str(fn)) //headers內對中文支援度不佳須用base64傳, 此處解析提取後須反轉
}

//drainResponse, 離開 downloadStream 前排空對端串流: nodejs 之 responseType:'stream' 時 res.data 為 IncomingMessage, 未消費之回應會使該 socket 於 keep-alive 下直到伺服器 keepAliveTimeout 才釋放,
//且位於重試鏈內時每次嘗試各留一條(第十一輪 N8、B9、A2); 瀏覽器之 Blob 無 resume 即略過; 已被 pipeline 銷毀者 resume 為 no-op
function drainResponse(res) {
    try {
        let d = get(res, 'data')
        if (d && isfun(d.resume)) {
            d.resume()
        }
    }
    catch (err) {}
}

//saveStreamToFile, nodejs 之落檔: 以 pipeline 把回應串流寫入 fdDownload 內之暫存檔, 收妥後改名為 fdDownload/filename, 回傳落點絕對路徑
//path, fs, stream 使用動態 import 且以變數字串給予, 否則用於前端時會被 webpack 偵測而報錯(**不可改為字面量**; 唯一保護為 e2e-download 之真瀏覽器);
//同理不得匯入 wsemi 之 fs* 函數(其靜態匯入 fs), 改名之有限重試以此處取得之 fs 經 retryOnBusy 進行
//why 先寫暫存檔(帳本 R27): 原直接寫入正式名, 重新下載同名檔時開檔即截斷舊檔, 失敗或中止再刪除, 原本完整之舊檔消失; 改後正式名於任何時點皆為完整檔(舊檔或新檔), 失敗與中止只刪本次之暫存檔
//串流出錯由 pipeline 回報; 其餘同步失敗(路徑判定、mkdir、lstat、建檔)直接拋出, 由呼叫端排空對端串流後進重試
//scope 為本呼叫之中止範圍(ctx.scope, 帳本 R27): 已中止者不建檔; 建檔後中止者於 abort() 之同步期間即關閉寫入並刪除暫存檔; 改名前中止者不改名, 等待占用解除中之中止當下即結束等待
//why 不只靠 pipeline 之錯誤分支刪: 該分支於串流銷毀、寫入 fd 關閉之後才執行(run02 實測: 拒絕當下 10/10 仍在, setImmediate 後才刪), 呼叫端於拒絕時即看得到暫存檔 ——
//故已中止者不建檔、建檔後之中止當下刪除, 其後錯誤分支不再刪。建檔前之判斷與建檔、註冊之間皆為同步執行, 中止無從插入
//fdGiven, 使用端所給之原字串, 只用於錯誤訊息(帳本 R43)
async function saveStreamToFile(streamRecv, fdDownload, filename, scope, fdGiven) {
    let cImPath = 'path'
    let cImFs = 'fs'
    let cImStream = 'stream'
    let path = await import(cImPath)
    let fs = await import(cImFs)
    let stream = await import(cImStream)

    //check, 已中止者不建檔(以 reason 拒絕; 呼叫端排空對端串流後交 callApi, 已中止者不重試)
    if (scope && scope.isAborted()) {
        throw scope.reason()
    }

    //fdDownload, 只有nodejs下載才使用fdDownload
    try {
        fs.mkdirSync(fdDownload, { recursive: true }) //須使用mkdirSync, 不要用fsIsFolder與fsCreateFolder避免編譯
    }
    catch (err) {
        //訊息內之路徑還原為使用端所給者: 絕對路徑係本套件所轉, 不是使用端所給。Windows 之 nodejs 於訊息恆寫絕對路徑, 維持原樣
        if (path.sep !== '/') {
            throw err
        }
        throw Object.assign(new Error(getErrorMessage(err).replace(`'${fdDownload}'`, () => `'${fdGiven}'`)), { code: err.code })
    }

    //fdReal, 以realpath正規化基準資料夾, 消除符號連結造成之路徑歧異(OWASP: 先正規化再做邊界判定)
    let fdReal = fs.realpathSync(fdDownload)

    //fp, 正式名; fpTemp, 本次下載專用之暫存名(同一資料夾, 改名才為原子操作; 不含伺服器給之檔名)
    let fp = path.resolve(fdReal, filename)
    let fpTemp = path.resolve(fdReal, `w-conver-hapi-${genID()}.tmp`)

    //check, 落點(正式名與暫存名)須仍在fdDownload之內(檔名已淨化, 此為第二道防線), 以wsemi之isPathInside判定(嚴格版: fdDownload本身為外; 帳本R35)
    //path須由本函數交給它: 未給opt.path時wsemi以process.getBuiltinModule取得, Node 20.16、22.3以前取不到而回false, 使下載一律被拒
    if (!isPathInside(fdReal, fp, { path }) || !isPathInside(fdReal, fpTemp, { path })) {
        throw new Error('invalid filename from server')
    }

    //check, 目標已存在而非一般檔案則拒絕, 於收取本體之前判定: 符號連結(含目錄連結)為預先植入之連結, 使檔案逸出資料夾; 資料夾者改名必失敗(Windows 回 EPERM 而與占用無從區分)
    let st = null
    try {
        st = fs.lstatSync(fp)
    }
    catch (err) {}
    if (st !== null && !st.isFile()) {
        throw new Error('invalid filename from server')
    }

    //streamWriter, 以排他(wx)同步建立暫存檔後交給寫入串流: 由串流自行開檔者為非同步, 中止早於開檔完成時刪除撲空而其後仍建出檔案, 且本次不再刪而殘留
    let streamWriter = fs.createWriteStream(fpTemp, { fd: fs.openSync(fpTemp, 'wx') })

    //removePartial, 刪除本次之暫存檔, 只刪一次(中止時已刪者, 其後之錯誤分支不再刪); 首次嘗試於呼叫當下同步執行(retryOnBusy 之保證), 遇占用於背景有限重試; 刪除失敗不影響reject
    let bRemoved = false
    let removePartial = () => {
        if (bRemoved) {
            return
        }
        bRemoved = true
        retryOnBusy(() => fs.unlinkSync(fpTemp), { background: true })
            .catch(() => {})
    }

    //publish, 把收妥之暫存檔改名為正式名: 目標被他行程開著時 Windows 回 EPERM, 有限重試, 用盡即失敗(舊檔完整), 不退回就地覆寫(會失去原子性)
    //每次嘗試前先判中止且以同步改名, 二者之間中止無從插入: 已中止者不會再改動正式名
    let publish = () => {
        return retryOnBusy(() => {
            if (scope && scope.isAborted()) {
                throw scope.reason()
            }
            fs.renameSync(fpTemp, fp)
        }, { wait: scope ? scope.delay : null })
    }

    //offAbort, 中止時當下關閉寫入並刪除暫存檔; 落檔結束(不論成敗)即取消註冊, 已完成之檔不因其後之中止而被刪
    let offAbort = scope
        ? scope.onAbort(() => {
            try {
                streamWriter.destroy()
            }
            catch (e) {}
            removePartial()
        })
        : () => {}

    //pipeline, 不用streamRecv.pipe(streamWriter): .pipe()不會因源串流出錯或中途斷線而關閉目的串流, 伺服器串流中途失敗時finish永不發生,
    //本promise永不settle(axios之timeout只涵蓋到回應標頭, 不涵蓋串流本體)、寫入fd開啟、殘留部分檔; pipeline對源與目的任一方出錯或提前關閉皆銷毀雙方並回報,
    //使失敗能reject而進入send之重試(傳輸不穩須重試, 前提是失敗要被偵測到)
    try {
        await new Promise((resolve, reject) => {
            stream.pipeline(streamRecv, streamWriter, (err) => {
                if (err) {
                    reject(err)
                    return
                }
                resolve()
            })
        })
        await publish()
    }
    catch (err) {
        removePartial()
        throw err
    }
    finally {
        offAbort()
    }
    return fp
}

//classifyFailure, send 之最終失敗值: 伺服器回傳值(業務錯誤)原樣交出; 本地失敗(axios、fs、解析)取可讀訊息
//why 判準採反向(非 Error 即伺服器回傳值): callApiCore 於伺服器回傳業務錯誤(如 'invalid func'、'permission denied', 或應用端 handler 之 reject 值)時是 reject 伺服器給的值本體而非 axios 錯誤物件;
//本地失敗一律為 Error 實例, 而經序列化自伺服器回來之值結構上不可能是 Error 實例, 故非 Error 者不論形狀(字串、物件、數字、陣列、空字串、null)皆原樣交出; 不可用形狀白名單, 外部應用端之拒絕值列不完
//訊息: 優先取 HTTP 之 statusText(如 Payload Too Large), 無者經 getErrorMessage(帳本 R10)。以 isestr 判定而非 ||: 空 reason-phrase 之 statusText 為空字串, || 會落到 response.data ——
//nodejs 串流下載時那是 IncomingMessage 物件(B 卷 B10); 且不再交出 stack: 原以 get(res,'stack') 兜底, 把整段本機 stack 當成呼叫端可見之錯誤值(A 卷 §①-1.3(e))
//Network Error 除可能是網路斷線之外, 可能被瀏覽器外掛封鎖阻擋, 亦可能因硬碟空間不足無法下載被瀏覽器拒絕
//讀取包 try(帳本 R29): getToken 之拒絕值為應用端之任意值, instanceof 會觸發 Proxy 之 getPrototypeOf 陷阱(已撤銷之 Proxy 即拋)、讀 response 可觸發拋錯之 getter;
//讀不出者視為非 Error 而原樣交出 —— 惡意值亦原樣(主控裁示: 「非 Error 者原樣交出」不因值難讀而改變, 其讀取由監聽器與呼叫端自行負責)。
//原本兩處裸讀, 惡意值之讀取錯誤使本函數拋出, 一次嘗試之失敗因而 0 則事件、不重試、值被換成讀取錯誤之訊息(審計 run01 實測)
function classifyFailure(res) {
    let bErr = false
    try {
        bErr = res instanceof Error
    }
    catch (err) {}
    if (!bErr) {
        return res
    }
    let statusText = ''
    try {
        statusText = get(res, 'response.statusText')
    }
    catch (err) {}
    let data = isestr(statusText) ? statusText : getErrorMessage(res)
    if (!isestr(data)) {
        data = 'Can not connect to server.'
    }
    if (data === 'Network Error') {
        data = `Network Error. Make sure your space of hard drive is large enough or blocking by browser plugins.`
    }
    return data
}


//isHeaderToken, 字串是否只含可放入 HTTP 標頭之字元: 定位、0x20～0x7E、0x80～0xFF; 其餘(控制字元、大於 0xFF 者, 含孤立代理對)由 axios 自標頭移除而不報錯, 送達者為另一個值
function isHeaderToken(s) {
    return /^[\t\x20-\x7e\x80-\xff]*$/.test(s)
}


//msgUrl, opt.url 有給而無效之固定訊息, 不含所給之值(網址可帶憑證)
let msgUrl = 'invalid opt.url: must be an http: or https: URL string without a query or fragment'


//getPageUrl, 瀏覽器內相對網址之基底: 前者為瀏覽器解析相對網址所用者, Web Worker 只有後者; 沒有頁面網址之環境(nodejs)為 undefined
function getPageUrl() {
    return get(globalThis, 'document.baseURI') || get(globalThis, 'location.href')
}


/**
 * 依請求實際之解析方式剖析網址
 *
 * 瀏覽器內之相對網址以頁面網址為基底(同瀏覽器對請求網址之解析); 無頁面網址之環境(nodejs)須為完整網址
 * 基底先去除帳號與密碼: 相對網址會承襲基底之帳密, 頁面網址自帶者不得算作 opt.url 所帶
 *
 * @param {String} s 輸入網址字串
 * @returns {URL|null} 回傳剖析結果, 無法剖析者回傳null
 */
function parseUrl(s) {
    let base = getPageUrl()
    try {
        if (base) {
            base = new URL(base)
            base.username = ''
            base.password = ''
        }
        return new URL(s, base)
    }
    catch (err) {
        return null
    }
}


//hasUserInfo, 剖析後之網址是否帶帳號或密碼(兩者皆為空字串者等同未帶)
function hasUserInfo(u) {
    return u.username !== '' || u.password !== ''
}


/**
 * 判定值是否可作為伺服器網址(opt.url)
 *
 * 須為去除頭尾空白後不含空白與控制字元、不含查詢(?)與片段(#)之字串(API 路徑接於其後, 含查詢或片段者組出之網址必錯), 且為 http 或 https 之網址
 * 瀏覽器內可給相對網址(見 getPageUrl)
 * 網址之形式由 wsemi 之 isHttpUrl 判定, 不以 new URL 可否剖析為準: 協定之後不是恰兩個斜線者(如 'http:a.com')由 new URL 依有無基底解為不同之主機, 瀏覽器內即連到頁面所在之主機
 *
 * @param {*} v 輸入任意值
 * @returns {Boolean} 回傳是否可用
 */
function isUsableUrl(v) {
    if (!isestr(v)) {
        return false
    }
    let s = v.trim()
    return !/[\p{Cc}?#]/u.test(s) && isHttpUrl(s, { base: getPageUrl() }) //isHttpUrl 不擋 U+0080～U+009F 之控制字元, 故另查
}


/**
 * 建立Hapi使用者(Node.js與Browser)端物件
 *
 * @class
 * @param {Object} opt 輸入設定參數物件
 * @param {String} [opt.url='http://localhost:8080'] 輸入Hapi伺服器網址，預設為'http://localhost:8080'。未給(undefined或null)時取預設；有給但無效(非字串、空字串、只含空白、不是http:或https:之網址、協定之後不是恰兩個斜線、帶有查詢字串或片段)時於建構當下同步拋錯，訊息為固定文字而不含所給之值，不會改連預設網址。網址不得含帳號或密碼，含者亦同步拋錯。前後之空白會去除，可帶路徑；於瀏覽器亦可給相對於目前頁面之路徑(如'/sub')，於nodejs須為完整網址
 * @param {String} [opt.apiName='api'] 輸入API名稱字串，預設'api'。不得使組成之網址指向opt.url以外之主機(瀏覽器內opt.url為'/'而apiName以'/'起首者)，否則於建構當下同步拋錯，訊息為固定文字
 * @param {Function} [opt.getToken=()=>''] 輸入取得使用者token的回調函數，可為sync或async函數，預設()=>''。未給或給予非函數者一律視為不帶token(每次請求送出空token，不另發事件)，伺服器端之verifyConn若要求token即以permission denied拒絕；async generator函數(async function*，呼叫只回傳AsyncGenerator物件)與讀取即拋錯之值(如已撤銷之Proxy、讀Symbol.toStringTag即拋之函數)亦屬非函數，不會被呼叫。可回傳字串、promise或thenable(一律await)；回undefined或null(含promise或thenable解出者)視為未帶token(送出空token，不送字面之undefined)。拋錯或reject之值不論形狀(含形似取消、形似413者與惡意值)一律為該次嘗試之失敗，照常重試且每次一則error事件，最終以原值拒絕(Error者為其訊息)。回傳之字串只能含可放入HTTP標頭之字元：定位(tab)、0x20至0x7E(可見之ASCII字元與空白)、0x80至0xFF；含其他字元者(換行等控制字元、中文、表情符號、不成對之代理字元)亦為該次嘗試之失敗，不送出，須放入此類內容者請先編碼(如encodeURIComponent)。結尾之空白與定位於傳輸時會被去除。**每一次請求嘗試各呼叫一次**(含重試，故一次execute為1+retryMain次)，使重試帶當下之token；瀏覽器下載管理器路徑(downloadByManager=true)於取檔名之請求外，另於導覽至下載網址前再呼叫一次，故為(1+retryDownload)+1次(該次拋錯時download以錯誤拒絕並發一則error事件；此時伺服器已因取檔名之請求觸發過一次download事件而沒有下載發生)；快取與否由應用端自行決定。所回之Promise逾tokenTimeoutMs仍未落定者視同拋錯
 * @param {Integer} [opt.tokenTimeoutMs=10000] 輸入每次等候getToken所回傳Promise之時限正整數，單位ms，須為1至2147483647，數字字串亦可，無效時取預設，預設10000。逾時者該次嘗試以'getToken timeout'失敗，照常重試且每次一則error事件，其後才得到之token不使用。只限取得token，不限請求本身之時間(見timeout)；同步執行中之函數無法中斷，不受此限；沒有停用之寫法，取得token需較久者請調大
 * @param {String} [opt.tokenType='Bearer'] 輸入token類型字串，預設'Bearer'
 * @param {Integer} [opt.sizeSlice=1024*1024] 輸入切片上傳檔案之切片檔案大小整數，單位為Byte，預設為1024*1024。須與伺服器之sizeSlice一致，伺服器以其sizeSlice為單一切片請求上限並據以判定切片是否完整，不一致時upload會於check-total-hash階段以sizeSlice mismatch訊息終止。須為安全整數，Infinity與超出安全範圍者視為無效取預設
 * @param {Integer} [opt.timeout=5*60*1000] 輸入最長等待時間整數，單位ms，預設為5*60*1000、為5分鐘。交予axios之timeout：於nodejs為socket閒置逾時（有資料往來即不計時），於瀏覽器為XHR之**整個請求**上限（含本體傳輸時間，故瀏覽器以blob模式下載或execute傳輸大檔時須依檔案大小與頻寬調大或給0）；0為不逾時；須為安全整數，Infinity與超出安全範圍者視為無效取預設；另受計時器上限2147483647約束，超過者亦取預設。不可用Infinity或超大數字表示不逾時(axios會於請求送出前即拋錯，超大數字則因計時器溢位而立即逾時)，不逾時請給0
 * @param {Integer} [opt.retryMain=3] 輸入主要控制器傳輸失敗重試次數整數，預設為3。凡失敗皆重試（含伺服器不穩、傳輸不穩、狀態不穩如permission denied與應用端reject），僅可證明不需重試之錯誤除外：伺服器標示retryable為false之參數檢核類錯誤，與HTTP 413(指本套件之請求所收到之HTTP狀態；應用端或getToken交出之值不論形狀皆不據以判定，如{response:{status:413}}照常重試)。重試會使伺服器端之函數再執行一次(回應在途中遺失時，第一次可能已執行完)；不可重複執行之操作由使用端自行避免重複，或給0不重試。須為安全整數，Infinity與超出安全範圍者視為無效取預設；上限為20，超過者截為20（退避延遲為指數成長，次數無上限會使單次等待成長至數小時乃至溢位計時器）
 * @param {Integer} [opt.retryUpload=10] 輸入切片上傳檔案傳輸失敗重試次數整數，預設為10。重試範圍同retryMain，為每一次請求(含合併輪詢中之每一條查詢)之重試次數，非整個upload之總上限；另切片送出失敗而輸入之檔案已讀不到者(如上傳途中被刪除、清空、改動)不重試，以讀取之錯誤訊息拒絕並發一則error事件，檔案只是短暫被鎖住者亦同；合併完成後應用端upload事件拒絕時，依重試原則持續輪詢直到應用端接受為止。須為安全整數，Infinity與超出安全範圍者視為無效取預設；上限為20，超過者截為20
 * @param {Integer} [opt.retryDownload=2] 輸入下載檔案傳輸失敗重試次數整數，預設為2。重試範圍同retryMain；瀏覽器以下載管理器下載(downloadByManager=true)時僅涵蓋取檔名之請求，實際下載交由瀏覽器不在此重試範圍。須為安全整數，Infinity與超出安全範圍者視為無效取預設；上限為20，超過者截為20
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，格式為(e)=>{}，於重試退避與合併輪詢之內部事件發生當下同步呼叫，供測試與診斷以事件(而非等待毫秒)同步，非函數、async generator函數與讀取即拋錯之值時忽略(不呼叫)。e為凍結之事件物件{ type, ... }，欄位皆為原始值快照；type為'retry-wait'時為即將退避等待(含n為第幾次重試、delayMs為等待毫秒)，'retry'時為退避結束即將重試(含n)，'poll-tick'時為合併輪詢之每個2秒週期(含busy為前一條查詢是否仍在途而本週期不發)，'poll-result'時為一條合併查詢已有結果(含state為'success'、'error'、'pending'(伺服器回應尚未完成合併)或'fail'(查詢本身失敗，如網路斷訊，持續輪詢))，'poll-stop'時為合併輪詢已停止(含reason為'success'、'error'或'abort')。回調不帶接收者呼叫，其拋錯與回傳值(含rejection)皆忽略，不影響請求與結果；中止後不再通知重試事件，合併輪詢則僅通知一次reason為'abort'之'poll-stop'，在途查詢之結果不再通知。預設null
 * @param {Boolean} [opt.logDetail=false] 輸入診斷輸出是否於console改輸出遮罩後之細節，須為true才生效，預設false。本套件於console之診斷輸出(重試退避提示、伺服器回應形狀不合之診斷、error監聽器拋錯之通報)預設一律只輸出固定詞彙與安全摘要(型別、鍵名、錯誤類別與代碼)，不輸出回應物件、錯誤訊息原文、請求內容等資料值；true時改輸出經wsemi遮罩(憑證鍵名之值與token=值等憑證樣式)後之細節，其餘內容原樣，故不宜長期開啟
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，預設null。給函數時本套件之診斷輸出(同logDetail所列)只交給它而不寫console(傳入()=>{}即關閉console輸出；logDetail不作用)；label為固定詞彙之字串，safe為安全摘要純物件(可能為undefined)，detail為遮罩後之細節(該則診斷無細節時不傳)。其拋錯與回傳值(含rejection)皆忽略，不影響請求與結果
 * @returns {Object} 回傳事件物件，可使用函數execute、upload、download，可監聽事件error。**監聽器須為同步函數，不可為async函數、亦不可回傳promise**：事件派發依EventEmitter規範丟棄監聽器之回傳值，其rejection無人觀察，於nodejs即unhandledRejection而使行程崩潰。upload之input可為Blob、File、ArrayBuffer、ArrayBufferView(以位元組計)或字串(以UTF-8位元組計)，其餘以錯誤拒絕並發error事件。**error事件之契約：每一次請求嘗試失敗恰發一則**(execute、upload、download皆同；不分傳輸層失敗如連不上、逾時、HTTP 413或5xx，與伺服器回之業務錯誤如permission denied、應用端拒絕、合併失敗)，故一次呼叫最多發1+重試次數則；入口即拒絕者(輸入不支援、無法序列化、未給fdDownload、download之fileId不能以UTF-8表示或不能放入網址、upload之輸入讀取失敗即雜湊計算失敗)一則，不重試；上傳途中檔案已讀不到者，該次嘗試一則，不重試(見opt.retryUpload)。**結局之判定**：伺服器回傳值(含應用端之拒絕值)與getToken之拒絕值一律原樣交出，不以形狀判定(形似取消之{reason:'cancelled'}、形似413之{response:{status:413}}皆照常重試並逐次發事件)；惡意值(如已撤銷之Proxy)亦原樣交給error監聽器與呼叫端，其讀取由監聽器與呼叫端自行負責。下載須取得本套件之下載回應(帶Content-Disposition)才算成功，否則(如網址誤指他站而回2xx之網頁)以'invalid download response from server'拒絕並照常重試。請求之成敗依本套件明給之validateStatus(2xx)判定，不受宿主之axios.defaults影響；惟Node.js下使用axios之預設實例，宿主掛於其上之攔截器亦作用於本套件之請求(已知限制，瀏覽器之dist自帶axios而不受影響)。upload之合併輪詢依設計持續至應用端接受為止，長時間斷線時每一輪查詢皆各自重試並各發事件，事件數因此無上界(與「重試導致等待久」同為刻意)，不需要者可不註冊error監聽器。**中止(opt.signal)**：execute(func,input,cbProgress,opt)、upload(filename,input,cbProgress,opt)、download(fileId,cbProgress,opt)之opt.signal可給AbortSignal以中止**該次呼叫**(及其全部內部請求，如upload之各切片與合併輪詢)，同一物件之其他呼叫不受影響；未給(或為undefined、null)時行為與未支援中止前完全相同。有給而非AbortSignal者入口即以'invalid opt.signal: must be an AbortSignal'拒絕並發一則error事件；呼叫時已中止者以signal.reason拒絕、0則事件、不呼叫getToken、不送出(先於其他入口檢核)。自abort()被呼叫(含其同步期間)起，該呼叫不再發出任何error事件、不再呼叫getToken與cbProgress、不再印重試訊息、不再重試，尚未settle之promise一律以**signal.reason原樣**拒絕(不經訊息轉換；AbortController之abort()未給reason者為name為AbortError之DOMException，AbortSignal.timeout()為TimeoutError，執行環境不提供reason者補name為AbortError之錯誤)；中止前已發出之事件不收回，已settle之呼叫不受影響。**判別中止請以signal.aborted**(或err===signal.reason)，不要以拒絕值之型別判斷(自訂之字串reason與伺服器回傳之業務錯誤字串同型)。中止只保證本端不再等待、不再輸出：伺服端已開始之處理照常完成並丟棄回應(例如execute之應用端事件已執行、upload之合併照常完成且應用端可能已受理)，呼叫端應把以中止結束之呼叫視為**結果未知**(同逾時)；upload中止後再傳同一內容，自伺服器已存之切片續傳。瀏覽器以下載管理器下載(downloadByManager=true)時，交給瀏覽器之後即由瀏覽器執行與管理而**不可中止**(之前之取檔名與取token可中止)。可用AbortSignal.timeout(ms)為整個呼叫(含全部重試、退避與合併輪詢)設上限，與opt.timeout(每次嘗試之逾時)正交
 * @example
 *
 * import path from 'path'
 * import fs from 'fs'
 * import _ from 'lodash-es'
 * import w from 'wsemi'
 * import WConverhpClient from './src/WConverhpClient.mjs'
 *
 * let ms = []
 *
 * let opt = {
 *     url: 'http://localhost:8080',
 *     apiName: 'api',
 *     getToken: () => {
 *         return 'token-for-test'
 *     },
 * }
 *
 * //new
 * let wo = new WConverhpClient(opt)
 *
 * wo.on('error', (err) => {
 *     console.log(`error`, err)
 * })
 *
 * function downloadLargeFile() {
 *     let core = async() => {
 *
 *         await wo.download('id-for-file',
 *             function ({ prog, p, m }) {
 *                 // console.log('client web: download: prog', prog, p, m)
 *                 if (m === 'download') {
 *                     console.log('client web: download: prog', prog)
 *                 }
 *             },
 *             {
 *                 fdDownload: './', //於nodejs環境才能提供
 *             })
 *             .then(function(res) {
 *                 console.log('client web: download: then', res)
 *                 ms.push({ 'download output': res })
 *             })
 *             .catch(function (err) {
 *                 console.log('client web: download: catch', err)
 *             })
 *
 *         console.log('ms', ms)
 *
 *     }
 *     core()
 * }
 *
 * downloadLargeFile()
 *
 */
function WConverhpClient(opt) {

    //_url, 連線目標(帳本 R26): 未給依預設; 有給而無效者表示設定有誤, 於建構時同步拋錯, 不改連預設位址
    let _url = null
    try {
        _url = get(opt, 'url')
    }
    catch (err) {
        throw new Error(msgUrl)
    }
    if (_url === undefined || _url === null) {
        _url = 'http://localhost:8080'
    }
    else if (!isUsableUrl(_url)) {
        throw new Error(msgUrl)
    }
    _url = _url.trim()

    //check, 網址不得含帳號或密碼(帳本 R26)
    let urlBase = parseUrl(_url)
    if (urlBase !== null && hasUserInfo(urlBase)) {
        throw new Error('invalid opt.url: must not contain a username or password')
    }

    //apiName
    let apiName = get(opt, 'apiName')
    if (!isestr(apiName)) {
        apiName = 'api'
    }

    //url
    let url = ''
    if (strright(_url, 1) === '/') {
        url = _url + apiName
    }
    else {
        url = _url + '/' + apiName
    }

    //check, 組成之網址須與 opt.url 為同一主機, 亦不得含帳號或密碼(帳本 R26): 瀏覽器內 opt.url 為'/'者, 以'/'起首之 apiName 不可用
    let urlFull = parseUrl(url)
    if (urlBase !== null && (urlFull === null || urlFull.origin !== urlBase.origin || hasUserInfo(urlFull))) {
        throw new Error('invalid opt.apiName: must not change the host of opt.url')
    }

    //getToken, 非可用之回呼(含 async generator 與不可讀者)視為未給(帳本 R36)
    let getToken = get(opt, 'getToken', null)
    if (!isCallbackFun(getToken)) {
        getToken = () => {
            return ''
        }
    }

    //tokenType
    let tokenType = get(opt, 'tokenType')
    if (!isestr(tokenType)) {
        tokenType = 'Bearer'
    }

    //maxTimer, node計時器以32位元帶號整數表達, 超過即溢位: axios之timeout給2**31實測不是等24.9日而是20ms即以「timeout of 2147483648ms exceeded」拒絕;
    //故凡進入計時器之毫秒值皆須以此為上限, 超過者視為無效而取預設(與Infinity同處置), 不採截斷: 要表達「不逾時」另有正式語意(timeout為0), 給超大數字屬誤用
    let maxTimer = 2147483647 //2**31-1

    //maxRetryTimes, 重試次數上限
    //why: 退避延遲為指數成長且以「第nToPeak次達到maxDelay」校準(見callApi), 次數若無上限則延遲隨之無界 ——
    //實測第20次單次等待16小時, 第27次起更超過32位元計時器上限而溢位成1ms, 退避反而塌陷為熱迴圈打伺服器.
    //本上限與callApi之延遲封頂成對: 上限擋住次數, 封頂擋住單次等待, 兩者缺一皆會使另一者失效
    let maxRetryTimes = 20

    //optSafe, 數值選項一律以wsemi之安全整數模式檢核: 其預設(寬鬆)對Infinity與超出安全整數者皆回true,
    //而Infinity會使切片數算成0(sizeSlice)、axios於送出前即拋錯(timeout)、重試次數終止條件永不成立(retry); 超出安全整數者則使伺服器端建構同步拋錯
    let optSafe = { useLimitSafe: true }

    //sizeSlice, 檢核與正規化須成對: ispint亦接受數字字串('1048576'), 而sizeSlice會與伺服器回傳者以!==比較(見sendDataSlice),
    //未正規化時字串與數值即判為mismatch而使上傳整個失敗, 縱使兩端組態實為相同值
    let sizeSlice = get(opt, 'sizeSlice')
    if (!ispint(sizeSlice, optSafe)) {
        sizeSlice = 1024 * 1024 //1m
    }
    sizeSlice = cint(sizeSlice)

    //timeout, 0為不逾時(axios語意); 交予計時器故另受maxTimer約束
    let timeout = get(opt, 'timeout')
    if (!isp0int(timeout, optSafe) || cint(timeout) > maxTimer) {
        timeout = 5 * 60 * 1000 //5min
    }
    timeout = cint(timeout)

    //tokenTimeoutMs, 每次等候 getToken 之時限; 無停用寫法: 不落定之 getToken 會使呼叫永不結束
    let tokenTimeoutMs = get(opt, 'tokenTimeoutMs')
    if (!iseint(tokenTimeoutMs, { use: 'timer', min: 1 })) {
        tokenTimeoutMs = 10 * 1000
    }
    tokenTimeoutMs = cint(tokenTimeoutMs)

    //retryMain
    let retryMain = get(opt, 'retryMain')
    if (!isp0int(retryMain, optSafe)) {
        retryMain = 3
    }
    retryMain = Math.min(cint(retryMain), maxRetryTimes) //超過上限者截為上限而非取預設: 取預設會減少重試次數, 而呼叫端給大值之意圖正是要多重試

    //retryUpload
    let retryUpload = get(opt, 'retryUpload')
    if (!isp0int(retryUpload, optSafe)) {
        retryUpload = 10
    }
    retryUpload = Math.min(cint(retryUpload), maxRetryTimes) //超過上限者截為上限而非取預設: 取預設會減少重試次數, 而呼叫端給大值之意圖正是要多重試

    //retryDownload
    let retryDownload = get(opt, 'retryDownload')
    if (!isp0int(retryDownload, optSafe)) {
        retryDownload = 2
    }
    retryDownload = Math.min(cint(retryDownload), maxRetryTimes) //超過上限者截為上限而非取預設: 取預設會減少重試次數, 而呼叫端給大值之意圖正是要多重試

    //trace, 觀察回調(opt.onTrace), 未給或非可用之回呼(含 async generator 與不可讀者, 帳本 R36)時為null, 呼叫端以 if (trace) 略過組事件物件(未傳時零額外成本); 事件見建構函數之JSDoc
    //why 先判再交 getTrace: 其以 wsemi 之 isfun(1.9.96 起為 typeof)判定, 不先判則不可讀之函數與 async generator 會被呼叫
    let onTrace = get(opt, 'onTrace', null)
    let trace = isCallbackFun(onTrace) ? getTrace({ onTrace }) : null

    //diag, 本套件於前端(瀏覽器與 nodejs)之診斷輸出(console)之唯一出口(帳本 R33; 規格〈診斷輸出與遮罩〉D1: wsemi 之共用實作, 不另寫等價實作)
    //預設只輸出固定詞彙(label)與安全摘要(safe: msgShape 為 getDiagShape 之型別/鍵名摘要, 永不含值); 資料值(回應物件)只在 opt.logDetail 為 true 時以遮罩後之細節輸出,
    //或在 opt.funLog 為函數時交給它(此時不寫 console, 使用端可由此關閉或轉接)。永不拋錯, 不影響請求與結果(D4)
    let optDiag = pickDiagOpt(opt)
    let diag = getDiag(optDiag, { safeKeys: ['msgShape'] })

    //env
    let env = isWindow() ? 'browser' : 'nodejs'
    // console.log('env', env)

    //ev, 原生eventemitter3(wsemi 1.8.91起evem不再包裝監聽器, 其語意完全遵循EventEmitter規範)
    let ev = evem()

    //evEmit, 於呼叫端之堆疊上派發, 交由wsemi之evEmit(其為「直接ev.emit並以try攔截」之單一擁有者)
    //why 不以setTimeout脫勾: setTimeout會開一個沒有呼叫者之堆疊, 監聽器之同步拋錯於該處即為uncaughtException,
    //於nodejs殺整個行程(瀏覽器則為console錯誤), 且呼叫端無論如何try都攔不到
    //why 不處理async監聽器: emit依EventEmitter規範丟棄監聽器之回傳值, 其rejection無人觀察; 見建構函數之JSDoc
    //client之事件僅error且不帶pm, 故無funSettle; 其error監聽器出錯者由wsemi之通報路徑走console.error留痕(只輸出安全摘要; 帶 optDiag 使其與本套件之診斷輸出同受 opt.logDetail 與 opt.funLog 控制), 不再重發避免遞迴
    let evEmit = (name, ...args) => {
        return evEmitBase(ev, name, args, {
            tag: 'w-conver-hapi-client',
            ...optDiag,
        })
    }

    //genCallCtx, 一次公開呼叫(execute、upload、download)之脈絡, 為中止語意之單一擁有者(帳本 R27): 該呼叫對外之全部輸出 ——
    //error 事件(emit)、console 訊息(log)、應用端之 cbProgress(wrapProgress)與 getToken(callApp)—— 一律經此物件之出口, 出口於中止後一律不輸出;
    //公開 promise 之結局由 run 之入口競速決定: 中止時尚未 settle 者一律以 reason 拒絕, 即使內部已取得回應而續行尚未執行(契約 C7)
    //why: 前端原無「一次公開呼叫」之範圍概念, 對外輸出散在各站點直接呼叫。run01 之模擬 v1 逐等待點判中止, 獨立複審即找出四個「下一個沒寫到之站點」——
    //中止後仍呼叫 cbProgress(axios 之進度節流於取消時 flush: 瀏覽器於 abort() 同步期間、nodejs 於其後數 ms)、仍發 error、於回應已到而續行未執行之窗口以值 resolve、仍呼叫 getToken。
    //故收斂為兩個擁有者: run(入口競速)保證 promise 之結局, 出口保證對外輸出; 各等待點之判斷(send 開頭、重試迴圈、切片迴圈等)只是提早停工、釋放資源之最佳化
    let genCallCtx = (scope) => {
        let ctx = {}

        //scope, 本呼叫之中止範圍(見 src/genAbortScope.mjs)
        ctx.scope = scope

        //emit, 本呼叫之 error 事件出口
        ctx.emit = (...args) => {
            if (scope.isAborted()) {
                return
            }
            evEmit(...args)
        }

        //log, 本呼叫之診斷輸出出口(重試訊息與回應形狀異常之診斷), 經 diag(wsemi 之 getDiag, 帳本 R33): 引數為 (label, safe, getDetail), label 須為固定詞彙, safe 只放 getDiagShape 之形狀摘要,
        //資料值只經 getDetail(惰性, 僅 logDetail 或 funLog 需要時才取, 取得後經遮罩); 本套件之 client 不直接呼叫 console(unit-ruleSites R33 鎖)
        ctx.log = (label, safe, getDetail) => {
            if (scope.isAborted()) {
                return
            }
            diag(label, safe, getDetail)
        }

        //wrapProgress, 應用端 cbProgress 之出口(帳本 R9、R13 之單一擁有者): 未給或非可用之回呼者(帳本 R36)補預設、同步拋錯與所回傳之 Promise(含 thenable)遭拒絕者合計只報首次一則 error 而不影響本呼叫之結果、中止後不呼叫
        //why 接住回傳值之拒絕: cbProgress 給非同步函數時回傳值原無人接手, 其拒絕即成未處理之拒絕(帳本 R13); 中止後才拒絕者由 ctx.emit 不發
        //why 只報首次: 進度回呼於單次請求內會觸發數十至數百次, 逐次通報會把 error 通道灌爆; 「本次之進度回呼壞了」為一個事實, 故一則
        //why 中止後不呼叫須在此守: axios 取消時會補送節流中之進度(helpers/throttle.js 之 flush), 傳輸層不保證取消後不再回呼
        ctx.wrapProgress = (cb) => {
            if (!isCallbackFun(cb)) {
                cb = () => {}
            }
            let bErr = false
            let report = (err) => {
                if (!bErr) {
                    bErr = true
                    ctx.emit('error', `cbProgress error: ${getErrorMessage(err)}`)
                }
            }
            return (msg) => {
                if (scope.isAborted()) {
                    return
                }
                try {
                    Promise.resolve(cb(msg)).catch(report) //不等候; 不以型別標籤辨識回傳值(同伺服端之 callStreamRead), 非 Promise 之值即為已完成
                }
                catch (err) {
                    report(err)
                }
            }
        }

        //callApp, 應用端非同步回呼(getToken)之出口: 已中止即不呼叫, 懸置中被中止即不再等待(應用端回傳之 promise 本身無法取消)
        ctx.callApp = (fn) => {
            return scope.race(fn)
        }

        //run, 入口競速: 公開方法之本體與中止競速, 結束時(不論成敗)移除對外部 signal 之監聽; 本體於中止後之續行由 race 接住, 不成未處理之 rejection
        ctx.run = async(fnCore) => {
            try {
                return await scope.race(fnCore)
            }
            finally {
                scope.dispose()
            }
        }

        return ctx
    }

    //openCall, 公開方法之入口(依序): ①opt.signal 之型別檢核 —— 有給(非 undefined、null)而非 AbortSignal 者入口即拒絕並發一則 error 事件, 型別不對時無從判斷是否已中止, 故排最前;
    //②已中止 —— 以 signal.reason 拒絕、0 則事件、不呼叫 getToken、不送出(先於其他入口檢核, 使「中止之後 0 則事件」無例外); ③建立本呼叫之 ctx。
    //其餘入口檢核(upload 輸入不支援、未給 fdDownload、輸入無法序列化)於 ctx 建立後由各方法經 ctx.emit 進行
    //回傳 { err } 或 { reason, bAborted } 或 { ctx }
    let openCall = (opt) => {
        let signal = get(opt, 'signal', null)
        if (signal !== null && signal !== undefined && !isAbortSignal(signal)) {
            let msg = `invalid opt.signal: must be an AbortSignal`
            evEmit('error', msg) //本套件 client 唯一不經 ctx 之 error 事件: 此時尚無中止範圍(帳本 R27)
            return { err: msg }
        }
        let scope = genAbortScope(signal)
        if (scope.isAborted()) {
            let reason = scope.reason()
            scope.dispose()
            return { bAborted: true, reason }
        }
        return { ctx: genCallCtx(scope) }
    }

    //noRetrySet, 「可證明不需重試」之錯誤之包裝之集合: 伺服器於error封包或標頭標示retryable為false(參數檢核類, 結果僅由請求內容或伺服器建構參數決定), 或本套件之請求收到HTTP 413(本體超過伺服器上限, 上限為伺服器建構參數, 重送同一本體必同一結果且每次重送整包), 或切片送出失敗而該片已讀不到(輸入之檔案於上傳途中被刪除或改動, 其後每次讀取皆失敗)
    //一律於失敗之來源以 wrapNoRetry 包裝, 以 WeakSet 之成員(參照)識別(帳本 R29): 不讀失敗值之任何屬性 —— 失敗值可為伺服器轉交之應用端值或 getToken 之任意值(含已撤銷之 Proxy), 讀之即可拋;
    //原本以 Symbol 鍵 + isobj(Object.prototype.toString, 會觸發 Symbol.toStringTag getter)識別包裝, 並對**任意**失敗值讀 response.status === 413 —— 應用端或 getToken 以 { response: { status: 413 } } 拒絕即被判為不需重試(審計 run01 實測)。
    //對標: p-retry 之不重試只認其自己之類別 AbortError、axios-retry 之重試判定只讀 AxiosError 之欄位; 判「不需重試」只用自建物件之識別
    //僅於send內部流轉, 交予呼叫端前解包, 呼叫端仍收到原始error值; 其餘(permission denied、應用端reject、斷線等)皆屬狀態不穩, 依重試原則照常重試
    let noRetrySet = new WeakSet()
    let isNoRetry = (msg) => {
        return noRetrySet.has(msg)
    }
    let unwrapNoRetry = (msg) => {
        return noRetrySet.has(msg) ? msg.msg : msg
    }

    //fetchToken, 取當下 token 之唯一擁有者: 應用端之 getToken 可回值、promise 或 thenable; undefined / null 視為未帶 token
    //why 單一擁有者: 第十輪 F11 於 callApiCore 內補了「每次嘗試重取 + undefined 不送字面」, 而瀏覽器下載管理器路徑(downloadBrowser)另有一份手寫之取 token 且未套 ——
    //getToken 回 undefined 時 URL 帶 token=undefined, 伺服器 isestr('undefined') 為真而以 Bearer undefined 交 verifyConn(同一規則兩站點只套一處)
    //why 一律 await(2026-10-14): 原以 wsemi 之 ispm(只認 [object Promise])判斷才 await, 一般物件之 thenable 不被認出, 由 async 函數之回傳採納而跳過下方正規化 ——
    //thenable 解出 undefined 時送出字面 Bearer undefined(審計 run01 實測)。await 對非 thenable 之值原樣交回
    //拋錯或 reject 原樣向外拋, 由呼叫處決定其為該次嘗試之失敗(callApiCore, 進重試)或入口失敗(downloadBrowser, 一則事件 + 拒絕); 下列兩種亦以固定訊息之 Error 拋出而同此處置:
    //  逾 tokenTimeoutMs 仍未落定: 不設時限則該次呼叫永不結束且 0 則事件; 其後才得到之 token 不使用
    //  字串含不能放入標頭之字元(見 isHeaderToken): 送達者為另一個值; 下載管理器路徑之 token 走網址, 用同一規則, 使同一 token 於各路徑之結果一致
    //計時器於 getToken 落定或本呼叫中止之當下清除, 不使行程延後結束
    let fetchToken = async(ctx) => {
        let timer = null
        let pmLate = new Promise((resolve, reject) => {
            timer = setTimeout(() => {
                reject(new Error('getToken timeout'))
            }, tokenTimeoutMs)
        })
        let offAbort = ctx.scope.onAbort(() => {
            clearTimeout(timer)
        })
        let token = null
        try {
            token = await Promise.race([getToken(), pmLate])
        }
        finally {
            clearTimeout(timer)
            offAbort()
        }
        if (token === undefined || token === null) {
            token = ''
        }
        if (isestr(token) && !isHeaderToken(token)) {
            throw new Error('invalid token from opt.getToken: must contain only characters allowed in an HTTP header')
        }
        return token
    }

    //wrapNoRetry, 可證明不需重試之錯誤之包裝(見 noRetrySet): 伺服器標示 retryable 為 false 者、本套件之請求收到 HTTP 413 者、切片已讀不到者; 交由 callApi 中止重試並解包; 不發事件(事件由 attemptFailed 唯一擁有)
    //why 原本之 serverError 兼做「發事件」: 它只涵蓋業務錯誤(封包 / 標頭 / 合併查詢), 傳輸失敗 0 則 —— 同一個「這次嘗試失敗了」兩種處置(第十一輪 N3)
    let wrapNoRetry = (msg, retryable) => {
        if (retryable === false) {
            let o = { msg }
            noRetrySet.add(o)
            return o
        }
        return msg
    }

    //attemptFailed, 「一次嘗試失敗」之 error 事件唯一擁有者(帳本 R5 client 側): 不分傳輸(連不上、逾時、413、5xx)、業務(伺服器錯誤封包 / Return-Type:error / 合併查詢之 state:error)、
    //封包解析、getToken 拋錯, 每次嘗試恰一則。呼叫點只有兩個: callApi 之重試迴圈(每次 attempt() 回 error)與 checkMerging(其 HTTP 請求成功而本體 state 為 error, 不經迴圈; 第十輪 F6 之站點)
    //why: 原本只有業務錯誤經 serverError 發事件, 傳輸失敗 0 則(實測第十一輪 N3: 連不上、413 皆 0 則), 應用端完全觀察不到斷線; send 之 catch 只在不可達之分支發事件且值為物件。
    //對標: socket.io-client 之 connect_error 不論傳輸方式、每次嘗試皆發出
    //事件值經 classifyFailure, 與最終拒絕值同一算法: 非 Error 者(伺服器回傳值)原樣; Error 者取可讀訊息(HTTP statusText 優先, 如 413 為 Payload Too Large; 帳本 R10)
    //合併輪詢無限(JSDoc 明載持續輪詢直到應用端接受), 故長時間斷線之 upload() 會持續產生事件(每輪最多 1+retryUpload 則, 速率受退避約束); 為「重試導致等待久」同族之刻意, 已於 JSDoc 明載(B 卷 B1)
    //事件經本呼叫之 ctx 發出(帳本 R27): 中止後之失敗不是「一次嘗試之失敗」, 不發
    let attemptFailed = (ctx, msg) => {
        ctx.emit('error', classifyFailure(unwrapNoRetry(msg)))
    }

    //getUrlUse
    let getUrlUse = (type) => {

        //urlUse
        let urlUse = ''
        if (type === 'basic') {
            urlUse = `${url}/main`
        }
        else if (type === 'upload-controller') {
            urlUse = `${url}/ulctr`
        }
        else if (type === 'slice') {
            urlUse = `${url}/slc`
        }
        else if (type === 'download-get-filename') {
            urlUse = `${url}/dwgfn`
        }
        else if (type === 'download-get') {
            urlUse = `${url}/dwgf`
        }
        else if (type === 'download') {
            urlUse = `${url}/dw`
        }
        else {
            throw new Error(`invalid type[${type}]`)
        }

        return urlUse
    }

    //res2u8arr
    let res2u8arr = async(bb) => {
        //blob(in browser) or buffer(in nodejs) to u8a
        let u8a
        if (env === 'browser') {
            u8a = await blob2u8arr(bb)
        }
        else {
            u8a = new Uint8Array(bb)
        }
        return u8a
    }

    //u8arr2bb
    let u8arr2bb = (u8a) => {
        //u8a to blob(in browser) or buffer(in nodejs)
        let bb
        if (env === 'browser') {
            bb = new Blob([u8a.buffer])
        }
        else { //nodejs
            bb = Buffer.from(u8a)
        }
        return bb
    }

    //send, 本呼叫之一個請求(含其重試鏈); ctx 為本呼叫之脈絡(帳本 R27), 由公開方法入口建立後明傳
    let send = async(ctx, type, pkg, opt = {}) => {

        //check, 已中止者不送出(提早停工之最佳化; 結局之正確性由 ctx.run 之入口競速保證)
        if (ctx.scope.isAborted()) {
            return Promise.reject(ctx.scope.reason())
        }

        //headers
        let headers = get(opt, 'headers')
        if (!isobj(headers)) {
            headers = {}
        }
        // console.log('headers', headers)

        //dataType
        let dataType = get(opt, 'dataType', '')
        if (dataType !== 'blob' && dataType !== 'json') {
            dataType = 'blob'
        }
        // console.log('dataType', dataType)

        //cbProgressSafe, 交予axios之onUploadProgress/onDownloadProgress專用, 經本呼叫之進度出口 ctx.wrapProgress(補預設、拋錯只報首次、中止後不呼叫)
        //why: 該兩個回呼由axios於其自己的堆疊上呼叫(axios/lib/helpers/progressEventReducer.js), 不在本函數之try涵蓋範圍內,
        //其同步拋錯直接成為uncaughtException而**殺掉整個node行程**(實測tmp/probe_r9_verify.mjs第3節);
        //而server側對應用端監聽器之拋錯早已由evEmit攔截並承諾「不會使伺服器行程崩潰」—— 同型能力只保護了一邊
        let cbProgressSafe = ctx.wrapProgress(get(opt, 'cbProgress'))

        //retry
        let retry = get(opt, 'retry')
        if (!isp0int(retry)) {
            retry = 1
        }

        //urlUse
        let urlUse = getUrlUse(type)

        //pm
        let pm = genPm()

        //dd, ct
        let dd = null
        let ct = {}
        if (dataType === 'blob') {

            //set ct
            ct = {
                'Content-Type': 'application/octet-stream',
            }

            //set dd
            dd = pkg

        }
        else if (dataType === 'json') {
            //axios預設會將物件自動轉換為JSON, 此處指定Content-Type且強制轉, 避免可能問題

            //set ct
            ct = {
                'Content-Type': 'application/json',
            }

            //呼叫端之 fileId 等可含 BigInt 或循環參照而無法序列化, 須與同形狀之 execute 同為明確訊息 + 1 則(實測第十輪 A10); 屬 client 自身參數決定之失敗, 不進重試
            //原因取 wsemi 之固定文字而非原生錯誤之訊息: 後者可含輸入之屬性名, 或由輸入之 toJSON、getter 任意給定
            let rs = o2j(pkg, false, { returnWithStateAndMsg: true })
            if (rs.state !== 'success') {
                let msg = `input can not be serialized: ${rs.msg}`
                ctx.emit('error', msg)
                return Promise.reject(msg)
            }
            dd = rs.msg
        }
        // console.log('dd', dd)

        //rt
        let rt = null
        if (env === 'nodejs') {
            if (type === 'download') {
                rt = 'stream' //nodejs download模式採用stream接收
            }
            else {
                rt = 'arraybuffer' //nodejs下沒有blob, 只能設定'json', 'arraybuffer', 'document', 'json', 'text', 'stream'
            }
        }
        else {
            if (type === 'download') {
                rt = 'blob' //瀏覽器使用blob下載
            }
            else {
                rt = 'blob' //瀏覽器使用blob取得資料
            }
        }
        // console.log('rt', rt)

        //downloadStream, 下載回應之處置: 以標頭協定(Return-Type / Return-Msg / Return-Retryable)判成敗, 成功者瀏覽器交出 Blob、nodejs 經 saveStreamToFile 落檔
        //離開前一律排空對端串流(drainResponse): 錯誤封包早返、落檔前置失敗(路徑逸出、symlink、mkdir)原本皆未排空(第十一輪 N8、B9、A2)
        let downloadStream = async(res) => {

            //returnType, returnMsg
            let returnType = get(res, `headers['return-type']`, '')
            let returnMsg = get(res, `headers['return-msg']`, '')

            //check, 伺服器於標頭標示Return-Retryable為false者為可證明不需重試之錯誤(下載路徑只讀標頭不解析本體; 瀏覽器跨域時若該標頭未被曝露則讀不到, 退回照常重試)
            if (returnType === 'error') {
                drainResponse(res)
                let returnRetryable = get(res, `headers['return-retryable']`, '')
                return Promise.reject(wrapNoRetry(returnMsg, returnRetryable !== 'false')) //事件由 callApi 之 attemptFailed 發
            }

            //check, 成功須以肯定式證明是本套件之下載回應(帳本 R6、R29): 伺服器 /dw 之成功回應必帶 Content-Disposition, 不帶者即非本套件之回應 ——
            //網址誤指他站(如 SPA 主機對任何路徑回 200 網頁)、代理之 2xx 錯誤頁; 以錯誤拒絕並照常重試(屬環境/狀態不穩, 不標示不需重試), 不把該本體當成使用者之檔案交出或落檔
            //why: 原本只排除 Return-Type 為 error 者, 其餘一律當成功(否定式, fail-open)—— 審計 run01 實測網址誤指 SPA 主機時 nodejs 下載 resolve 並把 HTML 存為 unknown、0 則;
            //而封包路由(execute、upload)同一情境以嚴格解碼正確失敗。瀏覽器跨來源時 Content-Disposition 須被曝露(本套件之伺服器已列於 additionalExposedHeaders; 外部 serverHapi 未曝露者 JSDoc 本載 download 失效)
            let contentDisposition = get(res, `headers['content-disposition']`, '')
            if (!isestr(contentDisposition)) {
                drainResponse(res)
                return Promise.reject(`invalid download response from server`) //屬傳輸/環境不穩, 依重試原則照常重試; 事件由 callApi 之 attemptFailed 發
            }

            //filename, 自 Content-Disposition 解碼並淨化(見 decodeFilenameFromHeader)
            let filename = decodeFilenameFromHeader(contentDisposition)

            //streamRecv
            let streamRecv = get(res, 'data')

            //browser通過axios使用blob接收時會自動把串流接收並組合成blob, 此時streamRecv已是blob
            if (env === 'browser') {
                return { filename, bb: streamRecv }
            }

            //nodejs, 落檔(見 saveStreamToFile); 任何失敗皆先排空對端串流再向外拋(進入 send 之重試: 傳輸不穩須重試, 前提是失敗要被偵測到)
            try {
                return await saveStreamToFile(streamRecv, get(opt, 'fdDownload', ''), filename, ctx.scope, get(opt, 'fdGiven', ''))
            }
            catch (err) {
                drainResponse(res)
                throw err
            }
        }

        //s
        let s = {
            method: 'POST',
            url: urlUse,
            data: dd,
            headers: {}, //於每次嘗試由 callApiCore 組裝(含每次重取之 token)
            timeout,
            validateStatus: (status) => status >= 200 && status < 300, //明給(帳本 R29): 成敗依本套件之判準, 不取宿主之 axios.defaults(宿主全放行時 404 之下載曾被當成功並落檔, 審計 run01)
            signal: ctx.scope.signal, //本呼叫之中止範圍內部之 signal(中止即中止在途請求並銷毀串流回應); 未給 opt.signal 之呼叫為 undefined, 組態與未支援中止前相同
            maxContentLength: Infinity, //1024 * 1024 * 1024, Infinity //axios於nodejs中會限制內容大小故需改為無限
            maxBodyLength: Infinity, //1024 * 1024 * 1024, Infinity //axios於nodejs中會限制內容大小故需改為無限
            // decompress: true, //axios於nodejs中預設為true
            responseType: rt,
            onUploadProgress: function(ev) {
                //console.log('onUploadProgress', ev)

                //r
                let r = 0
                let loaded = ev.loaded
                let total = ev.total
                if (ispint(total)) {
                    r = (loaded * 100) / total
                }

                //cbProgress, 須經cbProgressSafe: 本回呼由axios於其自己之堆疊上呼叫, 拋錯即uncaughtException(見上方說明)
                cbProgressSafe({ prog: Math.floor(r), p: loaded, m: 'upload' })

            },
            onDownloadProgress: function (ev) {
                // console.log('onDownloadProgress', ev)

                //r
                let r = 0
                let loaded = ev.loaded
                // let total = ev.srcElement.getResponseHeader('Content-length') //若需要得知下載進度, 需於伺服器回傳時提供Content-length
                let total = ev.total
                if (ispint(total)) {
                    r = (loaded * 100) / total
                }

                //cbProgress, 須經cbProgressSafe: 本回呼由axios於其自己之堆疊上呼叫, 拋錯即uncaughtException(見上方說明)
                cbProgressSafe({ prog: Math.floor(r), p: loaded, m: 'download' })

            },
        }
        // console.log('s', s)

        //callApiCore, 處理axios成功then時訊息, catch時直接向外傳遞
        let callApiCore = async() => {

            //token, 每次嘗試重取(見 fetchToken), 拋錯或 reject 即為本次嘗試之失敗而進入重試
            //why: 原本於重試迴圈外只取一次 —— 重試沿用同一個 token, 「token 已過期、應用端之 getToken 已換發新 token」一類之 permission denied 其重試永遠無效;
            //而權限屬非同步系統、permission denied 須重試(專案重試原則), 重試要有意義就得帶上當下之 token。業界作法同: token 更新後以新 token 重送(axios-auth-refresh)
            //另 getToken 拋錯原本不重試, 與「凡請求失敗一律重試」不一致; getToken 之呼叫次數因此為 1+重試次數, 快取由應用端決定
            //經本呼叫之應用端回呼出口 ctx.callApp: 已中止即不呼叫, 懸置中被中止即不再等待(帳本 R27)
            let token = await ctx.callApp(() => fetchToken(ctx))
            s.headers = {
                Authorization: `${tokenType} ${token}`,
                ...ct,
                ...headers,
            }

            //axios, 失敗時向外傳遞; 本套件之請求收到 HTTP 413 者於此(失敗之來源)標示為可證明不需重試(見 noRetrySet, 帳本 R29)
            //只對 axios.isAxiosError 為真者讀 response.status: 宿主掛在共用 axios 實例上之攔截器可改以任意值拒絕(帳本已知限制 L1), 該值不是本套件之請求所收到之 HTTP 狀態
            let res
            try {
                res = await axios(s)
            }
            catch (err) {
                if (axios.isAxiosError(err) && get(err, 'response.status') === 413) {
                    throw wrapNoRetry(err, false)
                }

                //切片送出失敗而未得任何回應者, 試讀該片以分辨「網路不通」與「檔案已讀不到」: 上傳途中檔案被刪除、清空、改動者, 瀏覽器只回報網路錯誤,
                //而該檔案此後每次讀取皆失敗, 重試至次數用盡只是拖延。讀得到者即為網路之失敗, 原錯誤照舊進重試; 讀不到者以讀取之錯誤拒絕並不重試(比照雜湊計算失敗)
                //取捨: 檔案只是短暫被鎖住者亦不重試(帳本 R29)
                if (type === 'slice' && dd instanceof Blob && axios.isAxiosError(err) && !get(err, 'response') && !ctx.scope.isAborted()) {
                    try {
                        await ctx.scope.race(() => dd.arrayBuffer())
                    }
                    catch (errRead) {
                        throw wrapNoRetry(errRead, false) //試讀中被中止者此處為中止之 reason, 由 callApi 依中止處置(0 則事件, 帳本 R27)
                    }
                }

                throw err
            }

            //check, download時直接轉由downloadStream處理res, catch時直接向外傳遞
            if (type === 'download') {
                return await downloadStream(res)
            }

            //bb
            let bb = get(res, 'data')
            // console.log('bb', bb)

            //res2u8arr, catch時直接向外傳遞
            let u8a = await res2u8arr(bb)
            // console.log('u8a', u8a)

            //u8arr2obj, 以嚴格模式取狀態: 封包損毀(截斷、被中間層改寫)與「伺服器真的回了空物件」在寬鬆模式下都是{}, 分不出來也講不清楚
            let rd = u8arr2obj(u8a, { returnWithStateAndMsg: true })
            if (get(rd, 'state') !== 'success') {
                return Promise.reject(`invalid packet from server: ${get(rd, 'msg', 'unknown error')}`) //屬傳輸不穩, 依重試原則不標示不重試; 事件由 callApi 之 attemptFailed 發
            }
            let data = rd.msg
            // console.log('data', data)

            //check
            if (!iseobj(data)) {
                return Promise.reject(`data is not an effective object`)
            }

            //分離伺服器資料的success或error
            if (haskey(data, 'success')) {
                return Promise.resolve(data.success)
            }
            else if (haskey(data, 'error')) {
                return Promise.reject(wrapNoRetry(data.error, data.retryable)) //伺服器標示retryable為false者為可證明不需重試之錯誤(見wrapNoRetry); 事件由 attemptFailed 發
            }
            else {
                return Promise.reject(`data does not contain success or error`)
            }

        }

        //callApi, 處理callApiCore失敗catch時retry
        let callApi = async() => {

            //attempt, 一次嘗試之結局 { state, msg } 由本套件自己的 try/catch 分類(帳本 R29), 不以失敗值之形狀判定
            //why: 原以 wsemi 之通用輔助函式分類, 其另有取消第三態(拒絕值之 reason 為 'cancelled' 者改為空字串, 原值丟棄; 屬 wsemi 取消家族之文件化慣例)——
            //伺服器轉交之應用端拒絕值、getToken 之拒絕值、宿主攔截器之值只要抵達時為該形狀, 即以空字串結束、0 則事件、不重試(含 CLAUDE.md 之 failTwice 契約以該形狀實作即破);
            //惡意之拒絕值更使其讀取 reason 時拋錯而永不 settle 並產生未處理之 rejection(審計 run01 實測)。本處之 catch 只回傳物件、不讀失敗值, 不可能拋
            let attempt = async() => {
                try {
                    return { state: 'success', msg: await callApiCore() }
                }
                catch (err) {
                    return { state: 'error', msg: err }
                }
            }

            //attempt
            let r = await attempt()
            // console.log('r', r)

            //while, 退避曲線見src/retryDelay.mjs(其自有封頂, 使延遲不隨retry次數無界成長)
            let n = 0
            while (r.state === 'error') {

                //check, 已中止者不發事件、不重試(中止造成之失敗如 axios 之 CanceledError 不是一次嘗試之失敗; 結局由 ctx.run 之入口競速決定)
                if (ctx.scope.isAborted()) {
                    return Promise.reject(ctx.scope.reason())
                }

                //attemptFailed, 每次嘗試失敗恰一則事件(唯一擁有者, 見其說明)
                attemptFailed(ctx, r.msg)

                //check, 中止可能發生於上一行之 error 監聽器內(重入): 退避開始前再判一次, 不印退避訊息、不重試
                if (ctx.scope.isAborted()) {
                    return Promise.reject(ctx.scope.reason())
                }

                //check, 可證明不需重試者直接中止, 減少無效重試(413每次都重送整包本體)
                if (isNoRetry(r.msg)) {
                    break
                }

                //add
                n += 1

                //check
                if (n > retry) {
                    break
                }

                //delay, 可被中止之退避(中止即清除計時器並以 reason 拒絕)
                let t = retryDelay(n)
                ctx.log(`wait ${dig(t / 1000, 1)}(second) to retry...`)
                if (trace) {
                    trace('retry-wait', { n, delayMs: t })
                }
                await ctx.scope.delay(t)

                //retry
                if (trace) {
                    trace('retry', { n })
                }
                ctx.log(`retry n=${n}...`)
                r = await attempt()
                // console.log(`retry n=${n} done`)

            }

            if (r.state === 'success') {
                return r.msg
            }
            else {
                return Promise.reject(unwrapNoRetry(r.msg)) //解包後呼叫端收到原始error值
            }
        }

        //callApi, 最終失敗值經 classifyFailure(伺服器回傳值原樣, 本地失敗取可讀訊息); 事件已於重試迴圈內逐次發出(attemptFailed), 此處不再發
        //已中止者以 signal.reason 原樣拒絕, 不經 classifyFailure(DOMException 為 Error 實例, 經之會被改寫成訊息字串)
        await callApi()
            .then((res) => {
                pm.resolve(res)
            })
            .catch((res) => {
                if (ctx.scope.isAborted()) {
                    pm.reject(ctx.scope.reason())
                    return
                }
                pm.reject(classifyFailure(res))
            })

        return pm
    }

    //sendPkg
    let sendPkg = async(ctx, type, data, cbProgress) => {
        //主要為中心化控制器使用, 通過execute進行上下傳數據

        //bb
        let bb = null
        try {

            //encodeStrict(obj2u8arr 之嚴格模式 + 探針, 帳本 R3、R32): 呼叫端給之input若含BigInt或循環參照, 寬鬆模式回空封包而伺服器會收到空物件並照常觸發execute事件,
            //呼叫端只會拿到不知所云之結果; 於此提早以明確訊息拒絕, 不送出。input 內含不可讀之值(已撤銷之 Proxy、拋錯之 Symbol.toStringTag 等)者同處置:
            //wsemi 1.9.69 起序列化器不再因判斷函數拋錯而失敗, 不探則該值被靜默序列化為其可見之鍵(甚至 {}), 伺服器收到失真之 input
            let re = encodeStrict(data)
            if (get(re, 'state') !== 'success') {
                let msg = `input can not be serialized: ${get(re, 'msg', 'unknown error')}`
                ctx.emit('error', msg)
                return Promise.reject(msg)
            }
            let u8a = re.msg
            // console.log('u8a', u8a)

            //u8a to blob(in browser) or buffer(in nodejs)
            bb = u8arr2bb(u8a)
            // console.log('bb', bb)

        }
        catch (err) {
            return Promise.reject(err)
        }

        //send
        let res = await send(ctx, type, bb, { dataType: 'blob', retry: retryMain, cbProgress })

        return res
    }

    //calcHash
    let calcHash = async(inp) => {

        //bb, 位元組視圖不為 getFileXxHash 所收, 須包成 Blob; 輸入已是 Blob(含 File)者直接交出, 不可再包一層
        //why: 瀏覽器內選入之檔案於選檔後被刪除或清空, 而頁面尚未讀過其 size 與 lastModified 者, new Blob([file]) 之大小為 0 而讀取成功, 得空內容之雜湊, 整個上傳以 0 byte 完成並回報成功;
        //直接交出者, getFileXxHash(wsemi 1.9.125 起)於大小為 0 時仍實際讀一次, 讀不到即拒絕
        let bb = inp instanceof Blob ? inp : new Blob([inp])

        //hash
        let hash = await getFileXxHash(bb)

        return hash
    }

    //sendDataSlice
    let sendDataSlice = async(ctx, fileTotalName, bb, cbProgress) => {

        //cbProgress, 本函數直接呼叫cbProgress(不經send), 故於最前即經本呼叫之進度出口 ctx.wrapProgress(補預設、拋錯只報首次、中止後不呼叫; 與send之cbProgressSafe為同一個擁有者, 帳本R9、R13)
        //why 補預設: 原本只有send對其opt.cbProgress補預設, upload會於首片上傳完成時拋「cbProgress is not a function」—— 三個公開方法對同一個選用參數行為不一致
        //why 包裝: 進度回呼為**通知通道**, 其失敗不得決定上傳之成敗。同一個cbProgress原有三種下場 —— 切片進度拋錯使該次promise reject(上傳失敗)、
        //bAllHash路徑拋錯亦使上傳失敗、而合併完成通知拋錯時例外沿.then傳到checkMerging之.catch(() => {})被吞掉,
        //pm遂**永不settle**, upload()永久懸置且0則事件、0行console(實測: 前者142ms reject, 後者12000ms未settle); 收斂為一種下場: 一律不影響結果, 只留一則error事件
        cbProgress = ctx.wrapProgress(cbProgress)

        //n, 輸入已由 upload 入口正規化為 Blob(含 File)或位元組視圖(見 normalizeUploadInput), 故大小只有兩種取法
        //why: 原本以 bb.size、bb.length 依序猜 —— ArrayBuffer 兩者皆無而取 1(雜湊卻以整個 ArrayBuffer 計, 應用端以 success 收到 1 byte),
        //多位元組型陣列之 length 為元素數而切出之位元組為其倍數(實測第十輪 D2)
        //nodejs用fs讀有檔案大小上限, 除非改傳入檔名用stream讀, 否則無法支援超大檔
        let n = cint(bb.byteLength !== undefined ? bb.byteLength : bb.size)
        // console.log('n', n)

        //fileTotalSize, 如實(空輸入即 0)
        //why: 原以 n = 1 假報大小以使切片數不為 0 —— 而伺服器去重以 fileSize === stats.size 比對, 1 !== 0 使空檔永不去重、每次皆重走切片與合併(第十一輪 N5);
        //切片數之下限另以 chunkTotal 表達
        let fileTotalSize = n

        //chunkTotal, 空輸入亦須送一片(0 byte)使伺服器有物可合併
        let chunkTotal = Math.max(1, Math.ceil(fileTotalSize / sizeSlice))
        // console.log('chunkTotal', chunkTotal)

        //progCount, progWeightSlice
        let progCount = 0
        let progWeightSlice = 0.99 //上傳階段進度使用99%
        // let progWeightMerge = 0.01 //合併階段進度使用1%

        //cbProgressSlice, 以累積機制計算進度, 累積片數配合總切片數量即可算出進度, 故不須輸入msg
        let cbProgressSlice = () => {
            progCount++
            let r = progCount / chunkTotal
            let prog = r * progWeightSlice * 100
            let psiz = r * fileTotalSize
            cbProgress({ prog, p: psiz, m: 'upload' })
        }

        //cbProgressMerge
        let cbProgressMerge = (msg) => {
            let perc = msg.prog
            let dir = msg.m
            if (dir === 'download' && perc === 100) {
                cbProgress({ prog: 100, p: fileTotalSize, m: 'upload' })
            }
        }

        //hashOf, 雜湊之計算: 本地計算無法取消, 中止時不再等待其結果(已中止者不開始), 計算本身於背景跑完
        //失敗(輸入讀取失敗: nodejs 之 fs.openAsBlob 取得後檔案被改寫而 NotReadableError、瀏覽器之 File 於選取後被修改或刪除等)屬入口失敗(帳本 R5):
        //一則事件 + classifyFailure 之值(與其餘本地失敗同一算法)、不重試(重算讀的是同一個已不可讀之輸入); 中止者以 reason 拒絕且不發事件(帳本 R27)
        //why(主控裁示 N6): 原本 race 之拒絕直接成為 upload() 之拒絕 —— 以原始錯誤物件拒絕且 0 則, 為本地失敗中唯一交出 Error 物件且不發事件之路徑(審計 run01 實測)
        let hashOf = async(inp) => {
            try {
                return await ctx.scope.race(() => calcHash(inp))
            }
            catch (err) {
                if (ctx.scope.isAborted()) {
                    return Promise.reject(ctx.scope.reason())
                }
                let msg = classifyFailure(err)
                ctx.emit('error', msg)
                return Promise.reject(msg)
            }
        }

        //fileTotalHash
        // console.log(`calc hash for fileTotalSize[${fileTotalSize}]...`)
        let fileTotalHash = await hashOf(bb)
        // console.log(`calc hash for fileTotalSize[${fileTotalSize}] done`, fileTotalHash)

        //send check-total-hash
        // console.log(`send check-total-hash...`)
        let resUpCkt = await send(ctx, 'upload-controller', { mode: 'check-total-hash', fileHash: fileTotalHash, filename: fileTotalName, fileSize: fileTotalSize }, { dataType: 'json', retry: retryUpload })
        // console.log('resUpCkt', resUpCkt)
        //bAllHash: false:
        //  resUpCkt {
        //    path: 'uploadTemp\\2429b7ef08ce6ba9',
        //    bAllExist: false,
        //    bAllSize: false,
        //    bAllHash: false,
        //    bSls: true,
        //    slks: [
        //       0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11,
        //    ]
        //  }
        //bAllHash: true:
        //  resUpCkt {
        //    path: 'uploadTemp\\2429b7ef08ce6ba9',
        //    bAllExist: false,
        //    bAllSize: false,
        //    bAllHash: false,
        //    bSls: true,
        //    slks: [
        //       0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11,
        //    ],
        //    msg: {procUpload處理後的ro}
        //  }

        //check
        if (resUpCkt.bAllHash) {
            // console.log('已有上傳大檔')

            //cbProgressMerge
            cbProgressMerge({ prog: 100, m: 'download' }) //觸發上傳完畢後之下載回應, 故m須為download

            //resMg, 須回傳msg(也就是procUpload處理後的ro)
            let resMg = resUpCkt.msg

            return resMg
        }

        //check, 前後端sizeSlice須一致: 伺服器/slc以其sizeSlice為單次請求上限(超過即413), 且以切片檔大小是否等於sizeSlice判定切片完整(不等則永遠無法續傳),
        //故於此提早以明確訊息終止, 否則前端只會收到Payload Too Large而無從得知是組態不符; 舊版伺服器不回傳sizeSlice, 略過檢查以維持相容
        if (ispint(resUpCkt.sizeSlice) && resUpCkt.sizeSlice !== sizeSlice) {
            let msg = `sizeSlice mismatch: client[${sizeSlice}] and server[${resUpCkt.sizeSlice}] must be equal`
            ctx.emit('error', msg)
            return Promise.reject(msg)
        }

        //針對伺服器上已有切片檔案計算hash與比對
        if (resUpCkt.bSls) {
            // console.log('receive slks...', resUpCkt.slks[0], size(resUpCkt.slks))

            //fileSliceHashs
            let fileSliceHashs = []
            // let n = Math.max(resUpCkt.slks.length, 1)
            // let nr = Math.floor(n / 100)
            for (let k = 0; k < size(resUpCkt.slks); k++) {
                // if (k % nr === 0) {
                //     console.log(`calc hash for slices`, round(k / resUpCkt.slks.length * 100, 1), '%')
                // }

                //i
                let i = resUpCkt.slks[k]

                //start
                let start = i * sizeSlice

                //end
                let end = Math.min(start + sizeSlice, fileTotalSize)

                //chunk
                let chunk = bb.slice(start, end)

                //fileSliceHash
                let fileSliceHash = await hashOf(chunk)
                // console.log('fileSliceHash', fileSliceHash)

                //push
                fileSliceHashs.push({
                    i,
                    h: fileSliceHash,
                })

            }
            // console.log('fileSliceHashs', fileSliceHashs)

            //send check-slices-hash
            // console.log(`send check-slices-hash...`)
            let resUpCks = await send(ctx, 'upload-controller', { mode: 'check-slices-hash', fileHash: fileTotalHash, fileSliceHashs }, { dataType: 'json', retry: retryUpload })
            // console.log('resUpCks', resUpCks)
            // resUpCks {
            //   slks: [
            //      0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11,
            //     12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
            //     24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35,
            //     36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47,
            //     48, 49, 50, 51, 52, 53
            //   ]
            // }

            //update, 伺服器針對各切片計算hash與比對, 回傳resUpCks.slks代表hash一致的切片編號, 非一致hash的切片則須重傳, 尚未傳切片亦須繼續傳
            resUpCkt.slks = resUpCks.slks

        }

        //packageId
        let packageId = fileTotalHash
        // console.log('packageId', packageId)

        //slks, 伺服器已有而不須重傳之切片序號; 用 Set: 逐片以陣列之 indexOf 查找者, 續傳大檔(數十萬片)時查找次數隨片數之平方增加
        let slks = new Set(resUpCkt.slks)

        //upload slice
        // console.log(`upload slice...`)
        for (let i = 0; i < chunkTotal; i++) {

            //check, 已中止者不再處理後續切片(提早停工之最佳化; 進度出口另於中止後不呼叫)
            if (ctx.scope.isAborted()) {
                return Promise.reject(ctx.scope.reason())
            }

            //check
            if (slks.has(i)) {
                // console.log('已有上傳切片檔')
                cbProgressSlice() //直接觸發更新進度
                continue
            }

            //start
            let start = i * sizeSlice

            //end
            let end = Math.min(start + sizeSlice, fileTotalSize)

            //chunk
            let chunk = bb.slice(start, end)

            //hd
            let hd = { //用header傳key與value時, key不分大小寫, 故使用kebabCase
                'chunk-index': i,
                'chunk-total': chunkTotal,
                'package-id': packageId,
            }

            //send slice
            await send(ctx, 'slice', chunk, {
                headers: hd,
                dataType: 'blob',
                cbProgress: (msg) => {
                    // console.log('cbProgress', msg)
                    // let perc = msg.prog
                    // let dir = msg.m
                    // if (dir === 'upload' && perc === 100) {
                    // }
                },
                retry: retryUpload,
            })
            // console.log('resSl', resSl)

            //cbProgressSlice, 因其內有累加progCount, 實際代表是須成功傳輸後才能計算與回應外部進度, 故不能直接用於send的opt.cbProgress
            cbProgressSlice()

        }

        //send merge-slices-push
        // console.log(`send merge-slices-push...`)
        let resUpMgp = await send(ctx, 'upload-controller', { mode: 'merge-slices-push', fileHash: fileTotalHash, chunkTotal }, { dataType: 'json', retry: retryUpload })
        // console.log('resUpMgp', resUpMgp)

        //checkMerging, 合併輪詢; ctx 為本呼叫之脈絡(明傳, 帳本 R27): 中止即停止輪詢並以 reason 拒絕, 在途之查詢由同一範圍中止
        let checkMerging = (ctx) => {
            let pm = genPm()

            //queueId
            let queueId = resUpMgp.queueId
            // console.log('queueId', queueId)

            //bBusy, 同一時間只允許一條查詢(含其重試鏈)在途
            //why: setInterval每2秒固定觸發, 前一次send若仍在retryUpload之退避重試中(伺服器回錯誤封包或斷線皆會進入重試)即再發一條, 多條重試鏈會疊加同時打伺服器,
            //每條鏈的每次重試都使伺服器重新觸發應用端upload事件(實測預設設定下12秒內觸發16次且遞增), 屬重試資源之多重濫用;
            //序列化後重試本身不變(每條send仍依retryUpload重試), 斷線續輪詢之設計亦不變, 只是前一條未結束前不再開新的一條
            let bBusy = false

            let t = setInterval(() => {

                //check
                if (bBusy) {
                    if (trace) {
                        trace('poll-tick', { busy: true })
                    }
                    return
                }
                bBusy = true
                if (trace) {
                    trace('poll-tick', { busy: false })
                }

                //send merge-slices-get
                // console.log(`send merge-slices-get...`)
                send(ctx, 'upload-controller', { mode: 'merge-slices-get', fileHash: fileTotalHash, filename: fileTotalName, queueId }, { dataType: 'json', retry: retryUpload })
                    .then((res) => {
                        // console.log('res', res)

                        //check, 回應到達時已中止(pm 已由 onAbort 拒絕): 不 settle、不發事件、不呼叫進度回呼
                        if (ctx.scope.isAborted()) {
                            return
                        }
                        // res => {
                        //   queueId,
                        //   state,
                        //   filename,
                        //   path,
                        //   msg: ...
                        // }

                        //trace
                        if (trace) {
                            trace('poll-result', { state: (res.state === 'success' || res.state === 'error') ? res.state : 'pending' })
                        }

                        //check
                        if (res.state === 'success') {

                            //clearInterval
                            clearInterval(t)
                            if (trace) {
                                trace('poll-stop', { reason: 'success' })
                            }

                            //resolve, state為'success'時提取msg回傳
                            //settle須排在通知應用端之前(帳本R10之結構層): 原本 cbProgressMerge 排在前面, 而它會呼叫應用端之 cbProgress ——
                            //該回呼拋錯時, 例外沿 .then 傳到下方之 .catch(() => {}) 被吞掉, pm 遂**永不 settle**, upload() 永久懸置且 0 則事件、0 行 console
                            //(實測: 切片進度回呼拋錯為 142ms reject, 而合併完成回呼拋錯為 12000ms 未 settle —— 同一個 cbProgress 兩種下場)
                            pm.resolve(res.msg)

                            //cbProgressMerge
                            cbProgressMerge({ prog: 100, m: 'download' }) //觸發上傳完畢後之下載回應, 故m須為download

                        }
                        else if (res.state === 'error') {
                            // console.log('merge-slices-get error', res)

                            //clearInterval
                            clearInterval(t)
                            if (trace) {
                                trace('poll-stop', { reason: 'error' })
                            }

                            //reject, state為'error'時會於msg提供錯誤訊息; 為伺服器回之業務錯誤(HTTP 請求本身成功, 不經 callApi 之迴圈), 於此發事件(見 attemptFailed; 第十輪 F6 之站點)
                            attemptFailed(ctx, res.msg)
                            pm.reject(res.msg)

                        }

                    })
                    .catch(() => {
                        // console.log('merge-slices-get catch')
                        //可能發生網路斷訊錯誤, 不clearInterval, 持續輪循測試合併大檔之狀態; 此處不可console.log, 斷線期間每2秒會印一次
                        if (trace && !ctx.scope.isAborted()) {
                            trace('poll-result', { state: 'fail' })
                        }
                    })
                    .finally(() => {
                        bBusy = false //本條查詢(含其重試鏈)已結束, 下一個tick才可再發
                    })

            }, 2000)

            //onAbort, 中止: 停止輪詢並以 reason 拒絕(輪詢依設計持續至應用端接受為止, 中止為呼叫端結束它之手段, 如以 AbortSignal.timeout 設整體上限)
            ctx.scope.onAbort((reason) => {
                clearInterval(t)
                if (trace) {
                    trace('poll-stop', { reason: 'abort' })
                }
                pm.reject(reason)
            })

            return pm
        }

        //checkMerging
        let resMg = await checkMerging(ctx)
        // console.log('resMg', resMg)

        // console.log(`upload slice done`)
        return resMg
    }

    /**
     * 呼叫伺服器之函數(經伺服器之execute事件)
     *
     * @memberof WConverhpClient
     * @instance
     * @param {String} func 輸入函數名稱字串
     * @param {*} input 輸入資料,須可序列化(不可含BigInt或循環參照)
     * @param {Function} [cbProgress] 輸入進度回呼函數,傳入{prog,p,m},m為'upload'或'download'。同步拋錯或回傳之Promise遭拒絕者只發首次一則error事件而不影響結果,不等候該Promise;中止後不再被呼叫。非函數、async generator函數與讀取即拋錯之值視為未給(不呼叫、不另發事件)
     * @param {Object} [opt={}] 輸入設定物件,預設{}
     * @param {AbortSignal} [opt.signal] 輸入中止訊號,中止即以signal.reason拒絕本次呼叫,其後不再重試、不再發error事件、不再呼叫getToken與cbProgress;以signal.aborted判別中止;伺服端已開始之處理照常完成,結果未知。有給而非AbortSignal者入口即拒絕並發一則error事件。詳見建構函數之@returns
     * @returns {Promise} 回傳Promise,resolve為伺服器函數之輸出,reject為錯誤訊息、伺服器之錯誤值或中止時之signal.reason
     */
    //execute, 公開方法: 入口(openCall)→ 入口競速(ctx.run)→ 本體(executeCore)
    let execute = async(func, input, cbProgress, opt = {}) => {
        let o = openCall(opt)
        if (o.err) {
            return Promise.reject(o.err)
        }
        if (o.bAborted) {
            return Promise.reject(o.reason)
        }
        let ctx = o.ctx
        return ctx.run(() => executeCore(ctx, func, input, cbProgress))
    }

    //executeCore
    let executeCore = async(ctx, func, input, cbProgress) => {

        //msg
        let msg = {
            // _mode: mode,
            // clientId,
            func,
            input,
        }

        //sendPkg
        let state = ''
        let res = null
        await sendPkg(ctx, 'basic', msg, cbProgress)
            .then((msg) => {
                // console.log('msg', msg)

                //check, 若為字串為錯誤訊息
                if (isestr(msg)) {
                    state = 'error'
                    res = msg
                    return
                }

                //check, 若為非物件為非預期錯誤
                if (!iseobj(msg)) {
                    ctx.log('msg is not an effective object', { msgShape: getDiagShape(msg) }, () => msg) //回應值只以形狀(型別/鍵名)輸出, 值僅隨 logDetail/funLog 之細節交出(帳本 R33)
                    state = 'error'
                    res = 'msg is not an effective object'
                    return
                }

                //check, 若不存在output為非預期錯誤, msg格式為{func,input,output}但input會刪除
                if (!haskey(msg, 'output')) {
                    ctx.log('invalid msg.output', { msgShape: getDiagShape(msg) }, () => msg) //同上
                    state = 'error'
                    res = 'invalid msg.output'
                    return
                }

                state = 'success'
                res = msg.output
            })
            .catch((msg) => {
                state = 'error'
                res = msg
            })

        //check
        if (state === '') {
            // console.log('invalid state', r)
            ctx.emit('error', `invalid state`)
            return Promise.reject('invalid state')
        }

        //check
        if (state === 'error') {
            // console.log('send data error', r)
            // evEmit('error', res) //一般錯誤會嘗試n次, 每次也都會emit, 故此處不再基於已知state='error'時再emit
            return Promise.reject(res)
        }

        return res
    }

    /**
     * 切片上傳檔案(經伺服器之upload事件)
     *
     * @memberof WConverhpClient
     * @instance
     * @param {String} filename 輸入檔名字串(伺服器端以filename原值與其淨化值filenameSafe交給應用端)
     * @param {Blob|File|ArrayBuffer|ArrayBufferView|String} input 輸入資料,ArrayBufferView以位元組計、字串以UTF-8位元組計,其餘以錯誤拒絕並發一則error事件;選檔後或上傳期間檔案被刪除、清空或改動而無法讀取者(雜湊計算失敗,或切片送出失敗而該片已讀不到)以訊息字串拒絕並發一則error事件、不重試;全部切片送完後檔案才被刪除者不影響結果
     * @param {Function} [cbProgress] 輸入進度回呼函數,傳入{prog,p,m}。同步拋錯或回傳之Promise遭拒絕者只發首次一則error事件而不影響上傳結果,不等候該Promise;中止後不再被呼叫。非函數、async generator函數與讀取即拋錯之值視為未給(不呼叫、不另發事件)
     * @param {Object} [opt={}] 輸入設定物件,預設{}
     * @param {AbortSignal} [opt.signal] 輸入中止訊號,中止即以signal.reason拒絕本次上傳(含雜湊計算之等待、各切片、合併輪詢),其後不再重試、不再發error事件、不再呼叫getToken與cbProgress;伺服器已存之切片保留供續傳,已受理之合併照常完成,結果未知。可用AbortSignal.timeout(ms)為整個上傳(含依設計持續至應用端接受為止之合併輪詢)設上限。詳見建構函數之@returns
     * @returns {Promise} 回傳Promise,resolve為伺服器upload事件之結果,reject為錯誤訊息(檔案讀不到者為執行環境之讀取錯誤訊息)、伺服器之錯誤值或中止時之signal.reason
     */
    //upload, 公開方法: 入口(openCall)→ 入口競速(ctx.run)→ 本體(uploadCore)
    let upload = async(filename, input, cbProgress, opt = {}) => {
        let o = openCall(opt)
        if (o.err) {
            return Promise.reject(o.err)
        }
        if (o.bAborted) {
            return Promise.reject(o.reason)
        }
        let ctx = o.ctx
        return ctx.run(() => uploadCore(ctx, filename, input, cbProgress))
    }

    //uploadCore
    let uploadCore = async(ctx, filename, input, cbProgress) => {

        //bb, 輸入之正規化(見 normalizeUploadInput); 不支援者於入口拒絕, 不進入任何請求與重試(與 download 之 fdDownload 同一作法)
        let bb = normalizeUploadInput(input)
        if (bb === null) {
            let msg = `invalid input for upload: must be a Blob, File, ArrayBuffer, ArrayBufferView or string`
            ctx.emit('error', msg)
            return Promise.reject(msg)
        }

        return sendDataSlice(ctx, filename, bb, cbProgress)
    }

    //downloadNodejs
    let downloadNodejs = async(ctx, fileId, cbProgress, opt = {}) => {

        //check, fdDownload為nodejs下載之落地資料夾, 未給或無效(非字串、空字串、只含空白、含NUL字元)即必然失敗或落到非預期之處, 故於入口拒絕
        //只含空白者原通過本檢核: Windows 下 mkdirSync 對其建出名稱怪異之資料夾或失敗, 後者並進重試鏈
        //why: 原無此檢核, 未給時直到downloadStream才以 fs.mkdirSync('') 拋 ENOENT(實測 tmp/probe_r9_hostile.mjs 之 E1),
        //而該處位於send之重試鏈內, 於是要重試retryDownload次(預設2, 含1.0s與1.78s退避)才失敗, 且訊息為ENOENT ——
        //呼叫端不會知道是自己沒給參數。本錯誤僅由client自身參數決定, 屬「可證明不需重試」, 於入口終止不進重試鏈
        //(同帳本R9: 公開方法之選用參數, 凡有直接使用之處, 該處須自行補預設或檢核; 原僅盤點cbProgress)
        let fdDownload = get(opt, 'fdDownload', '')
        if (chkPath(fdDownload, 'fdDownload', { nonBlank: true }) !== '') {
            let msg = `invalid fdDownload for download in nodejs`
            ctx.emit('error', msg)
            return Promise.reject(msg)
        }

        //相對路徑於呼叫當下定案(帳本 R43): 落檔於收到回應之後, 期間使用端切換工作目錄(process.chdir)者, 原本即寫入另一個資料夾並取代其中之同名檔
        //path 以 process.getBuiltinModule 同步取得: 動態 import 為非同步, 取得時工作目錄可已切換; 沒有該函數之執行環境(Node 20.16、22.3 以前)維持原值
        let fdGiven = fdDownload
        try {
            fdDownload = globalThis.process.getBuiltinModule('path').resolve(fdDownload)
        }
        catch (err) {}

        //send download, 中止時 axios 銷毀串流回應; 暫存檔由 saveStreamToFile 於 abort() 之同步期間即刪除(見其說明)
        let msg = { fileId }
        let resMg = await send(ctx, 'download', msg, { ...opt, fdDownload, fdGiven, dataType: 'json', retry: retryDownload, cbProgress })
        // console.log('resMg', resMg)

        return resMg
    }

    //downloadBrowser
    let downloadBrowser = async(ctx, fileId, cbProgress, opt = {}) => {
        //交由瀏覽器下載與管理故無法監聽進度, 不使用cbProgress

        //downloadByManager
        let downloadByManager = get(opt, 'downloadByManager')
        if (!isbol(downloadByManager)) {
            downloadByManager = true
        }
        // console.log('downloadByManager', downloadByManager)

        if (downloadByManager) {
            //由瀏覽器的下載管理器下載, 使用get+stream

            //send download-get-filename
            let msg = { fileId }
            let resMg = await send(ctx, 'download-get-filename', msg, { dataType: 'json', retry: retryDownload })
            // console.log('resMg', resMg)

            //filename
            let filename = get(resMg, 'filename', '')
            // console.log('filename', filename)

            //token, 供組 URL(本路徑之下載由瀏覽器執行, token 只能走 query string); 經 fetchToken 取當下值
            //why 於 dwgfn 成功後才取: 此 token 是**下一個請求**(瀏覽器導覽至 /dwgf)要用的, 取值點須貼著使用點 ——
            //原本於 dwgfn 之前取, 中間隔了 dwgfn 之 1+retryDownload 次嘗試與其退避延遲(可達數秒), 短效 token 之應用端交給瀏覽器的是過期值(A 卷 §③-3.2)
            //拋錯屬入口失敗(不在 send 之重試鏈內), 一則事件 + 拒絕, 不原樣逸出; 處置留在呼叫點而不包進 fetchToken(另一呼叫點之處置為進重試, 兩者不同)
            //經本呼叫之應用端回呼出口 ctx.callApp: 已中止即不呼叫 getToken, 懸置中被中止即不再等待; 中止者以 reason 拒絕而不發 getToken error
            let token = ''
            try {
                token = await ctx.callApp(() => fetchToken(ctx))
            }
            catch (err) {
                if (ctx.scope.isAborted()) {
                    return Promise.reject(ctx.scope.reason())
                }
                let msgErr = `getToken error: ${getErrorMessage(err)}`
                ctx.emit('error', msgErr)
                return Promise.reject(msgErr)
            }
            // console.log('token', token)

            //urlUse
            let urlUse = getUrlUse('download-get')
            // console.log('urlUse', urlUse)

            //url, fileId與token皆須encodeURIComponent: 含&或#會截斷query(#更會連token一起丟), 含+會被伺服器解析為空白(base64型token常見),
            //其他路由的token走Authorization header不受影響, 唯獨此處走query string
            //編碼會拋錯者(字串以外之 fileId 或 token, 如陣列內含孤立代理對、toString 拋錯之物件)為入口失敗, 一則事件 + 拒絕, 不原樣逸出; 字串者已於 download 與 fetchToken 判定
            let url = ''
            try {
                url = `${urlUse}?fileId=${encodeURIComponent(fileId)}&token=${encodeURIComponent(token)}`
            }
            catch (err) {
                let msgErr = 'invalid fileId or token: can not be encoded in a URL'
                ctx.emit('error', msgErr)
                return Promise.reject(msgErr)
            }
            // console.log('url', url)

            //check, 交給瀏覽器下載管理器前最後一次檢查: 交出後之下載由瀏覽器執行與管理, 本套件不可中止(JSDoc 明載)
            if (ctx.scope.isAborted()) {
                return Promise.reject(ctx.scope.reason())
            }

            //透過a元素打url下載, 讓瀏覽器認定為直接下載模式, 由瀏覽器展示下載進度與排入正在下載清單
            let a = document.createElement('a')
            a.href = url
            a.download = filename
            a.click()

            return filename
        }
        else {
            //通過axios下載得到blob, 回傳檔案名稱與blob供後續處理

            //send download
            let msg = { fileId }
            let resMg = await send(ctx, 'download', msg, { ...opt, dataType: 'json', retry: retryDownload, cbProgress })
            // console.log('resMg', resMg)

            return resMg
        }

    }

    /**
     * 下載檔案(經伺服器之download事件)
     *
     * @memberof WConverhpClient
     * @instance
     * @param {*} fileId 輸入檔案識別值,為字串而含不成對之代理字元(不能以UTF-8表示)者入口拒絕並發一則error事件(不重試)
     * @param {Function} [cbProgress] 輸入進度回呼函數,傳入{prog,p,m};瀏覽器以下載管理器下載時不使用。同步拋錯或回傳之Promise遭拒絕者只發首次一則error事件而不影響下載結果,不等候該Promise;中止後不再被呼叫。非函數、async generator函數與讀取即拋錯之值視為未給(不呼叫、不另發事件)
     * @param {Object} [opt={}] 輸入設定物件,預設{}
     * @param {String} [opt.fdDownload] 輸入nodejs下載之落地資料夾字串,nodejs必填,未給或無效(非字串、空字串、只含空白、含NUL字元)即入口拒絕並發一則error事件(不重試)。相對路徑以呼叫download當下之工作目錄為準,其後切換工作目錄(process.chdir)者不受影響(Node.js 20.16、22.3以前者除外)。下載先寫入此資料夾內之暫存檔w-conver-hapi-<隨機識別>.tmp,收妥後才改名為正式檔名:已有同名檔者於失敗或中止時內容不變;同名檔正被他行程開著(Windows)時有限重試改名,仍不成即拒絕,不改寫該檔;同名之既有項目為資料夾或連結者拒絕
     * @param {Boolean} [opt.downloadByManager=true] 輸入瀏覽器是否交由瀏覽器之下載管理器下載布林值,預設true
     * @param {AbortSignal} [opt.signal] 輸入中止訊號,中止即以signal.reason拒絕本次下載;nodejs之暫存檔於abort()之同步期間即刪除(拒絕時已不存在,其後立即重新下載同一檔不受影響;既有之同名檔不變),尚未開始寫檔者不再建檔;瀏覽器以下載管理器下載時,交給瀏覽器之後即不可中止(之前之取檔名與取token可中止)。詳見建構函數之@returns
     * @returns {Promise} 回傳Promise,resolve於nodejs為落地之絕對路徑、於瀏覽器為{filename,bb}或交給下載管理器之檔名,reject為錯誤訊息、伺服器之錯誤值或中止時之signal.reason
     */
    //download, 公開方法: 入口(openCall)→ 入口競速(ctx.run)→ 本體(依環境為 downloadBrowser 或 downloadNodejs)
    let download = async(fileId, cbProgress, opt = {}) => {
        let o = openCall(opt)
        if (o.err) {
            return Promise.reject(o.err)
        }
        if (o.bAborted) {
            return Promise.reject(o.reason)
        }
        let ctx = o.ctx
        return ctx.run(() => {

            //check, 字串之 fileId 含孤立代理對者於送出前即拒絕, 各環境一致: 瀏覽器之下載管理器路徑須把它放入網址, 編碼會拋錯
            if (isestr(fileId) && chkOrmStr(fileId, { nul: false }) !== null) {
                let msg = 'invalid fileId: must be a well-formed string'
                ctx.emit('error', msg)
                return Promise.reject(msg)
            }

            return env === 'browser' ? downloadBrowser(ctx, fileId, cbProgress, opt) : downloadNodejs(ctx, fileId, cbProgress, opt)
        })
    }

    //save
    ev.execute = execute
    ev.upload = upload
    ev.download = download

    return ev
}


export default WConverhpClient
