import path from 'path'
import fs from 'fs'
import get from 'lodash-es/get.js'
import size from 'lodash-es/size.js'
import now2strp from 'wsemi/src/now2strp.mjs'
import genID from 'wsemi/src/genID.mjs'
import sep from 'wsemi/src/sep.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import haskey from 'wsemi/src/haskey.mjs'
import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import fsDeleteFileSafe from 'wsemi/src/fsDeleteFileSafe.mjs'
import fsRenameFileSafe from 'wsemi/src/fsRenameFileSafe.mjs'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import isSafeId from './isSafeId.mjs'
import retryOnBusy from './retryOnBusy.mjs'
import hashFile from './hashFile.mjs'
import canonProtocolValue from './canonProtocolValue.mjs'
import encodeStrict from './encodeStrict.mjs'
// import mergeSlices from './mergeSlices.mjs'
import mergeSlices from './mergeSlices.wk.umd.js'


//合併佇列之狀態空間: 以 fileHash 為合併任務, 以 queueId(一次 push 所發)為隊列, 一次 upload 對應一個隊列
//  磁碟(pathUploadTemp 下, 皆以 fileHash 為名):
//    fp  合併檔(正式名), 只由「暫存名合併 → 雜湊相符 → rename」產生
//    fpm <fileHash>.merging  合併進行中之暫存檔, 由 worker 寫入; 行程中止時只會留下此檔, 不會留下可被誤認之殘檔
//    fpd <fileHash>.done  合併完成, 內容為空; 只於核對雜湊相符後寫入(核對之後曾等待者, 寫入前重新核對), 合併後寫不進去者由其後之驗證補寫
//    fpe <fileHash>.error 合併失敗, 內容為原因
//    fpr <fileHash>.q<隊列>.ro  本隊列已消費(應用端 upload 事件已成功處理)之結果, 內容為 obj2u8arr({ ro })
//  記憶體: merging(合併或驗證進行中之 fp), consuming(消費進行中之隊列結果檔路徑 fpr → promise); 行程重啟即清空, 磁碟狀態不受影響
//  不變式: **fpd 存在 ⇒ fp 之雜湊 = fileHash**; fpd 之寫入者只有「合併後核對相符」與 verifyAndMark 兩處, 且新一代合併開始前必先刪除舊 fpd
//  qGet 依下列順序判定, 每一狀態皆有終結或進行中之明確回答, 不存在「永遠 merging」:
//    S3 fpr 在                 → success(儲存之結果), 不再呼叫應用端: 回應遺失後重送、逾時重送、遲到重送皆得與首次相同之結果(冪等)
//    S1 merging 有 fp          → merging(進行中)
//    S5 fpe 在                 → error 'merge slices failed'(終結; 補傳後 push 會清 fpe 重新合併)
//    S7/S6 fp 在、fpd 不在     → 以 fileHash(即整檔 xxhash)驗證 fp: 一致(rename 後寫 fpd 前中止, 或當時寫不進 fpd)→ 補寫 fpd 轉 S2; 不一致(非本套件所產, 如應用端改動)→ 寫 fpe 轉 S5; 驗證期間 fp 被移走 → 轉 S0
//    S2 fp 在、fpd 在          → 消費: 呼叫應用端(同一 queueId 之併發查詢共用同一次呼叫), 成功即寫 fpr 並回 success; 應用端拒絕原樣向外拋且不寫 fpr(依重試原則由前端重送再呼叫)
//    S4 fp 不在、fpd 在        → error 'merged file already consumed'(終結; 合併檔已被其他隊列消費後由應用端移走, 本隊列無儲存結果, 前端須重新上傳)
//    S0 皆不在                 → error 'no merge task'(終結; 從未 push, 或產物已被清除)
//  「在」與「不在」只由確實取得之狀態判定(帳本 R39): 任一檔之狀態、或 fpr 與驗證中之 fp 之內容讀不到(權限、占用、開檔數過多)者以例外拋出而不落入任何一態, 磁碟與記憶體皆不動,
//    前端依其重試原則重送, 恢復可讀後即得正確之態; 當成不在者, 已消費之隊列會再呼叫應用端一次, 完整之合併檔會被判為終結或被重新合併
//    例外為合併完成後改名與核對途中之讀不到: 切片已於合併時逐片刪除, 前端重送查詢亦無從續作, 故於合併內重試(retryOnBusy), 用盡者寫 fpe 轉 S5
//    改名後之 fpd 寫不進去者同樣於合併內重試, 惟用盡者不寫 fpe: 合併檔已完整就位, 留待 S7/S6 之驗證補寫 fpd; 每次重試之前重新核對 fp, 等待期間被改動而不符者寫 fpe 轉 S5, 被移走者轉 S0
//  fpd 與 fpr 為狀態載體, qGet 不刪除; 新一代合併由 qPush 先刪舊 fpd 再開始, fpr 保留供舊隊列之遲到重送
//  另一入口 check-total-hash(整檔已存在之去重路徑)每次 upload 皆呼叫應用端, 為刻意設計, 不在本佇列狀態內

//diagDefault, 診斷輸出(console)之預設出口(帳本 R33; wsemi 之 getDiag): 呼叫端(伺服器)以 opt.diag 傳入實例之出口(受 opt.logDetail/opt.funLog 控制)者優先, 未給(模組單獨使用)時用本預設——
//預設只輸出固定詞彙與安全摘要(錯誤類別與代碼), 不輸出錯誤訊息原文、堆疊、路徑與請求值(queueId); 細節隨 logDetail/funLog 交出
let diagDefault = getDiag({})

//diagOf, 取呼叫端給之診斷出口, 未給或非函數者用預設
let diagOf = (opt) => {
    let d = get(opt, 'diag')
    return isfun(d) ? d : diagDefault
}

//merging, 合併或驗證進行中之合併檔路徑集合(記憶體內), 供 qPush 避免重入、qGet 回 merging; 以路徑為鍵使同行程內多個伺服器實例(不同 pathUploadTemp)互不影響
//掛於 globalThis 而為行程共用: 同一行程可載入本套件兩份(不同版本, 或原始碼與打包檔並存), 各持一份集合而共用同一暫存夾時, 兩者互不知情而同時合併同一檔, 互刪切片與暫存檔而皆以失敗告終
//只涵蓋同一行程(同一全域); 多個行程或 worker 執行緒不得共用同一暫存夾(見 WConverhpServer 之 opt.pathUploadTemp)
let keyMerging = Symbol.for('w-conver-hapi.merging.v1')
if (!(globalThis[keyMerging] instanceof Set)) {
    globalThis[keyMerging] = new Set()
}
let merging = globalThis[keyMerging]

//consuming, 消費進行中之隊列 → promise, 使同一隊列之併發查詢(client 逾時重送而前一請求仍在應用端處理中)共用同一次應用端呼叫, 不多重觸發
//鍵為本隊列結果檔之絕對路徑(ps.fpr, 含 pathUploadTemp、fileHash 與隊列段), 使同行程內多個伺服器實例(不同 pathUploadTemp)互不共用:
//原以 queueId 為鍵, 理由為「不同實例撞號須同秒、同亂數、同 fileHash」—— 該理由只涵蓋偶然撞號, 涵蓋不到蓄意重送:
//請求端可把 A 實例之 queueId 原樣送到 B 實例, B 之暫存夾亦有同一檔之合併檔時即共用 A 之在途消費, B 不呼叫自己的應用端(即使 B 無接聽者)而回 A 之結果(實測第十二輪 C 卷 ①-1)
//同一實例內 fpr 與 queueId 一一對應, 併發共用之語意不變
let consuming = new Map()

//getPaths
let getPaths = (fileHash, pathUploadTemp, seg = '') => {
    let fp = path.resolve(pathUploadTemp, fileHash)
    let r = {
        fp,
        fpm: `${fp}.merging`, //不含 _, 否則 checkTotalHash 掃描 <fileHash>_ 時會將其當切片
        fpd: `${fp}.done`,
        fpe: `${fp}.error`,
        fpr: isestr(seg) ? `${fp}.q${seg}.ro` : '', //以 .q 而非 _ 接續, 否則 checkTotalHash 掃描 <fileHash>_ 時會將其當切片解析索引而拋錯
    }
    return r
}

//hasFile, 狀態檔與合併檔之有無之唯一判定(帳本 R39): 一般檔案為 true, 不存在與其他種類(資料夾、連結等)為 false; 讀不到者拋出固定訊息(不含路徑), 系統錯誤碼於 err.code
//why 不用 wsemi 之 fsIsFile: 其對讀不到者亦回 false, 與不存在無從分辨
//why ENAMETOOLONG 為不存在: 檔名過長者不可能存在, 重送亦永遠不會改變(queueId 由請求端給, 各段皆合於 isSafeId 者組成之結果檔名仍可逾檔案系統之單一檔名上限), 須得終結之回答而非可重送之失敗
let msgUnreadable = 'can not read the state of the upload files'
let hasFile = (fp) => {
    let r = fsGetEntryKind(fp)
    if (get(r, 'error.code') === 'ENAMETOOLONG') {
        return false
    }
    return chkFsResult(r, msgUnreadable) === 'file'
}

//deleteFile, renameFile, 本檔刪除與改名之唯一出口: 單次操作為 wsemi 之 Safe 系, 遇占用(防毒、索引)或開檔數過多之等待與重試由 retryOnBusy 以計時器進行
//why retries 為 0: Safe 系內建之重試以同步阻塞等待, 本檔於伺服器主執行緒執行, 預設 3 次重試實測阻塞約 325ms、1 次約 63ms(兩個狀態檔皆占用即逾 100ms), 期間全部請求停擺
//why 須檢查回傳值: Safe 系以回傳 { error } 表達失敗而不拋, 丟棄即不知道沒做成(第十輪 A17); 轉為拋錯使占用類碼可供判定重試, 其餘失敗(如目標為資料夾)立即交出
//why 改名須於每次嘗試前先以 hasFile 取原檔之狀態: fsRenameFileSafe 對原檔讀不到者(wsemi 1.9.127 以前)回「不是既有檔案」之字串而沒有 code, 即不重試而直接放棄 ——
//  此時切片已於合併時刪除, 放棄即整檔須重傳(帳本 R39); 讀不到者於此帶 code 拋出, 由 retryOnBusy 重試
let mustOk = (r) => {
    if (haskey(r, 'error')) {
        throw r.error
    }
}
let deleteFile = (fp) => {
    return retryOnBusy(() => mustOk(fsDeleteFileSafe(fp, { retries: 0 })))
}
let renameFile = (fpOld, fpNew) => {
    return retryOnBusy(() => {
        hasFile(fpOld)
        mustOk(fsRenameFileSafe(fpOld, fpNew, { overwrite: true, retries: 0 }))
    })
}

//removeStateFile, 刪除狀態標記檔: 此處之刪除是不變式之一環(新一代合併開始前舊 .done 須失效), 刪不掉者不得合併, 以例外交由呼叫端
//  失敗時該檔之狀態仍讀不到者, 原因為讀不到而非刪不掉: 由 hasFile 拋出固定訊息; 其餘為刪不掉, 訊息附路徑與原因; 兩者皆帶系統錯誤碼
let removeStateFile = async(fp) => {
    try {
        await deleteFile(fp)
    }
    catch (err) {
        hasFile(fp)
        chkFsResult({ error: err }, `can not remove ${fp}: ${getErrorMessage(err)}`)
    }
}

//verifyAndMark, 核對 fp 並於相符時隨即寫 fpd: fileHash 即整檔 xxhash; 回 done(一致, 已寫 fpd)/ mismatch(不一致)/ gone(核對期間 fp 被移走), 後二者不寫任何檔
//why 核對與寫入合為一步: 兩者之間若有等待, 期間 fp 被他方改動者即以 fpd 證明錯的內容(帳本 R18); 故遇占用而重試時, 須以本函數整個重做
//核對本身出錯(fp 讀不到, 或 fpd 寫不進去)不是上列任一結果, 以例外交出: 讀不到者為 hasFile 之同一固定訊息, 寫不進去者訊息附路徑與原因; 兩者皆帶系統錯誤碼
let verifyAndMark = async(fileHash, ps) => {
    let h = null //null 為尚未算得, 供 catch 分辨失敗於讀取合併檔或寫入 .done
    try {
        h = await hashFile(ps.fp)
        if (h === fileHash) {
            fs.writeFileSync(ps.fpd, '', 'utf8')
            return { state: 'done' }
        }
        return { state: 'mismatch', reason: `merged file[${ps.fp}] is incomplete: hash[${h}] != fileHash[${fileHash}], merge was interrupted` }
    }
    catch (err) {
        if (h === null && !hasFile(ps.fp)) {
            return { state: 'gone' }
        }
        chkFsResult({ error: err }, h === null ? msgUnreadable : `verify merged file[${ps.fp}] error: ${getErrorMessage(err)}`)
    }
}

//verifyMerged, fp 在時之驗證: 回 verifyAndMark 之結果, 不一致者另寫 fpe
//期間標記 merging 使併發查詢回 merging、併發 push 為 no-op
//驗證本身出錯者不寫 fpe, 以例外交由前端重送 push 或查詢, 重送時重新驗證(帳本 R39)
let verifyMerged = async(fileHash, ps, dg) => {
    merging.add(ps.fp)
    try {
        let vr = await verifyAndMark(fileHash, ps)
        if (vr.state === 'mismatch') {
            try {
                fs.writeFileSync(ps.fpe, vr.reason, 'utf8')
            }
            catch (e) {
                dg('can not write .error file', dg.brief(e), () => ({ path: ps.fpe, err: e })) //路徑為伺服器路徑, 不入預設輸出
            }
        }
        return vr
    }
    finally {
        merging.delete(ps.fp)
    }
}

//readStored, 讀取本隊列儲存之結果; 檔案已不在(判定有無之後被他方刪除)或內容毀損者視為未儲存並記錄, 交由後續狀態判定(落到 S2 重新消費)
//  讀不到(占用、權限等)者不得視為未儲存: 應用端已處理過, 再消費即重複呼叫; 以 hasFile 之同一訊息拋出, 由前端重送(帳本 R39)
//why(須用嚴格模式且要求自有 ro 鍵): 寬鬆之 u8arr2obj 對壞封包回 {} 而不報錯, 再經 get(o,'ro',null) 就成了「一個值為 null 的成功結果」——
//實測(第五輪複審)隨機壞包、缺 ro 鍵之封包、二進位區截尾三種情形, 皆回 state success 且 msg 為 null 或截短之值, 應用端 upload 呼叫數為 0,
//亦即壞掉的 .ro 不但被當成成功, 還「擋住」了本可正常進行的重新消費, 使應用端永遠拿不到真結果
let readStored = (ps, funLog) => {
    let u8a = null //null 為尚未讀得, 供 catch 分辨失敗於讀取或解析
    try {
        u8a = new Uint8Array(fs.readFileSync(ps.fpr))

        //check, 嚴格模式取狀態: 封包損毀者視為未儲存
        let rd = u8arr2obj(u8a, { returnWithStateAndMsg: true })
        if (get(rd, 'state') !== 'success') {
            funLog(`stored result ${ps.fpr} is corrupted, treat as not stored: ${get(rd, 'msg', 'unknown error')}`)
            return { ok: false }
        }

        //check, 須為物件且自有 ro 鍵: 缺鍵者代表寫入時序列化已失真, 不可當成「結果為 null」
        let o = rd.msg
        if (!isobj(o) || !haskey(o, 'ro')) {
            funLog(`stored result ${ps.fpr} has no own 'ro' key, treat as not stored`)
            return { ok: false }
        }

        return { ok: true, ro: o.ro }
    }
    catch (err) {
        if (u8a === null && get(err, 'code') !== 'ENOENT') {
            chkFsResult({ error: err }, msgUnreadable)
        }
        funLog(`can not read stored result ${ps.fpr}: ${getErrorMessage(err)}`)
        return { ok: false }
    }
}

//consume, S2 之消費: 同一 queueId 併發共用同一次呼叫; 應用端結果序列化後會消失者(undefined 等, 見 canonProtocolValue)正規化為 null(首次回應與重送回應須一致);
//成功即儲存, 儲存失敗只記錄(應用端已處理, 仍回 success; 之後重送會再呼叫應用端); 應用端拒絕原樣向外拋, 不儲存
//該正規化伺服器端之 procApp 亦已做; 此處保留為本模組之儲存不變式(readStored 要求自有 ro 鍵), 不依賴注入之 funConsume 做過
let consume = (ps, funConsume, funLog) => {
    let key = ps.fpr //見 consuming 之說明: 含暫存夾之絕對路徑, 跨實例不共用
    let pm = consuming.get(key)
    if (pm) {
        return pm
    }
    pm = Promise.resolve()
        .then(() => {
            return funConsume(ps.fp)
        })
        .then((ro) => {
            ro = canonProtocolValue(ro)
            try {

                //check, 應用端結果須能序列化才可儲存: 不能者(如含BigInt或循環參照)寬鬆模式會落地成解不出ro鍵之空封包,
                //使首次回應為原值、重送回應變成null —— 同一queueId兩種結果, 破壞本檔之「重送得同一結果」保證.
                //故序列化失敗時不落地; 之後重送會依S2再呼叫一次應用端(與儲存失敗同一處置), 至少結果一致.
                //此處刻意不記錄: 同一個「應用端結果無法序列化」之失敗, 外層組回應時亦會偵測到並發一則error事件,
                //兩層各報一次即同一失敗兩則事件(與/slc曾修過之情形同型), 故由外層唯一持有此失敗之回報
                //encodeStrict: 嚴格模式取狀態且先探針確認 ro 可讀(帳本 R3、R32); 含不可讀值(如拋錯之 Symbol.toStringTag)者 wsemi 1.9.69 起不再使序列化回 error, 不探則落地失真之封包
                let re = encodeStrict({ ro })
                if (get(re, 'state') !== 'success') {
                    return ro
                }

                fs.writeFileSync(ps.fpr, Buffer.from(re.msg))

                //canonical, 回傳「解回之值」而非原物件
                //why: 原本落地一次(鍵為ro)、外層組回應時又序列化一次(鍵為msg), 帶toJSON或有狀態getter之結果會被呼叫兩次且兩次結果可不同 ——
                //實測首次回應得seq=2而重送得seq=1, 同一queueId兩種結果. 改回傳解回之canonical值後, 首次與重送必然相同, 且toJSON只執行一次
                let rd = u8arr2obj(re.msg, { returnWithStateAndMsg: true })
                if (get(rd, 'state') === 'success' && isobj(rd.msg) && haskey(rd.msg, 'ro')) {
                    return rd.msg.ro
                }
            }
            catch (err) {
                funLog(`can not store consumed result to ${ps.fpr}: ${getErrorMessage(err)}`)
            }
            return ro
        })
        .finally(() => {
            consuming.delete(key)
        })
    consuming.set(key, pm)
    return pm
}

//qPush, opt.diag 為診斷輸出出口(見 diagDefault); opt.isStopping 為()=>Boolean, 回 true 者不啟動新合併而以固定訊息拒絕; opt.onMerge 為(pm)=>{}, 啟動合併時以其結束即 resolve 之 Promise 呼叫
let qPush = async(fileHash, chunkTotal, pathUploadTemp, opt = {}) => {

    //dg
    let dg = diagOf(opt)

    //id, 使用fileHash代表不用佇列儲存, 通過id即可解析反查; 前兩段(日期、亂數)與fileHash皆為英數, 亦作為本隊列結果檔之命名
    let id = `${now2strp()}|${genID(6)}|${fileHash}`

    //ps
    let ps = getPaths(fileHash, pathUploadTemp)

    //check, 重入保護: 同一合併檔已在合併(或驗證)中即不再啟動
    //why: 同時兩條合併會共用同一暫存名而互相截斷; 觸發路徑為push之回應遺失後client重試, 或同檔並發上傳。直接回傳id, 由get走既有判定
    if (merging.has(ps.fp)) {
        return id
    }

    //bErr, bfp, 讀不到者於此拋出(先於驗證、刪除 .done 與 .error、登記 merging 與啟動合併), 由前端重送 push
    //.done 之有無於 push 不影響流程, 仍須於此取其狀態: 其後才於刪除時發現讀不到者, 驗證已改寫狀態檔
    let bErr = hasFile(ps.fpe)
    let bfp = hasFile(ps.fp)
    hasFile(ps.fpd)

    //check, 合併檔在(不論 .done 在否)且無失敗態: 先驗證, 相符即完成而不再啟動
    //  .done 不在(S7): 完整者補 .done(切片已被前次合併刪除, 重新合併必因缺片失敗, 反使完整檔被誤報失敗而整檔重傳)
    //  .done 在: 驗證亦不可省 —— client 於 check-total-hash 已確認「整檔與 fileHash 不符」才會走到 push, 此時合併檔與 .done 並存,
    //    即代表 .done 所證明者已非現在之合併檔; 原本於此直接 no-op, 遂**此後每次上傳皆交出同一個錯檔**(第十輪 D1、A15)
    //  驗證不符(已寫 .error)與合併檔已被移走者, 續走下方重新合併; 驗證本身出錯者不可貿然重新合併(切片可能已不在), 由 verifyMerged 拋出交前端重送 push
    if (!bErr && bfp) {
        let vr = await verifyMerged(fileHash, ps, dg)
        if (vr.state === 'done') {
            return id
        }
    }

    //世代重置: 決定重新合併前, 先使上一代之 .done 與 .error 失效, 且須確認真的刪掉了
    //why .done: 本次合併核對完成前之任何時點(含行程中止), 不得有舊 .done 證明一個尚未就緒之合併檔 ——
    //  原本不刪, 上一代合併完成並被應用端移走後(S4)重新上傳、本代合併中行程中止, 重啟後「殘檔 + 舊 .done」即被判 S2 而**以 success 交出殘檔**
    //  (實測 tmp/probe_r10_crash.mjs: 134217728 bytes 之檔交出 3342336 bytes)
    //why .error: 否則本次重新合併會被舊的失敗態誤判
    //merging, 於刪除前即登記(刪除遇占用時為非同步等待), 使期間之重複push亦被擋下、查詢回 merging; 刪不掉者不合併, 解除登記後以例外交由前端重送 push
    //isStopping, 伺服器停止中不啟動新合併(帳本 R42): 須於同一同步段內判定與登記, 使停止者不是看到已登記之合併, 就是合併未啟動
    if (isfun(get(opt, 'isStopping')) && opt.isStopping()) {
        throw new Error('server is stopping')
    }

    //fin, 合併結束: 解除登記並通知等候者(onMerge 收到之 Promise)
    let fin = null
    let pmMerge = new Promise((resolve) => {
        fin = () => {
            merging.delete(ps.fp)
            resolve()
        }
    })
    merging.add(ps.fp)
    if (isfun(get(opt, 'onMerge'))) {
        opt.onMerge(pmMerge)
    }
    try {
        await removeStateFile(ps.fpd)
        await removeStateFile(ps.fpe)
    }
    catch (err) {
        fin()
        throw err
    }

    //setTimeout, 脫勾觸發
    //合併至暫存名並於 worker 內算雜湊; 相符才 rename 為正式名並寫 .done, 不符則刪暫存並寫 .error
    //why 暫存名: 使「正式名之合併檔存在 ⇒ 為某次已核對之完整合併」—— 行程於合併途中中止時只留下暫存檔
    //why .done 寫不進去不寫 .error: 其時合併檔已核對並就位, 寫 .error 即把完整之檔宣稱為失敗而使整次上傳終結(原行為);
    //  重試用盡者只記診斷, 其後之查詢或 push 由 verifyMerged 補寫, 仍寫不進去者亦不終結(帳本 R39)
    //why 重試者重新核對: 重試之等待合計約 3 秒, 期間合併檔可能被他方改動, 逕行補寫即以 .done 證明錯的內容而交給應用端(帳本 R18); 首次於改名成功後立即寫入, 不重算 —— 改名自身遇占用而等待之期間 .merging 被改動者因此不察覺
    //why 核對: 同一個「此檔即 fileHash」之宣稱, 去重路徑(checkTotalHash)與 verifyMerged 皆核對, 唯獨一般合併原本不核對 ——
    //  用戶端送錯內容(ArrayBuffer 只送出 1 byte)、他請求以寫入模式重開切片而截斷, 皆以 success 交出錯檔(實測第十輪 D2、表三 i)
    setTimeout(() => {
        mergeSlices(fileHash, chunkTotal, pathUploadTemp, ps.fpm)
            .then(async(r) => {
                let h = get(r, 'hash', '')
                if (h !== fileHash) {
                    throw new Error(`merged file hash[${h}] != fileHash[${fileHash}]`)
                }
                await renameFile(ps.fpm, ps.fp) //等待占用解除期間 merging 仍登記, 查詢回 merging; 改名成功後才寫 .done
                let vr = null
                try {
                    vr = await retryOnBusy((n) => (n === 1 ? fs.writeFileSync(ps.fpd, '', 'utf8') : verifyAndMark(fileHash, ps))) //等待期間同上
                }
                catch (e) { //合併已完成, 不得落入下方之合併失敗
                    dg('can not write .done file', dg.brief(e), () => ({ path: ps.fpd, err: e }))
                }
                if (get(vr, 'state') === 'mismatch') { //合併檔已非所核對之內容, 同合併失敗
                    throw new Error(vr.reason)
                }
            })
            .catch(async(err) => {
                dg('merge slices error', dg.brief(err), () => err) //原樣傾印 err 含伺服器路徑與底層訊息, 改為預設只輸出類別與代碼; 失敗原因另落地為 .error 並於 merge-slices-get 以 error 事件通知應用端

                //暫存檔不再有用(雜湊不符或合併失敗), 刪除為盡力而為: 刪不掉只記錄, 殘留者於下次合併時以寫入模式覆蓋
                //須於寫 .error 之前: .error 一出現前端即可重新 push, 而 merging 仍登記者為 no-op
                await deleteFile(ps.fpm)
                    .catch((e) => {
                        dg('can not remove .merging file', dg.brief(e), () => ({ path: ps.fpm, err: e }))
                    })

                //失敗須落地為.error, 否則.done永不出現, qGet只能回merging, 前端會無止境等待一件不會發生的事
                let msg = getErrorMessage(err) //字串型之err由getErrorMessage之階0原樣回傳, 無須另行分支
                try {
                    fs.writeFileSync(ps.fpe, msg, 'utf8')
                }
                catch (e) {
                    dg('can not write .error file', dg.brief(e), () => ({ path: ps.fpe, err: e }))
                }

            })
            .finally(() => {
                fin() //合併結束(不論成敗)才解除, 期間之重複push皆為no-op; 成功者之後由驗證相符擋, 失敗者之後由.error路徑重新合併
            })
    }, 1)

    return id
}

//qGet, 依檔頭狀態表判定, 各檔之有無只在走到該檔時才取, 讀不到者以例外拋出; opt.funConsume為(fp)=>Promise<ro>, 由伺服器提供以呼叫應用端upload事件, 其拒絕原樣向外拋; opt.funLog為記錄函數(儲存/讀取結果失敗等非致命事件); opt.diag 為診斷輸出出口(見 diagDefault)
let qGet = async(id, pathUploadTemp, opt = {}) => {

    //dg
    let dg = diagOf(opt)

    //funConsume, funLog
    let funConsume = get(opt, 'funConsume')
    let funLog = get(opt, 'funLog')
    if (!isfun(funLog)) {
        //未給記錄函數(模組單獨使用)時: 訊息字串含伺服器路徑與底層錯誤原文, 預設只輸出固定詞彙, 訊息本身隨 logDetail/funLog 之細節交出(帳本 R33)
        funLog = (msg) => {
            dg('merge queue: non-fatal error (detail by opt.funLog)', undefined, () => msg)
        }
    }

    //s, 自前端回傳之id解析為[日期, 亂數, fileHash]; 三段皆會參與路徑組裝(fileHash為合併檔名, 前兩段為本隊列結果檔名), 須皆為安全識別字(英數字), 否則可 ../ 逸出資料夾
    //非字串者 sep 回空陣列而同樣落入本檢查: 原另有一個 `invalid id[${id}]` 分支, 樣板對請求端之任意 JSON 值求值 ——
    //{"toString":1} 即拋 Cannot convert object to primitive value, 錯誤封包內容成為內部例外字面且 0 則事件; 且該分支不帶 reason 而與本分支事件則數不同(實測第十輪 D3、A2)
    let s = sep(id, '|')
    let seg0 = get(s, 0, '')
    let seg1 = get(s, 1, '')
    let fileHash = get(s, 2, '')
    if (size(s) !== 3 || !isSafeId(seg0) || !isSafeId(seg1) || !isSafeId(fileHash)) {
        let errTemp = `invalid queueId[${getErrorMessage(id)}]`
        dg('invalid queueId', undefined, () => ({ id })) //queueId 為請求端給之值, 不入預設輸出(規格 D2), 隨細節交出; 回傳之 reason 另由伺服器以 error 事件通知應用端
        return {
            state: 'error',
            msg: 'invalid queueId', //不回傳細節
            reason: errTemp,
            path: '',
        }
    }

    //ps
    let ps = getPaths(fileHash, pathUploadTemp, `${seg0}${seg1}`)

    //S3, 本隊列已消費: 直接回儲存之結果, 不再呼叫應用端(冪等); 優先於其他一切狀態(同fileHash之後續合併失敗或進行中皆不影響本隊列已完成之事實)
    if (hasFile(ps.fpr)) {
        let rs = readStored(ps, funLog)
        if (rs.ok) {
            return {
                state: 'success',
                msg: rs.ro,
                path: ps.fp,
                from: 'stored',
            }
        }
    }

    //S1, 合併或驗證進行中; 須先於 S5: 新一代合併於刪除舊狀態檔之前即登記, 而該刪除遇占用時為非同步等待, 期間舊 .error 仍在, 先判 S5 會把上一代之失敗回給本代之查詢
    if (merging.has(ps.fp)) {
        return {
            state: 'merging',
            msg: '',
            path: ps.fp,
        }
    }

    //S5, 合併失敗態, 先於成功態判定: 有失敗態即回error並附原因, 讓前端能終止輪詢
    if (hasFile(ps.fpe)) {
        let msg = null //null 為取得狀態之後檔案已被他方刪除, 不再是失敗態, 續走其後之判定
        try {
            msg = fs.readFileSync(ps.fpe, 'utf8')
        }
        catch (e) {
            if (get(e, 'code') !== 'ENOENT') {
                chkFsResult({ error: e }, msgUnreadable) //讀不到(占用、權限等)者不終結: 終結即使前端放棄, 而失敗原因亦無從通知應用端; 由前端再查(帳本 R39)
            }
        }
        if (msg !== null) {
            return {
                state: 'error',
                msg: 'merge slices failed', //不含路徑與底層細節(底層訊息含伺服器絕對路徑), 細節置於reason供伺服器端以error事件通知應用端
                reason: msg,
                path: ps.fp,
            }
        }
    }

    //bfp, bfpd
    let bfp = hasFile(ps.fp)
    let bfpd = hasFile(ps.fpd)

    //S7/S6, 合併檔在而.done不在(非合併中): 驗證, 一致補.done轉S2, 不一致寫.error轉S5(終結, 不得永遠merging), 合併檔已被移走轉S0; 驗證本身出錯者由 verifyMerged 拋出, 不終結
    if (bfp && !bfpd) {
        let vr = await verifyMerged(fileHash, ps, dg)
        if (vr.state === 'mismatch') {
            return {
                state: 'error',
                msg: 'merge slices failed',
                reason: vr.reason,
                path: ps.fp,
            }
        }
        bfp = vr.state === 'done'
        bfpd = bfp
    }

    //S2, 已合併未被本隊列消費: 消費
    if (bfp && bfpd) {
        if (!isfun(funConsume)) {
            return { //未提供消費函數(內部測試用)時維持舊回傳形狀
                state: 'success',
                msg: '',
                path: ps.fp,
            }
        }
        let ro = await consume(ps, funConsume, funLog) //應用端拒絕於此向外拋
        return {
            state: 'success',
            msg: ro,
            path: ps.fp,
            from: 'consumed',
        }
    }

    //S4, .done在而合併檔不在且本隊列無儲存結果: 合併檔已被其他隊列消費後由應用端移走(或本隊列首次消費時結果未能儲存), 本隊列無法再取得結果, 終結
    if (!bfp && bfpd) {
        return {
            state: 'error',
            msg: 'merged file already consumed',
            reason: `merged file[${ps.fp}] no longer exists and no stored result for queueId[${id}]`,
            path: ps.fp,
        }
    }

    //S0, 無此合併任務: 從未push, 或產物已被清除; 終結
    return {
        state: 'error',
        msg: 'no merge task',
        reason: `no merge task for fileHash[${fileHash}] (never pushed, or artifacts removed)`,
        path: ps.fp,
    }
}

//r, 本模組對路由層提供之兩個入口(皆由 WConverhpServer 之 /ulctr 使用)
//  push(fileHash, chunkTotal, pathUploadTemp, opt)  受理一次合併: 回傳 queueId; 合併於脫勾後進行, 本函數不等它完成(要等者用 opt.onMerge); opt 見 qPush
//  get(id, pathUploadTemp, opt)                查詢該 queueId 之狀態並於就緒時消費: 回 { state, msg, path },
//                                              state 為 success / merging / error, 判定順序見本檔開頭之狀態表
//  兩者於狀態或合併檔讀不到時皆以固定訊息(不含路徑, 系統錯誤碼於 code)之 Error 拒絕, 狀態檔刪不掉或寫不進去者另以附路徑之訊息拒絕; get 另以應用端之拒絕值原樣拒絕, 呼叫端須自行分辨兩者
//內部之 merging / consuming 兩個記憶體集合與各 fp* 路徑不匯出: 它們是狀態機之實作細節, 對外只有「推一件事」與「問它好了沒」兩個動作(帳本 R23)
let r = {
    push: qPush,
    get: qGet,
}


export default r
