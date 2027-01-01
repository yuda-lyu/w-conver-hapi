# 規則帳本:應用端回呼之保護與 ctx 之出口

本檔由 `rulebook_lifecycle.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### R13 應用端交出之回呼一律於套件之保護內呼叫

**狀態:第九輪新立並於同輪修正(2026-09-10),缺口 0**。實作為 `WConverhpClient.mjs` 之 `cbProgressSafe`(2026-10-13 起收斂為呼叫層級之 `ctx.wrapProgress`,見 R27)

**規則**:凡套件主動呼叫應用端交出之函數(事件監聽器、`cbProgress`、`getToken`、`verifyConn`),該呼叫須在套件之保護內,其同步拋錯與所回傳之 Promise(含 thenable,不看型別標籤)之拒絕皆不得成為行程級例外。事件監聽器所回傳之 Promise 除外(依 EventEmitter 之規範不取用,見 R11)。

**why**:server 側已由 `evEmit` 兌現此保證(R11,且 JSDoc 明文承諾「不會使伺服器行程崩潰」),**client 側完全沒有**。實測(`tmp/probe_r9_verify.mjs` 第 3 節):

```
uncaughtException: cbProgress boom
  at onUploadProgress   (src/WConverhpClient.mjs:523)
  at onDownloadProgress (src/WConverhpClient.mjs:539)
  at axios/lib/helpers/progressEventReducer.js:54
```

`cbProgress` 由 axios 於 progress 回呼內呼叫,其同步拋錯直接成為 `uncaughtException` → **node 行程死亡**。而同一個 `cbProgress` 於 `sendDataSlice:812/:820` 之呼叫則只會使該次 promise reject —— **同一個參數在同一個檔案內有兩種安全等級**。

**盤點指令**
```bash
grep -n "cbProgress(\|fetchToken(ctx)\|verifyConn(" src/WConverhpClient.mjs src/WConverhpServer.mjs
grep -c "getToken()" src/WConverhpClient.mjs      # 須為 1: getToken 之呼叫只在 fetchToken 內(取值 + await + undefined/null → 空字串之唯一擁有者; 處置留在兩個呼叫點)
grep -c "Promise.resolve(cb(msg)).catch(report)" src/WConverhpClient.mjs   # 須為 1: ctx.wrapProgress 接住 cbProgress 回傳值之拒絕(不等候)
grep -c "await ctx.callApp(() => fetchToken(ctx))" src/WConverhpClient.mjs   # 須為 2(callApiCore 每次嘗試、downloadBrowser 管理器路徑於 dwgfn 成功後); 2026-10-13 起經呼叫層級之出口 ctx.callApp: 已中止即不呼叫、懸置中不再等待(R27)
```

**站點數:7(已套 7 / 未套 0)** —— 第十一輪更正(A 卷 A4):原站點 4 之括號內自承「`downloadBrowser` 為組 URL 另取一次」,而「已套」之敘述(在 async 函數內、拋錯進重試)只對 `callApiCore` 成立,**涵蓋不到第二個呼叫點**;該點無 `undefined/null` 正規化(URL 帶 `token=undefined`,伺服器 `isestr('undefined')` 為真而以 `Bearer undefined` 交 verifyConn)、拋錯原樣逸出 `download()`。教訓可轉移:**凡「已套」那一列的敘述裡出現第二個站點名,該站點就要各自有一列與各自的判準**

| # | 呼叫點 | 保護 | 狀態 |
|---|---|---|---|
| 1 | server 之三事件監聽器 | `evEmit` 之 try + funSettle | 已套(R11) |
| 2 | server 之 `verifyConn`(`checkConn`) | `checkConn` 之 try | 已套(R10) |
| 3 | client 之 `cbProgress`(`sendDataSlice` 內) | 於 `sendDataSlice` 內包裝,拋錯只留一則事件、不影響上傳結果 | 已套 |
| 4a | client 之 `getToken`(`callApiCore` 內每次嘗試一次,經 `fetchToken`) | 於 async 函數內,拋錯為該次嘗試之失敗而進入重試(每次嘗試恰一則事件,見 R5) | 已套(第十輪 F11) |
| 4b | client 之 `getToken`(`downloadBrowser` 管理器路徑,經 `fetchToken`,於 `/dwgfn` 成功後、導覽前) | 呼叫點之 try:拋錯為入口失敗,一則事件 + 拒絕 `download()`;`undefined/null → ''` 由 `fetchToken` 統一 | **已套(第十一輪 N2、N2')**;`test/e2e-download.test.mjs`(真 Chromium)鎖 URL 不含 `undefined` 與取用順序(dwgfn 帶第 1 次之 token、dwgf 帶第 2 次) |
| 5 | **client 之 `cbProgress`(`:523` onUploadProgress)** | **無** | **未套 —— 行程死亡** |
| 6 | **client 之 `cbProgress`(`:539` onDownloadProgress)** | **無** | **未套 —— 行程死亡** |

> **2026-10-14 更正(審計與其修正,主控裁示 1、2)**:#4a 之「已套」修正前於下列形狀**不成立** —— getToken 以 `{reason:'cancelled'}`(含同步拋、thenable 拒絕、Error 帶該欄)拒絕:`''`、0 則、不重試;以已撤銷之 Proxy 或 `reason` 為拋錯 getter 之物件拒絕:wsemi `pmConvertResolve` 之 `.catch` 內讀 `reason` 拋錯 → 呼叫永不 settle + 未處理之 rejection(**Node 行程結束**,即本條所禁之行程級例外);以 `{response:{status:413}}` 拒絕:不重試;回 thenable 解出 undefined:送字面 `Bearer undefined`(wsemi `ispm` 不認 thenable,跳過 `fetchToken` 之正規化)。修法:嘗試結果以自身之 try 分類、不需重試以自建包裝之參照識別、`classifyFailure` 之讀取包 try(R29);`fetchToken` 一律 `await`。**#4a 之判準自此為**:getToken 之任何拋出或拒絕值(含惡意值)皆為該次嘗試之失敗 —— 每次嘗試一則事件、照常重試、最終以**原值**拒絕(Error 者為其訊息;惡意值原樣交出,其讀取由監聽器與呼叫端自行負責,主控裁示 2);機械化保護:`test/api-clientOutcomeShapes.test.mjs`(getToken 之形狀軸、序列、惡意值)、`test/api-clientToken.test.mjs`(thenable)。

以上 5、6 兩格已於第九輪修正:新增 `cbProgressSafe`,交予 axios 之兩個 progress 回呼一律經之。**只報首次** —— 進度回呼於單次請求內會觸發數十至數百次,逐次通報會把 error 通道灌爆;「本次請求之進度回呼壞了」為一個事實,故一則。

> **2026-10-13**:#3、#5、#6 三格之保護(`cbProgressSafe` 與 `sendDataSlice` 之包裝,同一保護兩處手寫)收斂為呼叫層級之 `ctx.wrapProgress` 一處,並加「中止後不呼叫」—— axios 於取消時補送節流中之進度(瀏覽器於 `abort()` 同步期間、nodejs 於其後數 ms),傳輸層不保證取消後不再回呼(R27)。#4a、#4b 之 `getToken` 經 `ctx.callApp`。保護之語意(拋錯只報首次一則、不影響結果)不變。

> **2026-12-26**:#3、#5、#6 之保護原只涵蓋同步拋錯,`cbProgress` 所回傳之 Promise 遭拒絕者無人接手。`ctx.wrapProgress` 改為以 `Promise.resolve` 採納回傳值並接住其拒絕,與同步拋錯共用同一個只報首次之出口(`report`);不等候,故不影響進度之次序與呼叫之結果;中止後才拒絕者由 `ctx.emit` 不發。機械化保護:`test/api-callbackOptions.test.mjs`(三個公開方法 × 回傳值之形式,以子行程驗行程仍在執行)、`test/unit-ruleSites.test.mjs` 之 R27(位置鎖)。

**`sendDataSlice` 之三個呼叫點原判「刻意不套」,第九輪外部複審推翻並實測**:理由原為「落在呼叫鏈之 promise 內,拋錯使該次 promise reject 而非殺行程」—— 對其中兩個成立,對第三個不成立。

| 呼叫點 | 原本之下場 |
|---|---|
| 切片進度(`cbProgressSlice`) | 142ms reject —— 上傳失敗 |
| `bAllHash` 去重路徑之完成通知 | reject —— 上傳失敗 |
| **合併完成通知(`checkMerging` 內)** | **12000ms 未 settle** —— 例外沿 `.then` 傳到 `.catch(() => {})` 被吞掉,`pm` 永不 settle,`upload()` **永久懸置**且 0 則事件、0 行 console |

**同一個 `cbProgress` 三種下場,其中一種是懸置。** 第三格同時是 R10 結構層(settle 須排在回報之前)之未登記站點。

修法兩層:①**排序** —— `pm.resolve(res.msg)` 移到 `cbProgressMerge(...)` 之前;②**收斂** —— 於 `sendDataSlice` 內把 `cbProgress` 包一層,拋錯不影響上傳結果、只留一則 error 事件(只報首次)。收斂後三格下場一致:**進度回呼是通知通道,其失敗不決定上傳成敗**。

**機械化保護**:`tmp/probe_r9_verify.mjs` 第 3 節。分辨力已驗 —— 修正前行程級例外 5 次且 `execute` 從未 settle(行程死亡),修正後 **0 次**且 `execute` 正常 resolve。

> **本條之由來**:R9 已為 `cbProgress` 立過規則(「選用之回呼參數一律於呼叫前補預設」),但那條只管**參數缺漏**,不管**呼叫時拋錯**;R11 管了呼叫時拋錯,但只套在 server 之事件監聽器上。兩條規則各管一半,而 `:523`/`:539` 這兩格**兩條都沒蓋到**。又一次:規則對了,站點清單少了。

---

### R27 一次公開呼叫對外之全部輸出經其 ctx 之出口;公開 promise 與中止競速

**狀態:2026-10-13 新立並套用(前端中止,`opt.signal`),缺口 0**。實作為 `src/WConverhpClient.mjs` 之 `openCall`(入口)、`genCallCtx`(出口)與 `src/genAbortScope.mjs`(中止範圍)

**規則**:client 之每一次公開呼叫(`execute`、`upload`、`download`)於入口由 `openCall` 建立**唯一**之呼叫層級脈絡 `ctx`,並明傳至 `send`、`sendPkg`、`sendDataSlice`、`checkMerging`、`attemptFailed`、`downloadNodejs`、`downloadBrowser`。該呼叫對外之全部輸出一律經 `ctx` 之出口,出口於中止後一律不輸出:

| 輸出通道 | 出口 | 中止後 |
|---|---|---|
| error 事件 | `ctx.emit` | 不發 |
| console 訊息(重試訊息、回應形狀異常之診斷) | `ctx.log`(2026-11-24 起經 `diag`,不直接呼叫 console;見 R33) | 不印 |
| 應用端 `cbProgress` | `ctx.wrapProgress`(兼補預設;拋錯與回傳之拒絕合計只報首次,R9、R13) | 不呼叫;中止前所回傳之 Promise 於中止後才拒絕者亦不發事件 |
| 應用端 `getToken` | `ctx.callApp(() => fetchToken(ctx))` | 已中止不呼叫;懸置中不再等待,其時限之計時器於中止當下清除 |
| 公開 promise 之結局 | `ctx.run`(入口競速:本體與中止競速) | 尚未 settle 者一律以 `signal.reason` 拒絕 |

唯一例外:`openCall` 內之 `invalid opt.signal`(型別錯誤時尚無中止範圍,以 `evEmit` 直接發出)。各等待點之判斷(`send` 開頭、重試迴圈、切片迴圈、合併輪詢之 `.then`)**只是提早停工、釋放資源之最佳化,不是正確性之來源**——漏判不構成契約缺陷,只延後資源之釋放。**例外為不可撤銷之副作用前之判斷**(交給瀏覽器下載管理器之 `a.click()` 前、nodejs 落檔之建檔前):入口競速只決定 promise 之結局,擋不住已發生之副作用,故此二處是正確性之一環,以 `unit-ruleSites` 之 R27 位置鎖守住(取 token 之後、`a.click()` 之前判中止;建檔前判中止、建檔後註冊刪除)。

**why**:前端原無「一次公開呼叫」之範圍概念,對外輸出散在各站點直接呼叫。審計時之模擬版 v1 把「判中止」手寫在 8 個等待點,獨立複審找出之 4 個缺口全部是「下一個沒被手寫到之站點」:

| 缺口(複審編號) | 機制 |
|---|---|
| 中止後仍呼叫 cbProgress(R1) | axios 之進度節流(`helpers/throttle.js`,3Hz)於取消時 flush:瀏覽器於 `abort()` 之同步期間(`adapters/xhr.js` 之 `onCanceled` → `done()` → `flushDownload`),nodejs 於其後數 ms(`adapters/http.js` 之 `flushOnFinish` 經 nextTick) |
| 中止後拋錯之 cbProgress 仍發 `cbProgress error`(R2) | 同上 |
| 回應已到、續行未執行之窗口內中止 → 以值 resolve、sizeSlice mismatch 仍發、切片回應後仍呼叫進度(R3) | 等待點已過,續行無守門 |
| 已中止仍呼叫 getToken 一次(R4) | `race(fetchToken())` 先求值 |

逐站點補 `if` 只會在下一個新增之 await 再漏(同一規則手寫 ≥2 處即補丁堆積)。改為兩個擁有者後,上述四格皆由出口與入口競速擋下。

**分界(與既有規則)**:

| 規則 | 關係 |
|---|---|
| R5(同一次失敗恰一則) | 中止不是一次嘗試之失敗:中止後之失敗不發(ctx.emit 擋);中止前已發者不收回。client 之 error 站點總量改以 `(evEmit|ctx.emit)('error'` 計 |
| R9、R13(cbProgress 之預設與保護) | 兩處手寫之保護(send 之 cbProgressSafe、sendDataSlice 之包裝)收斂為 `ctx.wrapProgress` 一處 |
| 專案 CLAUDE.md 之重試原則 | 不變。中止不是錯誤類型,是呼叫端撤回請求;「可證明不需重試」之例外清單不增項 |
| R12(請求永不終結之分界線) | 中止是「讓有權決定者畫線」之一種:呼叫端以 `AbortSignal.timeout()` 為整個呼叫設上限,套件不自訂期限 |

**盤點指令**
```bash
grep -cE "evEmit\('error'" src/WConverhpClient.mjs                 # 剝註解後須為 1: 只在 openCall(invalid opt.signal); 裸跑 2(executeCore 內另有一行註解掉之舊派發), 權威判定在 unit-ruleSites
grep -cE "ctx\.emit\('error'" src/WConverhpClient.mjs              # 須為 12(見下表; 2026-10-14 +1: sendDataSlice 之雜湊計算失敗; 2026-12-29 +2: download 之 fileId、downloadBrowser 之網址組成)
grep -cE "console\.\w+\(" src/WConverhpClient.mjs                  # 剝註解後須為 0(2026-11-24 R33 起): 診斷輸出只經 genCallCtx 之 ctx.log → diag(裸跑另含註解內之字樣, 權威判定在 unit-ruleSites)
grep -cE "ctx\.callApp\(\(\) => fetchToken\(ctx\)\)" src/WConverhpClient.mjs   # 須為 2: callApiCore、downloadBrowser 管理器路徑
grep -cE "ctx\.wrapProgress\(" src/WConverhpClient.mjs             # 剝註解後須為 2: send、sendDataSlice; 裸跑 4(另 2 行為說明之註解), 權威判定在 unit-ruleSites
grep -cE "openCall\(opt\)" src/WConverhpClient.mjs                 # 須為 3: execute、upload、download
grep -cE "ctx\.run\(" src/WConverhpClient.mjs                      # 須為 3: execute、upload、download 各 1(2026-12-29 起 download 於 ctx.run 內先檢核 fileId 才依環境分支; 其前為 4)
grep -nE "new AbortController\(|addEventListener\('abort'" src/WConverhpClient.mjs   # 須為空: 由 src/genAbortScope.mjs 擁有
```

**站點數:出口 5 類 / 入口 3 方法;error 站點 13(ctx.emit 12 + evEmit 1)**(2026-12-29 盤點;2026-10-14 為 11,2026-10-13 為 10)

| ctx.emit('error' 之站點 | 所在 |
|---|---|
| 一次嘗試之失敗 | `attemptFailed`(呼叫點:`callApi` 之重試迴圈、`checkMerging` 之 state:error) |
| cbProgress 拋錯或回傳之 Promise 遭拒絕 | `ctx.wrapProgress`(send 與 sendDataSlice 共用) |
| JSON 本體無法序列化 | `send` |
| execute 輸入無法序列化 | `sendPkg` |
| sizeSlice mismatch | `sendDataSlice` |
| invalid state(不可達) | `executeCore` |
| upload 輸入不支援 | `uploadCore` |
| 未給 fdDownload | `downloadNodejs` |
| 管理器路徑 getToken 拋錯 | `downloadBrowser`(catch 內先判中止,中止者不發) |
| 字串之 `fileId` 含孤立代理對(2026-12-29) | `download`(各環境一致,不送出請求、不重試) |
| 下載網址無法組成(2026-12-29;字串以外之 `fileId` 或 token 於編碼時拋錯) | `downloadBrowser` 管理器路徑 |
| upload 之雜湊計算失敗(2026-10-14) | `sendDataSlice` 之 `hashOf`(catch 內先判中止,中止者以 reason 拒絕、不發;其餘一則事件 + `classifyFailure` 之值、不重試) |

| 最佳化之等待點(非正確性來源) | 所在 |
|---|---|
| 已中止不送出 | `send` 開頭 |
| 迴圈開頭、attemptFailed 之後(監聽器內中止之重入)判中止 | `callApi` |
| 可中止之退避 | `ctx.scope.delay(t)` |
| 雜湊之等待 | `sendDataSlice` 之 `hashOf`(內為 `ctx.scope.race(() => calcHash(...))`;整檔雜湊與各切片雜湊共用;2026-10-14 起失敗者為入口失敗,中止者以 reason 拒絕) |
| 切片迴圈開頭 | `sendDataSlice` |
| 合併輪詢:onAbort 清 interval;`.then` 開頭判中止 | `checkMerging` |
| 交給瀏覽器下載管理器前(**不可撤銷之副作用,正確性之一環**) | `downloadBrowser`:取 token 之後、`a.click()` 之前 |
| 交 axios 之 signal | `send` 之組態 `signal: ctx.scope.signal` |
| nodejs 落檔(驗收時補,見下;2026-12-22 改寫暫存檔) | `saveStreamToFile(..., ctx.scope)`:本體寫入同夾之暫存名(`w-conver-hapi-<隨機識別>.tmp`,`wx` 同步建立),收妥後改名為正式名(R37)。建檔前判中止(已中止者不建檔);建檔後以 `scope.onAbort` 註冊,中止時於 `abort()` 之同步期間關閉寫入並刪除**本次之暫存檔**,其後錯誤分支不再刪;改名之每次嘗試前先判中止,且判定與改名(`renameSync`)之間不讓出執行緒,故已中止者不再改動正式名;等待占用解除中之中止當下即結束等待。**正式名於任何時點皆為完整檔(舊檔或新檔),失敗、中止、改名用盡皆不動舊檔** |

**機械化保護**:`test/unit-ruleSites.test.mjs` 之「R27」(上列之數字與位置鎖:直接 evEmit('error' 只在 openCall 內、console.log 只在 genCallCtx 內、fetchToken 皆經 ctx.callApp、sendDataSlice 於第一次呼叫 cbProgress 前即包裝、client 不得自建 AbortController)、`test/unit-abortScope.test.mjs`(中止範圍之單元)、`test/api-clientAbort.test.mjs`(Node 側之入口 × 中止階段 × 觸發時序 × cbProgress 之行為表,斷言量 `abort()` 返回後含其同步期間)、`test/e2e-abort.test.mjs`(真 Chromium:XHR 中止、blob 下載中止與 `abort()` 期間之進度 flush、下載管理器交出前後)。

**分辨力**:`api-clientAbort` 對 HEAD 之 client(無 opt.signal)與審計時之模擬版 v1(只在等待點判中止)皆紅。

> **使用者視角驗收時發現並修正(2026-10-13)**:以真實呼叫端寫法於 nodejs 下載中途取消,**拒絕當下**不完整檔仍在(10/10;`setImmediate` 後才刪)—— pipeline 之錯誤分支於串流銷毀、寫入 fd 關閉之後才執行。原測試於拒絕後等 500ms 才查,量不到「拒絕當下」(與審計時之「settle 之後」代替「abort 之後」同型,經驗 E3b 之第五次)。且「取消後立刻重新下載同一檔」時,晚到之刪除可刪到新檔、晚到之建檔(標頭已到時中止,續行仍進落檔)可截斷新檔。修法見上表「nodejs 落檔」列;`api-clientAbort` 之 D1、T1 改於拒絕當下查(修正前紅、修正後綠),另增「標頭已到時中止後立即重下載同一檔」一格(修正前亦綠:本機時序下舊呼叫之建檔與刪檔皆早於新下載建檔,只作回歸守門);`unit-ruleSites` 之 R27 鎖「建檔前判中止、建檔後註冊」之位置。

---
