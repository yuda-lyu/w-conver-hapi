import path from 'path'
import fs from 'fs'
import get from 'lodash-es/get.js'
import size from 'lodash-es/size.js'
import last from 'lodash-es/last.js'
import sep from 'wsemi/src/sep.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import isp0int from 'wsemi/src/isp0int.mjs'
import cint from 'wsemi/src/cint.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsGetFileXxHash from 'wsemi/src/fsGetFileXxHash.mjs'


//diag, 診斷記錄(帳本 R33): 本函數實際執行於 worker 執行緒(*.wk.umd.js), 其 console 輸出不經伺服器實例之診斷出口(使用端無從以 opt.funLog 關閉或轉接), 且原樣含伺服器路徑、檔名與底層錯誤;
//故不寫 console, 改以記錄隨結果回傳(r.diag: [{ label, err?: { message, code }, detail }]), 由伺服器於 internal 內經實例之 diag 輸出並自結果移除(不回前端)。
//err 為純物件而非 Error: 結構化複製不帶 Error 之自有屬性(code); label 為固定詞彙, 路徑與檔名只放 detail
let genDiagRec = (label, detail, err) => {
    let rec = { label, detail }
    if (err !== undefined) {
        rec.err = { message: getErrorMessage(err), code: get(err, 'code') }
    }
    return rec
}

let checkTotalHash = async (fileSize, sizeSlice, fileHash, pathUploadTemp) => {

    //diags
    let diags = []

    //pathFile
    let pathFile = path.resolve(pathUploadTemp, fileHash)
    // console.log('pathFile', pathFile)

    //bAllExist, 確認完整檔是否存在
    let bAllExist = false
    if (true) {
        // console.log(`check exist for pathFile[${pathFile}]...`)

        bAllExist = fsIsFile(pathFile)

        // console.log(`check exist for pathFile[${pathFile}] done`, bAllExist)
    }

    //check, 檢核與正規化須成對(見帳本R4b)
    //why: 原以isnum檢核, 其接受數字字串('1048576'為true)、負數與小數; 而下方以 fileSize === _fileSize 與 fs.statSync().size 比較,
    //數字字串於嚴格相等下恆為false → bAllSize恆假 → bAllHash恆假 → **整檔去重路徑靜默失效, 已上傳過之大檔每次重傳**
    //改採與isValidFileSize同一述詞(isp0int之安全模式), 使值域與本套件其他處一致, 再以cint正規化後才可用於嚴格相等
    if (!isp0int(fileSize, { useLimitSafe: true })) {
        // console.log('invalid fileSize in payload')
        let r = {
            error: 'invalid fileSize in payload',
        }
        return r
    }
    fileSize = cint(fileSize)

    //bAllSize, 確認完整檔大小是否一致
    let bAllSize = false
    if (bAllExist) {
        // console.log(`check size for pathFile[${pathFile}]...`)

        //_fileSize
        let _fileSize = -1
        try {
            let stats = fs.statSync(pathFile)
            _fileSize = stats.size
        }
        catch (err) {
            //若是有檔案被佔用或鎖定、移動、被刪除等, 可能觸發EPERM: operation not permitted
            diags.push(genDiagRec('check total file size: statSync error', { path: pathFile }, err))
        }

        //bAllSize
        bAllSize = fileSize === _fileSize

        // console.log(`check size for pathFile[${pathFile}] done`, bAllSize)
    }

    //bAllHash, 確認完整檔hash值是否一致
    let bAllHash = false
    if (bAllExist && bAllSize) {
        // console.log(`check hash for pathFile[${pathFile}]...`)

        //bAllHash
        await fsGetFileXxHash(pathFile)
            .then((_fileHash) => {
                bAllHash = fileHash === _fileHash
            })
            .catch((err) => {
                diags.push(genDiagRec('check total file hash error', { path: pathFile, isFile: fsIsFile(pathFile) }, err))
                bAllHash = false
            })

        // console.log(`check hash for pathFile[${pathFile}] done`, bAllHash)
    }

    //slks, 若完整檔hash值不一致, 則紀錄各實存切片之代號(chunkIndex), 供前端就這些索引算雜湊後以 check-slices-hash 逐片確認
    //本階段只是「候選」而非「已確認」: 「這片已在伺服器上」之判定由第二階段之雜湊定奪, 本階段之大小述詞只排除結構上不可能之檔(0 byte、超過 sizeSlice)
    //why 不用 === sizeSlice(第十一輪 A3, 優化): 末片(fileSize 非 sizeSlice 之整數倍時)之合法大小小於 sizeSlice, 以 === 判定即結構上永不進候選,
    //每次續傳皆重送末片; 而被截斷之片與合法之短末片以大小不可分辨, 正是第二階段存在的理由, 不該由第一階段先篩掉(A 卷實測: 末片以雜湊問得出來, 只是不在候選內)
    let slks = []
    if (!bAllHash) {

        //names, 切片檔皆平放於pathUploadTemp下, 僅列舉第1層; 只取名稱, 不逐一取狀態
        //why 先比檔名才取狀態: 本套件不清理暫存夾, 對他檔逐一取狀態者(含wsemi之fsGetFilesInFolder), 耗時隨歷來上傳之檔數增加
        //須為startsWith而非indexOf(...)>=0: 後者使 <其他前綴><fileHash>_<n> 亦命中, 把它當成本檔之切片
        //資料夾不在或不可讀即拋, 與checkSlicesHash對同一失敗之處置一致
        let pfx = `${fileHash}_`
        let names = fs.readdirSync(pathUploadTemp).filter((name) => name.startsWith(pfx))
        // console.log('names', names)

        for (let name of names) {

            //b, 須為檔案且大小合理
            let b = false
            let pathSlice = path.resolve(pathUploadTemp, name)
            try {
                let stats = fs.statSync(pathSlice)
                b = stats.isFile() && stats.size > 0 && stats.size <= sizeSlice
            }
            catch (err) {
                //若是有檔案被佔用或鎖定、移動、被刪除等, 可能觸發EPERM: operation not permitted
                diags.push(genDiagRec('check each file size: statSync error', { path: pathSlice }, err))
            }

            //check
            if (b) {
                let i = last(sep(name, pfx))

                //check, 解析不出索引者略過而非拋錯
                //why: 原為 throw, 而同一函數之上方對「fileSize非法」是回 { error } —— 同一函數內兩種失敗兩種處置(對稱破缺, 見帳本R6);
                //且該例外會逸出至路由層, 使整個 check-total-hash 失敗。暫存夾內出現非本套件所產之同前綴檔案不應使去重整個中止,
                //略過即可(與 checkSlicesHash.mjs:43 對非法切片索引之 continue 一致)
                if (!isp0int(i)) {
                    diags.push(genDiagRec('skip file: can not parse chunk index', { name }))
                    continue
                }
                slks.push(cint(i))
            }

        }

    }
    // console.log('slks', slks)

    //bSls, 若完整檔hash值不一致, 則計算是否有任一切片有滿足切片大小
    let bSls = size(slks) > 0
    // console.log('bSls', bSls)

    //r
    let r = {
        path: pathFile,
        bAllExist,
        bAllSize,
        bAllHash,
        bSls,
        slks,
    }

    //diag, 有記錄才帶(無記錄者結果形狀與以往逐位相同)
    if (size(diags) > 0) {
        r.diag = diags
    }

    return r
}


export default checkTotalHash
