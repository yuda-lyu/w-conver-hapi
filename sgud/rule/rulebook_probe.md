# 規則帳本:不可讀之值

本檔由 `rulebook_diag.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### R32 不可讀之值須由探針明確判定,不得倚賴 wsemi 判斷函數是否拋錯

**狀態:2026-11-19 新立並套用(wsemi 1.9.69 第 8 批——判斷函數對已撤銷之 Proxy、讀 `Symbol.toStringTag` 即拋錯等物件不再拋錯而回 `false`〔dspec C2「判斷函數回布林」〕,且只收原始值〔W-20,包裝物件為 `false`〕),缺口 0**〔狀態細節見 `sgud/state/state.md`〕

**規則**:

1. **「不可讀」之定義(單一來源為 wsemi `chkReadable`;2026-12-29 起取代自寫之 `src/probeReadable.mjs`,差異見下方〈改用 wsemi 之差異〉)**:讀其型別標籤(`Object.prototype.toString.call`,即 wsemi 判斷函數之共同底層所讀者)即拋錯者——已撤銷之 Proxy、拋錯之 `Symbol.toStringTag` getter、`get` 陷阱拋錯之 Proxy;**深探**另含鍵集合(`ownKeys`、`getOwnPropertyDescriptor`)讀取即拋錯者。**只壞 `has` 陷阱之 Proxy 為可讀**(wsemi 之判斷函數與 JSON 序列化皆不依賴 `in`;舊版 wsemi 對其序列化亦照常)。回傳空字串為可讀,非空字串為原因(恆非空,取不到訊息者為 `unreadable value`)。
2. **凡應用端或呼叫端交出之值,其後之處置需要「不可讀者走原失敗通道」者,一律先經探針;不得倚賴 wsemi 判斷函數(`isobj`、`isfun`、`isestr`、`isstr`、`isbol`、`isp0int`…)拋不拋錯。** wsemi 1.9.69 起判斷函數一律回布林;本套件原有數個防線借其拋錯而成立,判定不再拋錯後,不可讀之值被當成「一般之無效值」(如選用欄位視為未給)或「無特徵之物件」(如 JSON 具體化),防線無聲失效。
3. **序列化之唯一入口 `src/encodeStrict.mjs`**(探針〔深探〕+ `obj2u8arr` 嚴格模式):伺服端 `encodeOut`、`managerMergeSlices` 之 `consume`、前端 `sendPkg` 三處一律經它(與 R3 同一擁有者)。不可讀者回 `{ state:'error', msg:'unreadable value: <原因>' }`,走各站點原有之序列化失敗通道(`output can not be serialized` + 一則 error 事件、`input can not be serialized: …` + 一則 client error 事件、不落地失真之 `.ro`)。
4. **下載欄位與串流之辨識用淺探**(只觸碰值本身之型別標籤):`validDownloadField`(filename、fileSize、fileType;不可讀者與判定拋錯同處置,**含選用之 `/dwgf` filename**——事件帶原因)、`hasPipe`(讀到之 `pipe` 值不可讀者回 `null`〔判定失敗〕而非 `false`〔確定不像串流〕)、`buildDownloadSource` 之具體化階段(不可讀之 streamRead 拋錯由 `attempt` 收斂為 `invalid streamRead`)。
5. **探針無副作用,且只走「序列化器會走到」之子圖**:不呼叫 accessor、`toJSON`、方法(R7 之 #34b:`toJSON` 只執行一次,探針不得多呼叫一次;深探以屬性描述子讀資料屬性,不以 `x[k]` 讀);**不展開**:二進位內容(ArrayBuffer 與其視圖,否則 `ownKeys` 配置與位元組數同量之字串)、函數值(JSON 丟鍵)、**有 `toJSON` 者**(以屬性描述子沿原型鏈查,取最先找到者,不可呼叫之資料屬性視為無〔同 JSON 之取法〕;序列化器改序列化其回傳值,如 `Date`;不展開否則為假陽性,獨立複審實測)、`Error` 與 `DOMException`(wsemi 轉為字串);循環與共享參照不重複走訪、不視為不可讀(循環由序列化器自行回報)。陣列之元素亦以屬性描述子讀取,索引上之 accessor 不被呼叫(2026-12-29 起)。**成本**(2026-12-29 實測,100 萬筆物件之陣列):探針 3.7～3.9 秒(自寫者 0.6～0.9 秒);整個 `encodeStrict` 於 1,000／10,000／100,000／300,000 筆為 7.4／51.8／576.8／1881.1 毫秒(改前 4.2／32.0／297.8／1049.5 毫秒,約 1.6～1.9 倍)。深探之加速屬 wsemi(見 `sgud/feedback/feedback.md` #28)。
6. **包裝物件(W-20)視同非該型別之值**,不另處理:`new String`、`new Number`、`new Boolean` 於 `isstr`/`isestr`/`isp0int`/`ispint`/`isbol` 為 `false`——下載欄位之包裝物件為 invalid(選用之 filename 視為未給)、`streamRead` 之 String 包裝物件不取其原始值(走物件之 JSON 具體化)、前端 `fdDownload`/`apiName` 等選項視為無效值取預設/拒絕。舊字面盤點見下方。
7. **建構子與入口之選項檢核**(`isestr`/`isp0int`/`ispint`/`isbol`/`isfun`/`isarr`/`isobj` 判選項值)不補探針:選項為不可讀值時,舊版因判斷函數拋錯而使建構子/入口拋出原生 `TypeError`(違反 R11「建構期失敗不拋出」),1.9.69 起走既有之「無效值」通道(取預設、或 R26 之收緊並告知),此為判斷函數回布林(dspec C2)之既定語意且合於 R11,見破壞性變更紀錄。**回呼型值(`verifyConn`、`getToken`、`cbProgress`)例外**:wsemi 1.9.96 起 `isfun` 以 `typeof` 判定,不可讀之函數為 `true`,故一律經 `isCallbackFun`(先判可讀,R36);下載串流之 `destroy` 亦先判可讀。

**why**:wsemi 之判斷函數原對不可讀之值拋錯,本套件之序列化嚴格模式(wsemi 之 `obj2stru8arr` 之 replacer 內含判斷函數)、下載欄位判定(選用欄位以「判定是否拋錯」區分「未給」與「判定失敗」,見 `readOutput` 之 `f.optional === true && !isestr(vv.cause)`)、串流辨識(`hasPipe` 之三態)皆倚賴它。1.9.69 把判斷函數改為不拋錯(正確之契約),這些防線即由「拋錯」換成「靜默放行」。**防線不得建立在另一個套件之函數是否拋錯上**——明確寫成探針,則 wsemi 無論再如何調整判斷函數之內部,本套件之行為不變。

**如何找到站點(本輪之作法,可重跑)**:以**差分探測**取代「讀碼猜哪裡依賴拋錯」——`tmp` 內之探測腳本以同一組「不可讀形狀(已撤銷之 Proxy、已撤銷之函數 Proxy、拋錯之 `Symbol.toStringTag`、`get`/`has`/`ownKeys` 陷阱拋錯之 Proxy、String/Number/Boolean 包裝物件)× 注入點(verifyConn 回傳、execute/upload/download 之 resolve/reject 與各欄位、前端 execute/upload/download 之全部參數、前後端全部建構選項、getToken 回傳)」共 585 格,分別對「改動前之 src + wsemi 1.9.68」、「改動前之 src + wsemi 1.9.69」、「改動後之 src + wsemi 1.9.69」取結果比對,凡 1.9.68 與 1.9.69 不同之格即候選站點(修前 169 格差異),再依「防線是否因此失效」歸類(見 `sgud/exp/experience.md` E54)。

**盤點指令**(套件根為 cwd)
```bash
# ① 探針之呼叫點全集(程式碼行 6): encodeStrict 內 1(深探)、validDownloadField 1、hasPipe 1、具體化階段 1; 另 callStreamRead 1(R40)、canonProtocolValue 1(帶 toJSON 者先確認可讀才包一層)
rg -n "\bchkReadable\(" src --glob "*.mjs"
# ② 序列化之嚴格模式 obj2u8arr 只在 encodeStrict 內(R3): 須恰 1 行
rg -n "obj2u8arr\([^)]*returnWithStateAndMsg" src
# ③ 三個序列化站點各恰一次經 encodeStrict: 須 server 1、client 1、managerMergeSlices 1
rg -c "encodeStrict\(" src/WConverhpServer.mjs src/WConverhpClient.mjs src/managerMergeSlices.mjs
# ④ 判斷函數呼叫之全集(程式碼行,不含註解行): 2026-11-19 為 98, 逐行歸類見下表(新增一行即須歸類); 2026-11-24 為 103(R33 新增 5 行皆為 C 類: server 之 `drainWorkerDiag` 3 行〔worker 自產記錄〕、`responseU8aStreamWithError` 之 `opt.diag` 1 行、managerMergeSlices 之 `diagOf` 1 行〔套件內部傳入之函數〕); 2026-12-03 為 101(R36: `verifyConn`、`getToken`、`wrapProgress` 之 `cbProgress` 改經 `isCallbackFun` −3, `isCallbackFun.mjs` 內之 `isfun` +1; `destroyStreamRead` 之行數不變); 2026-12-24 為 95(R4: 伺服端選項改經 `rd.int`、切片序號與總數改經 `parseCount`、`fileSize` 改經 `iseint` 而減少; R38 之 `extMiss` 之 `isestr(req.path)` +1, 為 C 類〔hapi 之 req〕); 2026-12-25 重測為 100(其中 R39 之 `hashFile.mjs` +2 為 C 類, R40 之 `callStreamRead` 為 B4〔`on` 與 `destroy` 之 `isfun` 併為 1 行, 另對其回傳值之 `ispm` 1 行〕); 2026-12-26 為 99(B4: `callStreamRead` 不再以 `ispm` 判其回傳值, −1); 同日為 98(B3 移除: `checkConn` 不再以 `ispm` 判 `verifyConn` 之回傳值, −1); 2027-01-01 為 100(改前重測為 103; 刪 `isCallbackFun.mjs`、`hashFile.mjs`、`sanitizeFilename.mjs` 三檔內之判定 −3)
rg -n "^\s*[^/\s*].*\b(isobj|iseobj|isarr|isstr|isestr|isfun|ispm|isbol|isp0int|ispint|isWindow|haskey)\(" src --glob "*.mjs"
```

**站點表**

*A 類:判定值為應用端/呼叫端所交,其後之防線倚賴判斷函數之拋錯,**已補探針***(共 5 處,修前為差分探測所見之失效)

| # | 站點 | 守護之輸入 | 修前(wsemi 1.9.69,改動前) | 修後 | 對應測試 |
|---|---|---|---|---|---|
| A1 | `WConverhpServer.mjs:510` `encodeOut` → `encodeStrict` | 應用端 `pm.resolve`/`pm.reject` 之值(execute 輸出與拒絕值、upload 合併消費結果、`/dwgfn` 之封包) | 拋錯之 `Symbol.toStringTag` 之物件(頂層或巢狀)被序列化為其可見之鍵,回 `success`/原值,0 則事件 | `output can not be serialized` + 恰一則事件 | `api-hostileErrorValues` 之 execute 拒絕案(原 2 紅之一)、`api-hostileValueProbe` A1(8 形狀 × resolve/reject × 頂層/巢狀) |
| A2 | `managerMergeSlices.mjs:157` `consume` → `encodeStrict({ ro })` | 應用端 upload 事件之結果 `ro` | 失真之 `ro` 被落地為已儲存結果、首次回應為失真值、重送回同值(冪等性鎖住錯值) | 不落地、外層 `encodeOut` 報 `output can not be serialized`、輪詢重新消費(S2) | `api-hostileErrorValues` 之 upload 合併消費案(原 2 紅之二)、`api-hostileValueProbe` A2 |
| A3 | `WConverhpClient.mjs:952` `sendPkg` → `encodeStrict(data)` | 呼叫端 `execute(func, input)` 之 `func`、`input`(頂層與巢狀) | 靜默序列化為其可見之鍵,伺服器收到失真之 input 並觸發 execute 事件 | 入口拒絕 `input can not be serialized: unreadable value: …` + 一則 client error 事件、不送出 | `api-hostileValueProbe` A3(4 形狀 × 3 位置) |
| A4 | `WConverhpServer.mjs:403` `validDownloadField` | 應用端 download 事件所回之 `filename`/`fileSize`/`fileType` | 選用之 `/dwgf` filename 被當成「未給」→ HTTP 200 成功、靜默略過;必要欄位之事件失去原因(`invalid X` 後無 `: cause`) | 三路由一律 `invalid <欄位>` 錯誤封包 + 恰一則事件且帶原因(含選用之 filename) | `api-hostileValueProbe` A4(3 路由 × 其全部欄位 × 4 形狀) |
| A5 | `WConverhpServer.mjs:131` `hasPipe`、`:260` 具體化階段 | 應用端 download 事件所回之 `streamRead` 本身,及其 `pipe` 值 | `Symbol.toStringTag` 拋錯之 streamRead 與 `{ pipe: <不可讀> }` 被當成無特徵之物件走 JSON 具體化(`fileSize mismatch`,長度恰符時為成功) | `invalid streamRead` + 恰一則事件(`identify`/`materialize streamRead failed: <原因>` 或 `streamRead must be a readable stream…`) | `api-hostileValueProbe` A5(`dw`、`dwgf` × 4 形狀 × 2 位置) |

A 類之下游判斷函數呼叫(皆位於上列探針之後,或消費其結果,共 8 行):`WConverhpServer.mjs:134`(`isfun(p)`)、`:271`、`:279`(`isstr`/`isbol`)、`:367`(`isp0int`)、`:415`、`:419`(`isestr`)、`:1355`、`:1361`(`isestr(vv.cause)`:選用欄位區分「未給」與「判定失敗」,現由探針之 cause 支撐)。

**歸類總計(2026-11-19):判斷函數呼叫 98 行 = A 類下游 8 + B 類 28(server 14〔B1 12 + B3 1 + B4 1〕、client 14)+ C 類 62(server 37、client 14、其餘 5 檔 11)**。

*B 類:判定值為應用端/呼叫端所交,但**無防線倚賴拋錯**——判定為 `false` 即走既有之「無效值」通道,不補探針*(見規則 7;修前拋錯為意外,修後為設計通道)

| # | 站點 | 判定值之來源 | 處置 |
|---|---|---|---|
| B1 | `WConverhpServer.mjs:878`、`891`、`904`、`914`、`930`、`936`、`944`、`953`、`971`、`1003`、`1006`、`1019`(建構子選項檢核 `ispint`/`isbol`/`isestr`/`isfun`/`isarr`/`isp0int`,共 12 行) | 使用端之建構選項 | 無效值通道(取預設,或 R26 之收緊並告知);`verifyConn` 非函數 → 拒絕全部 API + 事件(2026-12-03 起改經 `isCallbackFun`, R36, 原 `:971` 之 try 隨之移除);`api-hostileValueProbe` 之「建構選項為不可讀值」(8 選項 × 5 形狀) |
| B2 | `WConverhpClient.mjs:297`、`303`、`318`、`326`、`347`、`354`、`361`、`368`、`375`(建構子選項 9 行)、`:433`(`cbProgress` 之 `isfun`)、`:606`(`headers` 之 `isobj`)、`:626`(`retry`)、`:1485`(`fdDownload`)、`:1505`(`downloadByManager`),共 14 行 | 呼叫端之選項與參數 | 同上(取預設或入口拒絕 + 一則事件);修前 `cbProgress`、`opt.headers` 為不可讀值時以原生 `TypeError` 拒絕(0 則事件),修後取預設;`api-hostileValueProbe` 之「建構選項」「W-20」。2026-12-03 起 `getToken` 與 `cbProgress` 兩行改經 `isCallbackFun`(R36),不在 `isfun` 盤點內 |
| B3 | (2026-12-26 移除)原為 `checkConn` 之 `ispm(m)`(verifyConn 之回傳值);現以 `typeof` 分辨布林,其餘一律等候(R12) | 應用端 | 不可讀之值(如已撤銷之 Proxy)於等候時拒絕:`permission denied` + 一則事件(原 0 則) |
| B4 | `WConverhpServer.mjs` `callStreamRead`(`destroyStreamRead` 之 `destroy` 與 `holdStreamRead` 之 `on` 皆經之: `chkReadable(f) === '' && isfun(f)`, 包在 try 內; 銷毀另須 `isStreamRead(v)` 或已確認為 Node 串流; R36、R40) | 應用端之 streamRead | `destroy` 不可讀者不呼叫(wsemi 1.9.96 起 `isfun` 對不可讀之函數回 `true`, 若不改判即呼叫); `pipe` 不可讀而無從判定者, 是 Node 之 `Readable`(`instanceof`, 包在 try 內)者銷毀, 其餘不銷毀; `on` 不可讀者改以 `EventEmitter` 之 `on` 掛上(R40 規則 4) |

*C 類:判定值非應用端/呼叫端所交(請求本體/標頭/查詢字串經 JSON 解析之值、axios 回應、本套件自產值),不可能為不可讀值,不適用*

| 檔 | 行 | 判定值 |
|---|---|---|
| `WConverhpClient.mjs`(14 行) | `:93`、`:211`、`:212`、`:384`(`isWindow`,環境)、`:711`、`:757`、`:773`、`:831`、`:836`、`:839`、`:1103`、`:1390`、`:1397`、`:1405` | axios 回應(`d.resume`、`statusText`、標頭字串、進度 `total`)、解碼後之伺服器封包 |
| `WConverhpServer.mjs`(37 行) | `:81`、`:299`、`:301`、`:558`、`:563`、`:592`、`:670`、`:923`、`:1113`、`:1135`、`:1145`、`:1212`、`:1264`、`:1266`、`:1271`、`:1272`、`:1278`、`:1326`、`:1555`、`:1559`、`:1625`、`:1660`、`:1695`、`:1742`、`:1789`、`:1840`、`:1845`、`:2072`、`:2094`、`:2151`、`:2155`、`:2175`、`:2212`、`:2262`、`:2282`、`:2412`、`:2430` | 套件自產字串/封包、hapi 之 `req`、請求 JSON、wsemi 之回報物件 |
| `managerMergeSlices.mjs` | `:61`、`:121`、`:168`、`:274`、`:358` | 隊列識別、磁碟 `.ro` 解碼值、server 注入之 `funLog`/`funConsume` |
| `checkSlicesHash.mjs`、`checkTotalHash.mjs`、`isSafeId.mjs` | `:53`/`:68`、`:34`/`:124`、`:14` | 請求端 JSON 值、實存檔名段 |

**舊字面盤點(W-20,2026-11-19)**:以舊行為之字面對 `src/`、`test/` 各 Grep 一次:`Object('`、`new String(`、`new Number(`、`new Boolean(`、`包裝物件`——改動前 `src/` 0 命中、`test/` 0 命中(改動後 `test/` 新增 `api-hostileValueProbe.test.mjs` 之 W-20 案使用 `new String(`、`new Number(`)。故無既有程式倚賴「包裝物件被判為字串/數值/布林」,受影響者僅上表 B 類與 A 類中對包裝物件之處置(視同非該型別之值)。

**判準**:A 類 5/5 已套;B 類 4 站點無防線倚賴,不補探針(理由如上);C 類不適用;刻意不套 0。**已知差異(不補)**:①accessor 或 `toJSON` 回傳之「讀標籤即拋錯」物件(見已知限制 L4)。②僅 `has` 陷阱拋錯之 Proxy 於 `streamRead` 本身——1.9.68 經 lodash `isString` 之 `in` 運算子判定失敗(`invalid streamRead`),現定義為可讀,與一般物件同走 JSON 具體化(通常為 `fileSize mismatch`);其作為 `pipe` 之**函數** Proxy 者自 wsemi 1.9.96 起 `isfun` 為 `true` → 像串流 → `invalid streamRead`(R36);理由:該形狀其餘行為全正常、JSON 序列化亦不讀 `has`,探針納入 `in` 則於序列化站點使「舊版照常成功」之 `has` 陷阱 Proxy 轉為失敗(與「上列以外之行為不變」相違)。

**改用 wsemi 之差異(2026-12-29,自寫探針 → `chkReadable`)**:以 53 種形狀 × 3 種位置(頂層、物件內、陣列內)× 深探與淺探共 318 格逐格比對,可讀與否不同者 12 格、4 種形狀,皆為深探:①String 包裝物件帶不可讀之自有鍵者改判可讀(序列化不讀該鍵,無影響);②陣列元素之存取器拋錯者探針改判可讀,序列化時仍拋錯而為[不能序列化];③陣列元素之存取器回傳不可讀之值者改判可讀,同物件之存取器(已知限制 L4);④只對特定屬性拋錯之 `get` 陷阱提早判為不可讀(原於序列化時才拋錯,結果相同)。淺探 0 格不同。元素數之上限明給 `Number.MAX_SAFE_INTEGER`(wsemi 之預設上限會把大陣列判為不可讀)。原因字串改為固定詞彙(`tag is unreadable`、`keys are unreadable` 等),不再含拋出之訊息。

**機械化保護**:`test/unit-encodeStrict.test.mjs`(2026-12-29 起取代 `unit-probeReadable`,改以 `encodeStrict` 之結果判可讀與否;探針之定義 S1–S6 與 L4:原始值、一般值、不可讀形狀、原因非空、ownKeys/getOwnPropertyDescriptor 陷阱、深探走訪與淺探不走訪、1000 層與 10 萬層、無副作用〔accessor、`toJSON`、方法、原型上之 getter〕、不展開二進位〔2 千萬位元組即時完成且不對二進位呼叫 `ownKeys`〕、函數值不展開、**序列化器不會走到者不展開〔有 `toJSON` 者、`Date`、`Error`、`DOMException`、陷阱代理〕**、循環與共享、`has` 陷阱為可讀、**可讀之值經 `encodeStrict` 與經 `obj2u8arr` 嚴格模式逐位元組相同〔13 種〕**、`encodeStrict` 之 `toJSON` 只一次、L4 已知限制之鎖定)、`test/api-hostileValueProbe.test.mjs`(行為表:A1–A5 之全部注入點 × 形狀,另 W-20、前端呼叫參數〔`cbProgress`、`opt.headers`、`opt.fdDownload`、`upload` 之 `input`、`getToken` 回傳〕與前後端建構選項〔含 `corsOrigins` 停用 CORS 與 `useInert` 告知之斷言〕)、`test/unit-ruleSites.test.mjs`(R3 之站點收斂、`encodeStrict` 內探針先於序列化、三處各恰一次呼叫、`hasPipe` 先探針再 `isfun`、帳本須含 R32)。**分辨力**(2026-11-19):修前(改動前 src + wsemi 1.9.69)`api-hostileErrorValues` 2 紅、`api-hostileValueProbe` 58 紅(A1 4、A2 2、A3 12、A4 28、A5 12);以 wsemi 1.9.68 跑現碼,探針相關案(A1–A5、`unit-probeReadable`)全綠、W-20 11 案與選項/呼叫參數 67 案轉紅(鎖的是 1.9.69 起之語意);變異 16／16 擊殺(探針之定義 8 項、三站點各自不探針 3 項、三個序列化站點各自繞過 `encodeStrict` 3 項、`hasPipe` 回 `false`、不深探、不先探),詳見 `sgud/state/state.md`。獨立複審(sonnet 子代理,唯讀)指出之假陽性(有 `toJSON` 者、`Date`、`Error` 之子圖被展開)已修並補差分測試。

---
