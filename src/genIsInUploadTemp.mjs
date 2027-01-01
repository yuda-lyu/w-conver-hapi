import path from 'path'
import fs from 'fs'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import readPathUploadTemp from './readPathUploadTemp.mjs'


//isPlainPath, 自該項目往上至靜態夾之各層是否皆不是連結且位於同一磁碟區; 任一層取不到狀態者為否
let isPlainPath = (fdStatic, fp) => {
    let dev = null
    try {
        for (let p = path.resolve(fp), up = ''; p.length >= fdStatic.length; p = up) {
            let st = fs.lstatSync(p)
            if (st.isSymbolicLink() || (dev !== null && st.dev !== dev)) {
                return false
            }
            if (p === fdStatic) {
                return true
            }
            up = path.dirname(p)
            if (up === p) {
                return false //已到磁碟或分享之根(其上層即自身)而未遇到靜態夾, 如靜態夾為磁碟根而磁碟代號之大小寫不同; 不停下即永不結束
            }
            dev = st.dev
        }
    }
    catch (err) {}
    return false
}


/**
 * 產生「靜態檔資料夾內之某項目是否為上傳暫存夾本身或位於其內」之判定函數，僅供後端nodejs使用
 *
 * 供自行提供靜態檔之伺服器(如以opt.serverHapi掛入本套件者)使用：上傳暫存夾為本套件之內部資料，靜態夾包含它時(如靜態夾設為專案資料夾)，他人上傳之檔案即可由網址取得。本套件自建伺服器之靜態檔路由使用同一函數，凡判定為true者回應與檔案不存在相同
 *
 * 以兩者之實際位置比較，不比路徑字串：同一項目可有不同寫法(大小寫、連結、8.3短檔名)。尚不存在者依其最近之既存上層，目標不存在之連結依其目標。實際位置取不到者(如被占用、沒有權限、連結循環)，途中沒有連結者以路徑與檔案識別判定；途中有連結或某層之狀態讀不到者無從判定，一律視為在內
 *
 * 相對路徑以呼叫當下之工作目錄定案，其後切換工作目錄(process.chdir)者不受影響
 *
 * Unit Test: {@link https://github.com/yuda-lyu/w-conver-hapi/blob/master/test/unit-genIsInUploadTemp.test.mjs Github}
 * @param {String} [pathUploadTemp='./uploadTemp'] 輸入上傳暫存夾路徑字串，給予與WConverhpServer之opt.pathUploadTemp相同之值，未給(undefined或null)時取相同之預設'./uploadTemp'。有給但無效(非字串、空字串、只含空白、含NUL字元)時WConverhpServer不建立資料夾且拒絕全部上傳，沒有暫存夾可言，故判定函數恆回傳false
 * @param {String} pathStaticFiles 輸入靜態檔資料夾路徑字串，非有效字串時拋出錯誤，訊息為固定文字
 * @returns {Function} 回傳判定函數，格式為(fp)=>Boolean，fp為靜態檔資料夾內之項目路徑字串，相對路徑以靜態檔資料夾為準；為上傳暫存夾本身或位於其內時回傳true，否則回傳false，無從判定者(含fp不是字串)回傳true，不拋出錯誤
 * @example
 *
 * import path from 'path'
 * import genIsInUploadTemp from 'w-conver-hapi/src/genIsInUploadTemp.mjs'
 *
 * //靜態夾為專案資料夾, 上傳暫存夾在其內
 * let isInUploadTemp = genIsInUploadTemp('./uploadTemp', '.')
 *
 * console.log(isInUploadTemp('uploadTemp'))
 * // => true
 *
 * console.log(isInUploadTemp(path.resolve('uploadTemp', 'abc_0')))
 * // => true
 *
 * console.log(isInUploadTemp('package.json'))
 * // => false
 *
 */
function genIsInUploadTemp(pathUploadTemp, pathStaticFiles) {

    //check
    if (!isestr(pathStaticFiles)) {
        throw new Error('invalid pathStaticFiles: must be a non-empty string')
    }

    //fdTemp, 無效者沒有暫存夾
    let { err, fd: fdTemp } = readPathUploadTemp(pathUploadTemp)
    if (err !== '') {
        return () => false
    }

    //fdStatic
    let fdStatic = path.resolve(pathStaticFiles)

    //inject, path 與 fs 由本檔交給 isPathInside: 未給者其以 process.getBuiltinModule 取得, 沒有該函數之執行環境(Node 20.16、22.3 以前)即拋錯, 全部靜態檔都會被視為在內(帳本 R35)
    let inject = { path, fs }

    //bApart, 靜態夾與暫存夾是否互不包含(產生時判定一次): 此時只有經靜態夾內之連結才可能指到暫存夾, 途中沒有連結者即可直接判為在外
    //why: 取實際位置一次約為取狀態之二十倍, 每次請求皆取者靜態檔之回應明顯變慢, 而兩夾互不相干為最常見之設定
    //無從判定者(如其一尚不存在)維持逐次取實際位置
    let bApart = false
    try {
        let a = fsRealPath(fdTemp)
        let b = fsRealPath(fdStatic)
        let o = { includeSelf: true, byFile: true, ...inject }
        bApart = a !== null && b !== null && !isPathInside(a, b, o) && !isPathInside(b, a, o)
    }
    catch (err) {}

    return (fp) => {
        try {
            let fpUse = path.resolve(fdStatic, fp)
            let bPlain = null //途中之連結至多查一次
            let isPlain = () => {
                if (bPlain === null) {
                    bPlain = isPlainPath(fdStatic, fpUse)
                }
                return bPlain
            }
            if (bApart && isPlain()) {
                return false
            }

            //以實際位置判定; 取不到者以路徑字串與檔案識別判定, 途中有連結(或某層狀態讀不到)者視為在內: 連結可指到暫存夾之下層, 其上各層皆不是暫存夾本身
            let fdReal = fsRealPath(fdTemp)
            let fpReal = fsRealPath(fpUse)
            if (fdReal !== null && fpReal !== null) {
                return isPathInside(fdReal, fpReal, { includeSelf: true, ...inject })
            }
            return !isPlain() || isPathInside(fdTemp, fpUse, { includeSelf: true, byFile: true, ...inject })
        }
        catch (err) {
            return true
        }
    }
}


export default genIsInUploadTemp
