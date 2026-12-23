import isestr from 'wsemi/src/isestr.mjs'
import sanitizeFileName from 'wsemi/src/sanitizeFileName.mjs'


/**
 * 將來源不可信之檔名(如伺服器回傳之Content-Disposition)整理為可安全落地之單一檔名
 *
 * 字元替換(控制字元與 < > : " | ? *, 其中冒號亦擋掉Windows磁碟機相對路徑如 C:evil)、孤立代理碼元、結尾之點與空白、Windows保留裝置名(前置底線)
 * 一律由wsemi之sanitizeFileName判定(裝置名含CONIN$、CONOUT$、COM0、LPT0、上標數字與「NUL .txt」之形式)。
 * 本檔只保留wsemi版較寬或契約不同之三處, 不得改為直接使用wsemi版:
 *   - DEL(U+007F)替換為底線: wsemi版原樣保留
 *   - 最末「有效」路徑段: 略過空段、. 與 .. ; wsemi版取最後一個分隔字元之後, 'a/b/' 與 'a/..' 即得替代檔名而非 'b'、'a'
 *   - 整理後為空時回def, 且def可為空字串(伺服端以空字串表示無可用檔名): wsemi版之def須為合法檔名, 給空字串即改用'unknown'
 * 不做路徑包含判定, 該判定需path模組, 由nodejs端另行以wsemi之isPathInside處理
 *
 * @param {String} name 輸入不可信之檔名
 * @param {String} [def='unknown'] 輸入整理後為空時之替代檔名, 預設'unknown'
 * @returns {String} 回傳整理後之檔名
 */
function sanitizeFilename(name, def = 'unknown') {

    //check
    if (!isestr(name)) {
        return def
    }

    //只取最末有效路徑段
    let s = name.split(/[\\/]/).filter((v) => v !== '' && v !== '.' && v !== '..').pop() || ''

    //check, 只含點與空白者去尾後為空(替換而來之底線不會被去除, 故先判後交等價)
    if (/^[. ]*$/.test(s)) {
        return def
    }

    return sanitizeFileName(s.replace(/\u007f/g, '_'))
}


export default sanitizeFilename
