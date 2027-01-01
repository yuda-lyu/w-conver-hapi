# 規則帳本:錯誤封包與取因

本檔由 `rulebook_event.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### R6 應用端形狀錯誤一律回套件錯誤封包

**規則**:應用端交出之值不合契約時,回 HTTP 200 + `Return-Type: error` + 可解析封包;不得回裸 500、不得懸置、不得宣稱成功。屬應用端狀態,依重試原則**不標示** retryable。

**驗證形式**:行為規則,以測試而非 grep 盤點(本條約束回應之**形狀**而非程式碼之寫法,無 grep 指令為刻意)。**缺口 0**:

| 情境 | 現況 | 狀態 |
|---|---|---|
| fileSize/fileType/streamRead 各類非法 | 錯誤封包 | 已套(第三/四輪) |
| 屬性讀取拋錯 | 錯誤封包 + 一則帶真因之事件 | **已套**(#32) |
| `Return-Msg` 值非法 | 略過該標頭, 回應照常 | **已套**(#25) |
| `/main` 畸形本體 | 錯誤封包 + 一則事件 + 不觸發 execute | **已套**(#26) |
| 封包序列化後協定鍵消失 | 協定鍵經 canonProtocolValue 正規化, 結構上不可能消失 | **已套**(#34) |
| 應用端交出之值帶 `toJSON`,而其回傳 `undefined`、函數或 Symbol(協定鍵同樣消失) | 視同應用端回傳 `undefined`:對端收到 `null`,`execute`、`upload` 與已儲存之結果(`.ro`)一致;`toJSON` 拋錯者為 `output can not be serialized` + 一則事件;`toJSON` 之呼叫次數不變(由序列化器於取值時呼叫,`canonProtocolValue` 只包一層) | **已套(2026-12-29)**:原 `execute` 以 `invalid msg.output` 拒絕而兩端 0 則,`upload` 得 `undefined`;`api-vanishingOutput` |
| **`/ulctr` check-total-hash 之切片檔名無法解析索引** | 原直接 `throw`(而同一函數對「fileSize 非法」卻回 `{ error }`);已改為略過該檔(與 `checkSlicesHash.mjs:43` 之 `continue` 對稱) | **已套(第九輪)** |
| **worker 之 `{ error }` 被宣稱為 success** | `checkTotalHash` 與 `checkSlicesHash` 以**回傳 `{ error }`** 表達失敗而非拋錯,伺服器原未檢核,該物件原樣進入 `out.success` 並以 `Return-Type: success` 回應 | **已套(第九輪)**:`WConverhpServer` 之 `workerError` |

**第九輪新增之站點(worker 之 `{ error }`)**:此格同時違反本條(不得宣稱成功)與 R3(不得把「底層沒拋錯」當成功)。實測後果 —— 前端 `sendDataSlice` 之各項檢核(`bAllHash`/`sizeSlice`/`bSls`)皆因欄位為 `undefined` 而略過,於切片迴圈首次使用 `resUpCkt.slks` 時拋 `TypeError: Cannot read properties of undefined (reading 'indexOf')`。亦即**伺服器宣稱成功、前端崩在一個看不出原因的地方**(`tmp/probe_r9_rest.mjs` 第 2 節為修正前路徑,`rest2.mjs` 為端對端驗收)。

不標示 `retryable`:標示會減少重試,須另行舉證(見專案重試原則),本輪不做。

**第十輪新增之站點**

| 情境 | 現況 | 狀態 |
|---|---|---|
| 應用端輸出為 function / symbol(JSON 靜默丟鍵,`encodeOut` 之嚴格模式抓不到) | 錯誤封包 `output can not be serialized` + 一則事件(`procApp` 為應用端結果正規化之唯一擁有者,另把 `undefined` 正規化為 `null`) | **已套(第十輪 A8、D5)** |
| 下載欄位之型別判定拋錯(`Symbol.toStringTag` getter) | 錯誤封包 + 一則事件 + 串流銷毀(`validDownloadField`) | **已套(第十輪 A5)** |
| **例外:`/dwgf` 之錯誤狀態碼** | 本體封包與 `Return-Type`/`Return-Msg` 標頭同其他路由,**HTTP 狀態碼為非 2xx**:權限 403、參數 400、應用端無法提供檔案 404、應用端交出之內容不合契約 500 | **刻意(第十輪 A9)**;第十一輪起狀態碼表寫在 `src/routeSpec.mjs` 之 `statusOf`(六路由 × 六種 kind),由 `replyOf` 查表,不再於路由內手寫 |

**第十一輪新增之站點(A 卷 A1:R6 之站點清單只登記了 `/main`,而規則陳述是全套件的)**

| 情境 | 現況 | 狀態 |
|---|---|---|
| `/ulctr`、`/dwgfn`、`/dw` 之本體無法解析(截斷 JSON、中間層改寫) | 原為 hapi 於路由前置階段回**裸 400**、handler 不執行、0 則事件、client 照常重試;現由 `failPayload`(hapi 之 `payload.failAction`)回錯誤封包 `invalid request packet` + 一則事件,413 原樣拋回以維持 client 之不重試判定。**2026-12-23 起** `failPayload` 移除,改由 `readControl` 於驗證通過後判定(R38),回應相同;空本體與頂層非物件亦歸此格(原進入路由而回參數錯誤) | **已套(第十一輪 A1)**;`test/api-payloadParseFail.test.mjs`(修正前 3 紅)、`test/api-controlBody.test.mjs` |
| `/dwgf` 未給 filename | 原不帶 `Content-Disposition`(跨來源直接 GET 可顯示型別即導頁);現一律 `attachment`,有名才加 `filename*` | **已套(第十一輪 N6)**;非形狀錯誤,列此因同屬「應用端輸出之處置」 |

**`/dwgf` 例外之理由**:本條「一律 HTTP 200」之前提是「回應由 JS 解析本體與標頭」。`/dwgf` 之唯一消費者是瀏覽器下載管理器(client 之 `downloadByManager` 以 `a[download]` 導覽至此,沒有任何 JS 讀其回應),而下載管理器**只以狀態碼判定成敗** —— 實測(A 卷 playwright chromium)應用端拒絕、permission denied 皆被存成使用者之 `report.txt`(52B / 41B 之錯誤封包,`failure=null`),兩端 0 則事件。修正後同一探針之下載顯示 `canceled` 且不落地。對標:S3 預簽 URL 以 403/404 使瀏覽器顯示下載失敗。
**前提不成立之成員列為例外,不改規則本身** —— 其餘五條路由仍一律 200。測試端把差異寫成 `test/tools/api-axes.mjs` 之路由資料 `errorStatus` 與 `downloadErrorStatus(route, kind)`,各檔取自軸而不各自手寫 200 或 404(遵 R8)。

> **為何九輪未發現**:約 11 條斷言鎖著「`/dwgf` 之錯誤為 HTTP 200」—— 它們是由本條翻譯而來的測試,**把本條之盲點一起凍結成了規格**。規則之前提若沒寫下來,就沒有人會去問某個成員是否符合前提。

**機械化保護**:`test/api-failureNotSuccess.test.mjs` 之三條。分辨力已驗:停用 `workerError` 之檢核後 **2 failing**;對照組涵蓋 `fileSize` 為 `0`、`1024` 與**數字字串** `'1048576'`(後者為 R4b 之既有契約,不得被本次收嚴誤擋)。

**第九輪新增之站點(P5/P6)**:`checkTotalHash` 之 `:92` 以 `indexOf(\`${fileHash}_\`) >= 0` 判定切片檔(應為 `startsWith`,否則 `<其他前綴><fileHash>_<n>` 會被誤認為本檔切片),其後 `:110-115` 以 `sep` + `last` 解析索引,解析失敗即 `throw`。兩者為同一段邏輯之前後半。**注意本站點受 R14 約束**:實際執行者為 `checkTotalHash.wk.umd.js`,只改 `.mjs` 無效。

**2026-10-14 新增之站點(審計與其修正,主控裁示 1)**

| 情境 | 現況 | 狀態 |
|---|---|---|
| 應用端以惡意值**拒絕**(已撤銷之 Proxy、拋錯之 `Symbol.toStringTag`) | 原為 `encodeOut` 之 `canonProtocolValue` 以 wsemi `isfun`(= lodash `isFunction`,讀 `Symbol.toStringTag`、觸發 Proxy 之 `has` 陷阱)檢視拒絕值而拋錯逸出 → **裸 HTTP 500、伺服器 0 則**(同檔 `procApp` 對成功值早已改用 typeof —— 同一規則兩站點只套一處);改以 `typeof` 判 function/symbol,惡意值交 codec 嚴格模式 → 錯誤封包 `output can not be serialized` + 一則事件 | **已套**;`test/api-hostileErrorValues.test.mjs` |
| **client:下載之成功判定**(「不得宣稱成功」之 client 側) | 原以「沒有 `Return-Type: error`」判成功(否定式,fail-open):網址誤指 SPA 主機、代理之 2xx 錯誤頁、宿主 `axios.defaults.validateStatus` 全放行時,把該本體當成使用者之檔案交出、resolve、0 則;改為須帶本套件之下載標頭(`Content-Disposition`,伺服端 `/dw` 之成功回應必帶)才算成功,否則以 `invalid download response from server` 拒絕並照常重試(肯定式,與封包路由之嚴格解碼同型) | **已套**;`test/api-clientOutcomeShapes.test.mjs` |

> 前提(E20):本條「一律 HTTP 200 + 可解析封包」之前提為「回應由 JS 解析」;client 側之對應前提為「**成功須能證明是本套件之回應**」—— 封包路由由嚴格解碼證明(`u8arr2obj` 之嚴格模式 + 協定鍵),串流下載由下載標頭證明。下載以外之成功路徑無否定式判定(R29 之盤點)。

---

### R10 取因表達式一律經 getErrorMessage,且保護函數內「非做不可」之事排最前

**規則**:凡於 catch 或錯誤回呼內把 `err` 轉成字串以組訊息者,一律用 wsemi 之 `getErrorMessage(err)`。禁用 `err.message`、`get(err,'message',err)`、`get(err,'message',String(err))`、`String(err)`、以及把 `err` 直接放進樣板字面量。
**另加一層結構保證**:保護函數內唯一「非做不可」之事(settle 該請求之 pm、把授權結果歸為不通過)須排在**回報之前**。

**why**:`err` 是應用端 `throw`/`reject` 的**任意值**,不限於 Error。其 `message` 可為會拋錯之 getter、`toString` 可拋錯、本身可為已撤銷之 Proxy。取因那一行因而會**在 catch 內再拋**,使外層 try 形同虛設。取值層(`getErrorMessage` 契約上不拋錯)擋住這一類;但保護函數內若還有其他會拋錯的步驟,排在其後的 settle 仍會被跳過 —— 故第二層是**順序**,不是檢查。

**實測後果(修正前,`tmp/probe_r7_errvalue.mjs`)**

| 注入點 | 修正前 | 修正後 |
|---|---|---|
| `verifyConn` 拋惡意值 | **裸 HTTP 500,0 則 error 事件** | HTTP 200 + `permission denied` 封包 + 一則事件 |
| download 監聽器拋惡意值 | **請求永久懸置**(探針 90s 逾時;路由層已關閉 server/socket 逾時,無兜底) | HTTP 200 + 錯誤封包 + 一則事件 |

懸置之機制:wsemi `evem.mjs` 之 `report` 以 `try{...}catch(e){}` 包住 `funGetListenerError`,組訊息拋錯被吞掉,**其後的 `pm.reject` 整段不執行**。而該自訂函數存在的理由,`WConverhpServer.mjs` 的註解上寫得清清楚楚是「一併 reject 使前端收到回應而非永久懸置」。`checkConn` 同理 —— 它存在的理由是「六路由對同一種失敗一律回 permission denied」,而它自己的 catch 把例外再拋了出去。

**盤點指令**
```bash
grep -nE "get\((err|e|res), '(message|stack)'|\b(err|e|res)\.(message|stack)\b|String\((err|e|res)\)" src/*.mjs   # 扣掉註解後須為 0(第十一輪錨點加入 res: client 之 send 曾以 get(res,'stack') 兜底, 變數叫 res 而躲過原指令, A 卷 §①-1.4; 另原文之 \b 曾被存成 0x08 控制字元而使指令不可複製, 已改為字面)
grep -c "getErrorMessage(" src/*.mjs                                                            # 剝註解後合計須為 28(第十輪 19 → 28, 第十一輪 28 → 30, 2026-10-13 30 → 29, 2026-12-23 29 → 28, 2026-12-24 28 → 27 → 28;裸 grep 會多計註解行,權威判定在 unit-ruleSites)
```
**第一條指令裸跑會得 5,全為假陽性**:四處為 `console.log(..., err) //使用err.message會過於簡化...` 之**行尾註解**,一處在 `attempt.mjs` 之區塊註解內。權威判定在 `test/unit-ruleSites.test.mjs` 之 `stripCode`(剝除註解後為 **0**),**不要拿裸 grep 的結果下結論** —— 與 R8 曾發生之情形同型(盤點指令自身有假陽性而宣稱須為 0)。
**注意**:本專案檔案為 CRLF。以 `'
'` 分行會使每行尾端留 `
`,而 JS 的 `.` 不跨行終止符,行尾註解的正規式會因 `$` 錨不到而**整條失效**(踩過一次,誤報 3 個假陽性)。分行須用 `/
?
/`。

**站點數:28(已套 28 / 未套 0)** —— 2027-01-01 總數不變(client 控制封包之序列化改用 wsemi 之 `o2j`,原因為固定文字,不取外來錯誤之訊息 −1;`fdDownload` 建立失敗之訊息還原使用端所給之路徑 +1,R43); 2026-12-24 27 → 28(`/slc` 接收時未預期之例外);同日稍早 28 → 27(`/ulctr` 之 `invalid mode in payload` 改為固定文字,不再取值,R17);2026-12-23 29 → 28(server 之 `failPayload` 移除;無效封包之原因改為固定詞彙,R38);2026-10-13 30 → 29(client 之 cbProgress 拋錯保護兩處收斂為 `ctx.wrapProgress` 一處 −1);第九輪 14 → 19;第十輪 19 → 28(server 之請求端值進樣板 ×3、建構期失敗 ×2、`internal` ×1;managerMergeSlices 之 `removeStateFile` ×1 與 queueId 樣板 ×1;client 之 JSON 序列化 ×1);第十一輪 28 → 30(server 之 `failPayload` +1、`readOutput` 統一三路由之欄位失敗訊息而取代 `/dwgf` 與 `/dw` 之 fileSize 樣板 −1;client 之 `classifyFailure` +1(取代 `get(res,'stack')`,`attemptFailed` 之事件值亦經之)、`downloadBrowser` 之 getToken 拋錯 +1)。本數為總量鎖(維護提示),「禁用寫法為 0」那條才是擁有者鎖

| 站點 | err 之來源 | 應用端可控 |
|---|---|---|
| `WConverhpServer.mjs` `funGetListenerError` | 應用端監聽器 throw / reject 之值 | **是** |
| `WConverhpServer.mjs` `checkConn` | 應用端 `verifyConn` throw / reject 之值 | **是** |
| `WConverhpServer.mjs` `/main` payload ×2、`/slc` 寫入 ×1、`/slc` payload ×1、`server.start` ×1 | node / hapi 之 Error | 否 |
| `managerMergeSlices.mjs` ×4 | fs / hash / worker 之 Error | 否 |
| `buildDownloadSource.mjs` ×2 | 其一由 `err && bMismatch` 守衛保證為套件自產 Error | 否 |
| `attempt.mjs` ×1 | 觸碰應用端值時之例外 | **是**(已於第六輪套) |

不可控者一併收斂之理由:**規則以類別為單位,不以「今天打不打得到」為單位**。留著就是留一個下次會被複製的樣板。

**第九輪之擴充:被求值的不只是 `err`**

本條原句為「凡於 catch 或錯誤回呼內把 **`err`** 轉成字串以組訊息者」,禁用清單亦全部以 `err` 為對象。但**任何應用端可控值進入樣板字面量都會觸發同一件事** —— 樣板會對其求值(`ToPrimitive` → `Symbol.toPrimitive` → `valueOf` → `toString`),任一步拋錯即逸出。

實測(`tmp/probe_r9_hostile.mjs` B1–B4):

| 值之形狀 | `` `invalid fileSize[${v}]` `` | 對照:`` `${getErrorMessage(v)}` `` |
|---|---|---|
| `toString` 拋錯 | **拋錯** | 未拋錯 |
| `Symbol.toPrimitive` 為拋錯之 getter | **拋錯** | 未拋錯 |
| `Object.create(null)` | **拋錯**(`Cannot convert object to primitive value`) | 未拋錯 |

**新增站點 2 處(第九輪皆已套)**:

| 站點 | 值之來源 | 後果 |
|---|---|---|
| `/dwgf` 之 `invalid fileSize[...]` 樣板 | 應用端 `download` 事件回傳物件之欄位 | 曾使該行拋出 → 逸出 handler → **裸 HTTP 500 + 0 則事件**(而 `destroyStreamRead` 已於前一行執行,故串流已清、只有回應壞掉)。**已套(第九輪)**:改經 `getErrorMessage` |
| `/dw` 之同一表達式 | 同上 | 同上,**已套(第九輪)** |

**規則之修訂**:禁用對象由「`err`」擴大為「**任何應用端或請求端可控之值**」。同路由之 `fileType`、`filename` 未進樣板故安全。

> **⚠ 第十輪更正 —— 原記之豁免理由為假**:原文為「`mode`、`fileId`、`queueId` 等來自 `JSON.parse` 產物,結構上不可能帶拋錯 getter,列刻意不套」。**不需要 getter**:`JSON.parse('{"toString":1}')` 之自有屬性 `toString` 為非函數值,樣板求值時 `OrdinaryToPrimitive` 找不到可呼叫之 `toString`/`valueOf` 即拋 `Cannot convert object to primitive value`。
> 實測(`tmp/probe_r10_json.mjs`、兩份外部複審之 P1):`/ulctr` 之 `{"mode":{"toString":1}}` → **裸 HTTP 500 + 0 則事件**;`queueId` 同形 → 錯誤封包內容為內部 `TypeError` 字面 + 0 則;`/main` 之頂層陣列 `[{"toString":1}]` → 裸 500。
> 教訓同 R12 之「由某某代為處理」:**「結構上不可能」這種斷言必須實測過才能寫**,否則它就是一條把站點排除在盤點之外的假理由。

**第十輪之站點(皆已套,改經 `getErrorMessage`)**

| 站點 | 值之來源 |
|---|---|
| `/ulctr` 之 `invalid mode[...]`(於檢核前進樣板);**2026-12-24 起為固定文字 `invalid mode in payload`,不再取值**(R17) | 請求 JSON |
| `/main` 之 `invalid request packet for apiMain: ...`(解碼成功但非物件者) | 請求本體(A1,兩份複審獨立發現) |
| `/main` 之 `execute func[...] output can not be serialized` | 請求本體 |
| `managerMergeSlices` 之 `invalid queueId[...]`(原另有 `invalid id[${id}]` 分支,已併入並補 reason 使兩者事件則數一致,A2) | 請求 JSON |

`fileId`(三路由)經 `isestr` 檢核後才進樣板,`isestr` 對 JSON 產物無從偽造 `Symbol.toStringTag`(JSON 無 Symbol 鍵),列刻意不套 —— 此理由已以探針驗證。

**盤點指令(修訂)**
```bash
# 除既有兩條外, 另掃「應用端或請求端值直接進樣板」(第十輪更正: 原指令 'invalid fileSize\[\${' 對修正後之寫法 ${getErrorMessage(fileSize)} 亦命中, 恆不為 0, 無分辨力)
grep -n 'invalid fileSize\[\${fileSize\|\${get(inp, .func\|\${get(rdInp, .msg' src/WConverhpServer.mjs   # 須為 0
grep -n 'invalid mode\[' src/WConverhpServer.mjs                                                                   # 須為 0(2026-12-24 起請求端之 mode 不進訊息; 原樣式 invalid mode[${mode 於改後恆不命中而失去作用)
grep -n 'invalid id\[\${id' src/managerMergeSlices.mjs | grep -v "^[0-9]*:\s*//" | wc -l                                          # 須為 0(修正前為 1; 須排除註解行 —— qGet 之註解記載了原寫法; S4 之 reason 內之 queueId[${id}] 已通過 isSafeId 檢核而為字串, 故不可一併搜 queueId\[)
```

> **為何第七輪沒發現**:第七輪為本條建的軸是「**12 種惡意 err 形狀 × 2 個注入點**」,注入點取自當時那兩個活缺陷(`verifyConn` 與監聽器)。`fileSize` 不是 `err`,不在那條軸上。**又是「軸取自缺陷,不取自契約」**(見 `sgud/exp/experience.md` 之 E1)。

**機械化保護**:`test/unit-ruleSites.test.mjs` 兩條(禁用寫法為 0、站點數 14、以及兩個保護函數之順序);`test/api-hostileErrorValues.test.mjs` 以**12 種惡意形狀 × 2 個注入點 × 3 條路由**驗證行為(分辨力:修正前 5 failing / 1 passing)。

> **本條之由來**:第六輪的 R1 已經**逐字寫下**「該處若用 `get(err,'message', String(err))` 會於 catch 內再拋」,但那條規則只套進了 `attempt` 一處 —— **規則進了帳本,規則的站點清單沒有進帳本**。R1 的盤點指令只掃 `get(r, '` 與下載來源觸碰,取因表達式從未被列舉。第七輪把它列出來,12 個站點裡有 2 個是活的缺陷。
>
> 測試為何全綠:`api-verifyConnError` 丟的是 `new Error('verifyConn threw')`,`api-downloadEvents` 丟的是 `new Error('listener boom')` —— **都是當初那個缺陷的形狀**。軸取自缺陷,不取自契約。

---
