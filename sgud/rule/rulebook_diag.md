# 規則帳本:診斷輸出

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

本檔於 2026-12-30 續拆為 `rulebook_diag.md`(本檔)、`rulebook_probe.md`(只搬移,標題與內容不變);各條所在之檔見 `rulebook.md` 之索引,或以條號 Grep 本資料夾.

### R16 手上有「事件契約載不下的原始值」時才 console.log

**狀態:2026-11-24 由 [R33](#r33-診斷輸出console經單一出口-diag預設只輸出固定詞彙與安全摘要不輸出資料值) 取代**(跨套件規格〈診斷輸出與遮罩〉D2:預設不輸出資料值)。以下為取代前之原文與歷史,**其盤點指令與站點表已不適用**(原 23 行 console 呼叫〔client `ctx.log` 1、server 12、managerMergeSlices 5、checkTotalHash 之 worker 5〕已全改經 `diag`)。「手上握有事件契約載不下之原始值者須另行交出」之**意圖保留**:原始值改隨 `diag` 之第三引數(惰性細節)交出,使用端以 `opt.logDetail`(遮罩後輸出於 console)或 `opt.funLog`(轉接)取得,**不再預設傾印至 console**。

**(取代前)狀態:第九輪登記既有規則(2026-09-11),缺口 0 —— 但三個模組已流失**

**(取代前)規則**:本套件之 `error` 事件契約為**字串訊息**,故凡手上握有**原始拋出值 / 原始 Error 物件**(其 stack、cause、自訂欄位為字串所載不下者)之處,另以 `console.log(訊息, err)` 傾印該原始值;其餘只發事件,不另印。

**why 要登記**:第九輪一度把「26 個站點只有 5 個有 console.log」判為對稱破缺,提議「全部統一」。兩份獨立複審各自實測後推翻 —— 那 5(實為 7)個並非隨機分佈,而是**恰好落在「手上有原始 err」之處,零例外**;其中 4 處還把理由寫在行尾(`//使用err.message會過於簡化, 另外要開啟顯示err供debug`)。

**這是一條沒有名字的規則。** 沒有名字的規則會被下一次「順手統一」抹掉 —— 而抹掉的方向恰好是**刪掉那 7 個**(因為它們看起來才是「不一致的少數」)。登記即是為此。

**盤點指令**
```bash
grep -nE "console\.log\(\`[^\`]*\`, (err|e|errL)\)" src/*.mjs | grep -v "^\S*: \* "   # 排除 JSDoc 範例; 每一處旁邊都該有一個原始 err 物件
```
(裸跑得 **12**:扣掉兩處 **JSDoc 範例**後為 **10**。盤點前先驗這條指令的分辨力 —— 本條初次登記時即因未排除 JSDoc 而把 11 誤寫成 7。)

**站點數:10(已套 10)** —— 第十輪 +1(外部 serverHapi 之路由註冊失敗)

| 檔案 | 站點 |
|---|---|
| `WConverhpServer.mjs` ×8 | `funEmitOfPkg`(監聽器拋出值)、`checkConn`(verifyConn 拋出值)、`/main` payload、`/slc` 寫入失敗、`/slc` payload、外部 serverHapi 之路由註冊、`startServer` 之 catch、`stop` 之 catch |
| `managerMergeSlices.mjs` ×2 | `verifyMerged` 與 `qPush` 之「寫 .error 檔失敗」—— 手上為 fs 之原始 Error |

**已流失之處(第九輪複審指出,列為觀察項不修)**:同一判準在 `attempt.mjs`、`buildDownloadSource.mjs`、以及 `managerMergeSlices` 之 `readStored`/`consume` 消失 —— 這些地方同樣手上有原始 err,卻只取 `getErrorMessage` 而未傾印。複審之 git 史查證顯示該 console.log 起於 2025-05-18 之作者除錯習慣、靠複製傳播,**每抽出一個新模組就掉一格**。不修之理由:那些 err 皆為 fs / JSON 之 Error,`getErrorMessage` 已足以診斷;**但若哪天要動,是補這幾處,不是刪那九處**。

---

### R17 回前端之錯誤訊息不得含伺服器路徑與底層細節;細節只進 error 事件

**狀態:第十輪登記既有規則並補齊站點(2026-09-11),缺口 0**

**規則**:凡回給前端之錯誤訊息(錯誤封包之內容、`Return-Msg` 標頭),不得含伺服器絕對路徑、底層例外之原文、**請求所帶之值**(2026-12-24 補;規格〈服務端之檢測原則〉D5、〈輸入參數之檢測機制〉V20)或其他實作細節;細節一律只進 error 事件供應用端診斷。應用端**自己交出的**拒絕值不在此限(依設計原樣傳回前端)。

**why**:這是一條早已存在、卻**沒有名字**的規則 —— 同套件四處註解各自守著它(`/slc` 寫入失敗「細節(含伺服器路徑)僅以error事件通知應用端, 回前端之訊息不含路徑」、S5「不含路徑與底層細節」、check-total-hash 之 `delete out.path`「會外洩伺服器目錄結構」、`checkSlicesHash` 之「ENOENT訊息含伺服器絕對路徑, 會隨error回應外洩至前端」),唯獨 `/ulctr` 之 procCore 把 worker 與合併佇列之**例外**原樣放進錯誤封包。實測(A 卷 P5c、B 卷 P10):暫存資料夾不在時,前端收到 `Error: fd[<伺服器絕對路徑>] is not a folder`,伺服器 0 則事件。
第九輪之 `workerError` 只處理「worker **回傳** `{error}`」,「worker **拋錯**」這一型沒有處置。沒有名字的規則,新增一條失敗型態時就沒有人去對照(與 R16 之由來同型)。

**盤點指令**
```bash
grep -cE "(^|[^.])internal\('" src/WConverhpServer.mjs                               # 須為 4(第十一輪起 reply.internal(...) 為錯誤回覆器之 kind, 不計; 裸搜 internal(' 會得 5)
grep -nE "await (checkTotalHash|checkSlicesHash|mmg\.(push|get))\(" src/WConverhpServer.mjs   # 須為 0(不得繞過 internal; 此為擁有者鎖, 第一條為總量)
npx mocha --no-parallel test/unit-ruleSites.test.mjs --grep R17                      # 以 AST 列出全部回前端之訊息引數: 字面者計數, 非字面者須逐一登記於該案之表
```

**站點數:4(`internal` 之使用;2026-12-25 +1:`merge-slices-get`) + 4(既有之守護處)**

| 站點 | 作法 | 狀態 |
|---|---|---|
| `/ulctr` 之 check-total-hash(`checkTotalHash` worker) | `internal`:例外 → 一則帶真因之事件 + 拒絕 `<mode> failed` | **已套(第十輪 A11/N5)** |
| `/ulctr` 之 check-slices-hash(`checkSlicesHash` worker) | 同上;worker 內讀切片失敗(與合併並發之 TOCTOU)另改為略過而不拋 | **已套(第十輪)** |
| `/ulctr` 之 merge-slices-push(`mmg.push`,含新增之「刪不掉舊 `.done`」例外) | 同上 | **已套(第十輪)** |
| `/slc` 寫入失敗、S5 之 `msg`、check-total-hash 之 `path`、`checkSlicesHash` 之存在檢查 | 各自既有之處置 | 已套(既有) |
| `/ulctr` 之 merge-slices-get(`mmg.get`) | 同上;應用端之拒絕值依設計原樣傳回、0 則事件,以 `wrapAppReject` 包裝之參照識別後解包(R29) | **已套(2026-12-25,R39)**:原不經 `internal`(`mmg.get` 之失敗原皆以 `reason` 走事件);狀態讀不到時改以例外拋出,不經 `internal` 即為 0 則;同日 `internal` 另輸出一則診斷(R33):事件為固定文字,系統錯誤碼只見於診斷之 `errCode` |

**2026-12-24之站點:回前端之訊息帶請求值或底層例外者 3 處改為固定文字**

| 站點 | 改前(回前端) | 改後 | 狀態 |
|---|---|---|---|
| `/ulctr` 之 `mode` 不合 | `invalid mode[<請求值>] in payload` | `invalid mode in payload` | **已套** |
| `/slc` 之切片寫入失敗 | `write chunk[i/n] of packageId[…] error` | `write chunk error` | **已套**(事件文字不變) |
| `/slc` 之切片接收中斷 | `receive chunk[i/n] of packageId[…] error: <底層>` | `receive chunk error` | **已套**(事件文字不變) |
| `/slc` 接收時未預期之例外(`receive` 同步拋錯) | 原始例外(原以 `out.error = err` 直接交出,0 則) | `receive chunk error` | **已套**:只放行 `receive` 之兩種固定訊息,其餘換為固定訊息並發一則事件;寫入串流關閉、暫存檔刪除 |
| `readBody` 之 reject 值 `receive payload error: <底層>` | 向外拋出後由 hapi 回通用之 500 | — | 刻意不套:文字到不了前端,只進 hapi 之伺服器端紀錄;`api-abortDuringAdmit` 以其與事件同文驗「handler 以同一原因終結」 |
| `/slc` 之成功訊息 `chunk[i/n] of packageId[…] done` | — | — | 刻意不套:不是錯誤訊息;序號與識別皆為該請求自己所帶且已通過檢核 |
| `error` 事件(寫入、接收、收取、下載各則) | 帶序號、識別、底層訊息 | — | 刻意不套:為伺服器端之紀錄,應用端據以定位;文字不得改變 |

> 副作用:應用端之拒絕值進封包而不進 `Return-Msg`,故改後 `Return-Msg` 之值皆為套件之固定文字,「非法標頭值略過該標頭」(R2 之 #25)自外部已無從觸發;該保護仍留(`unit-ruleSites` 之 R2 靜態鎖),供日後新增訊息時兜底。

**機械化保護**:`test/unit-ruleSites.test.mjs` 之 R17(上述指令);`api-replyFixedMessage`(三則固定文字 × 封包與標頭;事件文字不變;切片接收時未預期之例外);行為面由 `tmp/r10A_p5_misc.mjs` 之 (c) 驗(修正前 `含伺服器路徑=true`、0 則;修正後 `check-total-hash failed`、1 則)。

---

### R33 診斷輸出(console)經單一出口 `diag`(wsemi 之 `getDiag`);預設只輸出固定詞彙與安全摘要,不輸出資料值

**狀態:2026-11-24 新立並套用,缺口 0**〔依跨套件規格 `dspec/診斷輸出與遮罩.md` D1、D2、D4;狀態細節見 `sgud/state/state.md`〕。取代 R16(原樣傾印原始值)

**規則**:

1. **本套件之 `src/*.mjs`(扣除註解)不直接呼叫 `console`**:診斷輸出一律經單一出口 `diag`(wsemi 之 `getDiag`;D1 不另寫等價實作)。三個擁有者:前端 `WConverhpClient` 之 `ctx.log`(R27 之 console 出口,中止後不輸出之守門仍在此)→ 實例之 `diag`;伺服端 `WConverhpServer` 之實例 `diag`(及模組層之 `diagDefault`,供無實例脈絡之 `responseU8aStreamWithError`);`managerMergeSlices` 之預設出口 `diagDefault`(伺服器以 `opt.diag` 傳入實例之出口者優先)。
2. **呼叫之引數形狀(D2)**:第一引數 `label` 為固定詞彙(字面或模板字串,模板內只可有本套件自產之固定值,如事件名、`apiType`、監聽位址);第二引數 `safe` 只可為安全摘要——`diag.brief(err)`(錯誤類別與白名單代碼 `{ errType, errCode }`)、`getDiagShape(值)`(型別、鍵名,永不含值,前端 `{ msgShape }`)、第幾片/共幾片(`chunkNo`、`chunkTotal`)或省略;**原始值(錯誤物件、回應物件、請求值 queueId/packageId/檔名、伺服器路徑)只能放第三引數(惰性細節 `() => 值`)**,僅在 `opt.logDetail` 為 `true`(遮罩後輸出於 console)或 `opt.funLog` 為函數(交給它,不寫 console)時才取得並經 wsemi 遮罩。
3. **使用端能關閉或轉接**(派工〈主控已定〉3):`opt.logDetail`、`opt.funLog` 為前後端建構選項(JSDoc 已載);`funLog` 為函數時本套件之 console 輸出全部改交它(傳 `() => {}` 即關閉),含重試退避提示與啟動訊息,及 wsemi 之 `evEmit` 通報(監聽器拋錯)——兩選項經 wsemi 之 `pickDiagOpt`(單一讀取點,不可讀之選項物件視為未給,D4;2026-12-22 起取代本地檔,未給者之值由 `undefined` 改為 `false`／`null`,對 `getDiag`、`evEmit` 等效)併入 `evEmit` 之 `opt`。**預設行為(未給兩選項)即為「不輸出資料值」,不需使用端改碼才安全**。
4. **worker 不寫 console**:`checkTotalHash`(實際執行於 worker 執行緒,其 console 不經實例之出口,使用端無從關閉,且原樣含伺服器路徑與底層錯誤)改以記錄回傳 `r.diag = [{ label, err?: { message, code }, detail }]`(僅有異常時才帶該鍵;`err` 為純物件,因結構化複製不帶 Error 之自有屬性 `code`),伺服器於 `internal`(worker 與合併佇列呼叫之唯一出口)以 `drainWorkerDiag` 取出、經實例之 `diag` 輸出並自結果移除(**診斷不回前端**)。
5. **不變**:error 事件(供應用端診斷之細節,R10、R17)、回前端之錯誤訊息、重試行為、呼叫端之 resolve/reject 值;重試提示 `wait X(second) to retry...`、`retry n=N...` 與啟動訊息 `Server running at: <uri>` 之**字樣不變**(第一引數為單一字串)。

**why**:前端 `ctx.log('invalid msg.output', msg)` 與 `ctx.log('msg is not an effective object', msg)` 把整個回應物件(可含使用者資料、權杖)寫入瀏覽器 console(實測 `invalid msg.output { func: 'f', secret: …, token: … }`),使用端另無法關閉(傳 `silent`、`quiet`、`funLog` 等任何選項,重試提示照印)。伺服端 12 + 5 + 5 行(server、managerMergeSlices、worker)同型:`console.log(label, err)` 原樣傾印錯誤物件(訊息原文含應用端拋出之資料、堆疊含伺服器路徑)、請求值(`invalid queueId[…]`、packageId、切片檔名、`pathFile`)。R16 原以「事件契約載不下原始值」為由預設傾印;規格 D2 之裁定為預設只出安全摘要、細節由使用端以 `logDetail`/`funLog` 取得,故 R16 之意圖保留(原始值仍可得)而預設改變。

**輸出字樣改變表**(console 之第一引數與其後引數;`err` 為錯誤物件、`…` 為略):

| 站點 | 修前 | 修後(預設) |
|---|---|---|
| client `ctx.log` 回應非有效物件 | `msg is not an effective object <回應值>` | `msg is not an effective object { msgShape: '(number)' }`(或 `(boolean)`、`(keys: none)`、`(array, length=N)`…) |
| client `ctx.log` 缺 output | `invalid msg.output <整個回應物件>` | `invalid msg.output { msgShape: '(keys: func,note,token)' }` |
| client 重試提示 ×2 | `wait 1.0(second) to retry...`、`retry n=1...` | **不變**(單一字串引數) |
| client error 監聽器拋錯(wsemi) | `[wsemi w-conver-hapi-client] listener threw { errType: 'Error' }`(`console.error`) | **不變**(預設);`funLog` 給函數時改交 funLog |
| server 應用端監聽器拋錯 | `listener of event[execute] error <err(訊息+堆疊)>` | `listener of event[execute] error { errType: 'Error' }` |
| server verifyConn 拋錯 | `verifyConn error for apiType[main] <err>` | `… { errType: 'Error' }` |
| server `invalid corsOrigins` | `invalid corsOrigins <TypeError + 堆疊(含 node_modules 路徑)>` | `invalid corsOrigins { errType: 'TypeError' }` |
| server `/main` 本體接收錯誤 | `apiMain req.payload err <err>` | `apiMain req.payload err { errType, errCode }` |
| server 上傳控制請求(`/ulctr`)之內部失敗(2026-12-25 新增) | 無輸出(只有 error 事件,其文字為固定訊息或底層文字,不另標錯誤碼) | `upload-controller <階段> error { errType, errCode }`(階段為四個固定詞彙之一,如 `get merge task`) |
| server `/slc` 寫入失敗 | `apiUploadSlice streamWrite chunk[1/1] of packageId[<id>] err <err(含路徑)>` | `apiUploadSlice streamWrite err { errType, errCode, chunkNo: 1, chunkTotal: 1 }`(packageId 入細節) |
| server `/slc` 接收錯誤 | `apiUploadSlice req.payload chunk[3/5] of packageId[<id>] err <err>` | `apiUploadSlice req.payload err { errType, errCode, chunkNo: 3, chunkTotal: 5 }` |
| server 啟動/路由註冊/停止失敗 | `start server error <err>`、`register routes error <err>`、`stop server error <err>` | 同標籤 + `{ errType, errCode }`(如 `{ errType: 'Error', errCode: 'EADDRINUSE' }`) |
| server 啟動訊息 | `Server running at: <uri>` | **不變**(經 `diag`,`funLog` 給函數時不寫 console) |
| managerMergeSlices 無效 queueId | `invalid queueId[<請求值>]` | `invalid queueId`(值入細節;回傳之 `reason` 與 error 事件不變) |
| managerMergeSlices 合併失敗 | `<err>`(整個錯誤物件) | `merge slices error { errType, errCode }`;合併或取雜湊之系統錯誤由 worker 以一般物件 `{ message, code }` 交回,故其 `errType` 為 `object`(R39) |
| managerMergeSlices 寫 `.error` 檔失敗 | `can not write <路徑> <err>` | `can not write .error file { errType, errCode }` |
| managerMergeSlices 合併完成後寫 `.done` 檔失敗(2026-12-25 新增) | 併於合併失敗輸出 | `can not write .done file { errType, errCode }`(路徑入細節) |
| managerMergeSlices 儲存結果等非致命事件(未給 funLog) | `<含路徑與錯誤原文之訊息字串>` | `merge queue: non-fatal error (detail by opt.funLog)`(訊息入細節;伺服器路徑本即注入 funLog 轉 error 事件,不經此) |
| worker `checkTotalHash` | `check total file size: fs.statSync(pathFile) <路徑> <err>` 等 5 行 | 無 console;記錄經 `diag` 輸出 `check total file size: statSync error { errType, errCode }`、`check total file hash error …`、`check each file size: statSync error …`、`skip file: can not parse chunk index`(檔名入細節) |
| server 不可達之退路 | `msg <值>`、`msg is not an effective string, set msg=''` | `msg is not an effective string, set msg='' { msgShape: … }` |

**盤點指令**
```bash
# ① src 內(扣註解)不得直接呼叫 console: 權威判定在 unit-ruleSites 之 R33(逐檔 stripCode); 裸跑會含 JSDoc 範例與註解內字樣
git grep -nE "console\.\w+\(" -- "src/*.mjs" | grep -vE "^\S+:[0-9]+:\s*(//|\*)"
# ② 診斷呼叫站點全集: client ctx.log 4、server diag 15 + dg 1、managerMergeSlices dg 7、worker diags.push(genDiagRec( 4
git grep -nE "(^|[^.\w])(diag|dg|ctx\.log)\(" -- src/WConverhpClient.mjs src/WConverhpServer.mjs src/managerMergeSlices.mjs
git grep -nE "diags\.push\(genDiagRec\(" -- src/checkTotalHash.mjs
# ③ 出口之建立: client 1、server 2(模組層 1 + 實例 1)、managerMergeSlices 1
git grep -cE "getDiag\(" -- src/WConverhpClient.mjs src/WConverhpServer.mjs src/managerMergeSlices.mjs
```

**站點全集**(2026-11-24;2026-12-22 重測,伺服端與合併佇列各 +1:刪除暫存檔失敗之記錄;2026-12-24 伺服端 +2:未設定驗證之提示、切片接收時未預期之例外;2026-12-25 伺服端 +1:上傳控制請求之內部失敗,合併佇列 +1:合併完成後 `.done` 寫不進去)

| 擁有者 | 站點 | 判定 |
|---|---|---|
| `WConverhpClient.mjs` | `ctx.log` 4 呼叫:`wait…`、`retry n=…`(固定詞彙,**留**,字樣不變)、`msg is not an effective object`、`invalid msg.output`(原印回應值,**改**為形狀) | 已套 4/4 |
| `WConverhpServer.mjs` | `diag` 15:`no verification is set…`(固定詞彙)、`invalid corsOrigins`、`listener of event[…] error`、`verifyConn error for apiType[…]`、`drainWorkerDiag`(worker 記錄)、`upload-controller … error`(`internal`,應用端之拒絕值不輸出)、`apiMain req.payload err`、`/slc remove temp`、`/slc streamWrite`、`/slc req.payload`、`/slc receive`、`Server running at`、`register routes error`、`start server error`、`stop server error`;`dg` 1(`responseU8aStreamWithError` 不可達退路) | 已套 16/16 |
| `managerMergeSlices.mjs` | `dg` 7:`can not write .error file` ×2、`can not write .done file`、`merge slices error`、`can not remove .merging file`、`merge queue: non-fatal error`、`invalid queueId` | 已套 7/7 |
| `checkTotalHash.mjs`(worker) | `diags.push(genDiagRec(` 4:statSync 整檔、雜湊、statSync 逐檔、略過之檔 | 已套 4/4 |
| 刻意不改 | `src/checkSlicesHash.mjs`、`mergeSlices.mjs`、其餘 `src/*.mjs`:無 console | — |

**機械化保護**:`test/unit-ruleSites.test.mjs` 之 R33(逐檔 stripCode 後 0 個 console 呼叫;各擁有者之診斷呼叫站點數鎖;**每個呼叫之引數形狀正規式**:第一引數為字面標籤、第二引數只可為 `undefined`/`diag.brief(變數)`/`{ ...diag.brief(err), chunkNo, chunkTotal }`/`{ msgShape: getDiagShape(變數) }`、原始值只可在第三引數之惰性細節;`getDiag` 呼叫次數;`pickDiagOpt` 與 `...optDiag` 併入;`mmg.push`/`mmg.get`/`responseU8aStreamWithError` 皆帶實例 `diag`;worker 之 4 站與 `r.diag`、`drainWorkerDiag` 於 `internal`、`delete out.diag`)、`test/api-consoleNoValues.test.mjs`(24 案:前端 9〔回應形狀不合、非有效物件三形狀、重試字樣、funLog、logDetail、funLog 拋錯與 rejected、error 監聽器拋錯之 wsemi 通報、中止後診斷不輸出〔`onTrace` 於 `retry` 事件內中止〕、選項為拋錯之 getter〕+ 伺服端 15〔監聽器、verifyConn、corsOrigins 與啟動訊息、queueId、`/main` 中斷、`/slc` 中斷與寫入失敗、worker 與合併佇列、worker 內真實 `ENOENT`〔指向不存在目標之 junction〕、啟動失敗/路由註冊/停止失敗、funLog 伺服器、funLog 之啟動訊息、logDetail 伺服器、無 error 監聽器時 wsemi 之通報、選項為拋錯之 getter〕,觀察面含 `process.stdout/stderr.write`)、`test/unit-consoleDiag.test.mjs`(10 案:`pickDiagOpt`、`checkTotalHash` 之記錄、`managerMergeSlices` 之預設出口與寫 `.error` 檔失敗兩處)、`test/e2e-consoleNoValues.test.mjs`(7 案,真 Chromium:打包後之瀏覽器 console 實際收到之訊息; 同日依 e2e 技能重寫——伺服器經共用層 `startServer`、後端為跨來源之假後端〔`test/tools/fakeApi.mjs`〕、console 以各引數之 `jsonValue()` 判定〔`collectConsole`〕、含非有效物件／`logDetail`／error 監聽器拋錯〔預設與 `funLog`〕之變體案)。**分辨力**(2026-11-24):修前(HEAD 之 src + 新測試,鏡像根)api 24 案中 20 紅〔4 案為修前即綠之對照:重試字樣不變、funLog 拋錯或 rejected、前後端選項為拋錯 getter 各 1〕、真 Chromium 7 案中 5 紅〔2 案為對照:重試字樣不變、error 監聽器拋錯之預設通報不變;重寫後之案數,原 3 案為 2 紅〕(`invalid msg.output {func: f, note: CANARY-RESP-NOTE, token: CANARY-RESP-TOKEN}` 實見於瀏覽器 console)、`unit-consoleDiag` 因缺 `src/diagOpt.mjs` 無法載入、`unit-ruleSites` 2 紅(R27、R33);變異 37 項(前端 8、伺服端 19、合併佇列 6、worker 4)**37／37 擊殺**(36 項為行為測試、1 項〔`responseU8aStreamWithError` 之不可達退路,S19〕僅站點鎖;首輪存活 3 項〔C3、C8、S18〕與 2 項僅站點鎖〔G5、S19〕經補測試後 C3、C8、S18、G5 轉由行為測試擊殺),每項以 sha256 回驗已還原;詳見 `sgud/state/state.md`。

**已知限制與刻意**:①`funLog` 之細節為 wsemi 遮罩後之副本(憑證鍵名之值、`token=` 等樣式遮罩),**其餘內容原樣**——使用端自選之輸出,不宜長期開啟(同 wsemi 之 JSDoc)。②`error` 事件與回呼端之 reject/resolve 值不在本規則(其為應用端診斷與 API 值,見 R10、R17)。③鍵名視為結構:`msgShape`/`getDiagShape` 列出物件之鍵名(預設至多 20 鍵、每鍵至多 32 字),鍵名取自資料本身者(如依使用者 id 為鍵之物件)其鍵名即為識別——本套件之回應物件為伺服器封包(鍵名固定為 `func`、`output`、`msg` 等),未見此形;如需完全不列鍵名,於呼叫端以 `{ keys: false }`(本套件現無此站點)。④`Server running at: <uri>` 之 uri 含主機名與埠(部署資訊,非資料值),依規格 D2 不屬資料值;`funLog` 給函數即可關閉。
