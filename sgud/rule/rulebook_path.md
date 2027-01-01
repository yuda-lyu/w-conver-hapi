# 規則帳本:路徑之判定與檔案狀態

本檔由 `rulebook_file.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### R35 路徑是否位於資料夾內一律以 wsemi 之 `isPathInside` 判定,不自寫;呼叫端交 `opt.path`(2026-11-30)

**規則**
1. 「路徑是否位於基準資料夾內」之判定,一律呼叫 wsemi 之 `isPathInside(fdBase, fp, { path })`(嚴格版:基準資料夾本身為外;兩路徑之根不同亦為外)。本庫不自寫分段比對,亦不以字串前綴判定(`startsWith(base + sep)` 於磁碟根目錄誤判;`startsWith('..')` 把名稱以 `..` 起首之子項判為在外)。若某站點需「基準資料夾本身亦為內」,寫為 `isPathInside(b, p, { path }) || <同一路徑之判定>`,不另寫比對。
2. **一律交 `opt.path`**:未給時 wsemi 於呼叫時以 `process.getBuiltinModule` 取執行平台之 `path`,Node 20.16、22.3 以前取不到而回 `false`(落點判定即一律拒絕)。client 交的是 nodejs 落檔分支以變數字串動態匯入之 `path`。**判定時用到檔案狀態者(`includeSelf`、`byFile`)另須交 `opt.fs`**(2027-01-01):`src/genIsInUploadTemp.mjs` 未交者於上述 Node 即拋錯,而拋錯者一律視為在暫存夾內,全部靜態檔皆得 404(實測)。client 之兩處只以字串判定,不需 `fs`。
3. `src/WConverhpClient.mjs` 亦被打包給瀏覽器:`isPathInside` 以靜態匯入引用,其前提是 wsemi 1.9.88 起該模組之匯入圖不含 Node 內建模組,故 `package.json` 之 wsemi 下限**不得低於 `^1.9.88`**;`path`、`fs`、`stream` 仍只以變數字串動態匯入,不得改為靜態匯入。
4. 基準以 `realpathSync` 正規化後傳入(`fdReal`),目標已存在而非一般檔案者(符號連結、目錄連結、資料夾)另拒(`lstatSync`):`isPathInside` 只判定字串,不存取檔案系統。資料夾於 2026-12-22 納入:改名至既存之資料夾必失敗,而 Windows 回 `EPERM`,與占用無從區分。
5. 本體寫入之暫存名(R27、R37)同樣須經落點判定,與正式名同一處一起判。

**盤點指令**
```bash
grep -nE "\.relative\(|startsWith\(\s*['\"\`]\.\.|startsWith\([^)]*\bsep\b" src/*.mjs   # 須為空
grep -nE "isPathInside" src/*.mjs   # 靜態匯入 2 處; 呼叫 6 次: client 1 行 2 次(落點判定: 正式名與暫存名, 皆帶 { path })、genIsInUploadTemp 3 行 4 次(皆帶 { path, fs }); 其餘為註解
grep -n '"wsemi"' package.json      # 下限不得低於 ^1.9.88
```

| 站點 | 用途 | 狀態 |
|---|---|---|
| `src/WConverhpClient.mjs` 之 `saveStreamToFile` | 下載檔名(已淨化,R19)落檔前之第二道防線 | 已套 |
| `src/genIsInUploadTemp.mjs`(4 次;2026-12-29 起於伺服器內,2027-01-01 抽出成檔並一律交 `path`、`fs`) | 某項目是否為上傳暫存夾本身或位於其內(R41) | 已套 |
| `src/isSafeId.mjs`、wsemi 之 `sanitizeFileName` | 識別字白名單、檔名淨化(皆非「是否位於資料夾內」之判定) | 不屬本條 |
| `src/checkSlicesHash.mjs`、`src/checkTotalHash.mjs` 之 `startsWith(<切片檔名前綴>)` | 切片檔名比對 | 不屬本條 |

**測試對照**:`test/api-pathTraversal.test.mjs` 之「落點判定(第二道防線)」(鏡像 `src/`、僅檔名淨化改為原樣回傳:`..foo`、`..`、`../x`、基準本身、子項、兄弟資料夾、絕對路徑在外、NUL、Windows 之大小寫與另一磁碟、`fdDownload` 為目錄連結);`test/unit-pathSafety.test.mjs`(所依賴之 `isPathInside` 語意,`path.win32`／`path.posix` 注入);`test/unit-toolgBuild.test.mjs`(瀏覽器產物表頭不依賴 Node 模組、執行期匯入只有 `fs`／`path`／`stream`;產物於 nodejs 下載落檔);規則 2 由「沒有 `process.getBuiltinModule` 時」之兩案守(`api-pathTraversal`、`unit-toolgBuild`);`test/unit-ruleSites.test.mjs` 之 R35(站點鎖與相依下限)。

---

### R39 讀不到狀態不等於不存在:以檔案有無決定後續者,讀不到即失敗(2026-12-25)

**狀態:2026-12-25 新立並套用(需求出處:跨套件盤查〔檔案狀態之判定〕)。站點 27:已改 14、刻意不改 13(2026-12-29 `.error` 之內容由不改移入已改),逐處見下二表。尚依賴外部者二項**:
- **內層之取狀態**(wsemi 之函數於本套件取得狀態之後自行再取者):
    - 改名(`fsRenameFileSafe`)與取雜湊(`fsGetFileXxHash`)2 處在 `retryOnBusy` 之內。wsemi 1.9.127 以前對讀不到者只回文字而沒有錯誤碼,本套件無從分辨可否重試,該次即失敗;1.9.128 起帶錯誤碼,由既有之重試涵蓋。
    - 合併切片(`fsMergeFiles`)**不重試**:切片讀不到一次,該次合併即以 `merge slices failed` 結束。1.9.128 起於併入任何切片之前先核對全部切片,此時失敗者切片皆在,再次上傳不須重傳切片;1.9.127 以前沒有此核對。
    - 對應之二案依已安裝之 wsemi 版本自動啟用。
- **worker 產物**:「合併結果之雜湊」一處在 `src/mergeSlices.mjs`,重建 `src/mergeSlices.wk.umd.js` 之後才於伺服器生效;是否已重建由 `unit-workerBundles` 之第三層判定(R14)。
- **worker 交回之拒絕原因**(2026-12-26):`src/mergeSlices.mjs` 於 `fsMergeFiles` 與取雜湊之失敗,原因為帶錯誤碼之 Error 者以 `toPlain` 改為一般物件 `{ message, code }` 才拒絕;字串與沒有錯誤碼之 Error(缺片)原樣。why:原因以 `postMessage` 交回主執行緒,Error 之自有屬性 `code` 於其間遺失(實測只留訊息),診斷 `merge slices error` 即無 `errCode`。`fsMergeFiles` 之失敗自 wsemi 1.9.128 起才帶錯誤碼,其前為字串。產物重建後於伺服器生效;`unit-workerBundles` 之 fixture「合併目標為資料夾」比對原始碼與產物交回之錯誤碼,以 1.9.128 以上執行而產物未重建者為紅。

**規則**
1. **以「檔案在不在」決定刪除、覆寫、重新合併、再次呼叫應用端或回終結狀態者,須分辨「不存在」與「讀不到」**:wsemi 之 `fsIsFile`、`fsIsFolder` 對取不到狀態者(權限、占用、開檔數過多)亦回 `false`,不得用於此類判定。一律經 `managerMergeSlices` 之 `hasFile`(wsemi `fsGetEntryKind` + `chkFsResult`):種類為 `file` 才是有;不存在、資料夾、連結與其他種類為沒有(同改前);取不到狀態者拋出。**例外:檔名過長(`ENAMETOOLONG`)為沒有**——這樣的檔不可能存在,重送也不會改變,須得終結之回答而非可重送之失敗(隊列段由請求端給,各段皆合格者組成之結果檔名仍可逾檔案系統之單一檔名上限)。
2. **讀取內容時亦同**:`readStored` 讀 `.ro` 時,`ENOENT`(判定有無之後被他方刪除)為未儲存;其餘讀取失敗為讀不到,以同一訊息拋出;內容毀損仍視為未儲存(重新消費)。`qGet` 讀 `.error` 之內容時同此(2026-12-29):`ENOENT` 為沒有失敗標記而續行其後之判定,其餘為讀不到。`verifyMerged` 讀合併檔算雜湊時同此:途中被移走者為不存在(查詢得 `no merge task`,合併請求則重新合併),其餘為讀不到。
3. **拋出者為固定訊息** `can not read the state of the upload files`(不含路徑),系統錯誤碼於 `err.code`,由伺服器輸出於診斷之 `errCode`(R33),不入事件與封包。伺服器之 `internal` 據以發恰一則 `error` 事件(以該訊息結尾)並回 `<mode> failed`(R5、R17),前端依重試原則重送。
4. **既有檔案一個位元組都不動**:不刪 `.done`／`.error`、不改寫 `.ro`、不登記合併中、不呼叫應用端。讀得到之後由重送自然接續,不另加重試或等待。合併請求須於驗證與刪除標記**之前**一併取合併檔、`.error`、`.done` 三者之狀態,任一讀不到即拋出;三者皆讀得到而於刪除標記時才讀不到者,先依 R37 重試,用盡以同一訊息拋出(此時 `.done` 可能已刪;合併檔、切片與 `.ro` 仍不動)。
5. **判定之先後不變,且只取走到之檔**:`merge-slices-get` 於 S3(`.ro`)、S5(`.error`)、合併檔、`.done` 逐一取狀態,前者已足以回覆時不取其後者,故讀不到與本次判定無關之檔不影響結果。
6. **合併已開始者改為就地重試**:切片於合併時逐片刪除,其後之讀不到無法由前端重送接續,放棄即整檔須重傳。故合併結果取雜湊、改名時原檔之狀態讀不到者皆依 R37 重試(7 次、約 3 秒);用盡者該次合併失敗(刪 `.merging`、寫 `.error`,前端得 `merge slices failed`),不另做「由 `.merging` 續作」。
7. **合併檔已完整就位者,只有「內容不符」才回終結狀態**:查詢途中之驗證,讀不到合併檔或 `.done` 寫不進去者皆拋出由前端重送,不回 `merge slices failed`。合併完成當下 `.done` 寫不進去者同此:先依 R37 重試(期間查詢回 merging;每次重試前重新核對合併檔,不符即終結,R18),用盡只記診斷 `can not write .done file`,不寫 `.error`、不刪合併檔,由下一次查詢或合併請求之驗證補寫。長期寫不進去或讀不到者,前端持續查詢而不以失敗結束(可給 `opt.signal`),伺服器每次查詢一則事件。

**why**:改前之後果逐站點實測如下(替身令指定檔之取狀態或讀取拋 `EPERM`、`EBUSY`、`EACCES`、`EMFILE`,四者相同)。

**盤點指令**
```bash
grep -nE "\bhasFile\(" src/managerMergeSlices.mjs | grep -vE ":\s*//"                          # 須為 9(push 3、get 4、刪除標記失敗後 1、驗證失敗後 1)
grep -nE "\b(fsRenameFileSafe|fsGetFileXxHash|fsMergeFiles|fsGetEntryKind|fsReadText)\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"   # 須為 7: 改名 1、合併 1、取檔案雜湊 3(checkTotalHash 刻意不改、managerMergeSlices、mergeSlices)、取狀態 1(hasFile)、讀 .error 之內容 1
grep -nE "\b(fsIsFile|fsIsFolder)\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"                # 須為 5: checkTotalHash 2、mergeSlices 1、WConverhpServer 2(皆刻意不改, 理由見下表)
grep -nE "\b(statSync|lstatSync|readFileSync|readdirSync|fsGetFilesInFolder)\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"   # 須為 8: 7 處見下二表, 另 genIsInUploadTemp 之 lstatSync 1(取不到狀態者視為在暫存夾內, R41)
```

**已改(14)**

| 站點(除另註者外皆在 `src/managerMergeSlices.mjs`) | 讀不到時,改前 | 改後 | 狀態 |
|---|---|---|---|
| `qPush` 之 `.error` | 失敗態被略過:受理本次合併並回 `queueId`,其後查詢得 `merge slices failed` | 拋出,不受理 | **已改** |
| `qPush` 之合併檔 | 刪除 `.done` 並重新合併;切片已於前次合併後刪除,故合併失敗並寫 `.error` | 拋出,不刪、不合併 | **已改** |
| `qPush` 之 `.done` | 合併檔內容不符者,驗證已寫入 `.error` 之後才於刪除時失敗;失敗之訊息帶伺服器路徑(事件),不帶錯誤碼 | 於驗證與刪除之前拋出 | **已改** |
| `removeStateFile`(刪除 `.done`、`.error`) | 占用類重試後以帶路徑之訊息拋出,不帶錯誤碼;開檔數過多者不重試 | 皆重試;用盡而仍讀不到者拋固定訊息。讀得到而刪不掉者訊息照舊(附路徑與原因),另帶錯誤碼 | **已改** |
| `verifyMerged` 之合併檔(於 `qPush`) | 以帶路徑之訊息拋出,不帶錯誤碼 | 拋固定訊息 | **已改** |
| `verifyMerged` 之合併檔(於 `qGet`) | 回終結之 `merge slices failed`,前端上傳以失敗結束 | 拋固定訊息 | **已改** |
| `renameFile` 之 `.merging`(合併完成後之改名) | 視為不存在,不重試即失敗;切片已刪,前端須重傳整檔 | 讀不到即重試;用盡才失敗。2027-01-01 起不另於改名前取狀態,由 wsemi `fsRenameFileSafe` 所回之錯誤碼判定;診斷之原因文字隨之為 `operation failed (code <錯誤碼>)`,錯誤碼與結局不變 | **已改** |
| `src/mergeSlices.mjs` 之合併結果取雜湊(worker) | 同上,不重試即失敗 | 重試;用盡才失敗 | **已改**(產物已於 2026-12-27 重建) |
| `qGet` 之 `.ro`(取狀態) | 視為未儲存:再次呼叫應用端並覆寫已儲存之結果 | 拋出 | **已改** |
| `readStored` 之讀取(`.ro` 內容) | 同上 | `ENOENT` 以外拋出 | **已改** |
| `qGet` 之 `.error` | 回 `no merge task`;與合併檔並存者略過失敗態而呼叫應用端 | 拋出 | **已改** |
| `qGet` 之 `.error` 內容 | 照回終結之失敗態而 `reason` 為空,前端上傳以失敗結束、伺服器 0 則事件(2026-12-29 前) | `ENOENT`(判定有無之後被移走)以外拋出,前端得再查;讀得到而內容為空者維持終結之失敗態 | **已改** |
| `qGet` 之合併檔 | 回終結之 `merged file already consumed` 或 `no merge task`,前端上傳以失敗結束 | 拋出 | **已改** |
| `qGet` 之 `.done` | 重新驗證並改寫 `.done` 後消費;合併檔已被應用端移走者回 `no merge task` | 拋出 | **已改** |

**刻意不改(13)**

| 站點 | 讀不到時 | 理由 |
|---|---|---|
| `src/checkTotalHash.mjs` 之 `bAllExist`(`fsIsFile`) | 視為無完整檔 → 前端重傳 | 本函數不寫入、不刪除;重傳之切片各以改名就位,合併由 `qPush` 把關(合併檔讀不到即拋出),既有資料不動 |
| 同檔之診斷細節(`fsIsFile`) | 診斷記為非檔案 | 只進診斷輸出 |
| 同檔之 `statSync` 二處(完整檔、各切片) | 視為大小不符 → 重傳 | 同第一列;另記診斷 |
| 同檔之 `fsGetFileXxHash`(完整檔) | 視為雜湊不符 → 重傳 | 同第一列;另記診斷 |
| 同檔之 `readdirSync` | 列不出即拋出 | 已為失敗(`check-total-hash failed`);所列只供續傳之候選 |
| `src/checkSlicesHash.mjs` 之 `readdirSync` | 拋出 | 已為失敗 |
| 同檔之 `readFileSync` | 該片不列入已有 → 只重傳該片 | 重傳者以改名覆蓋同一片之同一內容,占用時依 R37 重試或失敗 |
| `src/mergeSlices.mjs` 之 `fsIsFile`(各切片) | 視為缺片 → 合併失敗 | 失敗方向正確:此檢查於併入之前逐片做完,此時切片皆在,以 `.error` 終結後可重新合併 |
| 同檔之 `fsMergeFiles`(切片合併) | 該次合併失敗,不重試 | 切片逐片併入即刪以省磁碟空間,為既有取捨;第 2 片以後於併入途中才讀不到者,先前之切片已刪,前端須重傳(已傳之其餘切片可續用)。wsemi 1.9.128 起先核對全部切片,此時失敗者切片皆在 |
| `deleteFile` 刪除合併失敗後之 `.merging` | 依 R37 重試後只記診斷 | 不決定任何狀態;殘留者於下次合併時覆寫 |
| `src/WConverhpServer.mjs` 建構期之 `fsIsFolder` | 進入建立資料夾,建立失敗者發一則建構期事件 | 建立既存之資料夾不改動其內容 |
| 同檔 `/slc` 改名之 `canRetry`(`fsIsFolder`) | 視為占用而照常重試改名 | 改名至資料夾必失敗,只多等重試之時間,不刪除、不覆寫 |
| `src/WConverhpClient.mjs` 下載落點之 `lstatSync` | 略過「非一般檔案即拒絕」之預檢,照常下載 | 覆寫同名檔為下載之既定行為;落檔一律為改名,不寫入連結所指之處,目標為資料夾或目錄連結者改名失敗(舊內容不動) |

**應用端之拒絕值**:`merge-slices-get` 之失敗有應用端之拒絕值(原樣交回前端、0 則事件)與套件自身之失敗(一則事件、固定訊息)兩種來源,以 `wrapAppReject` 包裝之參照識別(R29),不看其形狀;包裝之登記在模組層,因同一隊列之併發查詢可來自指向同一暫存夾之另一實例。

**機械化保護**:`test/unit-mergeUnreadable.test.mjs`(各站點 × 四種錯誤碼:拋出固定訊息與系統碼、全部檔案逐位不變、應用端 0 次、恢復後得正確結果;合併完成後之改名、雜湊與寫 `.done` 之重試與用盡、刪除標記時才讀不到、驗證途中被移走、檔名過長;對照:真的不存在、內容毀損、為資料夾;刻意不改者之資料不變)、`test/api-mergeUnreadable.test.mjs`(封包、事件與診斷之錯誤碼、應用端之拒絕值原樣且 0 則事件、併發共用、真前端於合併檔／`.done`／已儲存之結果暫時讀不到時重送後取得正確結果且應用端只被呼叫 1 次、改名前讀不到 1 次、`.done` 寫不進去 1 次與至重試用盡時首次上傳即成功)、`test/unit-ruleSites.test.mjs` 之 R39(站點鎖)。

---

### R43 使用端所給之相對路徑於呼叫當下定案(2027-01-01)

**狀態:2027-01-01 新立並套用(需求出處:跨套件規格〈路徑於呼叫當下定案〉)。站點 4,缺口 0;已知限制 1**

**規則**
1. 使用端所給之路徑,於其交出之當下(建構伺服器、呼叫 `download`、呼叫 `genIsInUploadTemp`)即以 `path.resolve` 轉為絕對路徑,其後之讀、寫、判定只用該絕對路徑。轉換須在第一個 `await` 之前:其後才轉者,工作目錄可能已被切換。
2. **先檢核原字串,再轉**:`path.resolve('')` 即工作目錄,純空白者成為其下之空白名稱,先轉即檢不出。無效者不轉。
3. 訊息、事件一律用使用端所給之原字串,不因轉換而改為絕對路徑;絕對路徑只用於存取檔案系統。
4. `pathUploadTemp` 之預設、檢核與定案只在 `src/readPathUploadTemp.mjs`:伺服器與 `genIsInUploadTemp` 對同一個值須得同一個資料夾,否則暫存夾之內容即可由網址取得。
5. **含 `..` 而途中有連結者**:一律依字面消去(`path.resolve`)。Windows 之檔案系統本即如此;其他平台原由作業系統沿連結走訪後才取上層,故 `連結/../x` 於 2027-01-01 起指向連結所在之夾內之 `x`,不是連結目標之上層之 `x`。
6. 前端之 `fdDownload` 以 `process.getBuiltinModule('path')` 同步取得 `path`(client 亦打包給瀏覽器,不得靜態匯入 Node 內建模組,R35;動態匯入為非同步,不合規則 1)。
7. 日後新增路徑類之選項或參數者,同此處置並登記於下表。

**why**:相對路徑留到每次存取才解析者,使用端於其後切換工作目錄(`process.chdir`)即讀寫另一個資料夾。實測(建構後切換到另有同名資料夾之處):切片寫到後者,該處之同名檔案被當成已收妥之切片;靜態檔由後者送出;暫存夾在靜態夾內者,R41 之判定以新工作目錄解析暫存夾而判為在外,其內容可由網址取得。

**盤點指令**
```bash
grep -nE "\./uploadTemp" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"        # 須為 1: readPathUploadTemp(預設之唯一出處)
grep -n "get(opt, 'pathUploadTemp'" src/*.mjs                              # 須為 1: 伺服器, 經 readPathUploadTemp
grep -nE "\bpathUploadTempGiven\b" src/WConverhpServer.mjs | grep -vE "^[0-9]+:\s*//"   # 須為 3: 定義、建立失敗之訊息、genIsInUploadTemp 之引數
grep -nE "path\.resolve\((given|pathStaticFiles)\)|getBuiltinModule\('path'\)\.resolve\(" src/*.mjs   # 須為 4: 下表各站點; 其餘之 path.resolve 皆以已定案者為基準
```

| 站點 | 定案之時點 | 狀態 |
|---|---|---|
| `opt.pathUploadTemp`(`WConverhpServer`;worker 與合併佇列皆收絕對路徑)與 `genIsInUploadTemp` 之第 1 引數 | `readPathUploadTemp`:建構當下、呼叫當下 | 已套 |
| `opt.pathStaticFiles`(`WConverhpServer`;交給 inert 者,其於每次請求才解析相對路徑) | 建構當下 | 已套 |
| `genIsInUploadTemp` 之第 2 引數 | 呼叫當下;其所產生之判定函數收相對之項目路徑者,以此靜態夾為準 | 已套 |
| `download` 之 `opt.fdDownload`(`downloadNodejs`) | 呼叫當下,檢核之後、第一個 `await` 之前 | 已套 |

**已知限制**:沒有 `process.getBuiltinModule` 之 Node(20.16、22.3 以前),`fdDownload` 維持原字串而於落檔時才解析,同 2027-01-01 以前。

**機械化保護**:`test/api-pathFixedAtCall.test.mjs`(以子行程於甲夾呼叫後立即切換到放有同名項目之乙夾:上傳、靜態檔、暫存夾在靜態夾內、下載、`genIsInUploadTemp`;斷言結果在甲夾且乙夾逐位不變;對照:絕對路徑與切換無關)、`test/unit-ruleSites.test.mjs` 之 R43(先檢核再轉、站點、原字串之用處、`fdDownload` 於第一個 `await` 之前)。

---
