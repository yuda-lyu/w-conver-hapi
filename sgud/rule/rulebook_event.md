# 規則帳本:錯誤事件

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

本檔於 2026-12-30 續拆為 `rulebook_event.md`(本檔)、`rulebook_error.md`(只搬移,標題與內容不變);各條所在之檔見 `rulebook.md` 之索引,或以條號 Grep 本資料夾.

### R5 同一次失敗恰發一則 error 事件

**規則**:一次失敗對應恰一則 `error` 事件。兩層都認為自己擁有同一失敗時,須指定唯一持有者,下游只轉發不重報。

**盤點指令**
```bash
grep -cE "^\s*evEmit\('error'" src/WConverhpServer.mjs   # 總量(維護提示): 須為 23(第十一輪 28 → 19; 第十二輪 → 21: 上傳管線閘門、/main 之 admit 期間中斷補判; 2026-12-23 failPayload −1、readControl +1; 2026-12-24 /slc 接收時未預期之例外 +1; 2026-12-29 procApp 之讀取 then 即拋錯者 +1); 以 ^\s* 錨定排除被註解掉之派發
grep -cE "^\s*(evEmit|ctx\.emit)\('error'" src/WConverhpClient.mjs   # 總量(維護提示): 須為 13(2026-12-29 起; 其前為 11; 第十一輪 13 → 10; 2026-10-13 起計入呼叫層級之 ctx.emit, 組成為 ctx.emit 9 + evEmit 1, 見下方 2026-10-13 註; 2026-10-14 結局判定修正 → 11: 雜湊計算失敗之入口事件 +1); 裸跑不加 ^\s* 會多計註解掉之派發 —— 第十輪納入時沿用 server 指令而未驗分辨力(B 卷 §①-1.5)
grep -cE "^\s*evEmit\('error'" src/WConverhpClient.mjs   # 擁有者鎖(2026-10-13): 須為 1, 只在 openCall 之 invalid opt.signal; 其餘一律經呼叫層級之 ctx.emit(中止後不發, 帳本 R27)
grep -c "checkConn(" src/WConverhpServer.mjs               # 擁有者鎖: 須為 2(定義 + admit 內唯一呼叫), 路由不得直接呼叫
grep -c "evEmit('handler'" src/WConverhpServer.mjs         # 擁有者鎖: 須為 1(只由 admit 發, 權限未通過即不發)
grep -c "attemptFailed(" src/WConverhpClient.mjs           # 擁有者鎖: 須為 2(callApi 之重試迴圈、checkMerging 之 state:error)
grep -c "serverError" src/WConverhpClient.mjs              # 剝註解後須為 0(已由 wrapNoRetry + attemptFailed 取代; 否則同一事實兩個擁有者); 裸跑得 2, 皆為說明其由來之註解, 權威判定在 unit-ruleSites
```
**站點數:總量 server 28**(即時派發 **23** + 建構期 `evEmitDelay('error'` **4** + 監聽器出錯之通報 `ev.emit('error'` 1,見 R11)**+ client 13**(2026-10-14 +1:`sendDataSlice` 之雜湊計算失敗;2026-12-29 +2:`download` 之 `fileId` 不合格式、`downloadBrowser` 之下載網址無法組成);**擁有者鎖 8**(server:`admit`、`readOutput`、`replyPacket`、`readControl`(2026-12-23 起;原 `failPayload`,R38);client:`attemptFailed`、各入口拒絕、`ctx.wrapProgress`(2026-10-13 起;原 `cbProgressSafe`)、`invalid state`)。權威判定在 `test/unit-ruleSites.test.mjs`(剝註解後計數)。

> **2026-10-13 之改寫(前端中止,R27)**:client 之 error 事件一律經「一次公開呼叫」之脈絡 `ctx.emit` 發出,中止後一律不發;唯一例外為 `openCall` 之 `invalid opt.signal`(型別錯誤時尚無中止範圍,以 `evEmit` 直接發出)。**總量 10 不變而組成改變**:新增 `invalid opt.signal` +1、`cbProgressSafe` 與 `sendDataSlice` 之包裝收斂為 `ctx.wrapProgress` 一處 −1(主控裁示原預估 10 → 11,係以收斂前之結構估算)。計數錨改為 `(evEmit|ctx.emit)('error'`(`test/unit-ruleSites.test.mjs` 之 R5)。**中止不是一次嘗試之失敗**:中止後之失敗(在途請求之 CanceledError、合併查詢之 state:error、sizeSlice mismatch、管理器路徑之 getToken error、cbProgress error)0 則;中止前已發者不收回。

> **第十一輪之改寫(B 卷 §③-3.6)**:總量數字只能偵測「有人增刪了一處」,偵測不到「同一次失敗發了兩則」或「某條路由漏了處置」;路由層收斂後總量必變,只改數字則鎖形同虛設。故本條改以**擁有者鎖**(擁有者之個數,有下界意義)為分辨力來源,總量降級為維護提示(維護規則第 6 條);server 側另以行為表 `test/api-errorEventOnce.test.mjs`(失敗種類 × 六路由,成員取自 `test/tools/api-axes.mjs` 之 `allRoutes`)逐格斷言則數、訊息、狀態碼,並鎖「權限未通過不發 handler 事件」與「六路由所見之 authorization」。**分辨力已驗**:把 `src/routeSpec.mjs` 之 `dwgf.authFrom` 改錯 → 該表與 `unit-routeSpec` 各 1 紅(而 325 條舊測試全綠 —— B 卷 B4 所指之靜默壞格)。

> **第十輪之範圍更正**:本條規則是全套件的,盤點指令卻只掃 server;client 之 11 個(修正前)站點無人盤點,而本輪 D6(「伺服器回業務錯誤」於標頭協定 0 則)正在 client。client 以 `serverError` 為該事實之唯一處置(`callApiCore`、`downloadStream`、`checkMerging` 三處皆經之)。本條無法只靠站點數判定(同一失敗可能跨站點),故以**失敗種類 × 事件則數**為表:

> **第九輪更正**:本行原寫「即時派發 24 + 建構期 `evEmitDefer` 1」,兩處皆過期 —— 實測即時派發為 **23**(`node tmp/measure_sites.mjs`),且函數名於第八輪已改為 `evEmitDelay`。
> `test/unit-ruleSites.test.mjs:244-246` 之期望值(23/1/1)一直是對的,**錯的是帳本的散文**。
> 教訓:帳本之數字與測試之期望值是同一件事的兩份寫法,兩份就會不一致(§本帳本存在之理由的同型)。修正任一處時須同時對照另一處。

| 失敗種類 | 現況則數 | 應然 | 狀態 |
|---|---|---|---|
| verifyConn 拋錯 | 1 | 1 | 已套(`api-verifyConnError` 斷言 `=== 1`) |
| 監聽器同步拋錯 | 1(`onListenerError`) | 1 | 已套 |
| download 形狀錯誤(`/dw`、`/dwgf`) | 1 | 1 | 已套 |
| download 形狀錯誤(`/dwgfn`) | 1(`:1455`,第五輪補) | 1 | 已套 |
| download 應用端 reject | 0(三路由一致) | 0 | 已套 |
| `/slc` 連線中斷 / 寫入失敗 | 1(第三輪修 #15 前為 2) | 1 | 已套 |
| `/slc` 接收時拋出未預期之例外 | 1(該路由之 catch:`receive` 之兩種固定訊息以外者) | 1 | **已套(2026-12-24)**:原為 0 則,且原始例外進錯誤封包(R17)、寫入串流與暫存檔不收;`api-replyFixedMessage` |
| `.ro` 序列化失敗 | 1(由外層 encodeOut 唯一持有;mmg 不再另報) | 1 | **已套**(#33) |
| `/main` 畸形本體 | 1 | 1 | **已套**(#26) |
| 標頭值非法(`Return-Msg`) | n/a(改為略過該標頭, 不再是失敗) | n/a | **已套**(#25) |
| 應用端輸出為 function / symbol | 1(`procApp`) | 1 | **已套(第十輪 A8)**:原為 0 則(execute 得 `invalid msg.output`) |
| 應用端以 `pm.resolve` 直接交出「讀取 `then` 即拋錯」之值(已撤銷之 Proxy、`get` 陷阱拋錯之 Proxy) | 1(`procApp`) | 1 | **已套(2026-12-29)**:原由 Promise 自身拒絕,與應用端之拒絕無從分辨而為 0 則,引擎之訊息原樣回前端(R17);現於交出當下先讀一次 `then`,拋錯者以自建物件之參照識別(R29),處置同上列;`api-vanishingOutput`、`api-hostileValueProbe` A1 |
| `/ulctr` 內部呼叫拋錯 | 1(`internal`) | 1 | **已套(第十輪 A11)**:原為 0 則且錯誤封包含伺服器路徑 |
| `/ulctr` 之合併檔或狀態標記檔讀不到 | 1(`internal`;每次請求) | 1 | **已套(2026-12-25,R39)**:原視為不存在而 0 則;`merge-slices-get` 之應用端拒絕值仍為 0 則;`api-mergeUnreadable` |
| 建構期:暫存資料夾無法建立 / 外部 serverHapi 路由註冊失敗 | 1 / 1(`evEmitDelay`) | 1 | **已套(第十輪 D7、A13)** |
| client:伺服器回業務錯誤(封包 / 標頭 / 合併查詢之 state:error) | 每次嘗試 1(`serverError`) | 1 | **已套(第十輪 D6、N2)**:原標頭協定與合併查詢皆 0 則 |
| client:upload 輸入不支援 / JSON 本體無法序列化 | 1 | 1 | **已套(第十輪 D2、A10)** |
| **本體為無效封包(`/ulctr`、`/dwgfn`、`/dw`)** | 1(`readControl`,於驗證通過後;未通過驗證者 0) | 1 | **已套(第十一輪 A1;2026-12-23 移至驗證之後,R38)**:原為 hapi 裸 400、0 則 |
| **client:傳輸層失敗(連不上、逾時、413、5xx)** | 每次嘗試 1(`attemptFailed`) | 每次嘗試 1 | **已套(第十一輪 N3)**:原為 0 則(實測四種皆 0);413 因不重試而恰 1 |
| **上傳管線受理新工作而無 upload 接聽者(`/slc`、`/ulctr` 三模式)** | 1(`requireListener`) | 1 | **已套(第十二輪)**:原為 0 則且落檔(R12) |
| **前端於 admit 期間中斷(五條 POST 路由)** | 1(`readBody` 之補判、`/slc` 之 onAbort) | 1 | **已套(第十二輪)**:原為 0 則且 handler 永不終結(R12) |
| **建構期:曝露與存取控制選項有給而無效** | 每選項 1(`errsOpt` 迴圈) | 每選項 1 | **已套(第十二輪)**:原為 0 則且靜默退回最寬鬆(R26);2026-12-24 加入 `maxSizeUpload` |
| **`/main` 封包元素數超過 `maxNodes`** | 1(`/main` 之既有派發點,文字格式不變:`invalid request packet for apiMain: …`) | 1 | **已套(2026-12-24,R38)**;回應標示不可重試,`execute` 0 次;`api-maxNodes` |
| `verifyConn` 所回之非布林者(任何型別標籤之 Promise、thenable)拒絕,或其 `then` 讀取、呼叫時拋錯 | 1 | 1 | 已套(2026-12-26,R12;`api-verifyTimeout`) |
| **`verifyConn` 逾 `checkTimeoutMs` 未落定** | 1(`checkConn` 既有之 catch,`verifyConn error for apiType[…]: timeout[…ms]`) | 1 | **已套(2026-12-24,R12)**:原為 0 則且處理函數永久懸置;逾時後才落定者 0 則;`api-verifyTimeout` |
| **本體超過上限(413)** | 0;丟棄期間前端斷線者:以 `Content-Length` 判定 0、以計數判定 1(接收失敗) | 同左 | 未變(2026-12-24 改由套件於驗證後判定,則數沿用,R38);`api-overLimit`、`api-verifyBeforeBody` |
| 切片序號與總數不合、`file is too large`、`upload is unavailable` | 0 | 0(參數錯誤與建構參數所定之拒絕) | 已套(2026-12-24);`api-sliceNumbers`、`api-maxSizeUpload` |
| 上傳之 `.ro` 損毀且無接聽者 | 2(損毀之記錄 1 + 無人接聽 1) | 2(兩件不同失敗) | 已套(第十二輪以 `api-uploadNoListener` 鎖住;非重複) |
| **client:`opt.signal` 有給而非 AbortSignal** | 每次呼叫 1(`openCall`) | 1 | **已套(2026-10-13)**;`api-clientAbort`、`e2e-abort` |
| **client:中止(`opt.signal`)之後之任何失敗** | 0(`ctx.emit` 之閘門) | 0(中止不是一次嘗試之失敗) | **已套(2026-10-13,R27)**:修正前無中止能力;`api-clientAbort` 以「`abort()` 返回後(含其同步期間)」量 |

**第十一輪:client 側改以「失敗種類 × 計數單位 × 擁有者」為表(B 卷 §③-3.3(4)),站點數不再是判準,改鎖「每一列各有一個擁有者且擁有者數 = 列數」**

| 失敗種類 | 計數單位 | 則數 | 擁有者 |
|---|---|---|---|
| 凡一次嘗試之失敗(傳輸:連不上、逾時、413、5xx;業務:錯誤封包、`Return-Type:error`;封包解析;getToken 拋錯、逾時、所得之 token 含不能放入標頭之字元) | 每次嘗試 | 1 | `callApi` 重試迴圈內之 `attemptFailed`(**唯一**);事件值經 `classifyFailure` 與最終拒絕值同一算法(413 → `Payload Too Large`) |
| **切片送出失敗而該片已讀不到**(上傳途中檔案被刪除、清空、改動;2026-12-24) | 每次呼叫(不重試) | 1 | `callApi` 之 `attemptFailed`(同上列之唯一出口;不需重試於 `callApiCore` 之失敗處標示,R29),值為讀取之錯誤訊息。原為每次嘗試一則網路錯誤、重試至次數用盡 |
| 合併查詢之 `state:error`(HTTP 成功、本體為終結態,不經迴圈) | 每次查詢 | 1 | `checkMerging` 呼叫同一個 `attemptFailed`(第十輪 F6 之站點;A 卷指出照字面收斂會使此格靜默退回 0 則而唯一測試不計數,故 `api-uploadMergeError` 改為計數並斷言恰一則) |
| 入口即拒絕(`invalid opt.signal`(2026-10-13)、`invalid input for upload`、`invalid fdDownload`、`invalid fileId: must be a well-formed string` 與 `invalid fileId or token: can not be encoded in a URL`(2026-12-29)、`input can not be serialized`、`sizeSlice mismatch`、管理器路徑之 `getToken error`、**upload 之雜湊計算失敗(2026-10-14)**) | 每次呼叫 | 1 | 各入口(不進重試鏈);`invalid opt.signal` 以外皆經 `ctx.emit`;雜湊計算失敗之值經 `classifyFailure`(原以原始錯誤物件拒絕且 0 則:nodejs `fs.openAsBlob` 後改寫檔案 → `NotReadableError`,實測) |
| `cbProgress` 拋錯,或所回傳之 Promise(含 thenable)遭拒絕(2026-12-26) | 每次請求(兩者合計只報首次) | 1 | `ctx.wrapProgress`(2026-10-13 起;原為 `cbProgressSafe` 與 `sendDataSlice` 之包裝兩處手寫) |
| 中止(`opt.signal`)之後 | — | 0 | `ctx.emit` 之閘門(R27) |
| `invalid state` | 每次呼叫 | 1 | `execute` |

> **2026-10-14 結局判定修正(審計與其修正,主控裁示 1–4)**:本表第一列之「`attemptFailed` 為一次嘗試失敗之**唯一**出口」修正前不成立 —— `callApi` 以 wsemi `pmConvertResolve` 分類嘗試結果,拒絕值之 `reason === 'cancelled'` 者被分為第三態而不進迴圈,以 `''` 結束:**0 則、不重試**(應用端拒絕值、其 `toJSON`、getToken 拒絕值、宿主 axios 攔截器之值、`signal.reason` 皆可觸發;CLAUDE.md 之 failTwice 以取消形狀實作即破);另 `isNoRetry` 以 `get(msg,'response.status') === 413` 對任意失敗值判不重試。修法:`callApi` 以自身之 `attempt`(try/catch)取 `{ state, msg }`,不再 import `pmConvertResolve`;不需重試改於來源標示(R29)。帳本之盲點:擁有者鎖只數 `attemptFailed(` 之呼叫點(2),量不到「有一條不經它的出口」—— 出口是由輔助函式之第三態產生,不是本檔之一行程式碼;行為面改由 `test/api-clientOutcomeShapes.test.mjs`(形狀軸 × 來源 × 路徑)鎖住。

**明文裁定(B 卷 B1)**:合併輪詢無限,長時間斷線之 `upload()` 每輪查詢各自重試並各發事件,**事件數無上界**(每輪最多 1+retryUpload 則,速率受退避約束,估算約 11 則 / 6.6 分鐘)—— 與「重試導致等待久」同族之刻意,已寫進 client JSDoc;不需要者不註冊 `error` 監聽器。修正前業務錯誤側本就每 2 秒一則(伺服器有回應故無退避),本輪之增量噪音小於既有噪音。機械化保護:`test/api-clientAttemptEvents.test.mjs`(ECONNREFUSED ×3、413 ×1、5xx ×3、timeout ×2,與 retry>0 之業務錯誤對照組 ×3 不變)。

---

### R11 事件一律於呼叫端堆疊上派發;監聽器須為同步

**規則**:
1. 派發一律於**呼叫端之堆疊上**直接 `ev.emit`,並以一個普通的 `try` 攔截監聽器之同步拋錯。**不得以 `setTimeout` 脫勾派發** —— 唯一例外是建構期之失敗事件,以 `evEmitDefer` 表達。
2. **監聽器須為同步函數**,不可為 `async`、不可回傳 promise。非同步結果一律以事件所帶之 `pm` 回覆。

**why —— 三種派發方式之實測**(`tmp/probe_r8_core.mjs`,同一組惡意監聽器,看呼叫端能否用一個普通 `try/catch` 接住):

| 做法 | 同步拋錯 | async reject |
|---|---|---|
| A `setTimeout` + `ev.emit`(原作法) | **殺行程** | **殺行程** |
| B 拿掉 setTimeout,直接 `ev.emit` | **呼叫端接住** | **殺行程** |
| C 於堆疊上 `await` 監聽器 | 接住 | 接住 |

兩個**獨立**的成因:

- **堆疊被切斷** —— `setTimeout` 開了一個沒有呼叫者的堆疊,監聽器之同步拋錯即為 uncaughtException,呼叫端無論如何 try 都攔不到。**與 async 無關**:A 的第一格就是純同步監聽器。
- **回傳值被丟棄** —— `emit` 依 EventEmitter 規範不看監聽器回傳什麼,async 監聽器之 rejection 無人持有 → unhandledRejection。**與 setTimeout 無關**:B 拿掉了 setTimeout,這一格照樣紅。

**裁定**:採 B,並**裁定不支援 async 監聽器**(2026-09-10)。理由:①事件簽章已帶 `pm` 作為回覆通道,監聽器再回傳 promise 即同一次呼叫兩條回覆通道,而 EventEmitter 對第二條沒有任何契約(Node 文件明載 async handler 有問題、`captureRejections` 為 opt-in、eventemitter3 未提供);②實際衝擊為 0 —— 全專案 `srv.mjs` 與所有測試共 86 個監聽器,**async 者為 0**,唯一使用者是驗證該承諾之測試 fixture 本身;③採 C 就得保留「取 listeners、處理 once、檢視回傳值」那整套自製機械,而該機械**本身會長洞**(見下)。

**建構期為何仍需延遲**(`tmp/probe_r8_defer.mjs`):

| 應用端註冊時機 | 直接 emit | setTimeout 包 |
|---|---|---|
| 建構後**同步**註冊(本專案寫法) | 1 | 1 |
| 建構後隔一個 `await` 才註冊 | **0** | 1 |

`startServer()` 之 `.catch` 本就在 promise 鏈上,故同步註冊者直接派發亦收得到;但隔一個 await 才註冊者收不到,延遲一輪即可涵蓋。**33 個派發站點中只有這 1 個需要延遲**,其餘皆於請求進來後才觸發,延遲對其毫無作用。

**實作:交由 wsemi 之 `evEmit` / `evEmitDelay`(1.8.92 起公開匯出)**

該兩者即「於呼叫端堆疊上直接 `ev.emit` 並以 try 攔截」之單一擁有者,且把本套件所需之紀律全部寫成**明文契約**:settle 排在通報之前(其 JSDoc 明載「此順序為明文要求,不得對調」)、通報自身亦包 try 並留痕、脫勾後仍於新堆疊內攔截、`ms` 夾至計時器上限。自行手寫等於把同一條規則寫第二遍,而規則寫兩遍正是本帳本各條重複出現之形狀。

本套件只補兩件 wsemi **明載不代為猜測**的事:

| 補什麼 | 為什麼 |
|---|---|
| `funSettle` | wsemi 不猜測 pm 之位置;本套件之 pm 為事件之**最後一個參數**。不傳即等於沒有 settle,監聽器出錯時該請求懸置 |
| `funEmit`(形狀轉接器 `funEmitOfPkg`) | wsemi 之通報形狀為 `{fun,name,msg,args}` **物件**,而本套件 `error` 事件之對外契約為**字串訊息**。須經 `funEmit` 轉換而非另發一則,否則同一次失敗會有兩則事件(違反 R5) |

**盤點指令**
```bash
grep -c "evEmitBase(" src/WConverhpServer.mjs src/WConverhpClient.mjs   # 須各為 1(派發擁有者)
grep -c "evEmitDelayBase(" src/WConverhpServer.mjs                      # 須為 1
grep -c "ev\.emit(" src/WConverhpServer.mjs src/WConverhpClient.mjs     # server 須為 2(皆於 funEmitOfPkg 內), client 須為 0
grep -c "evEmitDelay('" src/WConverhpServer.mjs                         # 須為 4(皆為建構期; 其位置須在路由定義之外, 由 unit-ruleSites 逐一斷言; 第十二輪 +1: errsOpt 之派發迴圈)
node tmp/probe_r8_core.mjs                                              # B 之同步拋錯須為「呼叫端接住」
```

**站點數:派發擁有者 2(server / client 各 1),脫勾站點 4,形狀轉接器 1 —— 以上已套;另建構期失敗 6,缺口 0(第九輪 3、第十輪 +2、第十二輪 +1)**

**本條之延伸:建構期之非同步失敗須被觀察**

規則同族 —— 凡於建構期發起而未被 await 之 promise,其 rejection 須被接住並以 error 事件通知,否則即為 unhandledRejection 而使行程崩潰。

| 站點 | 現況 | 狀態 |
|---|---|---|
| `startServer()`(`:1691`) | `.catch` → `evEmitDelay('error', ...)` | 已套 |
| **`stop()` 之 `server.stop()`** | 改為 `async`,內部 `await` 並以 try 收斂,失敗走 error 事件;回傳之 promise 恆 resolve | **已套(第九輪)** |
| **停止後仍有背景工作**(切片回應之延遲、合併) | 見 R42 | 已套(2026-12-29) |
| **`stop()` 未等待 `startServer()`** | `startServer()` 之 promise 原被丟棄,`stop()` 於啟動未完成時呼叫即落入 hapi 之 initializing 階段而被拒 —— 實測 `new` 後立刻 `await stop()` 於 46ms 回來、發一則 `Cannot stop server while in initializing phase`,而**伺服器隨後照樣起來並持續服務**(port 可連線且回 HTTP 200);已改為保留 `pmStart` 並於 `stop()` 內先 `await` 之 | **已套(第九輪)** |
| **暫存資料夾建立失敗**(wsemi 之 `fsCreateFolder` 以回傳 `{error}` 表達而不拋) | `evEmitDelay('error', 'create pathUploadTemp[...] error: ...')` | **已套(第十輪 D7)**:原回傳值被丟棄,建構期 0 則、之後每次上傳各自失敗 |
| **曝露與存取控制選項有給而無效**(verifyConn、corsOrigins、useInert、pathStaticFiles;見 R26) | 解析時收進 `errsOpt`,於 `evEmitDelay` 定義後以單一迴圈逐則派發(一選項一則) | **已套(第十二輪)**:原為靜默退回最寬鬆之預設、0 則;其中 `corsOrigins: [123]`、`['*', x]` 與拋錯之 Proxy 型 verifyConn 原使建構子同步拋出,今皆不拋 |
| **外部 serverHapi 之路由註冊失敗**(路由衝突、apiName 非法) | try + `evEmitDelay` | **已套(第十輪 A13)**:原於建構子內同步拋出,而自建伺服器之同一失敗走 error 事件 —— 同一失敗依部署方式兩種通道 |

> **第十輪:不以包裝函數維持「脫勾站點恰為 1」**。規劃曾擬以 `emitStartupError()` 包住唯一之 `evEmitDelay`,使 `unit-ruleSites` 之數字不必改;兩份外部複審皆指出這會使鎖**名存實亡** —— 鎖住的變成「包裝函數存在」,日後在請求路徑呼叫該包裝函數不會紅。已改為三個站點各自直接呼叫,測試逐一斷言其位置在路由定義之外。**「數字不必改」不是優點,是鎖被繞過的訊號。**

> **本組之教訓**:第九輪修 `stop()` 時只登記了「未 await `server.stop()`」與「不回傳 promise」兩個缺口,交外部複審後才被指出**第三個** —— 而第三個才是使「呼叫端以為停了、其實沒停」的那一個。前兩個缺口都在 `stop()` 這個函數**之內**,第三個在它**之外**(建構期丟棄了一個 promise)。修某個函數時,只看它自己不夠,要看它依賴的狀態是誰建立的。

`stop()` 之缺口有二:①`server.stop()` 回 promise 而未接,一旦 reject 即 unhandledRejection;②不回傳 promise,呼叫端無從得知何時真正停止(測試中 `wo.stop()` 之後立即結束時,伺服器可能仍在關閉)。**兩者須一併處置** —— 只改其一時,「回傳 promise 但其 rejection 由呼叫端負責」與「不回傳但內部以事件通知」是兩種互斥的契約,選一種並寫清楚。

**結構層**:settle 排在通報之前這一條已由 wsemi 擁有並明載;本套件之責任縮為「**把 `funSettle` 傳進去**」。`checkConn` 之 `m = false` 須早於其通報則仍由本套件擁有。

**機械化保護**:`test/unit-ruleSites.test.mjs` 之 R11 兩條;行為面由 `test/api-processSafety.test.mjs`(含新契約之正向鎖定)與 `test/api-hostileErrorValues.test.mjs` 覆蓋。

> **本條之兩個教訓**
>
> **其一:對外承諾了一件由相依套件實作的事。** 本套件 JSDoc 承諾「監聽器同步拋錯或 async reject 皆由套件攔截,不會使伺服器行程崩潰」,而那是靠 wsemi 之 `evem({type:'safe'})` 兌現的。wsemi 1.8.91 基於規範考量移除該能力(且該移除是對的),承諾即落空 —— 落空的形式是**整個測試行程中斷**,不是編譯錯誤,也不是某個測試變紅。
>
> **其二:自製保護層自身會長洞,而且長的是同一類的洞。** 落空後我先寫了一個 `emitSafe`(取 listeners 逐一呼叫、處理 once、檢視回傳值以觀察 async rejection),隨即以審 wsemi 的同一套規則自審,**一小時內在自己的新模組裡找到四個洞**,其中三個(`ispm` 觸發 `Symbol.toStringTag`、已撤銷 Proxy、`then` 呼叫時拋錯)**是保護層自己去碰應用端回傳值才產生的** —— 原本的 `emit` 根本不碰那個值,那三個洞在未加保護時並不存在。
>
> 這就是「修不完」的具體形狀:補洞補的是「手工重建呼叫堆疊」的枝節,而不是那個切斷堆疊的決定。**正解是把堆疊接回去,不是把守衛補齊。** 接回去之後,`emitSafe`、`ispm` 檢視、`once` 處理、「settle 須排在通報之前」的那條順序規則所保護的整個表面,一起消失。
>
> **其三:自有能力該由誰擁有,判準是「有沒有公開契約」,不是「哪邊寫得比較好」。** 第七輪我拒用 wsemi 之 `_evemEmit`,理由之一是它未由 index 匯出 —— 依賴一個 `_` 開頭的私有檔來兌現本套件的公開承諾,是把「其二」那個錯誤再犯一次,且犯在更沒有訊號的一層(私有檔改名連建置都不報錯)。wsemi 1.8.92 把它公開為 `evEmit` / `evEmitDelay` 之後,該理由消失,本套件即改為委派。**判準是公開契約之有無,而不是實作品質。**

---
