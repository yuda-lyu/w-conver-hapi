import get from 'lodash-es/get.js'
import haskey from 'wsemi/src/haskey.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import fsGetFileXxHash from 'wsemi/src/fsGetFileXxHash.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'


/**
 * 計算檔案之 xxhash, 失敗者一律以 Error 拒絕, 有系統錯誤碼者置於 code
 *
 * why 不直接用 wsemi 之 fsGetFileXxHash: 其失敗於 wsemi 1.9.127 以前為字串而沒有 code, 且取不到檔案狀態者與檔案不存在同訊息,
 * 呼叫端無從判定是否為占用或開檔數過多(retryOnBusy 之重試、狀態讀不到之回報皆依 code; 帳本 R37、R39)。
 *   - 先取一次狀態: 取不到者於此帶 code 拒絕, 不落入「不存在」之訊息
 *   - 其後之失敗: 字串者依其固定格式 'operation failed (code <碼>)' 取回 code, 已是帶 code 之 Error 者原樣
 *
 * 於 worker(合併結果之核對)與主執行緒(既有合併檔之驗證)皆使用。
 *
 * @param {String} fp 輸入檔案路徑字串
 * @returns {Promise} 回傳 Promise, resolve 為雜湊字串, reject 為 Error
 */
async function hashFile(fp) {
    let r = fsGetEntryKind(fp)
    if (haskey(r, 'error')) {
        throw r.error
    }
    try {
        return await fsGetFileXxHash(fp)
    }
    catch (err) {
        if (isestr(get(err, 'code'))) {
            throw err
        }
        let msg = getErrorMessage(err)
        let e = new Error(msg)
        let m = msg.match(/\(code (\w+)\)$/)
        if (m !== null) {
            e.code = m[1]
        }
        throw e
    }
}


export default hashFile
