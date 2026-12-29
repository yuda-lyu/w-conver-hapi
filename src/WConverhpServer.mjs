import path from 'path'
import fs from 'fs'
import stream from 'stream'
import { EventEmitter } from 'events'
import { validateHeaderValue } from 'http'
import Hapi from '@hapi/hapi'
import Inert from '@hapi/inert' //提供靜態檔案
import get from 'lodash-es/get.js'
import genPm from 'wsemi/src/genPm.mjs'
import pmTimeout from 'wsemi/src/pmTimeout.mjs'
import evem from 'wsemi/src/evem.mjs'
import evEmitBase from 'wsemi/src/evEmit.mjs'
import evEmitDelayBase from 'wsemi/src/evEmitDelay.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import getDiagShape from 'wsemi/src/getDiagShape.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import isp0int from 'wsemi/src/isp0int.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import chkReadable from 'wsemi/src/chkReadable.mjs'
import ispm from 'wsemi/src/ispm.mjs'
import cint from 'wsemi/src/cint.mjs'
import cstr from 'wsemi/src/cstr.mjs'
import str2b64 from 'wsemi/src/str2b64.mjs'
import haskey from 'wsemi/src/haskey.mjs'
import obj2u8arr from 'wsemi/src/obj2u8arr.mjs'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import u8arr2str from 'wsemi/src/u8arr2str.mjs'
import fsIsFolder from 'wsemi/src/fsIsFolder.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import genID from 'wsemi/src/genID.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import encodeRfc5987 from 'wsemi/src/encodeRfc5987.mjs'
import pickDiagOpt from 'wsemi/src/pickDiagOpt.mjs'
import isSafeId from './isSafeId.mjs'
import sanitizeFilename from './sanitizeFilename.mjs'
import retryOnBusy from './retryOnBusy.mjs'
import routeSpec from './routeSpec.mjs'
import canonProtocolValue from './canonProtocolValue.mjs'
import encodeStrict from './encodeStrict.mjs'
import isCallbackFun from './isCallbackFun.mjs'
import mmg from './managerMergeSlices.mjs'
// import checkTotalHash from './checkTotalHash.mjs'
import checkTotalHash from './checkTotalHash.wk.umd.js'
// import checkSlicesHash from './checkSlicesHash.mjs'
import checkSlicesHash from './checkSlicesHash.wk.umd.js'


//msgOverNodes, wsemi 之 u8arr2obj 於封包元素數超過 opt.maxNodes 時所回之完整訊息, /main 據以分辨「超過上限」與「封包損毀」(兩者可否重試不同); wsemi 改字由 api-maxNodes 之釘住案轉紅
let msgOverNodes = 'invalid u8a: must not have more than opt.maxNodes elements'


//msDrain, 已通過驗證而超過上限之本體收下並丟棄之時限(見 drainPayload)
let msDrain = 60 * 1000


//msStop, stop 等候在途請求與進行中合併之時限, 同 hapi 之 server.stop 之預設值
let msStop = 5 * 1000


//diagDefault, 無實例脈絡之模組層函式(responseU8aStreamWithError)之診斷出口: 未帶 opt.diag 時用之(console、預設只輸出固定詞彙與安全摘要; 帳本 R33)
let diagDefault = getDiag({}, { safeKeys: ['msgShape'] })


//appRejectSet, wrapAppReject, 合併查詢途中應用端 upload 事件之拒絕值之包裝: 佇列查詢之失敗有兩種來源, 應用端之拒絕值須原樣交回前端且不另發事件, 套件自身之失敗(狀態讀不到)須發一則事件並回固定訊息(帳本 R5、R17);
//以包裝之參照識別(帳本 R29), 不讀拒絕值之形狀: 應用端可拒絕任何值, 含與套件自身之失敗同形之 Error
//置於模組層: 同一隊列之併發查詢共用同一次應用端呼叫(見 managerMergeSlices 之 consuming), 共用者可來自同行程內指向同一暫存夾之另一實例
let appRejectSet = new WeakSet()
let wrapAppReject = (value) => {
    let o = { value }
    appRejectSet.add(o)
    return o
}


//streamReadHeld, 已掛 error 監聽之應用端串流(帳本 R40): 同一物件重複交出者不再掛, 監聽數不隨交出次數增加
let streamReadHeld = new WeakSet()


//=== 本檔專用之內部函式 =========================================================================
//以下各者除 isStreamRead、callStreamRead、countErrorListener、holdStreamRead、takeStreamRead、dropStreamRead(R40)、withToken、parseControlPacket(R38 之解析)、parseCount(R4 之遠端入口)與 drainPayload(R38 之丟棄收尾; 十者只被本檔使用)外原各自為一個單檔, 第十一輪依帳本 R20 併入: 判準為「唯有**重要且需獨立測試**之函數(如 managerMergeSlices),
//或**多檔共用**之函數, 才獨立成檔」。九者皆只被本檔使用、且皆無獨立單元測試, 故不具獨立成檔之理由。
//排列依相依順序: attempt → isValidHeaderValue → hasPipe → isStreamRead → callStreamRead → countErrorListener → holdStreamRead → takeStreamRead → destroyStreamRead → dropStreamRead → buildDownloadSource → readDownloadFields
//  → validDownloadField → encodeOut → responseU8aStream / WithError → withToken → parseControlPacket → parseCount → drainPayload → callApp
//仍獨立成檔者: isSafeId(三檔共用)、canonProtocolValue(兩檔共用)、encodeStrict(三檔共用)、sanitizeFilename(兩檔共用 + 有單元測試)、retryOnBusy(四檔共用 + 有單元測試)、hashFile(兩檔共用)、routeSpec(有單元測試)、
//  managerMergeSlices(重要 + 有單元測試)、三個 worker(建置輸入)


/**
 * 觸碰應用端可控值之唯一入口
 *
 * 應用端可用會拋錯之getter或Proxy包裝其交給套件之值(觀測、記錄之常見手法), 而任何屬性讀取都可能拋錯:
 *   instanceof 會觸發 Proxy 之 getPrototypeOf trap;
 *   typed array 之 .length 對 Proxy receiver 會拋 Method get TypedArray.prototype.length called on incompatible receiver;
 *   stream.pipeline 建立時會讀來源之 pipe 等方法。
 * 這些例外若逸出 handler, hapi 只能回裸 HTTP 500, 且套件不發任何 error 事件, 應用端無從得知是自己給錯值。
 *
 * 本原語把每一次觸碰收斂為 tagged result, 使「公開訊息穩定、內部真因不丟」兩者兼得:
 *   成功回 { ok: true, value };失敗回 { ok: false, stage, cause }
 * stage 供組錯誤訊息, cause 為原始例外訊息 —— 公開訊息維持既有字面(invalid streamRead 等), 真因只進 error 事件供診斷
 *
 * 取因用 wsemi 之 getErrorMessage 而非 String(err): 後者對 toString 會拋錯之物件、對 null 與 undefined 皆拋錯,
 * 會使 catch 區塊自身拋出而讓例外仍逸出、外層 try 形同虛設。getErrorMessage 以候選階梯取值且整體包 try,
 * 契約上於任何輸入下皆不拋錯且回傳必為字串(wsemi 1.8.90 實測 25 種惡意輸入: 0 拋錯、0 非字串),
 * 但其取不到內容時回空字串(如 new Error()、已撤銷之 Proxy), 故此處另補非空退路
 *
 * @param {String} stage 輸入本次觸碰之階段名稱字串, 供錯誤訊息辨識
 * @param {Function} fn 輸入實際執行觸碰之函數
 * @returns {Object} 回傳 { ok: true, value } 或 { ok: false, stage, cause }
 */
function attempt(stage, fn) {
    try {
        return { ok: true, value: fn() }
    }
    catch (err) {
        let cause = getErrorMessage(err)
        return { ok: false, stage, cause: isestr(cause) ? cause : 'unknown error' }
    }
}


/**
 * 檢核值是否可作為HTTP回應標頭之值
 *
 * 以node之低階標頭驗證(同setHeader之判定, 禁CR/LF與其他控制字元、禁超出latin1範圍者)檢核應用端或請求端可控之標頭值
 *
 * why: 原只以isestr檢核, 含CR/LF或非latin1字元者交給hapi設定標頭時拋錯而回裸HTTP 500,
 * 非套件之錯誤封包, 前端無法解析且伺服器不發error事件
 *
 * @param {String} name 輸入標頭名稱字串
 * @param {*} value 輸入待檢核之標頭值
 * @returns {Boolean} 回傳是否為合法標頭值
 */
function isValidHeaderValue(name, value) {
    try {
        validateHeaderValue(name, value)
        return true
    }
    catch (err) {
        return false
    }
}


/**
 * 安全判定值是否像串流(有可呼叫之pipe)
 *
 * 回三態, 不回布林二態:
 *   true  確定像串流
 *   false 確定不像串流
 *   null  判定失敗(pipe為會拋錯之getter或Proxy trap) —— 其值本就不可用, 由呼叫端收斂為錯誤封包
 *
 * why 須區分 false 與 null: 「確定不是串流」者(如plain object)可走具體化路徑,
 * 而「讀不到」者不可當成「不是串流」而繼續處理, 否則後續之JSON.stringify等操作會再次觸發同一個拋錯getter
 *
 * why try 須包住屬性讀取本身: 應用端物件之 pipe 可為會拋錯之 getter 或 Proxy trap(帳本 R1)
 *
 * why 讀到之 pipe 值須先經探針(帳本 R32): pipe 本身可為已撤銷之 Proxy 或拋錯之 Symbol.toStringTag 之值。
 * wsemi 之 isfun 自 1.9.96 起以 typeof 判定(不讀標籤、不拋錯): 若不先探, 不可讀之函數會被判成「確定像串流」, 不可讀之物件會被判成「確定不像串流」, 皆與「判定失敗」(null)混為一談
 *
 * pipe 之可呼叫以 typeof 判定: async generator 函數亦屬可呼叫而像串流(帳本 R36)
 *
 * @param {*} v 輸入任意值
 * @returns {Boolean|null} 回傳三態判定
 */
function hasPipe(v) {
    try {
        let p = v.pipe
        if (chkReadable(p) !== '') {
            return null
        }
        return isfun(p)
    }
    catch (err) {
        return null
    }
}


/**
 * 判定應用端交出之值是否為須由本套件關閉之串流
 *
 * 取 hasPipe 之確定判定; pipe 不可讀而判定失敗(null)者, 改以是否為 Node 之 Readable 判定, 其亦無從判定者為否(帳本 R32、R40)
 *
 * @param {*} v 輸入任意值
 * @returns {Boolean} 回傳是否為串流
 */
function isStreamRead(v) {
    let b = hasPipe(v)
    if (b !== null) {
        return b
    }
    try {
        return v instanceof stream.Readable
    }
    catch (err) {
        return false
    }
}


/**
 * 呼叫應用端串流之方法(on、destroy); 任何失敗皆略過, 不影響呼叫端之其後處置
 *
 * 方法只讀一次, 判定之值即呼叫之值(帳本 R36; dspec〈輸入參數之檢測機制〉K4): accessor 每次可回不同值; 不可讀或非函數者不呼叫
 * 方法回傳 Promise 者(如各方法皆為非同步之代理物件), 其拒絕亦略過(帳本 R40); 不看其型別標籤, 凡不是該串流自身者一律視為可能之 Promise
 *
 * why try 須包住屬性讀取本身而非只包呼叫: 應用端物件之方法可為會拋錯之 getter 或 Proxy trap,
 * 只包呼叫時該例外會逸出 handler, hapi 只能回裸 HTTP 500 且伺服器不發 error 事件(帳本 R1)
 *
 * @param {*} v 輸入應用端交出之串流
 * @param {String} name 輸入方法名稱字串
 * @param {Array} args 輸入呼叫參數陣列
 */
function callStreamRead(v, name, args) {
    try {
        let f = v[name]
        if (chkReadable(f) === '' && isfun(f)) {
            let r = Reflect.apply(f, v, args) //以串流物件為接收者
            if (r !== v) {
                Promise.resolve(r).catch(() => {})
            }
        }
    }
    catch (err) {}
}


/**
 * 取物件現有之 error 監聽數
 *
 * @param {*} v 輸入任意值
 * @returns {Integer} 回傳監聽數, 不是 Node 之 EventEmitter 或無從讀取者回傳 -1
 */
function countErrorListener(v) {
    try {
        return v instanceof EventEmitter ? EventEmitter.prototype.listenerCount.call(v, 'error') : -1
    }
    catch (err) {
        return -1
    }
}


/**
 * 使應用端交出之串流恆有 error 之監聽(帳本 R40): 該串流開啟或關閉失敗時, 服務照常
 *
 * 先經應用端之 on; 其不可用, 或呼叫後監聽數沒有增加者, 改以 EventEmitter 之 on 掛上
 * why 以前後之監聽數核對, 不以監聽函數查找: 應用端之 on 可把監聽函數包裝後才掛上(觀測、記錄之常見手法), 查找不到即會重複掛
 *
 * 監聽不改變回應、不另發事件; 同一物件只掛一次, 故 on 亦只讀一次
 *
 * @param {Object} v 輸入應用端交出之串流
 */
function holdStreamRead(v) {
    try {
        if (!streamReadHeld.has(v)) {
            streamReadHeld.add(v) //非物件者拋錯而略過
            let fun = () => {}
            let n = countErrorListener(v)
            callStreamRead(v, 'on', ['error', fun])
            if (n >= 0 && countErrorListener(v) <= n) {
                EventEmitter.prototype.on.call(v, 'error', fun)
            }
        }
    }
    catch (err) {}
}


/**
 * 讀取應用端 download 事件回傳物件之 streamRead, 為串流者即掛 error 之監聽(帳本 R40)
 *
 * why 須於應用端交出之當下呼叫(見 procApp 之 funTake): pm 之 then 為微工作, 晚於交出之當輪
 * 讀得之值即其後處置所用之值(readDownloadFields 不重讀): accessor 每次可回不同值, 重讀所得之另一個串流即無監聽亦無人關閉
 *
 * 只略過確定不像串流者(Buffer、字串、plain object 等, 其 on 不得呼叫); pipe 讀取拋錯而無從判定者(hasPipe 回 null)亦掛
 *
 * @param {*} output 輸入應用端交出之值
 * @returns {Object} 回傳 attempt 之結果
 */
function takeStreamRead(output) {
    let a = attempt('read field[streamRead]', () => {
        return get(output, 'streamRead')
    })
    if (a.ok && a.value && hasPipe(a.value) !== false) {
        holdStreamRead(a.value)
    }
    return a
}


/**
 * 清理應用端交出之串流
 *
 * 只對「像串流(有pipe)且可destroy」者呼叫, 不對任意值(Buffer、字串、數值、plain object)盲呼叫destroy
 * 「像串流」依 isStreamRead 判定; destroy 須為可讀之函數(帳本 R32、R36)
 * 銷毀之前先經 holdStreamRead(帳本 R40)
 *
 * 本函數不回報成敗: 清理為盡力而為, 失敗不應改變呼叫端之錯誤處置流程
 *
 * @param {*} v 輸入應用端交出之值
 * @param {Boolean} [isStream=false] 輸入呼叫端是否已確認 v 為可讀串流布林值, 預設false; 為true時不再判定
 */
function destroyStreamRead(v, isStream = false) {
    if (v && (isStream || isStreamRead(v))) {
        holdStreamRead(v)
        callStreamRead(v, 'destroy', [])
    }
}


/**
 * 關閉應用端交出而未採用之串流(帳本 R40): 再次交出者, 或拒絕之後才交出者
 *
 * 與採用者為同一物件者不動, 其由採用者之處置關閉
 *
 * @param {Object} a 輸入未採用之值其 takeStreamRead 之結果
 * @param {Object|null} used 輸入採用之值其 takeStreamRead 之結果, 沒有採用者(已拒絕)為 null
 */
function dropStreamRead(a, used) {
    if (a.value !== get(used, 'value')) {
        destroyStreamRead(a.value)
    }
}


/**
 * 將應用端交出之streamRead收斂為可交給hapi之回應本體, 並保證實送位元組數與fileSize一致
 *
 * why: 伺服器以fileSize寫Content-Length, 應用端給錯時hapi與node皆不會替套件擋:
 *   缺streamRead、非串流物件 → 本體不完整而連線懸置至前端閒置逾時(預設5分鐘, 再乘retryDownload); 宣告大於實送 → 同樣懸置;
 *   宣告小於實送 → 回200且前端存下被截斷之檔案並判成功(靜默毀損); stream-like、objectMode → hapi拒收回裸500且來源未被銷毀;
 *   已destroy之串流(如瀏覽器兩階段下載重用同一串流) → 懸置
 *
 * 作法: 可事前具體化者(Buffer、Uint8Array、字串、數值、布林、可JSON化物件, 皆為hapi現已接受之本體型別, 維持相容)先算實際長度,
 * 不符即回錯誤封包(標頭尚未送出);
 * 真串流則以計數串流(pipeline接於其後)包住: 超量立即以錯誤終止, 來源正常結束但不足則於flush產生錯誤 ——
 * 兩者皆令hapi中止回應(res.destroy), 前端收到不完整而失敗, 不會把壞檔當成功;
 * 來源自身出錯者沿用其錯誤不另報; pipeline亦使hapi於前端中斷時銷毀計數串流後連帶銷毀來源(維持原有收尾)
 *
 * 不採instanceof Readable之白名單: 會擋掉目前可正常下載之Buffer與plain object用法
 *
 * 四個階段(辨識 / 狀態讀取 / 建立pipeline / 具體化)全部經attempt: 應用端可用Proxy或拋錯之getter包裝其值,
 * 任一階段之屬性讀取皆可能拋錯而逸出成裸HTTP 500(見attempt之說明)
 *
 * 取捨(須知): 可事前具體化者由本函數以JSON.stringify產生bytes後交hapi, 故該route之json政策(replacer/space/suffix/escape)不套用於下載本體.
 * 代價是外部serverHapi若設有json.replacer(如移除敏感欄位), 對download本體不生效; 換得的是本體長度可於送標頭前確知並與fileSize比對.
 * 應用端若需套用自訂序列化政策, 應自行序列化後以字串或Buffer交出
 *
 * @param {*} streamRead 輸入應用端交出之本體來源
 * @param {Number} fileSize 輸入應用端宣告之位元組數(已經呼叫端以isValidFileSize檢核並以cint正規化)
 * @param {Function} funError 輸入長度不符時之回報函數, 參數為原因字串
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {Boolean} [opt.forHead=false] 輸入本次是否為HEAD請求布林值, 預設false。HEAD不送本體故不建計數串流, 由本套件關閉來源而以空字串交給hapi
 * @returns {Object} 回傳 { source } 或 { error, reason };error為回前端之公開訊息, reason供error事件
 */
function buildDownloadSource(streamRead, fileSize, funError, opt = {}) {

    //forHead
    let forHead = get(opt, 'forHead', false) === true

    //check
    if (streamRead === undefined || streamRead === null) {
        return { error: 'invalid streamRead', reason: 'streamRead is null or undefined' }
    }

    //階段1 辨識, 階段2 狀態讀取: instanceof會觸發Proxy之getPrototypeOf trap, 三個狀態屬性亦可為會拋錯之getter, 故一併納入attempt
    let ri = attempt('identify streamRead', () => {
        if (!(streamRead instanceof stream.Readable)) {
            return { isReadable: false }
        }
        return {
            isReadable: true,
            objectMode: streamRead.readableObjectMode === true,
            done: streamRead.destroyed === true || streamRead.readableEnded === true,
        }
    })
    if (!ri.ok) {
        return { error: 'invalid streamRead', reason: `${ri.stage} failed: ${ri.cause}` }
    }

    //stream
    if (ri.value.isReadable) {

        //check
        if (ri.value.objectMode) {
            return { error: 'invalid streamRead', reason: 'streamRead is in object mode' }
        }
        if (ri.value.done) {
            return { error: 'invalid streamRead', reason: 'streamRead is already destroyed or ended (each download event must provide a new stream)' }
        }

        //check, HEAD不建pipeline: 由本套件關閉來源(帳本 R40), 不交給hapi; 標頭皆由路由給定, 與本體無關
        if (forHead) {
            destroyStreamRead(streamRead, true)
            return { source: '' }
        }

        //階段3 建立pipeline: 其內部會讀來源之pipe等方法, Proxy可於此拋錯
        let rp = attempt('setup pipeline', () => {

            //counter, 計數並於不符時以錯誤終止
            let n = 0
            let bMismatch = false
            let counter = new stream.Transform({
                transform(chunk, encoding, cb) {
                    n += chunk.length
                    if (n > fileSize) {
                        bMismatch = true
                        cb(new Error(`streamRead sent more than fileSize[${fileSize}] bytes`))
                        return
                    }
                    cb(null, chunk)
                },
                flush(cb) {
                    if (n !== fileSize) {
                        bMismatch = true
                        cb(new Error(`streamRead ended at ${n} bytes but fileSize is ${fileSize}`))
                        return
                    }
                    cb()
                },
            })

            //pipeline, 任一方出錯或提前關閉皆銷毀雙方; 長度不符者另以error事件通知應用端, 來源自身出錯或前端中斷則不另報
            stream.pipeline(streamRead, counter, (err) => {
                if (err && bMismatch) {
                    funError(getErrorMessage(err))
                }
            })

            return counter
        })
        if (!rp.ok) {
            return { error: 'invalid streamRead', reason: `${rp.stage} failed: ${rp.cause}` }
        }

        return { source: rp.value }
    }

    //階段4 具體化: Buffer.isBuffer與instanceof皆可觸發Proxy trap, typed array之.length對Proxy receiver亦會拋
    //(實測 Method get TypedArray.prototype.length called on incompatible receiver), 故整段納入attempt
    let rm = attempt('materialize streamRead', () => {

        //探針(帳本 R32): 其後之 isstr / isbol 對不可讀之值回 false 而不拋錯(wsemi 1.9.69 起), 不先探則該值會被當成「無特徵之物件」走 JSON 具體化; 不可讀者拋錯由 attempt 收斂為 invalid streamRead
        let cause = chkReadable(streamRead)
        if (cause !== '') {
            throw new Error(cause)
        }

        if (Buffer.isBuffer(streamRead)) {
            return { buf: streamRead }
        }
        if (streamRead instanceof Uint8Array) {
            return { buf: Buffer.from(streamRead) }
        }
        if (isstr(streamRead)) {
            return { buf: Buffer.from(streamRead, 'utf8') }
        }

        //number與object刻意不用wsemi之isnum與isobj(實測差異):
        //  isnum 收數字字串('42'為true)而拒NaN —— 本處需要的是「primitive number」之型別分派, 收字串會使字串走進數值分支
        //  isobj 拒陣列、Buffer、Uint8Array、Date —— 而陣列([1,2,3]得'[1,2,3]')為目前可正常下載且有測試鎖住之用法
        //字串與布林則已驗證與typeof完全一致, 故改用isstr與isbol
        if (typeof streamRead === 'number' || isbol(streamRead) || (typeof streamRead === 'object' && hasPipe(streamRead) === false)) {
            //number與boolean為hapi原生即接受之本體型別(其marshal以JSON序列化, 如42得'42'), 須維持相容;
            //物件則須先確認不像串流(hasPipe回false), 回null者代表其pipe為會拋錯之getter, 落到下方之不支援分支
            let s = null
            try {
                s = JSON.stringify(streamRead)
            }
            catch (err) {
                return { unserializable: getErrorMessage(err) } //取不到內容時回空字串, 下方以 isestr 分流故無須另補退路
            }
            if (typeof s !== 'string') {
                return { unserializable: '' }
            }
            return { buf: Buffer.from(s, 'utf8') }
        }
        return { unsupported: true }
    })
    if (!rm.ok) {
        return { error: 'invalid streamRead', reason: `${rm.stage} failed: ${rm.cause}` }
    }
    if (haskey(rm.value, 'unserializable')) {
        let d = rm.value.unserializable
        return { error: 'invalid streamRead', reason: isestr(d) ? `streamRead can not be serialized: ${d}` : 'streamRead can not be serialized' }
    }
    if (rm.value.unsupported === true) {
        return { error: 'invalid streamRead', reason: 'streamRead must be a readable stream, buffer, string, number, boolean or plain object' }
    }

    //check, buf為套件自建或已確認之Buffer, 此處讀length為套件自有值
    let buf = rm.value.buf
    if (buf.length !== fileSize) {
        return { error: 'fileSize mismatch', reason: `streamRead has ${buf.length} bytes but fileSize is ${fileSize}` }
    }

    return { source: buf }
}


/**
 * 讀取應用端download事件回傳物件之欄位
 *
 * 逐欄各自以attempt收斂, 使某欄之getter拋錯不影響不需該欄之路由:
 *   /dwgfn 只需 streamRead 與 filename, 若一併讀 fileSize 而其getter拋錯, 該路由會由成功變失敗(行為改變)
 *
 * 失敗時**一併回傳已成功讀到之欄位**(fields), 使呼叫端能清理已取得之資源
 *
 * why: streamRead 一律排在 keys 之首, 故凡後續欄位之 getter 拋錯者, 該串流**已經在套件手上**。
 * 原本只回 { ok:false, field, cause } 而不回 fields, 路由層遂無從清理 —— 應用端交出之串流(常為 fs.createReadStream)
 * 就此失去引用且未被 destroy, 其 fd 持續開啟。實測(tmp/probe_r9_rest.mjs 第1節): 四欄之中後三欄拋錯時
 * 串流皆為 destroyed=false。三條下載路由原有之註解「讀取失敗時尚未取得串流引用, 無從清理」僅對「首欄即拋錯」成立
 *
 * streamRead 不於此讀取, 取交出當下已讀得者(見 takeStreamRead)
 *
 * @param {Object} r 輸入 procDownload 之結果 { output, streamRead }; output 為應用端download事件所resolve之物件, streamRead 為 takeStreamRead 之回傳
 * @param {Array} keys 輸入本次需要之欄位名稱陣列
 * @returns {Object} 回傳 { ok: true, fields } 或 { ok: false, field, cause, fields };後者之 fields 為失敗前已讀到者
 */
function readDownloadFields(r, keys) {
    let fields = {}
    for (let k of keys) {
        let a = r.streamRead
        if (k !== 'streamRead') {
            a = attempt(`read field[${k}]`, () => {
                return get(r.output, k)
            })
        }
        if (!a.ok) {
            return { ok: false, field: k, cause: a.cause, fields } //fields為已成功讀到者, 供呼叫端清理
        }
        fields[k] = a.value
    }
    return { ok: true, fields }
}


/**
 * 檢核應用端給之fileSize是否可用
 *
 * fileSize有兩個用途, 兩者決定了值域:
 *   1. 原樣(經cint正規化後)寫入Content-Length —— HTTP之訊息分框依據
 *   2. 與實際位元組數比較(可事前具體化者比 buf.length, 串流則於計數之flush比) —— 故比較前須先以cint轉為數值
 *
 * why 須為安全整數: 原以lodash isNumber檢核, 其對NaN、Infinity、負數、小數皆回true, 此類值交給node寫標頭即拋錯,
 * hapi於送標頭階段失敗只能直接斷線, 前端連回應標頭都收不到而伺服器亦不發error事件;
 * 另超出安全整數者(如Number.MAX_SAFE_INTEGER+1或1e21)雖為整數, 但其字串形式帶指數記號(如'1e+21'),
 * 不合Content-Length之1*DIGIT語法, 實測同樣是連線懸置且無回應標頭
 *
 * 採wsemi之isp0int搭配useLimitSafe, 故數字字串(如'1058915')亦視為有效, 呼叫端須以cint正規化後才可用於比較與寫標頭(帳本R4b)
 *
 * @param {*} v 輸入任意值
 * @returns {Boolean} 回傳是否為可用之fileSize
 */
function isValidFileSize(v) {
    return isp0int(v, { useLimitSafe: true })
}


//toWellFormed, 以 U+FFFD 取代孤立代理對
let toWellFormed = (s) => {
    if (typeof s.toWellFormed === 'function') {
        return s.toWellFormed()
    }
    return s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�')
}


/**
 * 判定並正規化應用端 download 事件回傳之單一欄位(filename、fileSize、fileType)
 *
 * why 判定本身須在 attempt 內: 欄位之**擷取**已由 readDownloadFields 收進 attempt, 而擷取到的值之**型別判定**原本在其外 ——
 * 當時 wsemi 之 isestr / isValidFileSize 皆經 Object.prototype.toString.call, 會觸發值之 Symbol.toStringTag getter;
 * 該 getter 拋錯時三條下載路由皆回裸 HTTP 500 且 0 則事件, /dw 之應用端串流且未被銷毀(實測第十輪 A5, 7 格)。與帳本 R1 之 #32 同型。
 * wsemi 1.9.69 起判斷函數對不可讀之值回 false 而不拋錯, 故「不可讀」改由探針(wsemi chkReadable, 帳本 R32)於 attempt 內明確拋出, 此處之 cause 語意(判定時拋錯者)不變。
 *
 * why 須正規化為字串基本型: 通過 isestr 之物件(帶 Symbol.toStringTag='String')其 toString 可拋錯, 原本 /dwgfn 有 attempt + cstr 而 /dw、/dwgf 無 ——
 * 同一個 filename 於 /dwgfn 回錯誤 + 1 則事件, 於另兩路由靜默送出空檔名(實測第十輪 A6)。收斂於此, 三路由同一判定。
 *
 * why filename 須取代孤立代理對: /dw 以 wsemi 之 str2b64 編碼, 其寬鬆模式吞掉 URIError 而回空字串, 檔名整個消失;
 * /dwgf 之 encodeRfc5987 則以 U+FFFD 取代(實測第十輪 A7)。正規化於此, 兩種編碼器得到同一個檔名。
 *
 * @param {String} name 輸入欄位名稱, 為 'filename'、'fileSize' 或 'fileType'
 * @param {*} v 輸入應用端交出之欄位值
 * @returns {Object} 回傳 { ok, value, cause }: ok 為是否可用; value 為正規化後之值(fileSize 為數值, 其餘為字串基本型); cause 為判定時拋出之原因(未拋錯者為空字串)
 */
function validDownloadField(name, v) {
    let a = attempt(`check field[${name}]`, () => {

        //探針(帳本 R32): isestr / isp0int 對不可讀之值回 false 而不拋錯(wsemi 1.9.69 起), 其後之 cause 判定(選用欄位區分「未給」與「判定失敗」)須由探針明確給出;
        //不先探則選用之 filename 為不可讀值時被當成「未給」而靜默略過, 與必要欄位之處置不一致
        let cause = chkReadable(v)
        if (cause !== '') {
            throw new Error(cause)
        }

        if (name === 'fileSize') {
            if (!isValidFileSize(v)) {
                return { ok: false }
            }
            return { ok: true, value: cint(v) } //isValidFileSize 亦接受數字字串, 須正規化為數值後才可寫 Content-Length 並與實送位元組數以 === 比較
        }
        if (name === 'filename' || name === 'fileType') {
            if (!isestr(v)) {
                return { ok: false }
            }
            let s = cstr(v) //toString 拋錯者 cstr 回空字串
            if (!isestr(s)) {
                return { ok: false }
            }
            if (name === 'fileType') {
                if (!isValidHeaderValue('Content-Type', s)) {
                    return { ok: false }
                }
                return { ok: true, value: s }
            }
            return { ok: true, value: toWellFormed(s) }
        }
        throw new Error(`unknown field[${name}]`)
    })
    if (!a.ok) {
        return { ok: false, value: undefined, cause: a.cause }
    }
    return { ok: a.value.ok, value: a.value.value, cause: '' }
}


/**
 * 序列化回應封包之唯一出口
 *
 * 兩道保護:
 *   1. 協定鍵之值先經canonProtocolValue正規化, 使該鍵於結構上不可能因JSON之靜默失真而消失
 *   2. 以wsemi之嚴格模式取狀態, 值無法序列化者(如含BigInt、循環參照)回null並呼叫funError
 *
 * why 不用「encode後再decode回來檢查協定鍵」: 該作法對大輸出之代價加倍, 而第1點已於結構上保證
 *
 * @param {Object} out 輸入待序列化之封包物件, 其鍵為協定鍵(success或error)
 * @param {Function} funError 輸入序列化失敗時之回報函數, 參數為原因字串
 * @returns {Uint8Array|null} 回傳序列化結果; 失敗時回null(已呼叫funError)
 */
function encodeOut(out, funError) {

    //canon, 協定鍵之值先正規化, 使其不因JSON之靜默失真而消失
    let o = {}
    for (let k of Object.keys(out)) {
        o[k] = canonProtocolValue(out[k])
    }

    //encodeStrict, 嚴格模式取狀態且先探針確認可讀(帳本 R3、R32)
    let r = encodeStrict(o)
    if (get(r, 'state') !== 'success') {
        funError(get(r, 'msg', 'unknown error'))
        return null
    }

    return r.msg
}


/**
 * 以octet-stream回應二進位封包, 並附上本套件之回應協定標頭
 *
 * 本套件之回應協定有兩層: 本體(obj2u8arr之success/error)與標頭(Return-Type、Return-Msg、Return-Retryable、Content-Disposition)。
 * 下載路徑(client之downloadStream)只讀標頭不解析本體, 故標頭是協定的一部分而非附屬資訊
 *
 * Return-Msg之值域檢核(見isValidHeaderValue):
 * 現行經此送出之錯誤訊息皆為套件自產之固定字串(帳本 R17; 應用端之拒絕值只置於本體, 標頭固定為 need to parse), 仍予檢核以防日後訊息帶外來字串(如應用端之拒絕值):
 * 該值若含CR/LF或超出latin1範圍(如中文), node於寫標頭時拋錯而hapi只能回裸HTTP 500 —— 非本套件之錯誤封包, 前端無法解析且伺服器不發error事件。
 * 故不合法者**不送該標頭**而非讓整個回應失敗: 完整訊息仍在本體之error封包內, 前端解析本體即可取得
 *
 * @param {Object} res 輸入hapi之response toolkit
 * @param {Uint8Array} u8a 輸入待回應之二進位封包
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {String} [opt.returnType=''] 輸入Return-Type標頭值, 為'success'或'error', 空字串代表不送
 * @param {String} [opt.returnMsg=''] 輸入Return-Msg標頭值, 空字串或非法標頭值代表不送
 * @returns {Object} 回傳hapi之response物件
 */
function responseU8aStream(res, u8a, opt = {}) {

    //stream
    let smr = new stream.Readable()
    smr._read = () => {}
    smr.push(u8a)
    smr.push(null)

    //returnType
    let returnType = get(opt, 'returnType', '')

    //returnMsg
    let returnMsg = get(opt, 'returnMsg', '')

    //r
    let r = res.response(smr)
        .header('Cache-Control', 'no-cache, no-store, must-revalidate')
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Length', smr.readableLength)
    if (isestr(returnType)) {
        r.header('Return-Type', returnType)
    }

    //check, 標頭值須通過值域檢核; 不合法者略過該標頭而非使整個回應失敗(完整訊息仍在本體)
    if (isestr(returnMsg) && isValidHeaderValue('Return-Msg', returnMsg)) {
        r.header('Return-Msg', returnMsg)
    }

    return r
}


/**
 * 以本套件之錯誤封包回應
 *
 * 本函數為所有失敗之最終出口: 其自身之序列化不再以嚴格模式取狀態, 因為輸入之msg恆為套件自產字串
 * (全部呼叫點皆為字面或模板字串), 且此處若再失敗亦無處可退(帳本R3之刻意不套站點)
 *
 * why 與 responseU8aStream 並存而非合一: 前者之本體由呼叫端算好(可能是成功結果), 後者之本體由本函數依 msg 產生 ——
 * 輸入不同, 合一會多一個「這次是不是錯誤」的旗標參數
 *
 * @param {Object} res 輸入hapi之response toolkit
 * @param {String} msg 輸入錯誤訊息字串
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {Boolean} [opt.retryable=true] 輸入是否可重試布林值, 預設true。
 * 給false者限「可證明不需重試」之錯誤: 結果僅由client自行建構之請求內容(mode、fileHash、chunkTotal、chunkIndex、packageId、fileId)決定, 重送同一請求必得同一結果;
 * 凡涉及權限(permission denied)、應用端reject、應用端回傳形狀不合、磁碟、網路者皆為狀態不穩, 不得標示, 依重試原則由前端照常重試。
 * 標示同時置於封包(供execute/upload/dwgfn之本體解析)與標頭Return-Retryable(供download之串流路徑, 該路徑只讀標頭不解析本體)
 * @param {Function} [opt.diag=null] 輸入診斷輸出函數(實例以wsemi之getDiag建立者), 供不可達之退路診斷輸出, 未給用模組層之預設(帳本R33), 預設null
 * @returns {Object} 回傳hapi之response物件
 */
function responseU8aStreamWithError(res, msg, opt = {}) {

    //check, 不可達之退路(全部呼叫點皆為字面或模板字串); 診斷只輸出固定詞彙與值之形狀, 值僅隨 logDetail/funLog 之細節交出(帳本 R33); 出口由 opt.diag(實例之 diag)給, 未給用 diagDefault
    if (!isestr(msg)) {
        let dg = isfun(get(opt, 'diag')) ? opt.diag : diagDefault
        dg(`msg is not an effective string, set msg=''`, { msgShape: getDiagShape(msg) }, () => msg)
        msg = ''
    }

    //retryable
    let retryable = get(opt, 'retryable', true)

    //out
    let out = {
        error: msg,
    }
    if (retryable === false) {
        out.retryable = false
    }

    //u8aOut
    let u8aOut = obj2u8arr(out)

    //r
    let r = responseU8aStream(res, u8aOut, { returnType: 'error', returnMsg: msg })
    if (retryable === false) {
        r.header('Return-Retryable', 'false')
    }

    return r
}


//withToken, 於 upload 事件之輸入附上請求者之 token, 供應用端反查上傳者身分(來源同 download 事件)
//why 不可列舉: 應用端常把整個輸入原樣回覆或印出(2.1.85 以前之範例即如此), 而回覆會存入 pathUploadTemp 之狀態標記檔並回給前端;
//不可列舉則展開、JSON 化、序列化、列印皆不含此憑證, 要用者以 input.token 明確取得
function withToken(input, token) {
    return Object.defineProperty(input, 'token', { value: token })
}


//reJsonMime, 控制類路由接受之 Content-Type: application/json 與 application/<x>+json(其後可帶參數), 同 hapi 對 JSON 之認定
let reJsonMime = /^application\/(?:[\w!#$%&'*+.^`|~-]+\+)?json(?:[ \t;].*)?$/i

//reCharset, Content-Type 之 charset 參數; 重複給者 hapi 視為無效標頭, 於此同樣視為無效
let reCharset = /;\s*charset=(?:"[^"]+"|[^;"\s]+)/gi

//reProtoKey, JSON 原文內名為 __proto__ 之鍵(含以 \u 跳脫表達者)
let reProtoKey = /"(?:_|\\u005[Ff]){2}(?:p|\\u0070)(?:r|\\u0072)(?:o|\\u006[Ff])(?:t|\\u0074)(?:o|\\u006[Ff])(?:_|\\u005[Ff]){2}"\s*:/


/**
 * 解析控制類路由(/ulctr、/dwgfn、/dw)之請求本體為請求物件
 *
 * why 由套件自行解析而不用 hapi 之 parse:true: 後者於 handler 之前即讀入、解壓並解析本體, 早於 verifyConn(帳本 R38);
 * 故本函數只得於 admit 通過之後呼叫, 且接受之範圍不得比 hapi 寬鬆
 *
 * 無效者一律回固定詞彙之原因(只進 error 事件): 不轉出引擎之訊息, 其帶本體片段
 *   Content-Encoding: 不解壓, 有給而非 identity 者為無效
 *   Content-Type: 未給視為 JSON(同 hapi 之預設), 有給則須為 JSON 類
 *   本體: 須為有效之 UTF-8, 且為 JSON 而頂層為物件; 含 __proto__ 鍵者拒絕(同 hapi 所用之 @hapi/bourne), 應用端會收到請求端給之任意值(如 filename)
 * why __proto__ 以原文比對而非 JSON.parse 之 reviver: reviver 對每一鍵呼叫一次並使引擎另建一份對照樹, 實測 16MB 之切片雜湊清單由約 0.2 秒變 1.8 秒且記憶體倍增
 *
 * @param {Buffer} bb 輸入完整之請求本體
 * @param {Object|String} headers 輸入請求標頭物件, 無標頭時為空字串(見 ctxOf)
 * @returns {Object} 回傳 { ok: true, inp } 或 { ok: false, reason }; inp 為頂層物件, reason 為無效之原因字串
 */
function parseControlPacket(bb, headers) {

    //check, Content-Encoding
    let ce = get(headers, 'content-encoding', '')
    if (isestr(ce) && ce.toLowerCase() !== 'identity') {
        return { ok: false, reason: 'encoded body is not accepted' }
    }

    //check, Content-Type
    let ct = get(headers, 'content-type', '')
    if (isestr(ct) && (!reJsonMime.test(ct) || (ct.match(reCharset) || []).length > 1)) {
        return { ok: false, reason: 'Content-Type must be application/json' }
    }

    //s, 嚴格解碼: 無效之 UTF-8 不得以 U+FFFD 取代後照常受理(請求端之檔名、fileId 即悄悄變成另一個值); BOM 保留於字串而使 JSON 無效, 皆同 /main 之封包解析
    let rs = u8arr2str(bb, { returnWithStateAndMsg: true })
    if (get(rs, 'state') !== 'success') {
        return { ok: false, reason: 'body is not valid UTF-8' }
    }
    let s = rs.msg

    //check, __proto__
    if (reProtoKey.test(s)) {
        return { ok: false, reason: 'body contains forbidden key' }
    }

    //inp
    let inp = null
    try {
        inp = JSON.parse(s)
    }
    catch (err) {
        return { ok: false, reason: 'body is not a valid JSON text' }
    }

    //check, 頂層須為物件; 空物件亦為有效封包, 由各路由之參數檢核回應缺少何欄
    if (!isobj(inp)) {
        return { ok: false, reason: 'body is not a JSON object' }
    }

    return { ok: true, inp }
}


//reCount, 十進位整數字面: 0, 或不以 0 起首之數字串
let reCount = /^(?:0|[1-9]\d*)$/


/**
 * 解析請求所帶之切片序號或切片總數(/slc 之標頭 chunk-index、chunk-total 與 /ulctr merge-slices-push 之 chunkTotal 共用, 帳本 R4)
 *
 * 收十進位整數字面且為安全整數者: 字串須為 0 或不以 0 起首之數字串, 數值以其字串形式依同一規則判定;
 * 正負號、小數點、科學記號、十六進位、前後空白, 以及字串與數值以外之型別皆不收
 *
 * why 比建構選項所用之 isp0int／ispint 嚴(兩者收 '1e3'、' 5 '、'+5'、'0x10'): 建構選項由應用端給, 寬鬆為相容;
 * 本值由請求端給, 屬本套件之標頭契約, 而自家前端送出者皆為數值轉成之十進位整數。寬鬆檢核並收 Infinity 與超出安全整數者,
 * 其序號成為切片檔名之一部分('1e21' 落檔為 <packageId>_1e+21)而永遠不會被合併取用
 *
 * @param {*} v 輸入請求所帶之值
 * @returns {Integer} 回傳非負安全整數, 不合者回傳 -1
 */
function parseCount(v) {
    let s = typeof v === 'number' ? String(v) : v
    if (typeof s !== 'string' || !reCount.test(s)) {
        return -1
    }
    let n = Number(s)
    return Number.isSafeInteger(n) ? n : -1
}


/**
 * 收下並丟棄請求之剩餘本體, 至本體收完、連線中斷或滿時限為止(帳本 R38; 以標頭判定超限者與計數判定超限者共用)
 *
 * why 收完才回應: 前端仍在傳送時即回應並關閉連線, 前端可能先收到連線重設而讀不到 413, 遂當成網路錯誤而重試
 * why 有時限: 前端可停在中途不送完; 只用於已通過驗證者, 未通過者不得收本體
 *
 * 不存、不解壓、不解析: 卸下全部目的串流後任其流動。計時器於終結時一律清除;
 * 終結後 error 監聽器仍留著而不作用: 滿時限而回應後連線關閉, 其 error 不得成為未捕捉例外
 *
 * @param {Object} payload 輸入請求串流
 * @param {Integer} ms 輸入時限毫秒數
 * @returns {Promise} 回傳Promise, 收完、連線中斷或滿時限即resolve; payload無法操作(不存在或其方法拋錯)者reject且不留下計時器
 */
function drainPayload(payload, ms) {
    return new Promise((resolve) => {
        let timer = null
        let fin = () => {
            clearTimeout(timer)
            resolve()
        }
        payload.on('end', fin)
        payload.on('error', fin)
        payload.on('close', fin)

        //unpipe 移除最後一個目的地時 Node 會自動 pause, 須 resume 才會繼續讀完剩餘本體並觸發 end
        payload.unpipe()
        payload.resume()

        //bEnd, 前端於上方監聽註冊之前(等待 verifyConn 期間)即已中斷或本體已讀完者, 上列事件不會再發
        let bEnd = payload.destroyed || payload.readableEnded

        //timer, 須於操作 payload 之後才起: 上列任一步拋錯時不得留下計時器
        timer = setTimeout(resolve, ms)

        //check
        if (bEnd) {
            fin()
        }
    })
}


/**
 * 判定請求是否宣告帶有本體(只看標頭, 不碰串流): Content-Length 非 0, 或有 Transfer-Encoding
 *
 * Content-Length 之格式由 Node 於剖析標頭時檢核(只會是十進位數字)
 *
 * @param {Object} req 輸入 hapi 之請求物件
 * @returns {Boolean} 回傳是否帶有本體
 */
function hasBody(req) {
    return 'transfer-encoding' in req.headers || /[1-9]/.test(cstr(get(req.headers, 'content-length')))
}


/**
 * 判定某事件現在是否無人接聽 —— 全檔唯一呼叫 listenerCount 之處(帳本 R12 之判定擁有者)
 *
 * 兩個使用者: callApp(派發應用端事件之前)與 requireListener(上傳管線受理新工作而產生副作用之前, 第十二輪)。
 * 只判「現在的狀態」(帳本 R12 分界線: 可在確定時點、只用手上的值判出); 訊息字面由此唯一產生, 使兩處之錯誤封包與事件同一字面
 *
 * @param {Object} ev 輸入事件物件, 為 wsemi 之 evem 所建立之 eventemitter3 實例
 * @param {String} name 輸入事件名稱字串
 * @returns {String} 回傳無人接聽之訊息字串; 有人接聽時回傳空字串
 */
function noListenerOf(ev, name) {
    if (ev.listenerCount(name) === 0) {
        return `no listener for event[${name}]`
    }
    return ''
}


/**
 * 派發一次應用端呼叫, 並保證該次呼叫必定終結
 *
 * why: 本套件之路由層刻意關閉 timeout.server 與 timeout.socket(大檔傳輸本就超過任何固定值),
 * 宿主之兜底因此不存在。無人接聽時該 pm 永無人 settle, 請求即**永久懸置**且 0 則 error 事件
 * (實測 tmp/probe_r9_hang.mjs: /main、/dw、/ulctr 三入口皆 6000ms 未回應)。
 * 而該事實其實早就在套件手上 —— eventemitter3 之 emit 對無監聽器回 false, 只是被丟棄。
 *
 * why 於派發前以 listenerCount 判定, 而非取 evEmit 之回傳值:
 * wsemi 之 evEmit 對「無監聽器」與「監聽器同步拋錯」**皆回 false**(其 evEmit.mjs:107 之 catch 分支),
 * 兩者不可分辨(實測 tmp/probe_r9_emitret.mjs)。而拋錯那格已由 evEmit 之 funSettle 拒絕過 pm、
 * 且已發過一則 error 事件 —— 以回傳值判定會對該格**再發一則**, 即同一次失敗兩則(違反規則帳本 R5)。
 * 派發前判定則兩者分明, 且不受「監聽器於執行中移除自己」影響(判定早於執行)。
 *
 * 本函數只處理「**現在沒有人接聽**」這一種狀態。應用端接了卻不回話(忘記 settle pm、
 * resolve 一個永不 settle 之 promise)一律**不在本函數職責內** ——
 * 那是對無限未來之斷言, 任何有限時點皆與「還沒好」不可分辨, 屬呼叫端責任。判準與否決過的修法見帳本 R12 之分界線。
 * verifyConn 回 pending promise 者不同: 驗證為安全檢查而須有時限, 由 checkConn 以 opt.checkTimeoutMs 處置。
 *
 * @param {Object} ev 輸入事件物件, 為 wsemi 之 evem 所建立之 eventemitter3 實例
 * @param {Function} evEmit 輸入本套件之派發函數, 簽章為 (name, ...args)
 * @param {String} name 輸入事件名稱字串
 * @param {Array} args 輸入事件參數陣列(不含 pm)
 * @param {Object} pm 輸入本次呼叫之回覆通道, 會作為事件之最後一個參數交給監聽器
 * @param {Function} funError 輸入無人接聽時之回報函數, 參數為原因字串
 * @returns {Boolean} 回傳是否已派發; false 代表無人接聽且 pm 已被拒絕
 */
function callApp(ev, evEmit, name, args, pm, funError) {

    //check, 無人接聽即終結: 一次失敗恰一則事件(帳本 R5), 且不得懸置; 判定見 noListenerOf
    let msg = noListenerOf(ev, name)
    if (isestr(msg)) {

        //settle 須排在回報之前(帳本 R10 之結構層): pm.reject 為此處唯一「非做不可」之事,
        //funError 會走到應用端之 error 監聽器, 其若拋錯而排在前面, 該次請求就永遠不會被 settle ——
        //那正是本模組存在所要防止的懸置。順序即保證, 不可對調
        pm.reject(msg)
        funError(msg)

        return false
    }

    //emit, pm 為事件之最後一個參數(本套件之契約)
    evEmit(name, ...args, pm)

    return true
}

//=== 本檔專用之內部函式結束 =====================================================================


//回傳前端stream時(POST或GET皆可), 前端會須等stream傳完才能判斷是否為大檔或錯誤訊息, 此會導致若回傳超大檔, 會需要對超大檔進行解析會有記憶體上限問題, 故需要通過header提供基本成功或失敗訊息, 讓前端能進行解析判斷
//回傳前端(nodejs)時, 針對超大檔, 只能用POST並用stream回傳
//回傳前端(browser)時, 針對超大檔, 可用POST並用stream回傳但還要處理進度條, 若要交由瀏覽器下載器處理, 只能用GET並用stream回傳, 且前端只能用window.location.href或a.href+a.click()下載


/**
 * 建立Hapi伺服器
 *
 * 身分驗證責任(跨套件原則, 見自有套件庫主控之 dspec「使用者身分驗證原則」): 本套件不驗證token, 只於每次請求呼叫使用方注入之verifyConn(未給即全部放行);
 * 使用方須自行完整驗證連線之token(token有效、本系統使用者存在且啟用、部署方授權), 上層(w-serv-webdata等)之執行身分另由使用方之getUserIdByToken驗證.
 *
 * @class
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {Integer} [opt.port=8080] 輸入Hapi伺服器所在port正整數，預設8080，須為1至65535。埠被占用等啟動失敗時不拋出，以error事件通知。本套件各整數選項(port、sizeSlice、sizeMsg、maxNodes、delayForSlice、checkTimeoutMs)須為安全整數(Number.isSafeInteger)，亦接受十進位之數字字串，Infinity與超出安全範圍者(如Number.MAX_SAFE_INTEGER+1)、十六進位等前綴寫法(如'0x10')一律視為無效取預設；另各依其用途有值域上限(port為65535、delayForSlice與checkTimeoutMs為計時器上限2147483647)，超過者亦取預設。上列選項與apiName、tokenType給了而無效時靜默取預設，要於主控台得知請給debug:true。給予serverHapi時不作用
 * @param {Boolean} [opt.useInert=true] 輸入是否提供瀏覽pathStaticFiles資料夾內檔案之布林值，預設true。靜態檔案不經verifyConn，即對所有連線者公開。未給(undefined或null)時取預設；有給但非布林值(如字串'false'、數值0)時不提供靜態檔案並發一則error事件，不會退回提供。上傳暫存資料夾(見pathUploadTemp)不在提供之列。給予serverHapi時不作用
 * @param {String} [opt.pathStaticFiles='dist'] 輸入當useInert=true時提供瀏覽資料夾字串，預設'dist'。未給(undefined或null)時取預設；有給但非有效字串時不提供靜態檔案並發一則error事件，不會改為公開預設資料夾。可包含或等於pathUploadTemp所指之資料夾，該資料夾與其內之項目一律不提供，回應404而與檔案不存在者相同。給予serverHapi時不作用
 * @param {String} [opt.pathUploadTemp='./uploadTemp'] 輸入暫時存放切片上傳檔案資料夾字串，預設'./uploadTemp'。未給(undefined或null)時取預設；有給但無效(非字串、空字串、只含空白、含NUL字元)時不建立亦不寫入任何資料夾並發一則error事件，上傳相關請求一律以錯誤訊息'upload is unavailable'拒絕且前端不重試，不會改寫到預設資料夾，其他功能不受影響。可為指向既有資料夾之目錄連結。**一個暫存資料夾只供一個行程之一個伺服器使用**：多行程(如叢集)或同一行程有多個伺服器者，須各給不同之資料夾。此資料夾為本套件之內部資料，自建伺服器之靜態檔案路由不提供其內容(見pathStaticFiles)；要讓使用者取得上傳之檔案，由應用端於upload事件取用後以download事件提供。資料夾內之切片名為<packageId>_<序號>(packageId即fileHash)，接收中之切片先寫入該次請求專用之暫存檔slc-<packageId>_<序號>-<隨機識別>.tmp，收妥後才改名為切片，故同時上傳同一檔者於上述前提下互不影響；另有合併檔(<fileHash>，合併中為<fileHash>.merging)與狀態標記檔(<fileHash>.done為合併完成、<fileHash>.error為合併失敗、<fileHash>.q<隊列>.ro為該次上傳已由upload事件處理完成之結果)，為合併佇列之狀態載體，前端重送查詢時據以回傳相同結果而不重複觸發upload事件；上傳可能仍在進行時不得刪除，應用端可依修改時間清理確定已結束者。合併檔或狀態標記檔暫時讀不到(權限、占用、開檔數過多等)時，該次合併請求或查詢回錯誤(前端依重試原則重送)並發一則error事件(訊息以can not read the state of the upload files結尾，系統錯誤碼見診斷輸出之errCode)，不刪除合併檔、切片與已儲存之結果，不重新合併，亦不再次觸發upload事件，恢復可讀後之重送即得正確結果；惟合併完成後核對或改名途中讀不到者，切片已於合併時逐片刪除，伺服器於約3秒內重試，仍讀不到即該次合併失敗，前端須重新上傳整檔；合併完成後<fileHash>.done寫不進去者亦同樣重試(每次重試前重新核對合併檔，期間內容被改動者即該次合併失敗)，仍寫不進去時合併檔保留而不算失敗(診斷輸出can not write .done file)，由前端其後之查詢核對合併檔並補寫，不須重傳。本套件不自動清除此資料夾內之任何檔案：被放棄之上傳(含前端中止)留下之切片、合併檔與狀態標記檔皆留存(再次上傳同一內容時據以續傳或去重)，伺服器行程於接收中結束者另留下slc-…tmp暫存檔(不再被使用，可依修改時間清理)，故宜由應用端定期清理
 * @param {String} [opt.apiName='api'] 輸入API名稱字串，預設'api'
 * @param {String} [opt.tokenType='Bearer'] 輸入token類型字串，預設'Bearer'
 * @param {Integer} [opt.sizeSlice=1024*1024] 輸入切片上傳檔案之切片檔案大小整數，單位為Byte，預設為1024*1024。須與前端之sizeSlice一致，伺服器以此為單一切片請求(/slc)之本體上限並據以判定切片是否完整，check-total-hash會回傳此值供前端比對，不一致時前端upload會以sizeSlice mismatch訊息終止
 * @param {Integer} [opt.sizeMsg=100*1024*1024] 輸入單次請求本體大小上限整數，單位為Byte，預設為100*1024*1024。適用於除切片上傳(/slc)外之各API，此類請求須將整個本體讀入記憶體，故一律於verifyConn通過後才讀取。/main以本值為上限；/ulctr、/dwgfn、/dw之本體只為少量JSON，另有固定上限而取其與本值之小者：/ulctr為16MB(最大者為切片雜湊清單，每片約36位元組，16MB約可容46萬片，以預設sizeSlice計約為450GB之檔案，更大之檔案須前後端一併加大sizeSlice)，/dwgfn與/dw為64KB。超過上限會回應413且不觸發execute/upload/download事件；一律於verifyConn通過後才判定(故verifyConn與handler事件已觸發)，並收下剩餘本體而丟棄(不存、不解析)，收完或滿60秒才回應，使前端能收到413而不是連線中斷。未通過verifyConn者不論本體大小與Content-Type皆立即回應permission denied而不收本體，此時本體仍在傳送之前端可能只得到連線中斷；唯Content-Length大於Number.MAX_SAFE_INTEGER者於verifyConn之前即回應413並關閉連線(大於2^64-1者由Node於剖析標頭時即回應400)，同樣不收本體。/main與/slc之本體為本套件之二進位內容，不檢查Content-Type；/ulctr、/dwgfn、/dw之本體須為未壓縮之JSON物件：Content-Encoding有給而非identity、Content-Type有給而非application/json(含application/*+json)、非JSON、頂層非物件或含__proto__鍵者，皆回應invalid request packet並發一則error事件。切片上傳之單次請求上限為sizeSlice，大檔案總大小不受此限制，請改用upload
 * @param {Integer} [opt.maxNodes=5000000] 輸入/main請求封包之元素數上限正整數，預設5000000。元素數為封包主區塊(去除二進位段之JSON文字)中字串以外之「{」「[」「,」之個數，字串內容與二進位段(Uint8Array、Uint16Array、ArrayBuffer)不計。超過者於解析之前即拒絕：回應too many elements in payload(前端不重試)、發一則error事件、不觸發execute事件。sizeMsg只限位元組數，而大量極小元素之封包解析後所需之記憶體遠大於本體：5000000個元素之較差形狀(巢狀之單鍵物件)依實測推估約需2GB記憶體(由較少元素之實測按比例推估，未以5000000個實跑)，解析期間行程不處理其他請求，記憶體較小之主機請調低。一般紀錄資料每元素約5至19位元組，須傳送大量數值者請調高本選項，或改以二進位段傳送：可原樣傳送且不計入元素數者為Uint8Array、Uint16Array與ArrayBuffer；其他型別陣列(如Float64Array)與Buffer於對端成為以索引為鍵之一般物件且逐一計入元素數，BigInt64Array與BigUint64Array則不能序列化。其他型別陣列可取其位元組傳送，例如new Uint8Array(f64.buffer, f64.byteOffset, f64.byteLength)，由對端還原
 * @param {Integer} [opt.maxSizeUpload=null] 輸入單一上傳檔案之大小上限正整數，單位為Byte，預設null為不限制。超過者於寫入任何檔案之前即拒絕：回應file is too large(前端不重試)，不發error事件、不觸發upload事件。切片請求與合併請求以切片總數判定(上限為maxSizeUpload除以sizeSlice之無條件進位)，故實際可落地之大小至多超出本值不足一個切片。只限單一檔案：檔案總量、同時上傳數與暫存資料夾之清理仍由應用端負責。有給但無效(非正之安全整數；可用十進位之數字字串，十六進位等前綴寫法視為無效)時不會退回不限制：發一則error事件，上傳相關請求一律以錯誤訊息'upload is unavailable'拒絕且前端不重試，其他功能不受影響
 * @param {Function} [opt.verifyConn=()=>{return true}] 輸入呼叫API時檢測函數，可為sync或async函數，回傳(或resolve)嚴格等於true才放行，回傳其他值、拋錯、reject或逾checkTimeoutMs仍未落定一律視為不通過而回應permission denied，預設()=>{return true}。回傳布林值者直接採用；其餘皆以Promise等候其結果(含Promise之子類別、帶自訂Symbol.toStringTag之Promise與具then方法之物件)，不具then方法者(如1、'true'、物件、undefined)不通過。未給(undefined或null，含鍵名拼錯)時全部放行，並於建構時輸出一則提示(no verification is set...，見logDetail與funLog)；刻意公開者請明給()=>true即不提示。有給但非函數(如false、字串、物件)時本套件之API一律拒絕(permission denied)並發一則error事件，不會退回全部放行；async generator函數(async function*，呼叫只回傳AsyncGenerator物件而永遠得不到true)與讀取即拋錯之值(如已撤銷之Proxy、讀Symbol.toStringTag即拋之函數)亦屬非函數，同此處置且不會被呼叫。呼叫時各API之請求本體皆尚未讀取(參數req為hapi之請求物件，POST者其req.payload為未讀取之串流)，通過後本套件才讀取，故請以authorization、query、headers判定，不可讀取或消耗req.payload。作用於本套件之API，不作用於靜態檔案(見useInert)
 * @param {Integer} [opt.checkTimeoutMs=10000] 輸入等候verifyConn所回Promise之時限正整數，單位ms，預設10000，須為1至2147483647。逾時視為不通過：回應permission denied並發一則error事件(verifyConn error for apiType[...]: timeout[...ms])，其後才得到之結果(含true)不採用。只對回傳Promise(含具then方法之物件)者有效；同步函數執行中無法中斷，不受此限，須自行避免長時間執行。已開始之等候不隨連線中斷或stop而取消：verifyConn之Promise一直未落定時，行程於stop完成後最長延後本時限才會自行結束，故不宜設得過大
 * @param {Array} [opt.corsOrigins=['*']] 輸入允許跨域網域陣列，若給予['*']代表允許全部('*'須單獨出現)，預設['*']。給予單一字串時視為只含該網域之陣列；給予false或[](含只有空字串者)代表停用跨域：不回應CORS標頭，瀏覽器無法跨來源讀取回應(伺服器端之存取控制仍由verifyConn決定)；陣列中之空字串會被忽略。給予其他值、或hapi不接受之陣列(如含非字串元素、'*'與其他網域並存)時同樣停用跨域並發一則error事件，不會退回允許全部，建構時亦不拋出。給予serverHapi時不作用(跨域由外部伺服器決定)，若仍有給予則發一則error事件告知。回應一律以Access-Control-Expose-Headers曝露Return-Type、Return-Msg、Return-Retryable、Content-Disposition四個標頭，使前端(browser)與API不同源時download仍可讀取成敗與檔名
 * @param {Integer} [opt.delayForSlice=100] 輸入切片上傳檔案API用延遲響應時間，單位ms，預設100
 * @param {Boolean} [opt.debug=false] 輸入是否對「給了而無效因此改用預設」之選項輸出提示，須為true才生效，預設false。適用於port、apiName、tokenType、sizeSlice、sizeMsg、maxNodes、delayForSlice、checkTimeoutMs，另對未宣告之鍵名(如誤拼之verifyconn)提示。提示只含鍵名、應為之種類與所用之預設，不含傳入之值；有給funLog者交給它，否則以console.warn輸出；同一鍵每個行程只提示一次。只影響輸出，不影響各選項之採用值
 * @param {Boolean} [opt.logDetail=false] 輸入診斷輸出是否於console改輸出遮罩後之細節，須為true才生效，預設false。本套件於console之診斷輸出(應用端監聽器或verifyConn拋錯、未設定verifyConn之提示、本體接收中斷、切片寫入失敗、上傳控制請求之內部失敗、合併失敗、合併完成標記寫入失敗、啟動/路由註冊/停止失敗、無效選項等)預設一律只輸出固定詞彙與安全摘要(錯誤類別與代碼、第幾片/共幾片、型別與鍵名形狀)，不輸出錯誤訊息原文、堆疊、請求內容(如queueId、packageId)與伺服器路徑；細節仍以error事件通知應用端(不受本選項影響)。true時改輸出經wsemi遮罩(憑證鍵名之值與token=值等憑證樣式)後之細節，其餘內容原樣，故不宜長期開啟
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，預設null。給函數時本套件之診斷輸出(同logDetail所列，含啟動訊息'Server running at: ...'與debug之提示)只交給它而不寫console(傳入()=>{}即關閉console輸出；logDetail不作用)；label為固定詞彙之字串，safe為安全摘要純物件(可能為undefined)，detail為遮罩後之細節(該則診斷無細節時不傳)。其拋錯與回傳值(含rejection)皆忽略，不影響請求與結果
 * @param {Object} [opt.serverHapi=null] 輸入外部提供之Hapi伺服器物件，預設null。給予時本套件只於其上註冊通訊路由與一個onRequest擴充(只對請求目標不含路徑者回應400，其餘放行)，不啟動伺服器、不註冊@hapi/inert，故port、useInert、pathStaticFiles、corsOrigins不作用，跨域與靜態檔案由外部提供者自行設定；外部提供者須自行於其routes.cors設定additionalExposedHeaders含Return-Type、Return-Msg、Return-Retryable、Content-Disposition，否則前端(browser)與API不同源時download會失效。外部伺服器之routes.payload設定不影響本套件之各API；以routes.ext設定或以server.ext註冊之onPreAuth照常執行，惟以server.rules之處理函數回傳ext.onPreAuth者不作用於本套件之五條POST路由，須改以前兩者為之；未命中任何路由之請求由外部伺服器自行處置(自建伺服器則於收取本體之前即回應404，帶本體之OPTIONS亦同)；本體超過上限之413為一般回應而非hapi之Boom，於onPreResponse以isBoom統一改寫錯誤者不會收到，須改看狀態碼。路由註冊失敗(如與既有路由衝突)時以error事件通知，已註冊之部分路由不會回復。外部伺服器自行提供之靜態檔案，須由外部提供者避免涵蓋pathUploadTemp。此模式下伺服器之生命週期由外部提供者擁有，請勿呼叫回傳物件之stop：其會停止整台外部伺服器(含其上之其他路由)，並觸發外部伺服器之onPreStop、onPostStop擴充與stop事件(即使外部伺服器尚未啟動)；外部伺服器啟動期間呼叫則被hapi拒絕而以error事件通知
 * @returns {Object} 回傳事件物件，可監聽事件execute、upload、download、handler、error。upload事件之input為{from,filename,filenameSafe,path,token}：from為'merge-slices-get'(切片合併完成)或'check-total-hash'(整檔已存在之去重)，path為合併檔之伺服器絕對路徑；**filename為用戶端所給之原值、未經淨化、不可信**(可含路徑分隔符、`..`、各平台非法字元、保留裝置名，亦可為非字串)，供顯示或保留目錄結構(如瀏覽器webkitdirectory之相對路徑)；**filenameSafe**為其淨化值(只取最末路徑段、去除非法字元與保留裝置名，無可用檔名時為空字串)，應用端以filename組落地路徑前須自行驗證，或直接改用filenameSafe；token為發出該請求者之token(取自authorization標頭，來源同download事件，未帶或授權方案不符者為空字串)。**以檔案雜湊與大小即可對應到既有合併檔，應用端須以token反查身分決定是否受理**：收到upload事件不代表該請求者傳送過檔案內容。拒絕受理者宜以pm.resolve回覆表示拒絕之結果：pm.reject依重試原則視為暫時失敗，由前端重試，合併完成後並持續輪詢直到應用端接受。token為憑證，故設為不可列舉：以input.token取得，將整個input展開、JSON化、印出或回覆時皆不含它；取出後不宜寫入紀錄，亦不可隨pm之回覆交出(回覆會存入pathUploadTemp之狀態標記檔並回給前端)。**監聽器須為同步函數，不可為async函數、亦不可回傳promise**：事件派發依EventEmitter規範丟棄監聽器之回傳值，其rejection無人觀察，於nodejs即unhandledRejection而使整個行程崩潰；非同步結果一律以事件所帶之pm回覆(pm即本套件提供之回覆通道，監聽器不需要第二條)，寫法為`wo.on('upload', (input, pm) => { doWork().then(pm.resolve, pm.reject) })`。監聽器之同步拋錯則由套件攔截：以error事件通知，該請求以錯誤回應，不會使伺服器行程崩潰。execute與upload事件之回傳值須能序列化(不可含BigInt或循環參照，此類值會使整包無法編碼)，不能者回錯誤封包並發error事件；回傳值為undefined，或其toJSON回傳undefined、函數、Symbol者，前端得null；download事件須resolve物件{streamRead,filename,fileSize,fileType}：streamRead為非objectMode之可讀串流(Buffer、Uint8Array、字串、數值、布林、可JSON化物件亦可，後數者由套件以JSON.stringify具體化後交出，故route之json政策replacer/space/suffix不套用於下載本體，需自訂序列化者請自行序列化後以字串或Buffer交出)，fileSize須為安全非負整數且等於實際位元組數(伺服器據以寫Content-Length，串流實送不符時以錯誤中止回應並發error事件使前端失敗，不會把不完整檔案當成功；Buffer等可事前具體化者不符則直接回錯誤封包)，fileType須為合法標頭值；欄位缺漏或值非法一律回錯誤封包並發error事件，不會懸置或回500。fileSize為0之空檔以HTTP 200與Content-Length:0回應(不採hapi預設之204，否則瀏覽器下載管理器會將下載標記為取消)。下載回應帶Content-Encoding:identity而不壓縮，使Content-Length得以保留供前端計算下載進度。瀏覽器下載管理器路徑(downloadByManager=true)對同一fileId會觸發兩次download事件(第一次僅取檔名並銷毀串流)，每次皆須交出新串流。交出之串流開啟或關閉失敗時，服務照常。每次download事件只採用第一次之pm.resolve或pm.reject，其後以pm.resolve交出之串流不採用並由套件關閉(與採用者為同一串流者除外)。以HEAD請求下載網址者，狀態碼與標頭同GET，不含來源自帶者(如以HTTP回應作為streamRead)。回傳之物件另帶ready屬性：Promise，供等待伺服器就緒而不必以固定毫秒等待。自建伺服器時，於已開始監聽(hapi之start完成)且建構期事件(以error事件通知之埠被占用、暫存資料夾無法建立、選項無效等)皆已派發之後resolve為true；啟動失敗時(失敗已以error事件通知)resolve為false。給予serverHapi時，於路由註冊完成且建構期事件皆已派發之後resolve(路由註冊失敗者為false)，伺服器之啟動仍由外部提供者擁有，不在其等待範圍。ready恆resolve、不reject，亦不影響stop；建構期事件於建構後以1ms計時器派發，故應用端須於建構後同步註冊error監聽器才收得到，而等ready之後再斷言建構期事件之數量不會有競態。回傳之物件另帶stop方法：其回傳promise供等待伺服器真正停止(`await wo.stop()`)，該promise恆resolve，停止失敗以error事件通知而不外拋(外部serverHapi模式見該參數之說明)。stop開始後，等候delayForSlice之切片回應立即送出，不再啟動新的檔案合併(該次請求以錯誤回應，切片保留，伺服器重新啟動後可續傳)，並等候在途之請求與進行中之合併結束，合計以約5秒為上限；逾時而合併仍未結束者發一則error事件後即resolve，不強制終止該合併。**應用端未註冊某事件之監聽器時，該事件之請求會立即以錯誤封包回應並發一則error事件**(不會等待一個不存在的回覆)；upload之上傳管線亦同：未註冊upload監聽器時，切片上傳與check-total-hash、check-slices-hash、merge-slices-push於寫入任何暫存檔之前即以錯誤封包回應，前端upload於第一個請求(check-total-hash)即收到錯誤並依retryUpload重試後失敗，不會先傳完整檔(上傳途中才移除監聽器者，已傳之切片留於暫存資料夾，可續傳)；merge-slices-get對已承接之工作(已儲存結果之重送、同一隊列在途之消費)不受影響。而註冊了監聽器卻未呼叫pm者屬呼叫端自身之疏漏，套件不代為偵測。錯誤回應一律為HTTP 200並以Return-Type:error標頭與錯誤封包表達，唯瀏覽器下載管理器所用之GET下載路由(dwgf)以非2xx狀態碼表達(權限403、參數400、應用端無法提供檔案404、應用端交出之內容不合契約500)，使瀏覽器顯示下載失敗而不把錯誤內容存成檔案。回前端之錯誤訊息不含伺服器路徑與底層細節，細節一律以error事件通知
 * @example
 *
 * import fs from 'fs'
 * import _ from 'lodash-es'
 * import w from 'wsemi'
 * import WConverhpServer from './src/WConverhpServer.mjs'
 *
 * let ms = []
 *
 * let opt = {
 *     port: 8080,
 *     apiName: 'api',
 *     pathStaticFiles: '.', //要存取專案資料夾下web.html, 故不能給dist
 *     sizeMsg: 100 * 1024 * 1024, //單次請求本體上限, 預設100mb, 適用於除切片(/slc)外之各API(上傳控制與下載請求另有較小之固定上限); 切片單次上限為sizeSlice, 大檔案總大小不受限, 請改用upload
 *     verifyConn: async ({ apiType, authorization, query, headers, req }) => {
 *         console.log('verifyConn', `apiType[${apiType}]`, `authorization[${authorization}]`)
 *         let token = w.strdelleft(authorization, 7) //刪除Bearer
 *         if (!w.isestr(token)) {
 *             return false
 *         }
 *         // await w.delay(3000)
 *         return true
 *     },
 * }
 *
 * //new
 * let wo = new WConverhpServer(opt)
 *
 * wo.on('execute', (func, input, pm) => {
 *     // console.log(`Server[port:${opt.port}]: execute`, func, input)
 *     console.log(`Server[port:${opt.port}]: execute`, func)
 *
 *     try {
 *
 *         if (func === 'add') {
 *
 *             if (_.get(input, 'p.d.u8a', null)) {
 *                 console.log('input.p.d.u8a', input.p.d.u8a)
 *                 ms.push({ 'input.p.d.u8a': input.p.d.u8a })
 *             }
 *
 *             let r = {
 *                 _add: input.p.a + input.p.b,
 *                 _data: [11, 22.22, 'abc', { x: '21', y: 65.43, z: 'test中文' }],
 *                 _bin: {
 *                     name: 'zdata.b2',
 *                     u8a: new Uint8Array([52, 66, 97, 115]),
 *                 },
 *             }
 *
 *             pm.resolve(r)
 *
 *         }
 *         else {
 *             console.log('invalid func')
 *             pm.reject('invalid func')
 *         }
 *
 *     }
 *     catch (err) {
 *         console.log('execute error', err)
 *         pm.reject('execute error')
 *     }
 *
 * })
 * wo.on('upload', (input, pm) => {
 *     console.log(`Server[port:${opt.port}]: upload`, input.from, input.filename)
 *
 *     try {
 *         //input.token為上傳者之token, 供反查身分以決定是否受理; 為憑證故不回覆亦不印出
 *         let output = { from: input.from, filename: input.filename, filenameSafe: input.filenameSafe, path: input.path }
 *         ms.push({ 'receive and return': output })
 *         pm.resolve(output)
 *     }
 *     catch (err) {
 *         console.log('upload error', err)
 *         pm.reject('upload error')
 *     }
 *
 * })
 * wo.on('download', (input, pm) => {
 *     console.log(`Server[port:${opt.port}]: download`, input)
 *
 *     let streamRead = null
 *     try {
 *         ms.push({ 'download': input })
 *
 *         //fp
 *         let fp = `./test/1mb.7z`
 *
 *         //check, 檔案存在才往下
 *
 *         //fileSize
 *         let stats = fs.statSync(fp)
 *         let fileSize = stats.size
 *
 *         //streamRead
 *         streamRead = fs.createReadStream(fp)
 *
 *         //filename
 *         let filename = `1mb中文.7z` //測試支援中文
 *
 *         //fileType
 *         let fileType = 'application/x-7z-compressed'
 *
 *         //output
 *         let output = {
 *             streamRead,
 *             filename,
 *             fileSize,
 *             fileType,
 *         }
 *
 *         pm.resolve(output)
 *     }
 *     catch (err) {
 *         console.log('download error', err)
 *         // try {
 *         //     streamRead.destroy() //若fs.createReadStream早於fs.statSync執行, 但fs.statSync發生錯誤時, stream得要destroy
 *         // }
 *         // catch (err) {}
 *         pm.reject('download error')
 *     }
 *
 * })
 * wo.on('error', (err) => {
 *     console.log(`Server[port:${opt.port}]: error`, err)
 * })
 * wo.on('handler', (data) => {
 *     // console.log(`Server[port:${opt.port}]: handler`, data)
 * })
 *
 * setTimeout(() => {
 *     console.log('ms', ms)
 *     // console.log('ms', JSON.stringify(ms))
 *     wo.stop()
 * }, 3000)
 *
 */
function WConverhpServer(opt = {}) {

    //bServerHapi, 是否使用外部提供之Hapi伺服器(其下 port、useInert、pathStaticFiles、corsOrigins 不作用)
    let serverHapi = get(opt, 'serverHapi')
    let bServerHapi = !!serverHapi

    //errsOpt, 曝露與存取控制選項(帳本 R26)有給而無效之告知訊息, 於 evEmitDelay 定義後逐則以建構期事件發出(一個選項一則, 帳本 R5)
    //why 收集而非各自派發: 選項解析早於事件物件建立, 與 errCreateTemp 同理須延後; 派發點只有一處且位於建構期(帳本 R11 之位置鎖照樣成立)
    //「有給」= 非 undefined、非 null(本套件慣例以 null 表示未給, 如 serverHapi 之預設; w-serv-webdata 之選填選項亦同)
    let errsOpt = []

    //useInert, 曝露選項(帳本 R26): 決定是否把 pathStaticFiles 資料夾對外公開, 而靜態檔不經 verifyConn;
    //未給依預設 true; 有給但非布林者(如環境變數之字串 'false'、數值 0)不提供靜態檔並告知 ——
    //原本一律退回 true, 使用端以為關了、實際整個資料夾照常公開且 0 則事件(實測第十二輪 A 卷 ②-1: JSDoc 範例之 pathStaticFiles 為 '.', 即公開整個專案資料夾)
    //外部 serverHapi 模式下本不提供靜態檔(比意圖更嚴而非更寬), 不告知
    let useInert = get(opt, 'useInert')
    if (useInert === undefined || useInert === null) {
        useInert = true
    }
    else if (!isbol(useInert)) {
        if (!bServerHapi) {
            errsOpt.push('invalid useInert: must be a boolean, static files are not served')
        }
        useInert = false
    }

    //pathStaticFiles, 曝露選項(帳本 R26): 未給依預設 'dist'; 有給但非有效字串者不提供靜態檔並告知 —— 無從得知使用端要公開哪個資料夾, 改公開預設之 dist 即擅自曝露
    //僅於本會提供靜態檔時告知(useInert 為 false 或外部 serverHapi 模式下本不提供)
    let pathStaticFiles = get(opt, 'pathStaticFiles')
    if (pathStaticFiles === undefined || pathStaticFiles === null) {
        pathStaticFiles = 'dist'
    }
    else if (!isestr(pathStaticFiles)) {
        if (useInert && !bServerHapi) {
            errsOpt.push('invalid pathStaticFiles: must be a non-empty string, static files are not served')
        }
        useInert = false
        pathStaticFiles = 'dist'
    }

    //pathUploadTemp, 寫入目標之選項(帳本 R26): 未給依預設 './uploadTemp'; 有給而無效者不建立亦不寫入任何資料夾並告知, 上傳相關路由(/slc、/ulctr)一律拒絕(見 refuseUpload) ——
    //原本一律退回預設夾, 使用端指定之位置打錯型別(如 123、陣列、空白字串)時, 他人上傳之檔案靜默寫到工作目錄下, 而使用端以為在自己指定之處
    let pathUploadTemp = get(opt, 'pathUploadTemp')
    let bUploadTemp = true
    if (pathUploadTemp === undefined || pathUploadTemp === null) {
        pathUploadTemp = './uploadTemp'
    }
    else {
        let errPath = chkPath(pathUploadTemp, 'pathUploadTemp', { nonBlank: true })
        if (errPath !== '') {
            errsOpt.push(`${errPath}, all upload requests will be rejected`)
            bUploadTemp = false
        }
    }

    //maxSizeUpload, 單一檔案大小上限(帳本 R26): 未給為不限; 有給而無效者上傳相關路由一律拒絕並告知(同 pathUploadTemp) ——
    //本選項之預設為不限, 比照 sizeMsg 改用預設即靜默失去保護, 使用端以為設了上限而實際沒有
    let maxSizeUpload = get(opt, 'maxSizeUpload')
    let bMaxSizeUpload = true
    if (maxSizeUpload === undefined || maxSizeUpload === null) {
        maxSizeUpload = Infinity
    }
    else if (iseint(maxSizeUpload, { min: 1 })) { //與其餘整數選項(rd.int)同一判定: 十進位之數字字串亦收, 十六、八、二進位字串與過大者視為無效(帳本 R4)
        maxSizeUpload = cint(maxSizeUpload) //須為數值才可比較
    }
    else {
        errsOpt.push('invalid maxSizeUpload: must be a positive integer, all upload requests will be rejected')
        bMaxSizeUpload = false
        maxSizeUpload = Infinity //其後仍參與切片總數之換算(chunkTotalMax), 無法轉為數值者(BigInt、已撤銷之 Proxy 等)留著會使建構子拋錯; 上傳已由 refuseUpload 全數拒絕
    }

    //errCreateTemp, 暫存資料夾建立失敗之原因; 於 evEmitDelay 定義後以建構期事件通知
    //why: wsemi 之 fsCreateFolder 以回傳 { error } 表達失敗而不拋, 原本丟棄回傳值 —— 建構期 0 則事件, 之後每一次上傳才各自失敗
    //(該路徑為既有檔案、無權限等; 實測第十輪 D7)。與埠被占同為啟動失敗, 依 JSDoc 以 error 事件通知而不拋出
    //followLink: 該路徑為指向既有資料夾之目錄連結者為可用(使用端常以連結把暫存夾放到另一磁碟); 目標不存在之連結仍為建立失敗, 不於目標處建立資料夾
    let errCreateTemp = ''
    if (bUploadTemp && !fsIsFolder(pathUploadTemp)) {
        let rc = fsCreateFolder(pathUploadTemp, { followLink: true })
        if (haskey(rc, 'error')) {
            errCreateTemp = getErrorMessage(rc.error)
        }
    }

    //verifyConn, 存取控制選項(帳本 R26): 未給依預設全部放行; 有給但非函數者本套件之 API 一律拒絕並告知(errsOpt; 靜態檔不經 verifyConn, 不受影響)
    //why 不沿用其他選項之「無效取預設」: 本選項之預設是最寬鬆之值, 給錯(false、字串、物件)即退回全放行 —— 使用端以為設了關卡, 實際完全沒擋且 0 則事件;
    //而同一道關卡之回傳值本就只認 === true(見 checkConn), 型別判定卻放寬, 兩層規則相反。建構期失敗不拋出(帳本 R11), 故以「拒絕 + 事件」表達
    //可用性判定(帳本 R36, 判定永不拋錯): async generator 函數永遠回不了 true, 不可讀之值呼叫即拋或讀不出型別, 皆屬無效
    //bNoVerifyConn, 未給(含鍵名拼錯)者放行一切連線, 須明顯提示; 診斷出口尚未建立, 先記下而於 diag 建立後發出
    let verifyConn = get(opt, 'verifyConn')
    let bNoVerifyConn = verifyConn === undefined || verifyConn === null
    if (bNoVerifyConn) {
        verifyConn = () => {
            return true
        }
    }
    else {
        if (!isCallbackFun(verifyConn)) {
            errsOpt.push('invalid verifyConn: must be a function (sync or async), all API requests will be denied')
            verifyConn = () => {
                return false
            }
        }
    }

    //corsOrigins, 存取控制選項(帳本 R26): 決定瀏覽器能否跨來源讀取本套件之回應
    //  未給 → 預設 ['*']
    //  false、''、[](含只有空字串者)→ 停用 CORS 且不告知: 明示不允許跨來源讀取之合法寫法(第十二輪 B 卷 ③-D4; 否則使用端沒有不帶錯誤事件之寫法可表達)
    //  非空字串 s → 視為單一來源 [s]: 原以 isearr 判定而退回 ['*'], 字串這個最常見之誤用反而放行一切來源
    //  陣列 → 剔除空字串元素(不可能與任何來源相符, 剔除不改變行為, 常見於以逗號分割之設定值)後交 hapi 判定, 見下方建構 server 處
    //  其他型別 → 停用 CORS 並告知
    //「停用 CORS」之語意: 交 hapi 之 routes.cors 為 false, 不回 CORS 授權標頭, 瀏覽器無法跨來源讀取回應(非簡單請求之預檢亦失敗);
    //伺服器端之存取控制仍由 verifyConn 決定(第十二輪 C 卷 ①-8)。以 corsOrigins 為 null 表示停用
    //外部 serverHapi 模式下本選項不作用(跨來源政策由外部伺服器決定): 有給即告知, 使用端所給之白名單被靜默忽略即「以為擋了、實際沒擋」(第十二輪 A 卷 ①-5)
    let msgInvalidCors = `invalid corsOrigins: must be an array of origin strings ('*' must be the only element if present), or false to disable; CORS is disabled`
    let corsOrigins = get(opt, 'corsOrigins')
    let bCorsGiven = corsOrigins !== undefined && corsOrigins !== null
    if (!bCorsGiven) {
        corsOrigins = ['*']
    }
    else if (bServerHapi) {
        errsOpt.push('corsOrigins has no effect with serverHapi: the cross-origin policy is decided by the external server')
    }
    else if (corsOrigins === false || corsOrigins === '') {
        corsOrigins = null
    }
    else if (isestr(corsOrigins)) {
        corsOrigins = [corsOrigins]
    }
    else if (isarr(corsOrigins)) {
        corsOrigins = corsOrigins.filter((v) => v !== '') //filter 亦略過稀疏陣列之空位, 不會把空位交給 hapi
        if (corsOrigins.length === 0) {
            corsOrigins = null
        }
    }
    else {
        errsOpt.push(msgInvalidCors)
        corsOrigins = null
    }

    //optsExec, 執行參數類選項(帳本 R4): 給了而無效者改用預設, debug 為 true 時另逐鍵提示; 於此各讀一次, 判定與提示交由 wsemi 之 getOptReader
    //why 先以 get 取出再組成一般物件, 而非把 opt 直接交給讀取器: 讀取器只讀一般物件之自有屬性, 設定物件為類別實例或帶繼承屬性者各鍵皆會變成未給(帳本 R26)
    //存取器拋錯者視為給了而無效(NaN 不屬任何一鍵之種類), 不使建構子拋出; 上列曝露與存取控制選項不在此列, 不得因讀取失敗變成未給
    //給 serverHapi 時 port 不作用, 視為未給而不提示
    let optsExec = {}
    for (let key of ['port', 'apiName', 'tokenType', 'sizeSlice', 'sizeMsg', 'maxNodes', 'delayForSlice', 'checkTimeoutMs', 'debug']) {
        if (key === 'port' && bServerHapi) {
            optsExec[key] = undefined //仍須列入: 否則交給讀取器者為鍵名清單之佔位常數(見 keysGiven)而被當成無效值
            continue
        }
        try {
            optsExec[key] = get(opt, key)
        }
        catch (err) {
            optsExec[key] = NaN
        }
    }

    //diag, 本套件於伺服端(Node)之診斷輸出(console)之唯一出口(帳本 R33; 規格〈診斷輸出與遮罩〉D1: wsemi 之共用實作, 不另寫等價實作)
    //預設只輸出固定詞彙(label)與安全摘要(safe: errType/errCode 為 getDiagBriefErr 之錯誤類別與白名單代碼, chunkNo/chunkTotal 為第幾片/共幾片, msgShape 為 getDiagShape 之形狀),
    //不含錯誤訊息原文、堆疊、請求內容(queueId、packageId、檔名)與伺服器路徑; 細節只在 opt.logDetail 為 true 時以遮罩後輸出, 或在 opt.funLog 為函數時交給它(此時不寫 console)。
    //細節另以 error 事件通知應用端(本來即如此, 帳本 R10、R17), 不受此出口影響。永不拋錯(D4)
    let optDiag = pickDiagOpt(opt)
    let diag = getDiag(optDiag, { safeKeys: ['chunkNo', 'chunkTotal', 'msgShape', 'fn', 'reason'] })

    //未設定驗證之提示: 不受 debug 影響, 不發 error 事件; 有給而非函數者另循 errsOpt(帳本 R26), 不在此列
    if (bNoVerifyConn) {
        diag('[w-conver-hapi] no verification is set, anyone who can connect can use this service; set opt.verifyConn to require it', { fn: 'w-conver-hapi', reason: 'noVerifyConn' }, undefined, 'warn')
    }

    //keysGiven, opt 之自有可列舉鍵名, 供讀取器提示未宣告之鍵(如誤拼之 verifyconn); 只取鍵名, 值以常數代替而不讀取; 列舉失敗者不提示
    let keysGiven = []
    try {
        keysGiven = Object.keys(opt)
    }
    catch (err) {}

    //rd, 執行參數類選項之讀取器(帳本 R4): 整數以 rd.int 檢核並轉為數值(數字字串亦收), 限安全整數並各依用途設值域
    //  port: 1 至 65535; Infinity 等交給 hapi 會於建構時拋錯
    //  delayForSlice、checkTimeoutMs: 計時器上限 2^31-1; 超過者 setTimeout 溢位而立即觸發
    //提示之出口同本套件之診斷(funLog, 未給為 console.warn), 不含傳入之值; 同一鍵每行程只提示一次
    let rd = getOptReader('w-conver-hapi WConverhpServer', Object.fromEntries([
        ...keysGiven.map((key) => [key, true]),
        ...Object.entries(optsExec),
        ['funLog', optDiag.funLog],
    ]), {
        known: ['port', 'useInert', 'pathStaticFiles', 'apiName', 'pathUploadTemp', 'tokenType', 'sizeSlice', 'sizeMsg', 'maxNodes', 'maxSizeUpload', 'verifyConn', 'checkTimeoutMs', 'corsOrigins', 'delayForSlice', 'serverHapi', 'logDetail', 'funLog', 'debug'],
    })

    //port
    let port = rd.int('port', 8080, { use: 'port' }, 'an integer from 1 to 65535')

    //apiName
    let apiName = rd('apiName', 'api', isestr, 'a non-empty string', `'api'`)

    //tokenType
    let tokenType = rd('tokenType', 'Bearer', isestr, 'a non-empty string', `'Bearer'`)

    //sizeSlice, 單一切片之本體上限
    //須轉為數值: 本值會原樣回傳給client並由其以!==比對(見client之sendDataSlice), 未轉者兩端縱使組態為同一個值, 字串與數值仍判為mismatch而使上傳整個失敗
    let sizeSlice = rd.int('sizeSlice', 1024 * 1024, { min: 1 }, 'a positive integer') //1m

    //sizeMsg, 單次請求本體上限, 適用於除切片(/slc)外之各API; 控制類路由(/ulctr、/dwgfn、/dw)另有較小之固定上限, 取兩者之小者
    //why: 此類請求須整包讀入記憶體再反序列化(/main實測記憶體約為本體5至6倍), 上限若給到遠超RAM之值(原為1tb), 單一請求即可令整個行程OOM;
    //切片(/slc)為串流直接落地不緩衝, 其單次上限為sizeSlice; 大檔本就應走切片上傳, 總大小不受此限制
    let sizeMsg = rd.int('sizeMsg', 100 * 1024 * 1024, { min: 1 }, 'a positive integer') //100m

    //sizeMsgUpload, /ulctr 之本體上限; 最大者為 check-slices-hash 之切片雜湊清單, 每片約 36 位元組, 16MB 約 46 萬片, 以預設 sizeSlice(1MB)計約 450GB 之檔案
    //sizeMsgDownload, /dw 與 /dwgfn 之本體上限; 本體只有 { fileId }
    //兩者皆不大於 sizeMsg
    let sizeMsgUpload = Math.min(sizeMsg, 16 * 1024 * 1024)
    let sizeMsgDownload = Math.min(sizeMsg, 64 * 1024)

    //maxNodes, /main 請求封包之元素數上限, 於解析之前由 u8arr2obj 判定; 只限位元組數時, 大量極小元素之封包解析後之記憶體可為本體之數十倍
    //須先於此換為有效值再交出: u8arr2obj 對無效之 maxNodes 一律回失敗而不當成不限制, 直接轉交會使每一則 /main 請求皆失敗
    let maxNodes = rd.int('maxNodes', 5000000, { min: 1 }, 'a positive integer')

    //chunkTotalMax, 單檔至多之切片總數, 由 maxSizeUpload 換算(未給者為 Infinity, 比較恆不成立); 以片計故實際可落地者至多多出不足一片
    let chunkTotalMax = Math.ceil(maxSizeUpload / sizeSlice)

    //delayForSlice
    let delayForSlice = rd.int('delayForSlice', 100, { use: 'timer' }, 'an integer from 0 to 2147483647')

    //checkTimeoutMs, 等候 verifyConn 所回 Promise 之時限(見 checkConn)
    let checkTimeoutMs = rd.int('checkTimeoutMs', 10000, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647')

    //server
    let server = null
    if (bServerHapi) {

        //use serverHapi
        server = serverHapi

    }
    else {

        //optServer, 自建伺服器之設定; origins 為 null 時停用 CORS(見上方 corsOrigins)
        let optServer = (origins) => {

            //cors, origins 為 null 時停用 CORS(交 hapi 為 false)
            let cors = false
            if (origins !== null) {
                cors = {
                    origin: origins, //Access-Control-Allow-Origin
                    credentials: false, //Access-Control-Allow-Credentials
                    //additionalExposedHeaders, 本套件回應協定除本體外另靠此四個標頭傳成敗(Return-Type/Return-Msg)、可否重試(Return-Retryable)與檔名(Content-Disposition);
                    //瀏覽器對跨來源回應只讓 JS 讀 Access-Control-Expose-Headers 列出者(hapi 預設僅 WWW-Authenticate,Server-Authorization), 未列則 client 讀到空字串,
                    //download 路徑(只讀標頭不解析本體)整條失效: 錯誤封包被當檔案、檔名解析拋錯; execute/upload 只解析本體故不受影響. 用 additional 以保留 hapi 預設兩項
                    additionalExposedHeaders: ['Return-Type', 'Return-Msg', 'Return-Retryable', 'Content-Disposition'],
                }
            }

            return {
                //host: 'localhost',
                port,
                routes: {
                    timeout: {
                        server: false, //關閉伺服器超時
                        socket: false, //關閉socket超時
                    },
                    cors,
                    // compression: { //壓縮須納入通用訊息處理(obj2u8arr與u8arr2obj), 其他傳輸或提供下載檔案等, 通常為已壓縮, 故不須指定壓縮
                    //     minBytes: {
                    //         value: 1024, //超過1KB才壓縮
                    //     },
                    //     mime: {
                    //         'application/json': true,
                    //         'text/html': true,
                    //         'application/octet-stream': true, //針對application/octet-stream壓縮的話, Content-Length得要回傳壓縮後的資料長度
                    //     },
                    // },
                },
            }
        }

        //create server
        //corsOrigins 陣列之合法性交 hapi 判定(不在本套件重寫一份 hapi 之規則, 第十二輪 A 卷 ③-4、B 卷 ①-4): 元素非字串(其 lib/cors.js 之 origin.indexOf 拋 TypeError)、
        //'*' 與其他來源並存(lib/cors.js 之 Hoek.assert)等, hapi 皆於建構時同步拋出 —— 原本建構子因此同步拋錯, 違反「建構期失敗以 error 事件通知、不拋出」。
        //拒絕者改以停用 CORS 重建並告知; 非 corsOrigins 所致者(此時已無可退之設定)維持原行為再拋
        try {
            server = Hapi.server(optServer(corsOrigins))
        }
        catch (err) {
            if (!bCorsGiven || corsOrigins === null) {
                throw err
            }
            diag('invalid corsOrigins', diag.brief(err), () => err) //hapi 之原因(含其驗證註記)只供除錯(僅隨 logDetail/funLog 之細節交出); 事件訊息維持穩定字面
            errsOpt.push(msgInvalidCors)
            corsOrigins = null
            server = Hapi.server(optServer(corsOrigins))
        }

    }

    //ev, 原生eventemitter3(wsemi 1.8.91起evem不再包裝監聽器, 其語意完全遵循EventEmitter規範)
    let ev = evem()

    //optEv, 交予wsemi之evEmit/evEmitDelay之共用設定
    //why 派發交由wsemi: 其evEmit即為「於呼叫端堆疊上直接ev.emit並以try攔截」之單一擁有者, 且把本套件所需之紀律
    //(settle排在通報之前、通報自身亦包try並留痕、脫勾後仍於新堆疊內攔截、ms夾至計時器上限)全部寫成明文契約;
    //自行手寫等於把同一條規則寫第二遍, 而規則寫兩遍正是本帳本各條重複出現之形狀
    //optDiag 併入: wsemi 之 evEmit 通報監聽器拋錯時亦讀 logDetail/funLog(同一組設定, 帳本 R33)
    let optEv = {
        tag: 'w-conver-hapi',
        ...optDiag,
    }

    //evEmit, 於呼叫端之堆疊上派發
    //funSettle, settle該次請求之pm使流程不懸置; 本套件之pm為execute/upload/download事件之最後一個參數,
    //  wsemi不猜測pm之位置(其JSDoc明載), 故由此處指定
    //funEmit, wsemi之通報形狀為{fun,name,msg,args}物件, 而本套件error事件之對外契約為**字串訊息**, 於此轉換為本套件形狀;
    //  該轉換須經funEmit而非另發一則, 否則同一次失敗會有兩則事件(違反帳本R5)
    let evEmit = (name, ...args) => {
        return evEmitBase(ev, name, args, {
            ...optEv,
            funSettle: () => {
                let pm = args[args.length - 1]
                if (ispm(pm)) {
                    pm.reject(`listener of event[${name}] error`)
                }
            },
            funEmit: funEmitOfPkg,
        })
    }

    //evEmitDelay, 以timer脫勾後派發(脫勾後仍由wsemi於新堆疊內以try攔截); **僅供建構期之失敗事件使用**
    //why: startServer()於建構期執行, 其失敗須以error事件通知, 而應用端於`new`回傳後才有機會呼叫wsv.on('error', ...)
    //實測(tmp/probe_r8_defer.mjs): 建構後同步註冊者直接派發亦收得到(該.catch本就在promise鏈上), 但隔一個await才註冊者收不到;
    //其餘32個派發站點皆於請求進來後才觸發, 脫勾對其毫無作用故一律不脫勾
    let evEmitDelay = (name, ...args) => {
        return evEmitDelayBase(ev, name, args, {
            ...optEv,
            funEmit: funEmitOfPkg,
        })
    }

    //funEmitOfPkg, 把wsemi之物件型通報轉為本套件之字串型error事件; 其餘一律原樣派發
    //取因一律經getErrorMessage: err為應用端throw之任意值, 其message可為拋錯之getter、toString可拋錯(見帳本R10)
    function funEmitOfPkg(nm, ...a) {
        if (nm === 'error' && iseobj(a[0]) && a[0].fun === 'listener') {
            let nmL = get(a[0], 'name', '')
            let errL = get(a[0], 'msg')
            diag(`listener of event[${nmL}] error`, diag.brief(errL), () => errL) //監聽器拋出值為應用端之任意值: 只輸出類別與代碼, 值隨細節交出
            return ev.emit('error', `listener of event[${nmL}] error: ${getErrorMessage(errL)}`)
        }
        return ev.emit(nm, ...a)
    }

    //建構期失敗: 暫存資料夾無法建立(見 errCreateTemp); 須於 evEmitDelay 定義之後
    if (isestr(errCreateTemp)) {
        evEmitDelay('error', `create pathUploadTemp[${pathUploadTemp}] error: ${errCreateTemp}`)
    }

    //建構期失敗: 曝露與存取控制選項有給而無效(見 errsOpt, 帳本 R26), 一個選項一則
    for (let msg of errsOpt) {
        evEmitDelay('error', msg)
    }

    //checkConn, 各路由呼叫verifyConn之唯一出口, 拋錯或reject一律視為未通過, 各路由不得再自行呼叫verifyConn
    //why: 原本僅apiMain有try/catch, 其餘五路由於verifyConn拋錯或reject時會回HTTP 500且body不可解析,
    //六路由對同一種失敗之行為不對稱; 收斂於此後一律回permission denied, 並以error事件通知應用端(與其他路由之錯誤回報方式一致)
    async function checkConn(inp) {
        let m = false
        try {
            const r = verifyConn(inp)

            //凡不是布林者一律等候, 不看其型別標籤: Promise、其子類別、帶自訂標籤者與 thenable 皆以 async 函數包成原生 Promise(帳本 R12); 布林者為同步之結果, 不等候
            //pmTimeout, 驗證為安全檢查而須有時限: 逾時即走下方 catch, 與 reject 同為 permission denied + 一則事件(帳本 R12);
            //逾時後才落定者不再採用, 其 rejection 由 pmTimeout 內之競速承接而不成為未處理之 rejection; 同步函數執行中無法中斷, 時限對其無效
            m = typeof r === 'boolean' ? r : await pmTimeout((async() => r)(), checkTimeoutMs)
        }
        catch (err) {

            //m先歸false再回報: 以往回報寫在前面, 而取因以get(err,'message',err)配樣板字面量組訊息 ——
            //應用端verifyConn拋出message為拋錯getter之值時, 該行於catch內再拋, 例外逸出checkConn而由各路由上拋至hapi, 回裸HTTP 500且0則事件;
            //而本函數存在之理由正是「六路由對同一種失敗一律回permission denied」. 先歸false使該保證在結構上成立
            m = false

            //取因一律經getErrorMessage(見帳本R10)
            diag(`verifyConn error for apiType[${get(inp, 'apiType', '')}]`, diag.brief(err), () => err) //完整 err 供除錯(使用err.message會過於簡化)仍可得: opt.logDetail 或 opt.funLog; 預設只輸出類別與代碼
            evEmit('error', `verifyConn error for apiType[${get(inp, 'apiType', '')}]: ${getErrorMessage(err)}`)
        }
        return m === true
    }

    //procApp, 呼叫應用端事件之唯一出口
    //why 三者合一: procDeal/procUpload/procDownload 原為同一函數之三份複本(procUpload與procDownload逐字相同, 只差事件名),
    //  故任何加諸於「呼叫應用端」之紀律都得寫三遍 —— 而規則寫多遍正是本帳本各條重複出現之形狀
    //funThen, execute須對回傳值再加工(補output鍵、刪input)、download須附上交出當下讀得之串流, 以參數表達其差異而非另開一份複本
    //funTake, 僅download給予: 應用端交出之當下(原resolve之前)即以其值呼叫而取得所需(帳本 R40), 每個值只呼叫一次, 其結果供funThen以take(output)取用; 不得拋錯
    //funDrop, 與funTake一併給予: 應用端再次交出或拒絕後才交出者, 其值依Promise之語意不採用, 以(該值之funTake結果, 採用者之funTake結果; 已拒絕者為null)呼叫而處置其資源(帳本 R40); 不得拋錯
    //無人接聽時由callApp拒絕pmm並回報, 使請求不懸置(見src/callApp.mjs與帳本R12)
    let procApp = (name, args, funThen, funTake, funDrop) => {

        //pm, pmm
        let pm = genPm()
        let pmm = genPm()

        //take, 交出Promise者於其落定後才得其值, 由funThen取用時才呼叫funTake
        let taken = new Map()
        let take = (output) => {
            if (!taken.has(output)) {
                taken.set(output, funTake(output))
            }
            return taken.get(output)
        }

        //drop, 處置未採用之值; 採用者或未採用者為Promise時, 其值於落定後才得, 故皆等候之
        let drop = async(output) => {
            let used = await pmm.then(take, () => null)
            let o = output
            try {
                o = await output
            }
            catch (err) {} //交出拒絕之Promise者沒有值可取, 略過
            funDrop(take(o), used)
        }

        //unreadable, 應用端以 pmm.resolve 直接交出「讀取 then 即拋錯」之值者之代替物, 於下方之結果處理以參照識別(帳本 R29)
        //why: resolve 須讀該值之 then 以判定是否為 Promise, 拋錯者即成為 pmm 之拒絕, 與應用端自行拒絕無從分辨 —— 引擎之訊息原樣回前端而伺服器 0 則事件(帳本 R5、R17)
        //應用端交出 Promise 而其拒絕者仍為應用端之拒絕, 不在此列
        let unreadable = { cause: '' }

        let resolve = pmm.resolve
        let reject = pmm.reject
        let bSettle = false
        pmm.resolve = (output) => {
            if (funTake) {
                take(output)
            }
            if (bSettle) { //只採用第一次交出者: 其後之值不讀取其 then, 亦不得改寫第一次之原因
                if (funTake) {
                    drop(output)
                }
                return
            }
            bSettle = true
            let rt = attempt('read then', () => {
                return output === undefined || output === null ? undefined : output.then
            })
            if (!rt.ok) {
                unreadable.cause = rt.cause
                if (funTake) {
                    funDrop(take(output), null) //不採用者, 其串流由本套件關閉(帳本 R40)
                }
                output = unreadable
            }
            resolve(output)
        }
        pmm.reject = (err) => {
            bSettle = true
            reject(err)
        }

        //重新處理回傳結果, 須早於派發以確保拒絕必有處理者
        pmm
            .then((output) => {

                //check, 應用端交出之值讀取 then 即拋錯: 同下方之 function/symbol, 為[不能序列化]
                if (output === unreadable) {
                    pm.reject('output can not be serialized')
                    evEmit('error', `event[${name}] output can not be serialized: ${unreadable.cause}`)
                    return
                }

                //canon, 應用端結果之正規化只在此處(三事件、各交付路徑共用)
                //undefined → null: 序列化會把值為 undefined 之鍵整個省略, 協定鍵之內之 output/msg 因而消失 ——
                //原本 execute(procDeal)與合併消費(managerMergeSlices 之 consume)各自正規化, 去重路徑(check-total-hash)沒有,
                //同一個「應用端 pm.resolve() 不帶值」使 upload() 依伺服器走哪條路徑而回 null 或 undefined(實測第十輪 D5)
                if (output === undefined) {
                    output = null
                }

                //function/symbol: JSON 對其靜默丟鍵而非拋錯, 故 encodeOut 之嚴格模式抓不到 —— 原本 execute 得 invalid msg.output 且兩端 0 則事件,
                //合併消費之 .ro 缺鍵而同一 queueId 重送再呼叫應用端(實測第十輪 A8); JSDoc 明載「不能序列化者回錯誤封包並發error事件」, 於此兌現
                //以 typeof 判定: 不得讀應用端值之 Symbol.toStringTag, 且須同時判 function 與 symbol
                let tp = typeof output
                if (tp === 'function' || tp === 'symbol') {
                    pm.reject('output can not be serialized') //settle 排在回報之前(帳本 R10 之結構層)
                    evEmit('error', `event[${name}] output can not be serialized: output is a ${tp}`)
                    return
                }

                //canonProtocolValue, 值帶toJSON而其回傳undefined、函數或Symbol者, 同應用端回傳undefined而為null(帳本 R6); download之值不作為協定鍵送出, 由readDownloadFields逐欄讀取
                if (!funTake) {
                    output = canonProtocolValue(output)
                }

                pm.resolve(isfun(funThen) ? funThen(output, take) : output)
            })
            .catch((err) => {
                pm.reject(err)
            })

        //callApp, 派發並保證必定終結
        callApp(ev, evEmit, name, args, pmm, (msg) => {
            evEmit('error', msg)
        })

        return pm
    }

    //procDeal
    async function procDeal(data) {
        return procApp('execute', [get(data, 'func', ''), get(data, 'input', null)], (output) => {

            //add output, undefined 已由 procApp 正規化為 null(前端收不到 output 鍵即判為畸形封包而拒絕, 見 procApp 之 canon)
            data['output'] = output

            //delete input, 因input可能很大故回傳數據不包含原input
            delete data['input']

            return data
        })
    }

    //procUpload
    async function procUpload(input) {
        return procApp('upload', [input])
    }

    //procDownload, resolve { output, streamRead }: 應用端交出之值, 與交出當下讀得之 streamRead(見 takeStreamRead)
    async function procDownload(input) {
        return procApp('download', [input], (output, take) => {
            return { output, streamRead: take(output) }
        }, takeStreamRead, dropStreamRead)
    }

    //bStop, 伺服器停止中或已停止(由 stop 設定)
    let bStop = false

    //delays, delayReply, 等待 delayForSlice 中之切片回應: 停止時須立即送出, 否則延遲設得長者, 停止須等滿延遲, 逾 hapi 之時限後計時器仍留著而使行程不能結束(帳本 R42)
    let delays = new Set() //元素為立即送出該回應之函數
    let delayReply = (fun) => {
        if (bStop) {
            fun()
            return
        }
        let release = () => {
            clearTimeout(timer)
            delays.delete(release)
            fun()
        }
        let timer = setTimeout(release, delayForSlice)
        delays.add(release)
    }

    //merges, onMerge, 本實例所啟動而尚未結束之合併, 元素為其結束即 resolve(不論成敗)之 Promise, 供 stop 等候
    let merges = new Set()
    let onMerge = (pm) => {
        merges.add(pm)
        pm.then(() => {
            merges.delete(pm)
        })
    }

    //路由層之共同部件(第十一輪 G6): 六路由之差異寫在 routeSpec 一張表上(apiType、handler 事件之 api、authorization 來源、錯誤狀態碼、下載欄位順序),
    //下列函數一律查表而不各自傳參; 原本同一規則手寫展開於六條路由(前置 6 份、token 切割 2 份 + 合成 1 份、下載欄位處置 3 份、/dwgf 狀態碼 8 處),
    //每加一條規則就得寫六遍而漏其一(第十輪 A5/A6/A9/F10 各改 3–6 處; 第十一輪 N2/N4 皆為「同一規則第二站點沒套」)

    //pfxToken, 授權方案前綴(含尾隨空白), 供自 authorization 切出 token
    let pfxToken = `${cstr(tokenType)} `

    //ctxOf, 各路由之請求脈絡(headers / query / authorization / token)之唯一取得處, 依 spec.authFrom 決定 authorization 與 token 之來源
    //  header: authorization 為請求標頭原樣; token 須先確認授權方案前綴相符才切, 不符者視為未帶 token(帳本 R15)
    //    why: 原以 slice(tokenType.length + 1) 無條件切, 從不驗前綴 —— 實測(tmp/probe_r9_final.mjs 之 Q4, server 設 tokenType='Token'):
    //    送 `Bearer abc123` 切出 " abc123"(帶前導空白)、送 `Basic dXNlcjpwYXNz` 整段成為 token, 兩者皆為可通過 isestr 之錯誤授權值, 應用端於 download 事件收到後無從察覺
    //  query: /dwgf 之下載由瀏覽器導覽而無標頭可用, token 走 query string, authorization 由套件合成為 `<tokenType> <token>`(刻意, 使應用端 verifyConn 於六路由所見同一形狀; B 卷 B4)
    let ctxOf = (req, spec) => {
        let headers = get(req, 'headers')
        headers = iseobj(headers) ? headers : ''
        let query = get(req, 'query')
        query = iseobj(query) ? query : ''
        let authorization = ''
        let token = ''
        if (spec.authFrom === 'query') {
            token = get(query, 'token', '')
            token = isestr(token) ? token : ''
            if (isestr(token)) {
                authorization = `${tokenType} ${token}`
            }
        }
        else {
            authorization = get(headers, 'authorization', '')
            authorization = isestr(authorization) ? authorization : ''
            token = authorization.startsWith(pfxToken) ? authorization.slice(pfxToken.length) : ''
        }
        return { headers, query, authorization, token }
    }

    //replyOf, 各路由之錯誤回覆器: 種類(kind)→ HTTP 狀態碼由 spec.statusOf 查表, 本體封包與 Return-Type / Return-Msg 標頭一律經 responseU8aStreamWithError; param 另標示 retryable:false
    //why 狀態碼與 retryable 為兩張表: 狀態碼依路由之消費者而異(只有 /dwgf 非 2xx, 帳本 R6 之例外), retryable 依錯誤種類而異(只有 param 可證明不需重試, 見專案重試原則);
    //原本 /dwgf 之 8 處 replyError(code, ...) 各自手寫狀態碼, 其餘五路由 9 處 retryable:false 各自手寫 —— 實為「同一 kind」之兩個面向(B 卷 §③-3.4.2③)
    let replyOf = (res, spec) => {
        let send = (kind, msg, opt) => {
            return responseU8aStreamWithError(res, msg, { ...opt, diag }).code(spec.statusOf[kind])
        }
        return {
            permission: () => send('permission', 'permission denied'),
            param: (msg) => send('param', msg, { retryable: false }),
            app: (msg) => send('app', msg),
            output: (msg) => send('output', msg),
            packet: (msg) => send('packet', msg),
            internal: (msg) => send('internal', msg),
        }
    }

    //admit, 各路由之共同前置: 經 checkConn 呼叫 verifyConn, 未通過即回 permission denied(**不發 handler 事件**); 通過才發 handler 事件。回傳 null 代表放行, 各路由之參數檢核一律在其後
    //why 函數版而非 hapi route 級之 options.pre / options.ext(A 卷 §③-3.6(a) 允許但要求寫下理由): 兩者對本套件之保證等價(皆為 route 級, 不污染外部 serverHapi 之其他路由);
    //而 handler 內一行 `if (denied) return denied` 使「先驗權限 → 發 handler 事件 → 檢核參數」之順序於每條路由可直接讀出, 不需追 hapi 生命週期;
    //且 pre 之 takeover 回應與串流型 payload(各 POST 路由之 output:'stream')之互動未經驗證, 不值得為此承擔。不用 server.ext: 那是伺服器層, 會套到外部 serverHapi 之其他路由(只自建伺服器使用者見 extMiss)
    let admit = async(req, ctx, spec, reply) => {
        let m = await checkConn({ apiType: spec.apiType, authorization: ctx.authorization, query: ctx.query, headers: ctx.headers, req })
        if (m !== true) {
            return reply.permission()
        }
        evEmit('handler', {
            api: spec.api,
            headers: ctx.headers,
            query: ctx.query,
        })
        return null
    }

    //refuseUpload, 上傳相關路由(/slc, 與 /ulctr 之各 mode)於 pathUploadTemp 或 maxSizeUpload 有給而無效時之拒絕(帳本 R26); 回傳 null 代表放行
    //位於 admit 之後(未通過權限者不得知伺服器之設定狀態)、參數檢核之前(任何 mode 皆無夾可用, 含 merge-slices-get); /ulctr 另位於收完本體之後;
    //固定訊息不含選項值; 逐請求不再發事件(建構期已告知一則, 與無效 verifyConn 之 permission denied 同一作法)
    //以 param 回覆而標示 retryable:false: 只由伺服器建構參數之型別與字面於建構時決定, 不涉及權限(admit 已先判)、應用端、磁碟、網路, 同一伺服器重送必得同一結果(專案重試原則之例外, 與 sizeSlice、sizeMsg 同類);
    //不標示者前端照 retryUpload 重試完才失敗(預設 10 次, 退避合計約 6.8 分)。暫存夾「建立失敗」屬磁碟狀態, 不經此處, 照常重試
    let refuseUpload = (reply) => {
        return (bUploadTemp && bMaxSizeUpload) ? null : reply.param('upload is unavailable')
    }

    //refuseSize, 單檔超過 maxSizeUpload 時之拒絕; 回傳 null 代表放行。位於參數檢核之後、接聽者判定與任何落檔之前; 0 則事件(同其他參數錯誤)
    //以 param 回覆而標示 retryable:false: 只由請求內容與建構參數決定, 重送必得同一結果
    let refuseSize = (reply, bOver) => {
        return bOver ? reply.param('file is too large') : null
    }

    //requireListener, 上傳管線受理新工作之請求(/slc, 與 /ulctr 之 check-total-hash、check-slices-hash、merge-slices-push)於產生任何副作用前之接聽者判定(帳本 R12 之延伸, 第十二輪)。回傳 null 代表放行
    //why: /main 與三條下載路由之請求本身即派發應用端事件, 由 callApp 於派發前判定; 上傳管線受理新工作之請求(寫切片、受理合併、查雜湊)不派發事件,
    //原本無人接聽 upload 時照樣落檔並回 success —— verifyConn 未給(預設全放行)時任何匿名請求皆可寫入 pathUploadTemp, 不用上傳者永遠不會清理;
    //client 之 upload() 亦把整檔傳完、合併完, 才於 merge-slices-get 失敗。對標 S3 之 CreateMultipartUpload、tus 之 Creation: 受理不了就在傳任何資料前失敗
    //順序為「權限(admit) → 路由層參數 → 接聽者 → 副作用」: 未通過權限者不得知接聽狀態; 路由層參數錯誤仍為 param(可證明不需重試); worker 內檢核之參數(fileSize、fileSliceHashs)在其後
    //無人接聽屬狀態不穩(接聽者可能稍後註冊), 依重試原則不標示 retryable; 先組回覆再通報(帳本 R10 之結構層: 非做不可之事排在回報之前)
    let requireListener = (spec, reply) => {
        let msg = noListenerOf(ev, spec.event)
        if (!isestr(msg)) {
            return null
        }
        let r = reply.app(msg)
        evEmit('error', msg)
        return r
    }

    //readOutput, 三條下載路由對應用端 download 事件回傳值(r 為 procDownload 之結果)之逐欄處置: 依 spec.fields 之**順序**讀取(attempt, 見帳本 R1)並判定(validDownloadField), 任一欄失敗即銷毀已取得之串流、發一則帶真因之事件、回錯誤封包
    //回 { ok: true, v } 或 { ok: false, res }(res 為已組好之錯誤回覆); 應用端拒絕之分流不在此(各路由於呼叫前處理)
    //why 只抽「逐欄之原子」而不抽整段(B 卷 §③-3.4.2④): 三路由之欄位集合、順序、選用性兩兩不同, 順序是契約(api-characterization 鎖住), 由 spec.fields 表達而非函數參數
    //fileSize 之值須經 getErrorMessage 而不可直接進樣板(帳本 R10): 其為應用端交出之任意值, 樣板求值時 toString 可拋錯
    let readOutput = (r, fileId, spec, reply) => {
        let rf = readDownloadFields(r, spec.fields.map((f) => f.name))
        if (!rf.ok) {
            destroyStreamRead(get(rf.fields, 'streamRead')) //streamRead 排在首位, 故後續欄位拋錯時該串流已在套件手上, 不清理即 fd 持續開啟(實測 tmp/probe_r9_rest.mjs 第1節)
            evEmit('error', `download fileId[${fileId}] output error: can not read field[${rf.field}]: ${rf.cause}`)
            return { ok: false, res: reply.output('invalid streamRead') }
        }
        let v = { streamRead: rf.fields.streamRead }
        for (let f of spec.fields) {
            if (f.name === 'streamRead') {
                continue
            }
            let vv = validDownloadField(f.name, rf.fields[f.name])
            if (vv.ok) {
                v[f.name] = vv.value
                continue
            }
            if (f.optional === true && !isestr(vv.cause)) {
                v[f.name] = '' //選用欄位: 判定不通過且判定本身未拋錯者視為未給(原本 toString 拋錯者送出空檔名之標頭, 第十輪 A6); 判定時拋錯者與必要欄位同一處置
                continue
            }
            destroyStreamRead(v.streamRead) //提供 stream 前發生錯誤, 得強制 destroy
            let detail = (f.name === 'fileSize') ? `[${getErrorMessage(rf.fields.fileSize)}]` : ''
            evEmit('error', `download fileId[${fileId}] output error: invalid ${f.name}${detail}${isestr(vv.cause) ? `: ${vv.cause}` : ''}`)
            return { ok: false, res: reply.output(`invalid ${f.name}`) }
        }
        return { ok: true, v }
    }

    //replyPacket, 控制封包路由之共同收尾: 以 success / error 鍵包裝結果, 經 encodeOut 嚴格序列化(不能者回錯誤封包 + 一則事件, 不可宣稱成功), 以 responseU8aStream 回應
    //label 為事件訊息之主詞(如 execute func[...]), 由呼叫端組; 含請求端值者須先經 getErrorMessage(帳本 R10)
    let replyPacket = async(res, reply, pm, label) => {
        let out = {}
        let returnType = ''
        let returnMsg = 'need to parse'
        await pm
            .then((r) => {
                out.success = r
                returnType = 'success'
            })
            .catch((err) => {
                out.error = err
                returnType = 'error'
            })
        let u8aOut = encodeOut(out, (msg) => {
            evEmit('error', `${label} output can not be serialized: ${msg}`)
        })
        if (u8aOut === null) {
            return reply.internal('output can not be serialized')
        }
        return responseU8aStream(res, u8aOut, { returnType, returnMsg })
    }

    //replyOver, 本體超過上限之唯一回應: 形狀同 hapi 對超過 payload.maxBytes 者之 413, client 以狀態碼判定不需重試
    let replyOver = (res, maxBytes) => {
        return res.response({ statusCode: 413, error: 'Request Entity Too Large', message: `Payload content length greater than maximum allowed: ${maxBytes}` }).code(413)
    }

    //isOver, 只憑 Content-Length 判定本體是否超過上限; 不帶者為 false(由各收取處計數)
    let isOver = (req, maxBytes) => {
        return Number(get(req.headers, 'content-length')) > maxBytes
    }

    //refuseOver, 只憑 Content-Length 即可判定超過上限者: 丟棄本體後回 413, 0 則事件; 回傳 null 代表放行(含不帶者, 由各收取處計數)
    //只得於 admit 通過之後、其他任何判定之前呼叫(帳本 R38): 未通過驗證者不收本體; 已通過者不論參數、暫存夾、接聽者之狀態皆先得 413
    let refuseOver = async(req, res, maxBytes) => {
        if (!isOver(req, maxBytes)) {
            return null
        }
        await drainPayload(req.payload, msDrain)
        return replyOver(res, maxBytes)
    }

    //readBody, 收取請求本體至記憶體之唯一擁有者(/main 與三條控制類路由; /slc 為落檔, 另有其 receive); 只得於 admit 通過之後呼叫(帳本 R38)
    //回 { ok: true, bb } 或 { ok: false, res }(超過 maxBytes 之 413); 接收失敗(如接收中斷線)發一則事件並向外拋出
    let readBody = async(req, res, spec, maxBytes) => {

        //refused, 標頭即可判定超過上限者
        let refused = await refuseOver(req, res, maxBytes)
        if (refused) {
            return { ok: false, res: refused }
        }

        //bAbort, receive 拋出未預期之例外後不再收取: 本體仍可能經已接上之串流到達, 續計數者逾上限時所 reject 之 promise 已無人等待而使行程結束
        let bAbort = false

        //receive
        let receive = () => {

            //pm
            let pm = genPm()

            //chunks
            let chunks = []

            //nReceived, 自行累計已收位元組
            //why: 無Content-Length之chunked本體無從以標頭預判(見refuseOver), 不計數則整包收進來而上限形同虛設;
            //超限即釋放已緩衝資料、不再緩衝, 丟棄剩餘本體後由下方回413
            let nReceived = 0
            let bOver = false

            //bDrained, 超限者之丟棄已終結; 其後(滿時限而回應後連線關閉)之 error 不再是接收失敗, 不得另發事件
            let bDrained = false

            let smw = new stream.Writable({
                write(chunk, encoding, cb) {
                    // console.log('smw receive payload', chunk)

                    //check
                    if (bAbort) {
                        cb()
                        return
                    }

                    //check, 超限後不再緩衝, 但不destroy請求串流而是丟棄剩餘本體(見drainPayload): destroy會使hapi視為請求中止而直接斷線, 413回不到前端
                    //已超限者不再進入: drainPayload 已卸下本目的串流
                    nReceived += chunk.length
                    if (nReceived > maxBytes) {
                        chunks = []
                        bOver = true
                        drainPayload(req.payload, msDrain)
                            .catch(() => {}) //收完失敗者仍回 413
                            .then(() => {
                                bDrained = true
                                pm.reject('payload too large')
                            })
                        cb()
                        return
                    }

                    //push
                    chunks.push(chunk)
                    // console.log('chunk.length', chunk.length)

                    //cb
                    cb()

                }
            })

            //finish
            smw.on('finish', () => {
                // console.log(`smw finish`)
            })

            //pipe
            req.payload.pipe(smw)

            //end
            req.payload.on('end', () => {
                // console.log(`req.payload end`)

                //check, 超限者由drainPayload終結
                if (bOver) {
                    return
                }

                //bb
                let bb = Buffer.concat(chunks)
                // console.log('bb', bb, bb.length)

                //clear, 釋放記憶體
                chunks = []

                //resolve
                pm.resolve(bb)

            })

            //close
            req.payload.on('close', () => {
                // console.log(`req.payload close`)
            })

            //error
            req.payload.on('error', (err) => {
                if (bDrained || bAbort) {
                    return
                }
                diag(`${spec.api} req.payload err`, diag.brief(err), () => err) //同 checkConn: 預設只輸出類別與代碼
                evEmit('error', `receive payload error: ${getErrorMessage(err)}`)
                pm.reject(`receive payload error: ${getErrorMessage(err)}`)
            })

            //check, 前端於上方監聽註冊之前(admit 等待 verifyConn 期間)即已中斷: error/close 已於註冊前發過而不會再發, end 亦永不發生,
            //不補判則 pm 永不 settle、handler 永不終結且 0 則事件(實測 tmp/r12/probe_abort_admit.mjs, 第十二輪 C 卷 ①-2)。屬帳本 R12「現在的狀態」, 註冊後同步判定即無時窗
            if (req.payload.destroyed) {
                evEmit('error', 'receive payload error: closed before receive')
                pm.reject('receive payload error: closed before receive')
            }

            return pm
        }

        //receive, 同步拋出者為未預期之例外: 不再收取, 本體仍在傳送故先收完再向外拋出(見drainPayload), 否則前端可能只得到連線重設
        let pmReceive = null
        try {
            pmReceive = receive()
        }
        catch (err) {
            bAbort = true
            await drainPayload(req.payload, msDrain).catch(() => {})
            throw err
        }

        //await
        try {
            return { ok: true, bb: await pmReceive }
        }
        catch (err) {

            //check, 超過maxBytes(無Content-Length之本體由receive自行計數攔截), 與有Content-Length者(見refuseOver)同一回應,
            //使前端不論送法皆收到同一種結果(Payload Too Large), 且不觸發應用端事件
            if (err === 'payload too large') {
                return { ok: false, res: replyOver(res, maxBytes) }
            }

            //其餘(如接收中斷線)維持原行為向外拋出
            throw err
        }
    }

    //readControl, 三條控制類路由(/ulctr、/dwgfn、/dw)於 admit 通過之後取得請求物件: 收本體(readBody)→ 解析(parseControlPacket)
    //回 { ok: true, inp } 或 { ok: false, res }; 無效封包由套件擁有處置: 一則事件 + 錯誤封包 invalid request packet, 與 /main 相同(帳本 R6), 屬傳輸不穩故不標示 retryable
    let readControl = async(req, res, ctx, spec, reply, maxBytes) => {
        let rb = await readBody(req, res, spec, maxBytes)
        if (!rb.ok) {
            return rb
        }
        let rp = parseControlPacket(rb.bb, ctx.headers)
        if (!rp.ok) {
            evEmit('error', `invalid request packet for ${spec.api}: ${rp.reason}`)
            return { ok: false, res: reply.packet('invalid request packet') }
        }
        return rp
    }

    //maxBytesOff, 五條 POST 路由之 hapi 本體上限: 給其所收之最大值, 使上限一律由本套件於驗證通過後判定(見 refuseOver、readBody 與 /slc 之 receive; 帳本 R38)
    //why: hapi 對 Content-Length 超過 maxBytes 者於 handler 之前即收下並丟棄本體, 早於 verifyConn, 未通過驗證者亦得以占用連線至送完為止
    //須明給: 不給者取 hapi 預設之 1MB, 或外部 serverHapi 之 routes.payload 設定; hapi 不收 Infinity
    let maxBytesOff = Number.MAX_SAFE_INTEGER

    //payloadOf, 五條 POST 路由之 hapi 本體設定: 不得由 hapi 於 handler 之前讀入、解壓、解析或拒絕(帳本 R38), 一律以未讀取之串流交給 handler
    //  override, allow: 使 hapi 不解讀亦不篩選請求之 Content-Type(不合格式或不在 allow 時 hapi 於 verifyConn 之前即收下整個本體並回裸 400、415); 控制類路由改由 parseControlPacket 於驗證後判定, /main 與 /slc 為本套件之二進位封包而不看 Content-Type
    //  failAction: hapi 處理本體失敗時一律拒絕; 若取外部 serverHapi 之 ignore 或 log, 會改以空的 payload 進入 handler
    //  逐鍵明給之理由同 maxBytesOff: 不給者取外部 serverHapi 之 routes.payload 設定
    let payloadOf = (mime) => {
        return {
            maxBytes: maxBytesOff,
            timeout: false, //避免請求未完成時中斷
            output: 'stream',
            parse: false,
            override: mime,
            allow: mime,
            failAction: 'error',
        }
    }

    //extOver, 五條 POST 路由之 route 級擴充: Content-Length 超過 maxBytesOff 者於驗證之前即回 413 而不收本體, 其後 hapi 關閉連線(帳本 R38)
    //why: hapi 不收更大之 maxBytes, 此類宣告值於 verifyConn 之前即由 hapi 收下本體並丟棄, 未通過驗證者亦得以占用連線; 沒有任何真實請求會宣告此大小
    //不用 server.ext: 會套到外部 serverHapi 之其他路由。訊息之上限取 maxBytesOff: 此時尚未驗證, 不透露所設之上限
    let extOver = {
        onPreAuth: [
            {
                method: (req, res) => {
                    return isOver(req, maxBytesOff) ? replyOver(res, maxBytesOff).takeover() : res.continue
                },
            },
        ],
    }


    //apiMain
    let apiMain = {
        path: `/${apiName}/main`,
        method: 'POST',
        options: {
            ext: extOver,
            payload: payloadOf('application/octet-stream'), //驗證後才收本體(見 payloadOf); 本路由整包緩衝, 上限須誠實反映記憶體能力, 由opt.sizeMsg設定(預設100mb)而於驗證通過後判定(見readBody)
            timeout: {
                server: false, //關閉伺服器超時
                socket: false, //關閉socket超時
            },
        },
        handler: async function (req, res) {
            // console.log(req, res)
            // console.log('payload', req.payload)

            //spec, reply, ctx, admit: 路由前置(查表取脈絡與錯誤回覆器, 驗權限, 發 handler 事件), 見 routeSpec / ctxOf / replyOf / admit
            let spec = routeSpec.main
            let reply = replyOf(res, spec)
            let ctx = ctxOf(req, spec)
            let denied = await admit(req, ctx, spec, reply)
            if (denied) {
                return denied
            }

            //rb, 收取本體(見 readBody)
            let rb = await readBody(req, res, spec, sizeMsg)
            if (!rb.ok) {
                return rb.res
            }
            // console.log('rb.bb', rb.bb)

            //u8aInp
            let u8aInp = new Uint8Array(rb.bb)
            // console.log('u8aInp', u8aInp)

            //u8arr2obj, 以嚴格模式取狀態並檢核請求封包之形狀
            //why: 寬鬆模式對壞封包回{}而不報錯, procDeal隨即以func為空字串、input為null觸發應用端execute事件,
            //之後把output寫進該空物件並回200+Return-Type success —— 畸形或截斷之請求本體被「回報為成功」, 且應用端被一次不存在的呼叫驚動。
            //改為解不出或非有效物件即回錯誤封包並**不觸發任何應用端事件**; 屬傳輸不穩(截斷、中間層改寫), 依重試原則不標示retryable
            //maxNodes: 元素數超過者於解析之前即失敗
            let rdInp = u8arr2obj(u8aInp, { returnWithStateAndMsg: true, maxNodes })
            if (get(rdInp, 'state') !== 'success' || !iseobj(rdInp.msg)) {
                //訊息之值經 getErrorMessage: 解碼成功但非物件者(如頂層陣列)其值來自請求端, 樣板對之求值時元素之 toString 可為非函數值而拋 ——
                //[{"toString":1}] 即回裸 HTTP 500 + 0 則事件(實測第十輪 A1, 帳本 R10)
                let msgInp = getErrorMessage(get(rdInp, 'msg', ''))
                evEmit('error', `invalid request packet for apiMain: ${isestr(msgInp) ? msgInp : 'not an effective object'}`)

                //check, 元素數超過上限者只由請求內容與建構參數決定, 重送必得同一結果, 故以 param 標示不需重試(同 413); 須同時為失敗狀態, 否則頂層為同一字串之有效封包會被誤判
                if (get(rdInp, 'state') !== 'success' && msgInp === msgOverNodes) {
                    return reply.param('too many elements in payload')
                }
                return reply.packet('invalid request packet')
            }
            let inp = rdInp.msg
            // console.log('inp', inp)

            //procDeal, 收尾經 replyPacket(應用端execute事件之回傳值或拒絕值無法序列化時不可宣稱成功, 見encodeOut); func 為請求端任意值, 須經 getErrorMessage(帳本 R10)
            return replyPacket(res, reply, procDeal(inp), `execute func[${getErrorMessage(get(inp, 'func', ''))}]`)
        },
    }

    //apiUploadCheck
    let apiUploadCheck = {
        path: `/${apiName}/ulctr`,
        method: 'POST',
        options: {
            ext: extOver,
            payload: payloadOf('application/json'), //驗證後才收本體(見 payloadOf); 上限為 sizeMsgUpload
            timeout: {
                server: false, //關閉伺服器超時
                socket: false, //關閉socket超時
            },
        },
        handler: async function (req, res) {
            // console.log(req, res)
            // console.log('payload', req.payload)

            //spec, reply, ctx, admit: 路由前置, 見 routeSpec / ctxOf / replyOf / admit
            let spec = routeSpec.ulctr
            let reply = replyOf(res, spec)
            let ctx = ctxOf(req, spec)
            let denied = await admit(req, ctx, spec, reply)
            if (denied) {
                return denied
            }

            //inp, 驗證通過後才收取並解析本體(見 readControl)
            let rc = await readControl(req, res, ctx, spec, reply, sizeMsgUpload)
            if (!rc.ok) {
                return rc.res
            }

            //refuseUpload, 位於收完本體之後: 回應時本體已讀完, 連線得以沿用
            let refusedTemp = refuseUpload(reply)
            if (refusedTemp) {
                return refusedTemp
            }

            //mode, 從本體接收
            let mode = get(rc.inp, 'mode', '')

            //check
            if (mode !== 'check-total-hash' && mode !== 'check-slices-hash' && mode !== 'merge-slices-push' && mode !== 'merge-slices-get') {
                // console.log('invalid mode in payload')
                //mode 為請求端任意 JSON 值, 不帶入回覆(帳本 R17): 固定訊息即足以辨識, 亦不須對其取值({"toString":1} 之類進樣板即拋, 帳本 R10)
                return reply.param('invalid mode in payload')
            }

            //fileHash, 從payload接收
            let fileHash = get(rc.inp, 'fileHash', '')
            // console.log(mode, 'fileHash', fileHash)

            //check, fileHash會參與pathUploadTemp下之路徑組裝, 須為安全識別字(英數字), 否則可 ../ 逸出資料夾
            if (!isSafeId(fileHash)) {
                // console.log('invalid fileHash in payload')
                return reply.param('invalid fileHash in payload')
            }

            //chunkTotal, 從payload接收, 僅merge-slices-push使用
            //check, chunkTotal決定mergeSlices配置路徑陣列之長度, 須為安全正整數(字面規則見 parseCount); 巨大值另由mergeSlices逐片確認存在(缺片即停)兜底, 不會依此值無上限配置而耗盡記憶體
            let chunkTotal = get(rc.inp, 'chunkTotal', '')
            if (mode === 'merge-slices-push') {
                chunkTotal = parseCount(chunkTotal)
                if (chunkTotal < 1) {
                    // console.log('invalid chunkTotal in payload')
                    return reply.param('invalid chunkTotal in payload')
                }
            }

            //fileSize, 從payload接收, 僅check-total-hash使用
            //與 maxSizeUpload 同一判定(帳本 R4): 十進位之數字字串亦收而轉為數值(帳本 R4b), 十六、八、二進位字串與遺失精度者為無效; 0 為合法之空檔
            //無效者以 null 交由 worker 回覆 invalid fileSize in payload, 不在此拒絕
            let fileSize = get(rc.inp, 'fileSize', '')
            fileSize = iseint(fileSize, { min: 0 }) ? cint(fileSize) : null

            //refuseSize, check-slices-hash 不判: 只比對既有切片而不落檔, 其清單已受本體上限限制; merge-slices-get 不帶大小
            let refusedSize = refuseSize(reply, (mode === 'check-total-hash' && fileSize > maxSizeUpload) ||
                (mode === 'merge-slices-push' && chunkTotal > chunkTotalMax))
            if (refusedSize) {
                return refusedSize
            }

            //requireListener, 路由層參數檢核之後、任何副作用(worker、合併)之前確認 upload 有接聽者(見 requireListener)
            //merge-slices-get 刻意不經此: 其為已承接工作之查詢、結果回放與狀態復原 —— S3(本隊列已消費、結果已儲存)依設計不呼叫應用端而回儲存之結果(重送冪等),
            //S2 在途消費由同一隊列之併發查詢共用(見 managerMergeSlices 檔頭狀態表), 此時應用端是否仍在接聽與該次回應無關, 擋下即使已處理完之上傳於回應遺失後之重送變失敗;
            //需要派發應用端者(S2 未派發)由 callApp 於派發點判定
            if (mode !== 'merge-slices-get') {
                let refused = requireListener(spec, reply)
                if (refused) {
                    return refused
                }
            }

            //filename, 從payload接收, **原樣**交予應用端(check-total-hash 之去重與 merge-slices-get 之消費皆同), 於此讀一次而非各模式各讀一份
            //filenameSafe, 其淨化值(sanitizeFilename: 只取最末路徑段、去除各平台非法字元與保留裝置名; 未給或全為非法字元者為空字串, 套件不代為發明 unknown), 供應用端組落地路徑
            //why 兩者皆給而非就地淨化(第十一輪 N4, 兩份複審一致): 本套件自身不以此值組任何路徑(切片與合併檔皆以經 isSafeId 之 fileHash/packageId 命名), 風險只在應用端如何使用;
            //就地淨化會刪掉合法資料 —— a:b.txt 於 Linux 合法、瀏覽器 webkitdirectory 之 docs/2024/report.pdf 會只剩 report.pdf 且應用端無從得知目錄曾存在。
            //對標 multer: originalname 原樣且明載不可信, 另給 filename。本套件對另一方向(伺服器交出之檔名, client 之 downloadStream)則就地淨化 ——
            //因為那個值是套件自己要拿去 path.resolve 落地的; 誰要用它, 誰淨化(帳本 R19)
            let filename = get(rc.inp, 'filename', '')
            let filenameSafe = sanitizeFilename(filename, '')

            //throwIfWorkerError, checkTotalHash與checkSlicesHash以回傳 { error } 表達失敗而非拋錯, 未檢核即會被當成功回給前端
            //why: 原無此檢核 —— checkTotalHash 對非法 fileSize 回 { error: 'invalid fileSize in payload' },
            //該物件原樣進入 out.success 而以 Return-Type: success 回應; 前端 sendDataSlice 之各項檢核(bAllHash/sizeSlice/bSls)皆為 undefined 而略過,
            //於切片迴圈首次使用 resUpCkt.slks 時拋 TypeError: Cannot read properties of undefined (reading 'indexOf')(實測 tmp/probe_r9_rest.mjs 第2節)
            //亦即「伺服器宣稱成功、前端崩在一個看不出原因的地方」, 屬帳本 R6(不得宣稱成功)與 R3(不得把底層沒拋錯當成功)之同型
            //回非空字串即代表失敗, 由呼叫處以 Promise.reject 交出而成為錯誤封包(值維持純字串, 與其他錯誤封包一致);
            //不標示 retryable(標示會減少重試, 須另行舉證, 見專案重試原則)
            let workerError = (o) => {
                if (iseobj(o) && haskey(o, 'error')) {
                    return `${mode}: ${cstr(o.error)}`
                }
                return ''
            }

            //internal, 本路由內部呼叫(worker 與合併佇列)之唯一出口: 其例外為套件內部失敗, 細節只進 error 事件, 回前端之訊息不含細節(帳本 R17)
            //why: 原本例外原樣進入 procCore 之 catch 而成為錯誤封包之內容 —— 暫存資料夾不在時前端收到 `Error: fd[<伺服器絕對路徑>] is not a folder` 且伺服器 0 則事件
            //(實測第十輪 A11/N5); 同套件之 /slc 寫入失敗、S5、check-total-hash 之 path 皆已明載不外送伺服器路徑, 唯此處不守
            //應用端之拒絕值(merge-slices-get 之 funConsume 以 wrapAppReject 包裝者)依設計原樣傳回前端, 不發事件
            //drainWorkerDiag, worker(checkTotalHash)不自行寫 console(其輸出不經本實例之 diag, 使用端無從關閉, 且原樣含伺服器路徑與底層錯誤): 診斷以 out.diag 回傳
            //(結構化複製不帶 Error 之自有屬性 code, 故記錄為 { label, err: { message, code }, detail }), 於此經本實例之 diag 輸出並自 out 移除(診斷不回前端; 帳本 R33)
            //重建之 Error 只供 diag.brief(錯誤類別與白名單代碼)與細節使用
            let drainWorkerDiag = (out) => {
                if (iseobj(out) && haskey(out, 'diag')) {
                    let recs = out.diag
                    delete out.diag
                    if (isarr(recs)) {
                        for (let rec of recs) {
                            let er = get(rec, 'err')
                            let e = iseobj(er) ? Object.assign(new Error(cstr(get(er, 'message', ''))), isestr(get(er, 'code')) ? { code: er.code } : {}) : null
                            diag(get(rec, 'label', ''), e === null ? undefined : diag.brief(e), () => (e === null ? get(rec, 'detail') : { ...get(rec, 'detail'), err: e }))
                        }
                    }
                }
                return out
            }

            let internal = async(stage, fn) => {
                try {
                    return drainWorkerDiag(await fn())
                }
                catch (err) {
                    if (appRejectSet.has(err)) {
                        return Promise.reject(err.value)
                    }
                    diag(`upload-controller ${stage} error`, diag.brief(err), () => err) //事件訊息為固定文字, 系統錯誤碼(如狀態讀不到之原因)只見於此
                    evEmit('error', `upload-controller mode[${mode}] ${stage} error: ${getErrorMessage(err)}`)
                    return Promise.reject(`${mode} failed`)
                }
            }

            //procCore
            let procCore = async() => {
                let out = null
                if (mode === 'check-total-hash') {

                    //checkTotalHash
                    out = await internal('check total hash', () => checkTotalHash(fileSize, sizeSlice, fileHash, pathUploadTemp))
                    // console.log(mode, 'out', out)

                    //check, 失敗不得被當成功回給前端(見workerError)
                    let we = workerError(out)
                    if (isestr(we)) {
                        return Promise.reject(we)
                    }

                    //check, 因合併大檔後可能非預期中斷而重傳, 每次偵測有合併完成大檔, 就得調用procUpload讓伺服器攔截函數處理
                    if (out.bAllHash) {

                        //ri
                        let ri = withToken({
                            from: 'check-total-hash',
                            filename,
                            filenameSafe,
                            path: out.path, //out.path使用path.resolve為絕對路徑
                        }, ctx.token)

                        //procUpload
                        // console.log('procUpload start')
                        let ro = await procUpload(ri)
                        // console.log('procUpload done', ro)

                        //out merge, 此處(bAllHash=true時)ro儲存至out.msg, 非此處(bAllHash=false時)回傳原本out, 前端須分開處理
                        out = {
                            ...out,
                            msg: ro,
                        }

                    }

                    //path, 為伺服器絕對路徑, 僅供上方procUpload使用, 不回傳前端(前端未使用, 且會外洩伺服器目錄結構)
                    delete out.path

                    //sizeSlice, 回傳伺服器切片大小供前端比對, 前後端不一致時前端可提早以明確訊息終止, 而非於/slc被413拒絕或永遠無法續傳
                    out.sizeSlice = sizeSlice

                }
                else if (mode === 'check-slices-hash') {

                    //fileSliceHashs, 從payload接收
                    let fileSliceHashs = get(rc.inp, 'fileSliceHashs', [])
                    // console.log(mode, 'fileSliceHashs', fileSliceHashs)

                    //checkSlicesHash
                    out = await internal('check slices hash', () => checkSlicesHash(fileSliceHashs, fileHash, pathUploadTemp))
                    // console.log(mode, 'out', out)

                    //check, 失敗不得被當成功回給前端(見workerError); 本模式之失敗為 invalid fileHash 與 no fileSliceHashs
                    let we = workerError(out)
                    if (isestr(we)) {
                        return Promise.reject(we)
                    }

                }
                else if (mode === 'merge-slices-push') {

                    //mmg.push, chunkTotal已於上方檢核為正整數; 合併檔在而.done不在(前次中止)時會先驗證完整性, 故為async
                    let queueId = await internal('push merge task', () => mmg.push(fileHash, chunkTotal, pathUploadTemp, { diag, isStopping: () => bStop, onMerge }))

                    //out
                    out = {
                        queueId,
                    }

                }
                else if (mode === 'merge-slices-get') {

                    //queueId, 從payload接收
                    let queueId = get(rc.inp, 'queueId', '')
                    // console.log(mode, 'queueId', queueId)

                    //mmg.get, 狀態判定與消費(呼叫應用端upload事件)皆於managerMergeSlices內依其檔頭狀態表處理, 此處只提供消費函數與記錄函數並組回應;
                    //首次消費之結果會落地, 同一queueId之重送(回應遺失、逾時)直接回儲存之結果而不再呼叫應用端; 應用端拒絕值由mmg.get原樣向外拋, 經internal解包後成為error封包送回前端(依重試原則由前端重送);
                    //狀態讀不到者(帳本 R39)亦由mmg.get拋出, 於internal發一則事件並回固定訊息, 同樣由前端重送
                    let r = await internal('get merge task', () => mmg.get(queueId, pathUploadTemp, {
                        funConsume: async(fp) => {
                            try {
                                return await procUpload(withToken({
                                    from: 'merge-slices-get',
                                    filename,
                                    filenameSafe,
                                    path: fp, //fp使用path.resolve為絕對路徑
                                }, ctx.token))
                            }
                            catch (err) {
                                throw wrapAppReject(err)
                            }
                        },
                        funLog: (msg) => {
                            evEmit('error', msg)
                        },
                        diag, //無效 queueId 等之 console 診斷出口(帳本 R33)
                    }))

                    //out, r.path為伺服器絕對路徑, 不回傳前端; state為'success'時msg為應用端之結果(首次消費或儲存之結果), 'error'時為不含伺服器路徑與底層細節之訊息
                    out = {
                        state: r.state,
                        msg: r.msg,
                        queueId,
                        filename,
                    }

                    //check, 失敗細節(含伺服器路徑)僅以error事件通知應用端, 不回傳前端; 格式為「<msg> for fileHash[...]: <reason>」
                    if (r.state === 'error' && isestr(r.reason)) {
                        evEmit('error', `${r.msg} for fileHash[${fileHash}]: ${r.reason}`)
                    }

                }
                // console.log('out', out)

                return out
            }

            //procCore, 收尾經 replyPacket(應用端upload事件之回傳值(經merge-slices-get之msg)無法序列化時不可宣稱成功, 見encodeOut); mode 已檢核為四個字面之一
            return replyPacket(res, reply, procCore(), `upload-controller mode[${mode}]`)
        },
    }

    //apiUploadSlice
    let apiUploadSlice = {
        path: `/${apiName}/slc`,
        method: 'POST',
        options: {
            ext: extOver,
            payload: payloadOf('application/octet-stream'), //驗證後才收本體(見 payloadOf); 上限為sizeSlice, 於驗證通過後判定(見refuseOver與receive): 單一切片本就不超過sizeSlice(checkTotalHash亦以sizeSlice判定切片是否完整), 前後端sizeSlice須一致
            timeout: {
                server: false, //關閉伺服器超時
                socket: false, //關閉socket超時
            },
        },
        handler: async function (req, res) {
            // console.log(req, res)
            // console.log('payload', req.payload)

            //spec, reply, ctx, admit: 路由前置, 見 routeSpec / ctxOf / replyOf / admit
            let spec = routeSpec.slc
            let reply = replyOf(res, spec)
            let ctx = ctxOf(req, spec)
            //refuseOver 先於其餘判定且先於開啟寫入串流: 標頭即可判定超過 sizeSlice 者不落任何檔
            let denied = await admit(req, ctx, spec, reply) || await refuseOver(req, res, sizeSlice) || refuseUpload(reply)
            if (denied) {
                return denied
            }

            //chunkIndex, chunkTotal, packageId, 從headers接收
            let chunkIndex = get(ctx.headers, 'chunk-index', '')
            let chunkTotal = get(ctx.headers, 'chunk-total', '')
            let packageId = get(ctx.headers, 'package-id', '')

            //check, 字面規則見 parseCount; 切片總數至少為 1, 序號自 0 起算故須小於總數(不符者以序號之訊息回覆)
            chunkIndex = parseCount(chunkIndex)
            if (chunkIndex < 0) {
                // console.log('invalid chunkIndex in headers')
                return reply.param('invalid chunkIndex in headers')
            }
            chunkTotal = parseCount(chunkTotal)
            if (chunkTotal < 1) {
                // console.log('invalid chunkTotal in headers')
                return reply.param('invalid chunkTotal in headers')
            }
            if (chunkIndex >= chunkTotal) {
                // console.log('invalid chunkIndex in headers')
                return reply.param('invalid chunkIndex in headers')
            }
            if (!isSafeId(packageId)) { //packageId會參與切片檔路徑組裝, 須為安全識別字(英數字), 否則可 ../ 逸出資料夾
                // console.log('invalid packageId in headers')
                return reply.param('invalid packageId in headers')
            }

            //requireListener, 路由層參數檢核與大小判定之後、開啟寫入串流之前確認 upload 有接聽者(見 requireListener); 早返時本體未讀完, hapi 回應即帶 connection: close, 與本路由其他早返同
            let refused = refuseSize(reply, chunkTotal > chunkTotalMax) || requireListener(spec, reply)
            if (refused) {
                return refused
            }

            //pathFileChunk, 切片之正式名: 只由「本請求之暫存名收妥 → 改名」產生, 存在即為某次已收妥之完整切片
            let pathFileChunk = path.resolve(pathUploadTemp, `${packageId}_${chunkIndex}`)
            // console.log('pathFileChunk', pathFileChunk)

            //pathFileTemp, 本請求專用之暫存名: 收妥後才改名為正式名, 中斷、超限、寫入失敗只刪自己之暫存檔(帳本 R37)
            //why: packageId 即整檔雜湊, 兩人(或同一人兩個分頁)同時上傳同一檔時共用同一正式名; 原直接寫入正式名, 後到者開檔即截斷前者已完成之片, 任一方中斷即刪掉他方已完成之片, 他方合併必失敗
            //命名: 不得以 <packageId>_ 起首(checkTotalHash、checkSlicesHash 以此前綴掃描切片), 亦不得與 <fileHash>.merging/.done/.error/.q<隊列>.ro 相撞;
            //「-」不在 isSafeId 之字集內, 故 slc- 不可能為任何 packageId 之前綴; 末段為每次請求之隨機識別
            let pathFileTemp = path.resolve(pathUploadTemp, `slc-${packageId}_${chunkIndex}-${genID()}.tmp`)

            //streamWrite, 以排他(wx)建立: 同名已存在即失敗而非截斷他方之檔; bOpened 為確由本請求建立者, 只刪自己建立者
            let streamWrite = fs.createWriteStream(pathFileTemp, { flags: 'wx' })
            let bOpened = false

            //bAbort, 本請求不再發布切片(前端中斷, 或 receive 拋出未預期之例外): 其後寫入串流之 error 不再處置, close 時刪除暫存檔(見 receive)
            let bAbort = false
            streamWrite.on('open', () => {
                bOpened = true
            })

            //removeTemp, 刪除本請求之暫存檔(須待 fd 關閉後呼叫, 否則 Windows 下會 EBUSY); 刪不掉只記錄 —— 暫存名唯一, 殘留不影響任何切片, 由應用端依修改時間清理(見 opt.pathUploadTemp 之 JSDoc)
            let removeTemp = () => {
                if (!bOpened) {
                    return
                }
                retryOnBusy(() => fs.promises.unlink(pathFileTemp), { background: true })
                    .catch((err) => {
                        diag(`apiUploadSlice remove temp err`, { ...diag.brief(err), chunkNo: chunkIndex + 1, chunkTotal }, () => ({ packageId, err }))
                    })
            }

            //receive
            let receive = () => {

                //pm
                let pm = genPm()

                //nReceived, 自行累計已收位元組
                //why: 同/main, 無Content-Length之chunked本體無從以標頭預判(見refuseOver);
                //超限即停止落地(unpipe須早於pipe之data監聽, 故此監聽先註冊)並刪除已寫部分, 丟棄剩餘本體(見drainPayload)後回413
                let nReceived = 0
                let bOver = false

                //bDrained, 同 readBody: 超限者之丟棄已終結, 其後之 error 與 close 不再是接收中斷
                let bDrained = false

                //bWriteErr, 寫入失敗(資料夾被清、磁碟滿、權限不足)須攔截: Writable之error無監聽時會拋成未捕捉例外, 整個伺服器行程會崩潰而前端仍收到200
                //細節(含伺服器路徑)僅以error事件通知應用端, 回前端之訊息不含路徑
                let bWriteErr = false

                //bAbort(宣告於上), bEnded, 前端中斷(斷線)須收尾目的串流: .pipe()不會因源串流出錯或提前關閉而關閉目的, 寫入fd會隨每次中斷累積(實測5次中斷5個fd全開), 長跑伺服器終至EMFILE;
                //比照bOver/bWriteErr: destroy後於close刪除不完整切片(續傳本就以大小不等於sizeSlice判定須重傳, 殘留無用); bEnded供close判別「未end即close」之中斷路徑
                let bEnded = false

                //done, 成功之唯一終結點, 於寫入串流 close 時判定: 須「request 本體已 end」且「寫入串流已 finish」(writableFinished: end() 正常走完、所有 write 之回呼皆已返回)
                //why: 原本於 request 之 end 即排程回 done, 而 pipe 於 end 時只是把最後一片**交給**寫入串流, 其 fs.write 尚未完成 ——
                //慢磁碟下(實測 tmp/probe_r11_a.mjs P1: 每次寫入延後 400ms)前端已收到 done 並送出 merge-slices-push, 合併讀到短切片而整個上傳以 merge slices failed 告終;
                //且 end 之後(flush 階段)才發生之寫入失敗, 錯誤晚於 delayForSlice 到達時 pm 已 resolve, 不完整之切片被當成功(A 卷 §①-1.3(a) 第 4 點)。
                //「done」須代表切片已交給 OS(fd 已關; 非持久化, 無 fsync)—— 與帳本 R18「完成標記須證明其所指之內容」同族
                //why 以 writableFinished 作肯定式證明而非列舉 bOver/bWriteErr/bAbort 之否定式(B 卷 §③-3.1): 被 destroy() 中斷者其 writableFinished 恆為假, 日後新增中斷路徑亦不需改此守衛;
                //bEnded 必早於 close: pipe 之 onend 與本路由之 end 監聽於同一次 emit 內同步執行, 而 finish/close 至少要到下一個 tick(兩份複審各自推導)
                //
                //判定成立後以改名發布為正式名, **改名成功才回 done**: 改名於同一資料夾內為原子操作, 正式名於任何時點皆為完整切片(他方同時上傳同一檔者內容相同, 後到者覆蓋為同內容)
                //目標正被讀取(合併或驗證切片之 worker, 或防毒、索引)時 Windows 回 EPERM, 由 retryOnBusy 以計時器等待重試, 不阻塞事件迴圈; 用盡即走寫入失敗之同一路徑(failWrite), 由前端之切片重試接手
                //目標為資料夾者同樣回 EPERM 而永遠不會成功, 不重試
                //等待期間前端斷線: 本體已收完(bEnded), onAbort 不處理而照常發布 —— 切片完整可供續傳, 0 則事件; pm 必於發布成敗後落定而不懸置
                let done = () => {
                    if (!bEnded || streamWrite.writableFinished !== true) {
                        return
                    }
                    retryOnBusy(() => fs.promises.rename(pathFileTemp, pathFileChunk), { canRetry: () => !fsIsFolder(pathFileChunk) })
                        .then(() => {

                            //delayReply, 切片上傳添加延遲處理, 避免佔滿伺服器CPU與流量
                            delayReply(() => {
                                pm.resolve(`chunk[${chunkIndex + 1}/${chunkTotal}] of packageId[${packageId}] done`)
                            })
                        })
                        .catch((err) => {
                            failWrite(err)
                            removeTemp()
                        })
                }

                //failWrite, 切片未能落地(寫入串流出錯, 或收妥後改名失敗)之唯一處置: 一則事件(含底層訊息)、reject 固定訊息
                let failWrite = (err) => {
                    bWriteErr = true
                    diag(`apiUploadSlice streamWrite err`, { ...diag.brief(err), chunkNo: chunkIndex + 1, chunkTotal }, () => ({ packageId, err })) //packageId 為請求端給之識別, 不入預設輸出(規格 D2), 隨細節交出
                    evEmit('error', `write chunk[${chunkIndex + 1}/${chunkTotal}] of packageId[${packageId}] error: ${getErrorMessage(err)}`)
                    pm.reject('write chunk error') //固定訊息: 第幾片、識別與底層訊息只進上列事件與診斷(帳本 R17)
                }
                streamWrite.on('error', (err) => {
                    if (bWriteErr || bOver || bAbort) {
                        return
                    }
                    req.payload.unpipe(streamWrite)
                    req.payload.resume() //持續讀完剩餘本體, 使錯誤回應能回到前端
                    failWrite(err)
                })
                streamWrite.on('close', () => {
                    if (bOver || bWriteErr || bAbort) {
                        removeTemp() //待fd關閉(close)後才刪, 否則Windows下會EBUSY; 只刪本請求之暫存檔, 不碰正式名(可能為他方已完成之切片)
                        return
                    }
                    done()
                })

                //data
                req.payload.on('data', (chunk) => {
                    if (bOver || bAbort) { //bAbort: 續計數者逾上限時所 reject 之 promise 已無人等待而使行程結束
                        return
                    }
                    nReceived += chunk.length
                    if (nReceived > sizeSlice) {
                        bOver = true
                        drainPayload(req.payload, msDrain)
                            .catch(() => {}) //收完失敗者仍回 413
                            .then(() => {
                                bDrained = true
                                pm.reject('payload too large')
                            })
                        streamWrite.destroy()
                    }
                })

                //pipe
                req.payload.pipe(streamWrite)
                // console.log(`receiving chunk[${chunkIndex + 1}/${chunkTotal}]...`)

                //end
                req.payload.on('end', () => {
                    // console.log(`receive chunk[${chunkIndex + 1}/${chunkTotal}] done`)
                    bEnded = true

                    //寫入失敗者已於streamWrite error中reject, 超限者由drainPayload終結; 成功不於此 resolve, 須待寫入串流 close(見 done)
                })

                //onAbort, 源串流出錯(如aborted/ECONNRESET)或未end即close皆為中斷, 只處理一次: 關閉寫入fd(其close會刪除不完整切片)、emit一則error事件、reject;
                //已正常end、已由寫入失敗路徑處置、或超限而丟棄已終結者不再處理; 超限而於丟棄期間斷線者仍為中斷(413已無法送達)
                let onAbort = (msg) => {
                    if (bAbort || bEnded || bWriteErr || bDrained) {
                        return
                    }
                    bAbort = true
                    streamWrite.destroy()
                    evEmit('error', `receive chunk[${chunkIndex + 1}/${chunkTotal}] of packageId[${packageId}] error: ${msg}`)
                    pm.reject('receive chunk error') //固定訊息, 同 failWrite
                }

                //error
                req.payload.on('error', (err) => {
                    diag(`apiUploadSlice req.payload err`, { ...diag.brief(err), chunkNo: chunkIndex + 1, chunkTotal }, () => ({ packageId, err })) //同上
                    onAbort(getErrorMessage(err))
                })

                //close, 未end即close亦視為中斷(部分中斷路徑只發close不發error); 正常路徑end先於close, 由bEnded擋下
                req.payload.on('close', () => {
                    onAbort('closed before end')
                })

                //check, 前端於上方監聽註冊之前(admit 等待 verifyConn 期間)即已中斷: error/close 已於註冊前發過而不會再發,
                //不補判則寫入 fd 永不關閉、不完整切片殘留、handler 永不終結且 0 則事件(實測 tmp/r12/probe_abort_admit.mjs, 第十二輪 C 卷 ①-2);
                //走既有之 onAbort(中斷收尾之唯一路徑: 關閉 fd → close 時刪除切片、一則事件、reject), 註冊後同步判定即無時窗
                if (req.payload.destroyed) {
                    onAbort('closed before receive')
                }

                return pm
            }

            //receive
            let out = {}
            let returnType = ''
            let returnMsg = ''
            try {
                let r = await receive()
                out.success = r
                returnType = 'success'
                returnMsg = 'need to parse'
            }
            catch (err) {

                //check, 超過sizeSlice(無Content-Length之本體由receive自行計數攔截), 與有Content-Length者(見refuseOver)同一回應, 使前端不論送法皆收到同一種結果
                if (err === 'payload too large') {
                    return replyOver(res, sizeSlice)
                }

                //check, 非receive所給之兩種固定訊息者為未預期之例外(receive同步拋錯): 收掉寫入串流與暫存檔(見streamWrite之close)、emit一則error事件, 原文不回前端(帳本 R17);
                //本體仍在傳送, 先收完再回應(見drainPayload), 否則前端可能只得到連線重設
                let msg = err
                if (err !== 'write chunk error' && err !== 'receive chunk error') {
                    bAbort = true
                    streamWrite.destroy()
                    diag(`apiUploadSlice receive err`, { ...diag.brief(err), chunkNo: chunkIndex + 1, chunkTotal }, () => ({ packageId, err })) //同上
                    evEmit('error', `receive chunk[${chunkIndex + 1}/${chunkTotal}] of packageId[${packageId}] error: ${getErrorMessage(err)}`)
                    msg = 'receive chunk error' //固定訊息, 同 receive 之 onAbort
                    await drainPayload(req.payload, msDrain).catch(() => {})
                }

                //其餘錯誤(源串流出錯或中斷、寫入失敗)已於receive內各路徑各emit一則error事件(含底層訊息), 此處只組回應不再emit, 否則同一失敗會有兩則(且寫入失敗者兩則文字不同, 形同兩次故障)
                out.error = msg
                returnType = 'error'
                returnMsg = 'need to parse'
            }
            // console.log('out', out)

            //u8aOut
            let u8aOut = obj2u8arr(out)
            // console.log('u8aOut', u8aOut)

            // //測試失敗重傳
            // if (Math.random() < 0.6) {
            //     out = {
            //         error: 'force error'
            //     }
            //     returnType = 'error'
            //     returnMsg = 'force error'
            //     // console.log('out', out)
            //     u8aOut = obj2u8arr(out)
            // }

            return responseU8aStream(res, u8aOut, { returnType, returnMsg })
        },
    }

    //apiDownloadGetFilename
    let apiDownloadGetFilename = {
        path: `/${apiName}/dwgfn`,
        method: 'POST',
        options: {
            ext: extOver,
            payload: payloadOf('application/json'), //驗證後才收本體(見 payloadOf); 上限為 sizeMsgDownload
            timeout: {
                server: false, //關閉伺服器超時
                socket: false, //關閉socket超時
            },
        },
        handler: async function (req, res) {
            // console.log(req, res)
            // console.log('payload', req.payload)

            //spec, reply, ctx, admit: 路由前置, 見 routeSpec / ctxOf / replyOf / admit
            let spec = routeSpec.dwgfn
            let reply = replyOf(res, spec)
            let ctx = ctxOf(req, spec)
            let denied = await admit(req, ctx, spec, reply)
            if (denied) {
                return denied
            }

            //rc, 驗證通過後才收取並解析本體(見 readControl)
            let rc = await readControl(req, res, ctx, spec, reply, sizeMsgDownload)
            if (!rc.ok) {
                return rc.res
            }

            //fileId, 從本體接收
            let fileId = get(rc.inp, 'fileId', '')
            // console.log('fileId', fileId)

            //check
            if (!isestr(fileId)) {
                // console.log('invalid fileId in payload')
                return reply.param('invalid fileId in payload')
            }

            //inp, token 自 ctx 取得(來源與前綴檢核見 ctxOf), 供外部download事件進行授權檢查
            let inp = { fileId, token: ctx.token }

            //procDownload
            let out = {}
            await procDownload(inp)
                .then((res) => {
                    out.success = res
                })
                .catch((err) => {
                    out.error = err
                })
            // console.log('out', out)

            //return, 應用端拒絕(或其監聽器拋錯經safe emitter轉為拒絕)者於此結束, 與/dwgf、/dw同一控制流
            //why: 原無此早返而讓拒絕值落入下方之形狀檢核, 造成兩個問題 —— 一是回前端之訊息為'invalid filename'而非另兩路由之'can not get file from fileId'(同一失敗三路由兩種說法),
            //二是監聽器拋錯時safe emitter(見funGetListenerError)已發過一則error事件, 若再於形狀檢核處補發即成同一次請求兩則. 先分流拒絕, 形狀檢核才只處理「真的resolve了但形狀不對」
            if (haskey(out, 'error')) {
                // console.log('out.error', out.error)
                return reply.app('can not get file from fileId')
            }

            //ro, 依 spec.fields 之順序讀取與檢核(streamRead → filename), 失敗即銷毀串流 + 一則事件 + 錯誤回覆(見 readOutput)
            //本路由只取檔名與串流兩欄, 不讀 fileSize / fileType, 以免其 getter 拋錯影響本路由(維持既有行為, 順序寫在 routeSpec)
            //filename 須經 validDownloadField 轉為字串基本型才可放進封包(否則帶 Symbol.toStringTag='String' 且 toJSON 回 undefined 之物件會使 filename 鍵於序列化時消失, 第九輪 F2)
            let ro = readOutput(get(out, 'success'), fileId, spec, reply)
            if (!ro.ok) {
                return ro.res
            }

            //destroy, 本路由只取檔名不提供stream故須預先destroy; 瀏覽器下載管理器路徑接著會以同一fileId再觸發一次download事件取串流, 應用端每次皆須交出新串流
            destroyStreamRead(ro.v.streamRead)

            //重新提供out: 只交出檔名, 應用端回傳物件之其他欄位不外送; 收尾經 replyPacket(須經 encodeOut 而非直接 obj2u8arr:
            //filename 來自應用端, 其 toJSON 若回 BigInt 則序列化拋錯、回 undefined 則 filename 鍵消失, 兩者於直接 obj2u8arr 下皆是「宣稱成功之壞封包」且 0 則事件)
            return replyPacket(res, reply, Promise.resolve({ filename: ro.v.filename }), `download fileId[${fileId}]`)
        },
    }

    //apiDownloadGetFile
    let apiDownloadGetFile = {
        path: `/${apiName}/dwgf`,
        method: 'GET',
        options: {
            timeout: {
                server: false, //關閉伺服器超時
                socket: false, //關閉socket超時
            },
            //response.emptyStatusCode, 見/dw之同一設定
            response: {
                emptyStatusCode: 200,
            },
        },
        handler: async function (req, res) {
            // console.log(req, res)
            // console.log('payload', req.payload)

            //spec, reply, ctx, admit: 路由前置, 見 routeSpec / ctxOf / replyOf / admit
            //本路由之錯誤回應: 本體封包與標頭同其他路由, 唯 HTTP 狀態碼為非 2xx(routeSpec.dwgf.statusOf: 403 權限、400 參數、404 應用端無法提供檔案、500 內容不合契約)
            //why: 本路由之唯一消費者是瀏覽器下載管理器(client 之 downloadByManager 以 a[download] 導覽至此, 無任何 JS 讀其本體或標頭),
            //而下載管理器只以狀態碼判定成敗 —— 原本錯誤一律 HTTP 200, 應用端拒絕、permission denied 皆被存成使用者之檔案
            //(Chromium failure=null, 存下 52B / 41B 之錯誤封包; 實測第十輪 A9), 兩端 0 則事件。
            //帳本 R6「一律 HTTP 200」之前提為「由 JS 解析本體」, 於本路由不成立, 列為 R6 之例外。對標: S3 預簽 URL 以 403/404 使瀏覽器顯示下載失敗
            //token 走 query string(下載由瀏覽器導覽, 無標頭可用), authorization 由 ctxOf 合成
            let spec = routeSpec.dwgf
            let reply = replyOf(res, spec)
            let ctx = ctxOf(req, spec)
            let denied = await admit(req, ctx, spec, reply)
            if (denied) {
                return denied
            }

            //fileId
            let fileId = get(ctx.query, 'fileId', '')
            fileId = isestr(fileId) ? fileId : ''
            // console.log('fileId', fileId)

            //check
            if (!isestr(fileId)) {
                // console.log('invalid fileId in query')
                return reply.param('invalid fileId in query')
            }

            //inp, token供外部download事件進行授權檢查
            let inp = { fileId, token: ctx.token }

            //procDownload
            let out = {}
            await procDownload(inp)
                .then((res) => {
                    out.success = res
                })
                .catch((err) => {
                    out.error = err
                })
            // console.log('out', out)

            //return
            if (haskey(out, 'error')) {
                // console.log('out.error', out.error)
                return reply.app('can not get file from fileId')
            }

            //ro, 依 spec.fields 之順序讀取與檢核四欄(streamRead → fileSize → fileType → filename(選用)), 失敗即銷毀串流 + 一則事件 + 錯誤回覆(見 readOutput)
            //fileSize 會原樣寫入 Content-Length(須為安全非負整數, 經 cint 正規化); fileType 會原樣寫入 Content-Type(須通過標頭值驗證); 形狀錯誤皆屬應用端狀態, 依重試原則不標示 retryable
            //filename 為選用: 應用端有給則以 RFC 6266 之 filename*(值為 RFC 5987 percent-encoding)回傳, 使瀏覽器不論頁面與 API 是否同源皆以此命名
            //  why: 瀏覽器只對同源 URL 採用 <a download> 之檔名, 跨來源時忽略而以 URL 末段(dwgf)命名; 以往不給此標頭之理由(中文於 filename="..." 須 base64)是舊寫法之限制, filename* 由瀏覽器直接還原 UTF-8;
            //  判定不通過者(未給、非字串、toString 拋錯而無法取得字串)一律視為未給(原本 toString 拋錯者送出空檔名之標頭, 第十輪 A6); 判定時拋錯者(Symbol.toStringTag getter 等)與其他欄位同一處置
            let ro = readOutput(get(out, 'success'), fileId, spec, reply)
            if (!ro.ok) {
                return ro.res
            }
            let streamRead = ro.v.streamRead
            let fileSize = ro.v.fileSize
            let fileType = ro.v.fileType
            let filename = ro.v.filename

            //bs, 收斂streamRead並保證實送位元組數與fileSize一致(見buildDownloadSource)
            //forHead, 本路由為GET, hapi對GET路由自動支援HEAD; HEAD不送本體故不建計數串流(見buildDownloadSource之forHead)
            let bs = buildDownloadSource(streamRead, fileSize, (msg) => {
                evEmit('error', `download fileId[${fileId}] stream error: ${msg}`)
            }, { forHead: cstr(get(req, 'method', '')).toLowerCase() === 'head' })
            if (bs.error) {
                destroyStreamRead(streamRead)
                evEmit('error', `download fileId[${fileId}] output error: ${bs.reason}`)
                return reply.output(bs.error)
            }

            //rr
            //Content-Disposition, 一律 attachment: 本路由為下載端點, 未給 filename 者亦不得由瀏覽器依型別改為導頁(跨來源時 <a download> 之檔名與強制下載皆被忽略, 可直接顯示之型別即導頁, 第十一輪 N6);
            //有 filename 才加 filename*(對標 nginx / S3 / Express 之 res.download)
            let rr = res.response(bs.source)
                .type(fileType)
                .header('Content-Encoding', 'identity') //見/dw之同一設定
                .header('Content-Length', fileSize)
                .header('Content-Disposition', isestr(filename) ? `attachment; filename*=UTF-8''${encodeRfc5987(filename)}` : 'attachment')

            return rr
        },
    }

    //apiDownload
    let apiDownload = {
        path: `/${apiName}/dw`,
        method: 'POST',
        options: {
            ext: extOver,
            payload: payloadOf('application/json'), //驗證後才收本體(見 payloadOf); 上限為 sizeMsgDownload
            timeout: {
                server: false, //關閉伺服器超時
                socket: false, //關閉socket超時
            },
            //response.emptyStatusCode, 應用端提供之0byte檔為合法檔案, 須以200+Content-Length:0表達
            //why: hapi預設emptyStatusCode為204, 會把本體長度為0之成功回應改為204並刪除Content-Length(見其transmit.js);
            //204語意為「沒有回應內容」而非「有一個長度為0的內容」, 瀏覽器下載管理器路徑(a[download]打/dwgf)因而把下載標記為取消且不落地檔案,
            //而nodejs與blob兩路徑卻正常 —— 同一download API三條交付路徑不對稱. nginx、Express之sendFile、S3取空物件皆以200+CL0表達空檔.
            //設於route層而非server層: 使自建與外部serverHapi兩種部署得到相同契約, 且不覆寫宿主其他route之政策. 錯誤封包本體非空故不受影響
            response: {
                emptyStatusCode: 200,
            },
        },
        handler: async function (req, res) {
            // console.log(req, res)
            // console.log('payload', req.payload)

            //spec, reply, ctx, admit: 路由前置, 見 routeSpec / ctxOf / replyOf / admit
            let spec = routeSpec.dw
            let reply = replyOf(res, spec)
            let ctx = ctxOf(req, spec)
            let denied = await admit(req, ctx, spec, reply)
            if (denied) {
                return denied
            }

            //rc, 驗證通過後才收取並解析本體(見 readControl)
            let rc = await readControl(req, res, ctx, spec, reply, sizeMsgDownload)
            if (!rc.ok) {
                return rc.res
            }

            //fileId, 從本體接收
            let fileId = get(rc.inp, 'fileId', '')
            // console.log('fileId', fileId)

            //check
            if (!isestr(fileId)) {
                // console.log('invalid fileId in payload')
                return reply.param('invalid fileId in payload')
            }

            //inp, token 自 ctx 取得(來源與前綴檢核見 ctxOf), 供外部download事件進行授權檢查
            let inp = { fileId, token: ctx.token }

            //procDownload
            let out = {}
            await procDownload(inp)
                .then((res) => {
                    out.success = res
                })
                .catch((err) => {
                    out.error = err
                })
            // console.log('out', out)

            //return
            if (haskey(out, 'error')) {
                // console.log('out.error', out.error)
                return reply.app('can not get file from fileId')
            }

            //ro, 依 spec.fields 之順序讀取與檢核四欄(streamRead → filename → fileSize → fileType), 失敗即銷毀串流 + 一則事件 + 錯誤回覆(見 readOutput)
            //filename 經 validDownloadField 轉為字串基本型並以 U+FFFD 取代孤立代理對(否則 str2b64 之寬鬆模式回空字串而檔名整個消失, 第十輪 A7);
            //fileSize 會原樣寫入 Content-Length(須為安全非負整數, 經 cint 正規化); fileType 會原樣寫入 Content-Type(須通過標頭值驗證); 形狀錯誤皆屬應用端狀態, 依重試原則不標示 retryable
            let ro = readOutput(get(out, 'success'), fileId, spec, reply)
            if (!ro.ok) {
                return ro.res
            }
            let streamRead = ro.v.streamRead
            let filename = str2b64(ro.v.filename) //headers內對中文支援度不佳須用base64傳
            let fileSize = ro.v.fileSize
            let fileType = ro.v.fileType

            //bs, 收斂streamRead並保證實送位元組數與fileSize一致(見buildDownloadSource)
            //forHead, 本路由為POST故一般不會收到HEAD; 與/dwgf同式處理, 使兩路由對此不對稱不再由「寫法差異」產生
            let bs = buildDownloadSource(streamRead, fileSize, (msg) => {
                evEmit('error', `download fileId[${fileId}] stream error: ${msg}`)
            }, { forHead: cstr(get(req, 'method', '')).toLowerCase() === 'head' })
            if (bs.error) {
                destroyStreamRead(streamRead)
                evEmit('error', `download fileId[${fileId}] output error: ${bs.reason}`)
                return reply.output(bs.error)
            }

            //Content-Encoding: identity, 使hapi跳過回應壓縮而保留Content-Length
            //why: hapi對可壓縮mime(text/*、application/json等)於前端帶Accept-Encoding時會壓縮並刪除Content-Length(見其compression.js與transmit.js);
            //而axios於nodejs預設即送Accept-Encoding, 故應用端只要宣告文字型fileType, 前端onDownloadProgress之ev.total就永遠是undefined,
            //cbProgress之prog恆為0直到結束 —— 同一download API下載二進位有進度、下載CSV/JSON卻沒有.
            //hapi之compression.encoding()於回應已帶content-encoding時即跳過壓縮, 故以此表達. 代價為文字型下載不再壓縮而傳輸量增加;
            //保留意見: RFC 9110 §8.4 之identity保留給Accept-Encoding, 於Content-Encoding為SHOULD NOT, 此為hapi 21缺乏route層停用壓縮能力下之實用途徑,
            //屬實作細節而非本套件協定之一部分, 日後hapi提供正式能力時應改用之
            return res.response(bs.source)
                .type(fileType)
                .header('Content-Encoding', 'identity')
                .header('Content-Disposition', `attachment; filename="${filename}"`) //針對前端(nodejs)用POST下載, 可基於header內base64檔名解析出並直接給予檔名, 不用預先取得檔名
                .header('Content-Length', fileSize)
        },
    }

    //extMiss, 自建伺服器之 onRequest 擴充: 未命中任何路由之請求於收取本體之前即回應(狀態碼與本體同 hapi 之 404、400), 其後 hapi 對本體未收完者關閉連線(帳本 R38)
    //why: hapi 對未命中者先收下並丟棄整個本體才回 404, 而此類請求不經 verifyConn 亦不經本套件之大小判定
    //只得註冊於自建伺服器: 外部 serverHapi 之未命中請求屬宿主之其他路由或其自訂之處置
    //以查路由判定而不用 method 為 '*' 之收尾路由: 後者先於 hapi 內建之跨域預檢路由命中, 會使預檢失效
    let refuseMiss = (res, code, error) => {
        return res.response({ statusCode: code, error, message: error }).code(code).takeover()
    }
    let extMiss = (req, res) => {

        //check, hapi 無法解析之請求目標(此時 path 為其原文而不以 / 起首): 放行即由 hapi 立即回 400, 亦不收本體
        if (isestr(req.path) && !req.path.startsWith('/')) {
            return res.continue
        }

        //route, 路徑含無法解碼之跳脫碼者、請求目標不含路徑者(path 為空字串)拋錯
        let route = null
        try {
            route = server.match(req.method, req.path, req.info.hostname)
        }
        catch (err) {
            return refuseMiss(res, 400, 'Bad Request')
        }

        //check, OPTIONS 帶本體者不是跨域預檢(預檢不帶本體), 而本伺服器別無 OPTIONS 之路由, 故視為未命中: hapi 內建之預檢路由亦先收下整個本體才回應
        if (req.method === 'options' && hasBody(req)) {
            route = null
        }

        return route === null ? refuseMiss(res, 404, 'Not Found') : res.continue
    }

    //bApart, 靜態夾與暫存夾是否互不包含(建構時判定一次): 此時只有經靜態夾內之連結才可能指到暫存夾, 途中沒有連結者即可直接判為在外
    //why: 取實際位置一次約為取狀態之二十倍, 每次請求皆取者靜態檔之回應明顯變慢, 而兩夾互不相干為最常見之設定
    let bApart = false
    if (useInert && !bServerHapi && bUploadTemp) {
        try {
            let a = fsRealPath(pathUploadTemp)
            let b = fsRealPath(path.resolve(pathStaticFiles))
            let o = { includeSelf: true, byFile: true }
            bApart = a !== null && b !== null && !isPathInside(a, b, o) && !isPathInside(b, a, o)
        }
        catch (err) {} //無從判定者維持逐次取實際位置
    }

    //isPlainPath, 自該項目往上至靜態夾之各層是否皆不是連結且位於同一磁碟區; 任一層取不到狀態者為否
    let isPlainPath = (fp) => {
        let dev = null
        try {
            for (let p = path.resolve(fp); p.length >= fdStatic.length; p = path.dirname(p)) {
                let st = fs.lstatSync(p)
                if (st.isSymbolicLink() || (dev !== null && st.dev !== dev)) {
                    return false
                }
                if (p === fdStatic) {
                    return true
                }
                dev = st.dev
            }
        }
        catch (err) {}
        return false
    }

    //isInUploadTemp, 靜態檔路由所指之項目是否為上傳暫存夾本身或位於其內(帳本 R41); 未使用暫存夾者恆為否
    //以兩者之實際位置比較, 不比路徑字串: 同一項目可有不同寫法
    //實際位置取不到者(占用等): 途中沒有連結者以路徑字串與檔案識別判定; 途中有連結(或某層狀態讀不到)者無從判定, 視為在內 —— 連結可指到暫存夾之下層, 其上各層皆不是暫存夾本身
    let fdStatic = path.resolve(pathStaticFiles)
    let isInUploadTemp = (name) => {
        if (!bUploadTemp) {
            return false
        }
        let fp = path.join(fdStatic, name) //同 inert 之 directory 組出檔案路徑之方式
        if (bApart && isPlainPath(fp)) {
            return false
        }
        try {
            let fdReal = fsRealPath(pathUploadTemp)
            let fpReal = fsRealPath(fp)
            if (fdReal !== null && fpReal !== null) {
                return isPathInside(fdReal, fpReal, { includeSelf: true })
            }
            return !isPlainPath(fp) || isPathInside(pathUploadTemp, fp, { includeSelf: true, byFile: true })
        }
        catch (err) {
            return true
        }
    }

    //preStatic, 靜態檔路由之前置處理(帳本 R41): 上傳暫存夾不經靜態路由提供, 回應與檔案不存在者相同
    //why: 暫存夾為本套件之內部資料, 不是供瀏覽之靜態檔, 而靜態夾可以包含它(如靜態夾設為專案資料夾)
    //資料夾網址(根網址或以 / 結尾)由 inert 改送其 index.html, 故一併判定
    let preStatic = (req, res) => {
        let name = get(req, 'params.file', '')
        let names = name === '' || name.endsWith('/') ? [name, `${name}index.html`] : [name]
        return names.some(isInUploadTemp) ? refuseMiss(res, 404, 'Not Found') : null
    }

    //extNoPath, 外部 serverHapi 之 onRequest 擴充: 只處置請求目標不含路徑者(path 為空字串, 不屬宿主之任何路由), 回 400 而不交給 hapi 查路由; 自建伺服器由 extMiss 處置
    let extNoPath = (req, res) => {
        return isestr(req.path) ? res.continue : refuseMiss(res, 400, 'Bad Request')
    }

    //startServer
    async function startServer() {

        //extMiss, 只在自建伺服器(本函數不用於外部 serverHapi)
        server.ext('onRequest', extMiss)

        //register inert
        if (useInert) {
            await server.register(Inert)
        }

        //apiRoutes
        let apiRoutes = []
        if (useInert) {
            let api = {
                method: 'GET',
                path: '/{file*}',
                options: {
                    pre: [preStatic],
                },
                handler: {
                    directory: {
                        path: `${pathStaticFiles}/`
                    }
                },
            }
            apiRoutes = [
                ...apiRoutes,
                api,
            ]
        }
        if (true) {
            apiRoutes = [
                ...apiRoutes,
                apiMain,
                apiUploadCheck,
                apiUploadSlice,
                // apiUploadSliceMerge,
                apiDownloadGetFilename,
                apiDownloadGetFile,
                apiDownload,
            ]
        }

        //route
        server.route(apiRoutes)

        //start
        await server.start()

        diag(`Server running at: ${server.info.uri}`) //啟動訊息: 固定詞彙加監聽位址(部署資訊, 非資料值), 字樣不變, 經同一出口(funLog 給函數時不寫 console)

    }

    //start
    //pmStart, 保留建構期之啟動promise供stop等待
    //why: 原本此promise被丟棄, stop() 於啟動尚未完成時呼叫即落入 hapi 之 initializing 階段而被拒 ——
    //實測(tmp/probe_r9_final.mjs之F3): `new` 之後立刻 `await stop()` 於46ms回來、發一則
    //「Cannot stop server while in initializing phase」, 而伺服器隨後照樣起來並持續服務(port可連線且回HTTP 200);
    //亦即呼叫端以為停了而實際上沒有。本promise已帶catch故恆resolve, stop 內await它不會再拋
    let pmStart = null
    let bRoutesOk = true
    if (bServerHapi) {

        //route, 註冊於外部伺服器之失敗(路由衝突、apiName 非法)須以建構期事件通知而不拋出
        //why: 自建伺服器之同一失敗於 async 之 startServer 內發生而走 error 事件, 外部伺服器原本於建構子內同步拋出 ——
        //同一種失敗依部署方式兩種通道, 與 JSDoc「啟動失敗時不拋出，以error事件通知」不合(實測第十輪 A13)
        try {

            //onPreAuth, 外部伺服器以 routes.ext 設定之同名擴充照常執行並排在前面: hapi 以 route 級者整組取代 routes 級者, 不併入則宿主於此所設之檢查(如來源限制)對五條 POST 路由即靜默失效
            extOver.onPreAuth = [...get(server, 'settings.routes.ext.onPreAuth', []), ...extOver.onPreAuth]

            //extNoPath
            server.ext('onRequest', extNoPath)

            // server.route([apiMain, apiUploadCheck, apiUploadSlice, apiUploadSliceMerge, apiDownloadGetFilename, apiDownloadGetFile, apiDownload])
            server.route([apiMain, apiUploadCheck, apiUploadSlice, apiDownloadGetFilename, apiDownloadGetFile, apiDownload])
        }
        catch (err) {
            bRoutesOk = false
            diag(`register routes error`, diag.brief(err), () => err) //同 checkConn: 預設只輸出類別與代碼
            evEmitDelay('error', `register routes error: ${getErrorMessage(err)}`) //建構期, 應用端尚未註冊監聽器
        }

    }
    else {
        pmStart = startServer()
            .then(() => true)
            .catch((err) => {
                //埠被占用(EADDRINUSE)等啟動失敗須攔截: 未await之promise被reject即為unhandledRejection, 整個行程會崩潰且應用端無從得知; 改以error事件通知, 由應用端決定處置
                diag(`start server error`, diag.brief(err), () => err)
                evEmitDelay('error', `start server error: ${getErrorMessage(err)}`) //建構期, 應用端尚未註冊監聽器
                return false
            })
    }

    //ready, 就緒promise(對外, 見JSDoc), 供使用端與測試以「事件」而非固定毫秒等待同步伺服器就緒
    //why 再接一個1ms計時器: 建構期事件(evEmitDelay)以1ms計時器脫勾派發, 而hapi之start可能在不足1ms內完成(失敗者亦同, 如埠被占用),
    //直接以start完成resolve時建構期事件可能尚未派發, 使用端據以斷言「建構期恰N則事件」即有競態; 同長度之計時器依建立順序觸發(FIFO),
    //此處之計時器建立於所有建構期事件之後(startServer為async, 其完成必晚於建構子同步段), 故其resolve時建構期事件必已派發完畢
    let ready = (ispm(pmStart) ? pmStart : Promise.resolve(bRoutesOk))
        .then((b) => {
            return new Promise((resolve) => {
                setTimeout(() => {
                    resolve(b)
                }, 1)
            })
        })

    //stop, 回傳promise供呼叫端等待真正停止; 其失敗以error事件通知而不外拋
    //why: 原實作為 `server.stop()` —— 既未await亦未catch, hapi之stop一旦reject即為unhandledRejection而使行程崩潰
    //(與建構期之startServer().catch為同一條規則之兩個站點, 而只有前者套了, 見帳本R11);
    //且原實作不回傳promise, 呼叫端無從得知何時真正停止(測試中wo.stop()之後立即結束時伺服器可能仍在關閉)
    //本函數之promise恆resolve(失敗走error事件), 與建構期失敗之處置方式一致, 呼叫端不需再包try
    //
    //停止時之背景工作(帳本 R42): 等待中之切片回應立即送出, 不再啟動新合併, 並等候進行中之合併結束, 使本函數返回後暫存夾不再被寫入
    //在途請求與合併共用同一時限(msStop, 由開始停止起算); 逾時者發一則事件即返回, 不強制終止合併(強制終止會留下寫到一半之暫存檔, 任其完成則結果可供其後續用)
    let stop = async() => {
        let bOwn = false //bOwn, 停止狀態由本次呼叫所設者才由本次還原: 停止途中再次呼叫者會被 hapi 拒絕, 不得解除前一次之停止狀態
        try {

            //await pmStart, 須先等啟動完成才停: hapi 於 initializing 階段拒絕 stop, 而其後伺服器仍會起來並持續服務
            if (ispm(pmStart)) {
                await pmStart
            }

            //bStop, releaseDelays
            bOwn = !bStop
            bStop = true
            for (let release of [...delays]) {
                release()
            }

            //stop
            let t0 = performance.now()
            await server.stop({ timeout: msStop })

            //merges
            let msLeft = Math.max(msStop - Math.floor(performance.now() - t0), 0)
            let bMerged = await pmTimeout(Promise.all(merges), msLeft)
                .then(() => true, () => false)
            if (!bMerged) {
                throw new Error('merging slices is still in progress')
            }
        }
        catch (err) {
            diag(`stop server error`, diag.brief(err), () => err) //同 checkConn: 預設只輸出類別與代碼
            evEmit('error', `stop server error: ${getErrorMessage(err)}`)
        }

        //外部 serverHapi 由宿主擁有, 停止失敗(如啟動中)者仍在服務, 停止後亦可由宿主重新啟動, 故還原; 自建伺服器停止後不再啟動
        if (bServerHapi && bOwn) {
            bStop = false
        }
    }

    //save
    ev.stop = stop
    ev.ready = ready

    return ev
}


export default WConverhpServer
