# 現況(state)

本檔記**當前已開發功能之最新狀態**(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本);**只記現況、不寫過程**(過程寫入 `sgud/exp/experience.md`)。接續工作先讀本檔。

歷輪驗證紀錄:`sgud/state/state_rounds_20261222.md`(2026-10-29～2026-12-23 各輪,逐字搬出;需要某輪細節時才 Grep)。套件版本以 `package.json` 為準;`dist/`、`docs/` 於發布時自動產製。

## 功能現況

| 功能 | 狀態 | 規則帳本 | 主要測試檔 |
|---|---|---|---|
| 伺服端(`WConverhpServer`):execute / upload(切片、合併佇列、去重、續傳) / download / handler / error 事件,verifyConn,曝露與存取控制選項,建構期失敗以 error 事件通知 | 完成 | R1–R29 | `api-*`(見 `test/`) |
| **伺服端就緒 `wsv.ready`**(Promise,恆 resolve:true 已監聽且建構期事件已派發、false 啟動/路由註冊失敗) | 完成(2026-10-29 新增,對外 API 擴充,未傳參數之既有行為不變) | R30 | `api-serverReady` |
| **上傳暫存片與合併之原子落檔**(`/slc` 各請求寫 `slc-<packageId>_<序號>-<唯一碼>.tmp`,寫完改名為 `<packageId>_<序號>` 後才回成功;合併亦先寫 `.merging` 再改名;占用類錯誤經 `src/retryOnBusy.mjs` 非同步重試 7 次、合計約 3.2 秒,用盡走原失敗通道;晚於 2.1.87 者另含開檔數過多〔`EMFILE`、`ENFILE`〕,合併完成後取雜湊、改名前讀不到與 `.done` 寫不進去者亦重試;刪除自己之暫存檔者晚於 2.1.86 另於背景續試 3 次、合計約 25.6 秒) | 完成(晚於 2.1.85,帳本 R37):中斷、超限、寫入失敗、改名失敗只刪自己之暫存檔,已傳成功之片不受同片之另一請求影響 | R37、R18、R17 | `api-sliceParallel`(29 案,含 15 格狀態組合表)、`unit-mergeBusy`、`unit-retryOnBusy`、`api-sliceAbort` |
| **驗證通過前不讀本體**(六路由與 `serverHapi` 外掛模式:`admit` → 收本體 → 解析 → 參數檢核;`/main` 與控制類三路由共用 `readBody`,控制類經 `readControl`、`parseControlPacket`) | 完成(晚於 2.1.85,帳本 R38):控制類之本體上限為 `sizeMsg` 與固定值(`/ulctr` 16MB、`/dwgfn` 與 `/dw` 64KB)之小者;超過上限者亦先經驗證(晚於 2.1.86):未通過者不論 `Content-Type` 皆回 `permission denied` 而不收本體,通過者收下並丟棄剩餘本體(最多 60 秒)後回 413(給 `serverHapi` 時為一般回應,不是 Boom);`Content-Length` 大於 2^53−1 者於驗證之前即回 413 並關閉連線(大於 2^64−1 者由 Node 回 400);`/main`、`/slc` 不看 `Content-Type`;外部伺服器之 `routes.payload` 不影響五條 POST 路由,其 `routes.ext.onPreAuth` 照常執行,以 `server.rules` 回傳之 `ext.onPreAuth` 不作用於五條 POST 路由;**自建伺服器之未命中請求**(方法或路徑不合、路徑不合法)於收取本體之前即回與 hapi 相同之 404、400 並關閉本體未收完之連線,外部 `serverHapi` 者由宿主負責;`Cookie` 標頭不合格式者由 hapi 於驗證前回 400;不解壓、只收頂層為物件之 JSON,其餘(含不是有效 UTF-8 者,晚於 2.1.89)回 `invalid request packet`;未通過驗證者 0 則事件;`verifyConn` 所收 `req.payload` 為未讀取之串流 | R38、R6、R12 | `api-verifyBeforeBody`、`api-overLimit`、`api-missRoute`、`api-controlBody`、`api-abortDuringAdmit`、`api-mainMaxBytes`、`api-payloadParseFail` |
| **`upload` 事件帶 `token`**(`check-total-hash` 去重與 `merge-slices-get` 合併完成兩處,來源同 `download` 事件) | 完成(晚於 2.1.85):以雜湊與大小即可對應既有合併檔,應用端須以 `token` 反查身分決定是否受理;`token` 為不可列舉之欄位,應用端把整個輸入回覆或印出時不含它;去重範圍不變(跨使用者共用) | R38〈破壞性變更紀錄〉 | `api-uploadToken` |
| **`pathUploadTemp` 給了而無效**(非字串、空白、含 NUL) | 完成(晚於 2.1.85,帳本 R26):不改寫預設夾、不建任何夾,建構期發一則 error 事件,上傳兩入口固定回 `upload is unavailable` 並標示不可重試(前端立即失敗);未給者維持 `./uploadTemp`;可為指向既有資料夾之目錄連結(晚於 2.1.89;目標不存在之連結仍為建立失敗);一個暫存夾只供一個行程之一個伺服器使用,同一行程載入兩份套件而共用一夾者不互相破壞(帳本 R18 規則⑤),跨行程不加鎖 | R26、R18 | `api-optionsFailClosed`、`api-noRetry`、`api-staticUploadTemp`、`unit-mergeTwoCopies` |
| **使用端所給之相對路徑於呼叫當下定案**(`src/readPathUploadTemp.mjs`;建構子之 `pathStaticFiles`;前端 `download` 之 `fdDownload`) | 完成(晚於 2.1.92,帳本 R43):先檢核原字串再轉為絕對路徑,其後切換工作目錄不影響;錯誤訊息內之路徑為使用端所給之原字串;沒有 `process.getBuiltinModule` 之 Node(20.16、22.3 以前)之 `fdDownload` 仍於寫檔時才解析 | R43 | `api-pathFixedAtCall`(13 案)、`unit-ruleSites` R43 |
| **靜態檔之路由不提供上傳暫存夾**(`src/genIsInUploadTemp.mjs`、`src/WConverhpServer.mjs` 之 `preStatic`) | 完成(晚於 2.1.89,帳本 R41):`pathUploadTemp` 本身與其內任何項目之網址,回應同檔案不存在者;`pathStaticFiles` 包含或等於它者照常建構;外部 `serverHapi` 之靜態檔由宿主負責,判定函數 `genIsInUploadTemp(pathUploadTemp, pathStaticFiles)` 可供其匯入(晚於 2.1.92;README〈自行提供靜態檔案〉) | R41 | `api-staticUploadTemp`、`unit-genIsInUploadTemp`、`unit-ruleSites` R41 |
| **停止伺服器時收尾背景工作**(`wsv.stop`) | 完成(晚於 2.1.89,帳本 R42):等待 `delayForSlice` 之切片回應立即送出、不啟動新合併、等候進行中之合併,與在途請求合計約 5 秒,逾時者一則 `error` 事件而不強制終止;停止失敗之 `error` 事件以第 2 引數附遮罩後之原錯誤(晚於 2.1.92);宿主自行停止外部 `serverHapi` 者不適用 | R42、R13 | `api-serverStop`、`unit-ruleSites` R42 |
| **前端 `opt.url` 之檢核與 `opt.tokenTimeoutMs`** | 完成(晚於 2.1.89):`url` 給了而無效者於建構時以固定訊息同步拋錯,不改連預設網址;`url` 含帳號或密碼者、`apiName` 使請求改往另一主機者亦同;協定後不是恰兩個斜線者亦為無效(晚於 2.1.92,wsemi `isHttpUrl`);等候 `getToken` 逾 `tokenTimeoutMs`(預設 10000)者該次嘗試以 `getToken timeout` 失敗並照常重試;token 含不能放入 HTTP 標頭之字元者為該次嘗試失敗(固定訊息,照常重試,不送出);`fileId` 含不成對之代理字元者以固定訊息拒絕而不重試 | R26、R27、R5 | `api-clientInput`、`api-hostileValueProbe` |
| **回傳值序列化後會消失者得 `null`**(`src/canonProtocolValue.mjs`) | 完成(晚於 2.1.89):`execute`、`upload` 之回傳值與已儲存之結果一致,含 `toJSON` 回傳 `undefined`、函數、Symbol 者;`toJSON` 呼叫次數不變 | R6 | `api-vanishingOutput` |
| 前端(`WConverhpClient`):execute / upload / download,重試(retryMain/Upload/Download),中止(`opt.signal`) | 完成;`opt.signal` 只收真正之 `AbortSignal`(含他窗框者;晚於 2.1.92,wsemi `isAbortSignal`) | R27、R29 | `api-clientAbort`、`api-clientOutcomeShapes`… |
| **上傳輸入已無法讀取者**(選檔後檔案被刪除、清空、改寫) | 完成(晚於 2.1.86):雜湊直接對傳入之 Blob 計算,讀取失敗即以讀取錯誤拒絕,不再以 0 位元組回報成功;切片送出失敗時實際試讀該片,讀不到即拒絕;皆不重試、恰一則 error 事件;網路錯誤而檔案仍讀得到者照常重試 | R29、R5 | `api-uploadUnreadable`、`e2e-upload` |
| **讀不到狀態不等於不存在**(`src/managerMergeSlices.mjs` 之 `hasFile`、`readStored`、`verifyMerged`;取雜湊經 wsemi `fsGetFileXxHash`) | 完成(晚於 2.1.87,帳本 R39):合併請求與查詢時,合併檔、`.done`、`.error`、`.q<隊列>.ro` 任一讀不到(權限、占用、開檔數過多;含驗證途中之合併檔)即以固定訊息失敗,不刪除合併檔與切片、不重新合併、不改寫已儲存之結果、不再次觸發 `upload`;只有內容不符才回終結狀態;檔名過長者視為不存在;前端得 `merge-slices-push failed`／`merge-slices-get failed` 並照常重送,伺服器每次請求一則 `error` 事件(以 `can not read the state of the upload files` 結尾)與一則診斷(`upload-controller … error`,帶 `errCode`);`merge-slices-get` 之應用端拒絕值照舊原樣交回、0 則事件與診斷;`.error` 之內容讀不到者同此處置(晚於 2.1.89;其前視為終結)。合併已完成而 `.done` 寫不進去者就地重試,每次重試前重新核對合併檔(`verifyAndMark`,帳本 R18;期間被改動者以 `merge slices failed` 終結、應用端 0 次,被移走者為不存在),用盡只記一則診斷(`can not write .done file`),不寫 `.error`、不回終結狀態,由其後之查詢或重送驗證內容後補寫;長期寫不進去時前端持續查詢而不終結,可用 `opt.signal` 中止。`src/mergeSlices.mjs` 已改,`src/mergeSlices.wk.umd.js` 已於 2026-12-27 重建,「合併結果取雜湊之重試」於伺服器生效(是否已重建看 `unit-workerBundles` 第三層;重建須以 wsemi 1.9.128 以上,驗證見 `checkMergeHandles`);內層取狀態中改名、取雜湊 2 處由既有之重試涵蓋,待 wsemi 1.9.128 以上生效,`fsMergeFiles` 不重試,wsemi 1.9.128 起於併入前先核對全部切片;合併與取雜湊失敗之系統錯誤碼由 worker 以一般物件交回而列於診斷 `merge slices error`(同待產物重建;帳本 R39) | R39、R37、R18、R33、R17、R5 | `unit-mergeUnreadable`(112 案,其中 3 案依 wsemi 版本啟用)、`api-mergeUnreadable`(18 案)、`unit-retryOnBusy`、`unit-ruleSites` R39 與 R18、`unit-workerBundles` |
| **應用端交出之串流開啟或關閉失敗時,服務照常**(`src/WConverhpServer.mjs` 之 `takeStreamRead`、`holdStreamRead`、`dropStreamRead`) | 完成(晚於 2.1.87,帳本 R40):`streamRead` 於應用端交出之當下讀取一次並掛監聽,同一串流物件只掛一次;應用端之串流只由本套件關閉(`destroyStreamRead`,含 `HEAD`)或經 `stream.pipeline`,不直接交給 hapi;本套件自行取用之 `on`、`destroy` 不可用、拋錯或回傳拒絕之 Promise 者略過,監聽沒有掛上者改以 `EventEmitter` 之 `on` 掛上;`pipe` 無從判定者,是 Node 之 `Readable` 即關閉;一次 `download` 事件只採用第一次之 `pm.resolve` 或 `pm.reject`,其後交出之串流由本套件關閉(與採用者為同一串流者除外);取檔名、`HEAD` 與回錯誤封包者,回應與 `error` 事件同正常之串流 | R40、R36、R1 | `api-downloadStreamFail`(229 案)、`api-downloadShape`、`unit-ruleSites` R40 |
| **切片序號與總數之格式**(`/slc` 標頭、`/ulctr` 之 `chunkTotal`) | 完成(晚於 2.1.86):一律經 `parseCount`,只收十進位非負安全整數之字面;`1e3`、`0x10`、前導零、小數、空白等拒絕並標示不可重試 | R4 | `api-sliceNumbers` |
| **回應不由 hapi 壓縮** | 完成(晚於 2.1.92,帳本 R7):寫 `Content-Length` 之三處皆同時寫 `Content-Encoding: identity`,下載進度不受所裝 `mime-db` 版本影響 | R7、R2 | `api-executeProgress`、`unit-ruleSites` R2 |
| **回前端之錯誤訊息為固定文字** | 完成(晚於 2.1.86):`mode` 無效、切片寫入失敗、切片接收中斷三則不再帶請求值、識別碼、底層訊息;切片接收時未預期之例外亦回固定訊息、發一則事件並收掉寫入串流與暫存檔,其後不再計數,剩餘本體收完(最多 60 秒)才回應(`/main` 與控制類三路由之收取處同,由 hapi 回 500);細節只在 error 事件與診斷 | R17、R10、R38 | `api-replyFixedMessage` |
| **`/main` 之元素數上限 `opt.maxNodes`**(預設 5000000) | 完成(晚於 2.1.86):解析前判定,超過者回 `too many elements in payload`、不可重試、一則事件;控制類三路由無元素數上限(見〈已知限制〉) | R38、R12 | `api-maxNodes` |
| **單檔大小上限 `opt.maxSizeUpload`**(預設不限) | 完成(晚於 2.1.86):`check-total-hash` 以檔案大小、`/slc` 與 `merge-slices-push` 以切片總數判定,於任何落檔之前回 `file is too large`、不可重試、0 則事件;值與請求所帶之 `fileSize` 皆以 `iseint` 判定(與其餘整數選項相同,十進位之數字字串亦收,十六、八、二進位字串為無效),選項給了而無效者上傳兩入口一律拒絕並告知 | R4、R26、R38 | `api-maxSizeUpload`、`api-optionsFailClosed` |
| **`verifyConn` 之時限與未設定之提示** | 完成(晚於 2.1.86):逾 `opt.checkTimeoutMs`(預設 10000)未得結果即拒絕;`verifyConn` 之回傳值不是布林者一律等候(晚於 2.1.87;任何型別標籤之 Promise 與 thenable 皆同),等得恰為 `true` 才放行;未給 `verifyConn` 時建構期輸出一則警告(`funLog` 或 console,不發事件),明給函數即無;未落定之 Promise 會使行程於 `stop()` 後最長延後該時限才結束(JSDoc 已註明;見 `sgud/feedback/feedback.md` #25) | R12、R26、R33 | `api-verifyTimeout`、`api-optionsNotice` |
| **執行參數選項之檢核**(`port`、`apiName`、`tokenType`、`sizeSlice`、`sizeMsg`、`maxNodes`、`delayForSlice`、`checkTimeoutMs`) | 完成(晚於 2.1.86):經 wsemi `getOptReader`;無效者照舊改用預設,`opt.debug` 為 true 時逐鍵提示(含未宣告之鍵),同一鍵每行程一次、不含傳入值;只套伺服端 | R4 | `api-optionsNotice`、`api-optionsRange`、`api-optionsNumericString` |
| **nodejs 端下載之原子落檔**(`saveStreamToFile`:同夾暫存名 `w-conver-hapi-<唯一碼>.tmp`,`pipeline` 成功後改名) | 完成(晚於 2.1.85,帳本 R37):中途失敗、中止、改名失敗時舊檔逐位不變且無暫存殘留;目標被占用逾重試上限即 reject,不就地覆寫;`fdDownload` 無效者於入口以固定訊息 reject、不進重試 | R37、R35、R27 | `api-downloadAtomic`(17 案)、`api-downloadAbort` |
| **前端觀察回調 `opt.onTrace`**(重試退避 `retry-wait`/`retry`、合併輪詢 `poll-tick`/`poll-result`/`poll-stop`) | 完成(2026-10-29 新增;未傳時行為與效能不變;單一擁有者 `wsemi/src/getTrace.mjs`) | R30 | `api-clientTrace` |
| 測試以事件/可觀察條件同步(非等待毫秒) | 完成(本輪範圍:鉤子 45 檔 + 輔助 3 + 直接 C 20 案 + (d) 6 案);A 類否定窗與 B 輪詢上限刻意不動 | R30 | 見 R30 站點表 |
| **發布與建置腳本**(`toolg/`,依 dspec〈自有套件之發布與建置腳本〉) | 完成(2026-11-02 改回標準寫法):`addVersion`/`modifyReadme`/`cleanFolder` 一行呼叫 w-package-tools;`gDistRollupWorkerFuncs.mjs`(`rollupWorkerCore` 產 `src/{checkTotalHash,checkSlicesHash,mergeSlices}.wk.umd.js`)→ `gDistRollup.mjs`(`rollupFile` 產 `dist/w-conver-hapi-{server,client}.umd.js`),列序見 `script.txt`(使用者所有)。套件無自創建置規則 | R14 | `unit-toolgBuild`(副本+指定 cwd 執行)、`unit-workerBundles` |
| **測試埠配發**(`test/tools/ports.mjs`、`test/tools/portsAlloc.mjs`) | 完成(2026-11-05,規格 `dspec/e2e埠與多套件同跑.md` E8):**不再有任何固定的監聽埠**,`alloc` 只登記每檔個數,`portOf` 首次取用時以同步子行程向作業系統要埠(`listen(0)`)並到跨行程認領登錄認領;`reserved.closed` 改為「向作業系統要一個後釋放、從不綁定」;「port 非法取預設 8080」一案改以攔截 `listen` 引數判斷、實際綁埠 0。產品碼未動 | R24 | `unit-ports`(12 案)、`api-optionsRange`、`api-executeError` |
| **測試啟動瀏覽器一律經 w-playwright**(`test/tools/e2e-setup.mjs` 之 `launchBrowser` → `wpw.launchChromium({ headless: true })`) | 完成(2026-11-13):啟動點全集 1 處,4 個 e2e 檔(共 43 案,每案一個 fresh browser)皆經它;無頭、不指定通道,即 Playwright 受管之 headless shell(不觸發 Chromium 之 LogonUser);`playwright` 自 `package.json` 移除。受管瀏覽器取得 `await wpw.ensureChromium()`(README〈Testing〉);`autoInstall` 刻意不開。產品碼未動 | R31 | `unit-pwWiring`(6 案,不啟動瀏覽器)、`e2e-abort`、`e2e-download`、`e2e-execute`、`e2e-upload` |
| **不可讀值之探針**(wsemi `chkReadable`;`src/encodeStrict.mjs` 為序列化唯一入口) | 完成(晚於 2.1.89 改用 wsemi 之函數,自寫之 `src/probeReadable.mjs` 已刪,差異見帳本 R32):序列化各站點(伺服端 `encodeOut`、`managerMergeSlices` 之 `consume`、前端 `sendPkg`)經 `encodeStrict`〔深探,大量資料時編碼約為原來之 1.6～1.9 倍,見 `sgud/feedback/feedback.md` #28〕;下載欄位(`validDownloadField`)、串流辨識(`hasPipe`、具體化階段)經淺探 | R32、R3(站點收斂) | `unit-encodeStrict`(22 案)、`api-hostileValueProbe`(行為表,219 案)、`api-hostileErrorValues` |
| **診斷輸出(console)不印資料值**(前後端皆經單一出口 `diag`〔wsemi `getDiag`〕;wsemi `pickDiagOpt` 為 `logDetail`/`funLog` 單一讀取點;worker 不寫 console,診斷以 `r.diag` 回傳) | 完成(2026-11-24,帳本 R33):預設只輸出固定詞彙與安全摘要(`{ errType, errCode }`、`{ msgShape }`、`chunkNo/chunkTotal`),不輸出回應物件、錯誤原文、堆疊、請求值、路徑;**新增公開選項 `opt.logDetail`、`opt.funLog`**(前後端建構子;未給則行為即為上述預設,不需使用端改碼;`funLog` 給函數時全部診斷改交它,`() => {}` 即關閉 console);重試提示與啟動訊息字樣不變;error 事件與回前端訊息不變 | R33(取代 R16)、R27(console 出口) | `api-consoleNoValues`(24 案)、`unit-consoleDiag`(10 案)、`e2e-consoleNoValues`(7 案,真 Chromium;同日依 e2e 技能重寫)、`unit-ruleSites` R33 |
| **上傳暫存夾切片列舉僅第 1 層,只查詢檔名相關者**(`src/checkTotalHash.mjs`;伺服器實際執行 `checkTotalHash.wk.umd.js`) | 完成(晚於 2.1.89 改為先以檔名篩選才取狀態,耗時不隨夾內無關檔數增加:20,000 檔時由約 500 毫秒降為約 40 毫秒):子資料夾內之同前綴檔不計入 `slks`;產物已重建 | R34、R14 | `unit-checkTotalHashLevel`(7 案)、`unit-workerBundles` |
| **下載落檔之路徑內判定**(`WConverhpClient` 之 `saveStreamToFile`:wsemi `isPathInside`,以 `realpathSync` 正規化後之 `fdDownload` 為基準,基準本身為外;目標為符號連結另拒;靜態匯入並交 `opt.path`,瀏覽器打包不含 Node 模組依賴) | 完成(2026-11-30,帳本 R35;本庫無本地複本、無其他自寫之路徑內判定;相依下限 `wsemi ^1.9.88`) | R35、R19 | `api-pathTraversal`、`unit-pathSafety`、`unit-toolgBuild`(表頭與產物下載)、`unit-ruleSites` R35 |
| **使用端交來之函數型值**(wsemi `isCallbackFun`:可讀且非 async generator;`verifyConn`、`getToken`、`cbProgress`、`onTrace` 經之;下載串流之 `destroy` 只讀一次、只呼叫判定過之值) | 完成(2026-12-03,帳本 R36;對外行為與上一版之差只在合成形狀〔見帳本〈破壞性變更紀錄〉〕);`cbProgress` 之拋錯與所回傳之 Promise 遭拒絕者合計只報首次一則 `error` 事件,不等候、不影響結果(晚於 2.1.87,帳本 R13) | R36、R13 | `api-callbackOptions`(122 案)、`unit-isCallbackFun`(15 案)、`unit-ruleSites` R36 |
| **合併用 worker 產物重建後之驗證**(`test/tools/checkMergeHandles.mjs`) | 完成(2026-12-25):連續合併指定次數(預設 300),列舉每次完成後本行程仍指向合併結果檔之檔案代碼並計殘留次數;用法見檔頭,每次重建產物後執行 | R14 | `unit-checkMergeHandles`(5 案,驗其列舉與計數) |
| **差分探測工具**(`test/tools/probeDiff.mjs`) | 完成(2026-11-19):同一組「不可讀形狀 × 注入點」585 格,對「舊版 wsemi + 改動前 src」「新版 + 改動前 src」「新版 + 改動後 src」取結果比對;用法見檔頭與 `sgud/exp/experience.md` E54 | R32(如何找到站點) | 無(工具,非測試) |

## 最近一次驗證

### 2027-01-01(晚於 2.1.92;wsemi 1.9.135)
- **改動**:使用端所給之相對路徑於呼叫當下定案(R43);靜態檔之暫存夾判定抽出為 `genIsInUploadTemp` 並匯出(R41);`stop` 失敗之 `error` 事件附遮罩後之原錯誤;`/main` 之回應固定不壓縮(R7);網址、回調、中止信號、檔名、取雜湊、讀檔改用 wsemi 之函數,三支自寫模組刪除
- **全套** `npm test`:1937 passing、1 pending、0 failing(含瀏覽器端,9 分);pending 為 `api-staticUploadTemp` 之索引頁經檔案連結一案(本機沒有建立檔案連結之權限)
- **修前紅**:以改前之 `src` 跑改後之 7 個測試檔(415 案),21 案轉紅
- **變異檢查**:改動列全部跑過,存活者皆已補案或附等價之證據;非 Windows 分支於 Linux 容器逐項變異
- **新舊版互通**:改前版與本版互為兩端之四種組合,執行、上傳、再次上傳、下載、拒絕之結果相同
- **Linux**(容器,Node 24):路徑定案、暫存夾判定、下載進度各檔全綠;判定函數與改寫前逐格比對 4,104 格無差異
- **未驗**:macOS 未實跑;Node 20.16、22.3 以前以移除 `process.getBuiltinModule` 模擬;`dist/`、`docs/` 未重建(發布時產製)

### 2026-12-30(配合 wsemi 1.9.130,晚於 2.1.91)
- **改動**:全部型別陣列、`DataView`、`Buffer` 往返後保持原型別(由 wsemi 提供);`opt.maxNodes` 不計入其元素(文件與測試配合)
- **全套** `npm test`:1873 passing、1 pending、0 failing(含瀏覽器端)
- **修前紅**:以 wsemi 1.9.129 跑改後之測試,2 案轉紅

### 2026-12-29(第五批外審,晚於 2.1.90;wsemi 1.9.129)
- **改動**:靜態檔途中有連結而實際位置取不到者視為在上傳暫存夾內(R41);`pm.resolve` 只採用第一次交出者,其後之值不讀取(三事件一致,R40);README 補正 `apiName`、裝置名、瀏覽器下載時第二次取得權杖三處說明
- **全套** `npm test`:1873 passing、1 pending、0 failing(含瀏覽器端)
- **植入錯誤** 5 種(實際位置取不到之三種誤判、再次交出仍讀取、再次交出不處置其串流)皆轉紅

### 2026-12-29(外審修正輪,晚於 2.1.89;wsemi 1.9.129)

- **全套**(含 5 個 e2e 檔):1870 passing、1 pending、0 failing(Windows,Node 26,7 分);pending 為 `api-staticUploadTemp` 之索引頁經檔案連結一案(本機沒有建立檔案連結之權限)。
- **改前之程式**:本輪新增與改寫之 14 個測試檔皆有案轉紅;變異檢查之存活者皆已補案或附等價之推演。
- **新舊版互通**:2.1.89 與本版各作伺服器與前端之四種組合,執行、上傳、再次上傳、續傳、下載之結果相同,兩端 0 則 `error`。
- **三支 worker 產物已重建**(`checkTotalHash`、`checkSlicesHash`;`mergeSlices` 因 w-package-tools 1.1.47 之 worker 樣板一併重建):`unit-workerBundles` 全綠。
- **未驗**:Linux、macOS 未實跑;掛載點型目錄連結未驗;真實之占用與權限以替身模擬;`dist/`、`docs/` 未重建(發布時產製)。

### 2026-12-27(發布前總驗證:以下「未發布」各節合併之工作樹,wsemi 1.9.128、w-package-tools 1.1.43)

- **全套**(含 5 個 e2e 檔):1706 passing、0 pending、0 failing(Windows,Node 26.15.1,整機滿載下 8 分);依 wsemi 版本啟用之 2 案已實際執行。
- **三支 worker 產物已以 wsemi 1.9.128 重建**:`checkMergeHandles 300` 殘留 0;`unit-workerBundles` 7 案全綠。
- **先前之偶發紅**(`unit-mergeUnreadable` 之 `operation failed (code EPERM)`):重建後連跑 24 輪皆綠(只跑該 5 案;重建前 24 輪有 4 輪紅)。
- **未驗**:Linux、macOS 未實跑;真實之占用與權限以替身模擬。

### 2026-12-26(前端 `cbProgress` 所回傳之拒絕,帳本 R13;未發布)

- **新測試**:`api-callbackOptions` 由 75 案增為 122 案全綠(連跑 5 次);改前之程式有 29 案轉紅,其餘為對照與防回歸。
- **改回即紅**:不接住回傳值、接住而不發事件、拒絕與拋錯各自計首次、依型別標籤判定、只接具 `catch` 方法者、只接原生 Promise 之實例、中止後仍發、等候前一次之結果,皆有行為案轉紅;改為非同步呼叫 `cbProgress` 者只由 `unit-ruleSites` R27 擋下。
- **受影響之測試**:使用前端之全部 api 層測試與守門、建置腳本等 57 檔 885 案全綠,0 案略過。
- **未驗**:全套與 e2e 檔未跑(發布前執行)。

### 2026-12-26(`verifyConn` 之回傳值一律等候,帳本 R12;未發布)

- **新測試**:`api-verifyTimeout` 由 12 案增為 51 案全綠(連跑 5 次);改前之程式有 20 案轉紅,其餘為對照與防回歸。
- **改回即紅**:改依型別標籤判定、只等候原生 Promise 之實例、不包成原生 Promise、等候而無時限、布林者亦等候、以真值判定通過、等候移至 `try` 之外,皆有行為案轉紅。
- **受影響之測試**:驗證、選項、敵意值、事件、下載與守門等 27 檔 869 案全綠,0 案略過
- **未驗**:全套與 e2e 檔未跑(發布前執行)。

### 2026-12-26(應用端交出之串流,帳本 R40;未發布)

- **新測試**:`api-downloadStreamFail` 229 案(連跑 5 次)、`unit-checkMergeHandles` 5 案全綠;前者另以副本建置之 server 產物執行,亦全綠。
- **改回即紅**:交出之當下不處置、改在原 `resolve` 之後處置、重讀 `streamRead`、同一個值重複取用、不記已掛者、不接住 `on` 或 `destroy` 之拒絕(各一)、`HEAD` 改交來源給 hapi、`HEAD` 不關閉來源或仍依 `pipe` 判定、`pipe` 無從判定者不掛、`callStreamRead` 不包 try,皆有行為案轉紅;`destroyStreamRead` 內之 `holdStreamRead` 為防護(交出時已掛),拿掉者或改在 `destroy` 之後者只由 `unit-ruleSites` R40 擋下。監聽沒有掛上者不補掛、一律補掛、改以其他方式核對(二種)、原型或監聽數之讀取不包 try、`pipe` 無從判定者不關閉、回傳值改依型別標籤判定、未採用者不關閉、不比較是否同一串流、不等採用者或未採用者落定、拒絕不視為落定、不是串流者亦關閉,亦皆有行為案轉紅。`verifyAndMark` 之核對與寫 `.done` 之間插入等待(兩處),皆有案轉紅。
- **前後對拍**:`HEAD` 與 `GET` 以自建與外部伺服器 × 來源 × 型別 × 大小 × 檔名 × 請求標頭共 1680 格比對狀態碼、全部標頭、本體與事件,0 處不同(來源不含自帶狀態碼與標頭之 HTTP 回應;該種來源之 `HEAD` 改為與 `GET` 相同,見帳本〈行為變更表〉)。
- **受影響之測試**:下載、`procApp`、讀取原始碼之守門與建置腳本等 61 檔 1123 案通過,0 案略過。
- **未驗**:全套與 e2e 檔未跑(發布前執行);`dist/`、`docs/` 未重建(發布時產製);Linux、macOS 未實跑。

### 2026-12-26(配合 wsemi 1.9.128,帳本 R39;以該版建置後之複本執行)

- **全部非瀏覽器之測試檔**(97 檔;5 個 e2e 檔未跑):改前 1638 案通過、4 案紅。其中 `unit-workerBundles` 第三層 1 案(產物未重建)與 `unit-mergeUnreadable` 之偶發紅 1 案,已於 2026-12-27 重建後消失(同一偶發紅以 1.9.125 執行 2 輪中見 1 輪);另 2 案為 `api-hostileValueProbe` 之 A4(`fileSize` 為已撤銷之函數 Proxy),wsemi 1.9.126 起 `getErrorMessage` 對函數回 `[Function]`(其前為空字串),事件文字隨之為 `invalid fileSize[[Function]]: <原因>`,期望已改。以 1.9.125 執行,A4 改前全綠。
- **worker 交回之錯誤碼**:`unit-mergeUnreadable` 107 案全綠;改前 3 案紅(取雜湊、切片讀不到、合併目標為資料夾之錯誤碼經結構化複製後遺失)。
- **於副本以 1.9.128 重建三支產物後**:`unit-workerBundles` 7 案、合併與上傳相關 13 檔全綠,`checkMergeHandles 300` 殘留 0;`merge slices error` 得 `{ errType: 'object', errCode: 'EISDIR' }`。以改前之 `src/mergeSlices.mjs` 重建者 `unit-workerBundles` 第二層 1 案紅。

### 2026-12-25(讀不到狀態不等於不存在,帳本 R39;未發布)

- **新測試**:`unit-mergeUnreadable` 103 案、`api-mergeUnreadable` 17 案全綠(前者另有 2 案依已安裝之 wsemi 版本啟用,現為 1.9.125 故略過;以 wsemi 1.9.128 開發中之原始碼執行者 105 案全綠),各連跑 5 次。**偶發紅**:產物未以 wsemi 1.9.128 重建之前,`unit-mergeUnreadable` 之「合併完成而 `.done` 寫不進去後合併檔被改動、截短」5 案,其重傳切片後重送之一段偶發紅(原因含 `operation failed (code EPERM)`;1.9.128 開發中之原始碼連跑 24 輪有 4 輪各紅 1 案,1.9.125 連跑 12 輪未見),原因為產物(已於 2026-12-27 重建),不必放寬斷言,重建後再連跑確認;以 2.1.87 之 `src` 執行者分別有 95 案、12 案轉紅,其餘為對照與防回歸。
- **改回即紅**:先前 21 項(判定站點、`.ro` 內容之讀取、種類之判定、訊息與錯誤碼、先後、應用端拒絕值之辨識、不經 `internal`、事件文字)與其後 15 項(改名前之取狀態、可重試之碼、合併結果取雜湊之重試與錯誤碼、驗證之讀不到與被移走、`.done` 寫不進去、刪除標記前後之讀不到、檔名過長、診斷)與再其後 8 項(合併完成後 `.done` 之重試、等待、用盡之處置與診斷,`EACCES` 於判定、讀取儲存之結果、可重試之碼三處)、另 9 項(重試寫 `.done` 前之重新核對:不核對、只核對一次、不符不終結、首次亦重算、提早解除登記、讀不到或被移走當成不符、驗證不符不寫 `.error`、嘗試之次序不傳入)逐項還原或改壞,皆有案轉紅。
- **受影響之既有測試**:合併佇列、合併查詢、儲存之結果、錯誤事件、固定訊息、診斷、下載落檔、埠與站點鎖、建置腳本等 42 檔(含上列二檔)逐檔執行全綠;`.done` 寫入之處置(重試與重新核對)改動後,重跑其中受影響者與 `unit-workerBundles` 共 28 檔,除當時產物未重建之 1 案外全綠。
- **未驗**:全套與 e2e 檔未跑(發布前執行);`dist/`、`docs/` 未重建(發布時產製);真實之占用與權限未逐一造出,讀不到與寫不進去以替身模擬(`EPERM`、`EBUSY`、`EACCES`、`EMFILE`);Linux、macOS 未實跑。

### 2026-12-24

全套(含 5 個 e2e 檔)於發布前由主控執行並全綠始發布;以下為該輪逐項之結果。

- **改回即紅**:下列各項之程式改動逐項還原,皆有案轉紅——收取時未預期之例外(其後不再計數、收完才回應、不留計時器)、自建伺服器之未命中請求(拿掉擴充、於外部伺服器亦註冊、改用 `method` 為 `*` 之收尾路由、狀態碼與本體不同)、`fileSize` 之值域。
- **未命中請求之前後比對**:五種伺服器設定(跨域三種、靜態檔有無)各 487 格請求(方法 × 路徑 × 本體送法),狀態碼、標頭(`connection` 除外)、本體與改前(即 hapi 自身之回應)相同;例外二(帳本 R38 第 12 點):請求目標不含路徑者一律 400,帶本體之 `OPTIONS` 為 404。伺服器端收到之量不隨送出量增加。
- **帶本體之 GET**(靜態檔、`/dwgf`):只量測,未改程式;回應後連線即關閉,收到之量不隨送出量增加。
- **eslint**:`src`、`test` 0 錯誤。
- **未驗**:`dist/`、`docs/` 未重建(發布時產製);Linux、macOS 未實跑。

## 已知缺口與待辦

- 待辦(已隨 2.1.85 以前之版本發布;低):①偽標籤之函數、只壞 `has` 陷阱之函數 Proxy 作 `verifyConn` 時,上一版全部拒絕、現呼叫之並依其回傳放行(授權變多,僅合成形狀;現況依 dspec F1 與帳本 R32);若要維持拒絕,該站點另加 `chkReadable(v, { fun: true })` 加型別標籤限一般／async／generator 函數即與上一版一致;②sync generator 函數與 `class` 作回呼是否比照 async generator 拒收(現況與上一版相同:接受;sync generator 作 `verifyConn` 時靜默全拒);③下載事件之 `streamRead.pipe` 為 async generator 時現走 `invalid streamRead`(上一版走 JSON 具體化)。
- 待辦(未排程,低):①前端建構選項尚未經 `getOptReader`,亦無 `debug` 提示(伺服端已套);②上傳雜湊與合併之併行數、`/main` 同時處理之請求數、暫存夾總容量皆無上限,由應用端控管;③控制類三路由只限本體位元組數,無元素數上限(自行解析 JSON,見 `sgud/feedback/feedback.md` #22)。
- 待上游(wsemi):①`chkReadable` 深探之耗時(`sgud/feedback/feedback.md` #28);②(已解決,wsemi 1.9.130)各種型別陣列、`DataView`、`Buffer` 以二進位段原樣往返(#27),本套件已調整測試與文件。
- 已知限制:`pathUploadTemp` 為掛載點型之目錄連結(指向磁碟區者)未驗。使用者「不以連結作工作資料夾」之裁示只指這一型;一般之目錄連結(指向既有資料夾)可用(帳本 R26)。
- 使用端須知(已發布):①公開選項 `opt.logDetail`、`opt.funLog`(前後端建構子)為公開選項(同 wsemi 家族之 `getDiag` 慣例,預設行為即不印資料值);②伺服端預設不再於 console 印錯誤堆疊與原文(細節仍由 error 事件取得),營運端若要還原須設 `logDetail: true` 或 `funLog`;③使用端若包裝本套件之建構選項,須自行把 `funLog` 透傳才能關閉本套件之 console 輸出(本套件不替使用端決定)。
- 全新機器(含 `.github/workflows/ci-test.yml` 之 `npm install` → `npm test`)沒有受管瀏覽器時,4 個 e2e 檔於 `launchBrowser` 以 `E_BROWSER_MISSING` 失敗;工作流程內無安裝步驟(遷移前後相同,遷移前為 Playwright 之 `Executable doesn't exist`)。要自動取得時,於 `launchBrowser` 給 `autoInstall: true`(會在測試中下載瀏覽器,屬行為變更,待使用者裁示;帳本 R31 規則 4)。
- 測試埠配發之限制:`portOf` 取號到伺服器綁定之間有空窗,以跨行程認領登錄(`test/_tmp/ports-claims`)擋掉**本套件測試彼此**取得同號;與他套件之同號由作業系統保證不發出仍被綁定之埠,但釋放後之空窗內被他套件的 `listen(0)` 取走在理論上存在(獨立審查曾實測 8 行程併發配發有跨行程重複,本輪重跑 0/1920 未重現);被撞上時為明確 `EADDRINUSE`,不會靜默連到別人的服務。
- `api-envelopeShape` 曾有 1 次無法重現之 2 案紅(見 `state_rounds_20261222.md` 之「不穩定紀錄」),成因未查明;再現時先查 `test/_tmp/uploadTemp-api-envelopeShape` 有無前一輪被中斷所留之殘留。
- 刻意不動(非本輪範圍,見 R30 站點表「刻意不動」):A 類否定觀察窗;B 輪詢上限(`waitFor`/`pollUntilSettled`/`waitFile`/`api-hostLifecycle` 子行程輪詢);`unit-abortScope` 兩案(B 牆鐘:`delay` 立即拒絕);`WConverhpServer` 之 `evEmitDelay`(依主控裁定 ⑥ 不加 onTrace)、`managerMergeSlices` 之 `setTimeout` 脫勾與 `genAbortScope` 之 `delayAbortable`(測試以檔案狀態/退避事件觀察,不需另加 onTrace)。
- `dist/` 為發佈時自動產製(`package.json` 之 main 指向 `dist/`;e2e 自 `src/` 即時打包,不依賴 `dist/`)。2026-11-02 依 `script.txt` 實跑建置:`src/*.wk.umd.js` 與 `dist/w-converhp-server.umd.js(.map)` 位元組已隨 `rollupWorkerCore` 改變(內嵌 worker 本體逐位元組不變),`dist/w-converhp-client.umd.js` 不變,`docs/` 僅 jsdoc 產生時間戳記一行(13 檔)不同。

## 重跑指引

- 建置(套件根執行,依 `script.txt` 列序):`node toolg/cleanFolder.mjs` → `./node_modules/.bin/jsdoc -c .jsdoc` → `node toolg/gDistRollupWorkerFuncs.mjs` → `node toolg/gDistRollup.mjs`。改了 `src/{checkTotalHash,checkSlicesHash,mergeSlices}.mjs` 必須重建(R14);所裝之 wsemi 須為 1.9.128 以上,重建後跑 `node test/tools/checkMergeHandles.mjs 300`。建置腳本之測試:`test/unit-toolgBuild.test.mjs`(副本+指定 cwd)。

- 全套:`quiet-run --lock --name <名> -- npm test`(主控之安靜執行器)(`mocha --parallel "test/*.test.mjs" --timeout 180000`)。
- 負載試驗執行器:`test/tools/loadTrial.mjs`、`test/tools/loadPreload.mjs`(複製自 wsemi,不跨套件引用);用法見檔頭;獨占鎖 `quiet-run --lock-exclusive`。
