import path from 'path'
import chkPath from 'wsemi/src/chkPath.mjs'


/**
 * 讀取 opt.pathUploadTemp: 未給者之預設、有效性檢核、相對路徑之定案, 三者之唯一擁有者(帳本 R26、R43)
 *
 * 伺服器(建立與寫入暫存夾)與 genIsInUploadTemp(判定某項目是否位於暫存夾內)共用: 兩者對同一個值須得同一個資料夾, 否則暫存夾之內容即可經靜態檔路由取得
 *
 * 先檢核再轉絕對路徑: path.resolve('') 與純空白即成工作目錄或其下之空白名稱, 先轉即檢不出
 * 相對路徑以呼叫當下之工作目錄定案, 其後切換工作目錄(process.chdir)者不受影響
 *
 * @param {*} v 輸入使用端所給之 opt.pathUploadTemp 值
 * @returns {Object} 回傳 { given, err, fd }: given 為所用之原值(未給者為預設 './uploadTemp'), 供訊息使用; err 為無效之說明字串, 有效者為空字串; fd 為絕對路徑, 無效者為空字串
 */
function readPathUploadTemp(v) {
    let given = v === undefined || v === null ? './uploadTemp' : v
    let err = chkPath(given, 'pathUploadTemp', { nonBlank: true })
    return {
        given,
        err,
        fd: err === '' ? path.resolve(given) : '',
    }
}


export default readPathUploadTemp
