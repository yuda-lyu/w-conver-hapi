# 規則帳本:診斷輸出與不可讀之值

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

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
# ① 探針之呼叫點全集(程式碼行 7): encodeStrict 內 1(深探)、validDownloadField 1、hasPipe 1、具體化階段 1; 另 callStreamRead 1(R40)、isCallbackFun 1(R36)、canonProtocolValue 1(帶 toJSON 者先確認可讀才包一層)
rg -n "\bchkReadable\(" src --glob "*.mjs"
# ② 序列化之嚴格模式 obj2u8arr 只在 encodeStrict 內(R3): 須恰 1 行
rg -n "obj2u8arr\([^)]*returnWithStateAndMsg" src
# ③ 三個序列化站點各恰一次經 encodeStrict: 須 server 1、client 1、managerMergeSlices 1
rg -c "encodeStrict\(" src/WConverhpServer.mjs src/WConverhpClient.mjs src/managerMergeSlices.mjs
# ④ 判斷函數呼叫之全集(程式碼行,不含註解行): 2026-11-19 為 98, 逐行歸類見下表(新增一行即須歸類); 2026-11-24 為 103(R33 新增 5 行皆為 C 類: server 之 `drainWorkerDiag` 3 行〔worker 自產記錄〕、`responseU8aStreamWithError` 之 `opt.diag` 1 行、managerMergeSlices 之 `diagOf` 1 行〔套件內部傳入之函數〕); 2026-12-03 為 101(R36: `verifyConn`、`getToken`、`wrapProgress` 之 `cbProgress` 改經 `isCallbackFun` −3, `isCallbackFun.mjs` 內之 `isfun` +1; `destroyStreamRead` 之行數不變); 2026-12-24 為 95(R4: 伺服端選項改經 `rd.int`、切片序號與總數改經 `parseCount`、`fileSize` 改經 `iseint` 而減少; R38 之 `extMiss` 之 `isestr(req.path)` +1, 為 C 類〔hapi 之 req〕); 2026-12-25 重測為 100(其中 R39 之 `hashFile.mjs` +2 為 C 類, R40 之 `callStreamRead` 為 B4〔`on` 與 `destroy` 之 `isfun` 併為 1 行, 另對其回傳值之 `ispm` 1 行〕); 2026-12-26 為 99(B4: `callStreamRead` 不再以 `ispm` 判其回傳值, −1); 同日為 98(B3 移除: `checkConn` 不再以 `ispm` 判 `verifyConn` 之回傳值, −1)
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
| `checkSlicesHash.mjs`、`checkTotalHash.mjs`、`isSafeId.mjs`、`sanitizeFilename.mjs` | `:53`/`:68`、`:34`/`:124`、`:14`、`:21` | 請求端 JSON 值、實存檔名段 |

**舊字面盤點(W-20,2026-11-19)**:以舊行為之字面對 `src/`、`test/` 各 Grep 一次:`Object('`、`new String(`、`new Number(`、`new Boolean(`、`包裝物件`——改動前 `src/` 0 命中、`test/` 0 命中(改動後 `test/` 新增 `api-hostileValueProbe.test.mjs` 之 W-20 案使用 `new String(`、`new Number(`)。故無既有程式倚賴「包裝物件被判為字串/數值/布林」,受影響者僅上表 B 類與 A 類中對包裝物件之處置(視同非該型別之值)。

**判準**:A 類 5/5 已套;B 類 4 站點無防線倚賴,不補探針(理由如上);C 類不適用;刻意不套 0。**已知差異(不補)**:①accessor 或 `toJSON` 回傳之「讀標籤即拋錯」物件(見已知限制 L4)。②僅 `has` 陷阱拋錯之 Proxy 於 `streamRead` 本身——1.9.68 經 lodash `isString` 之 `in` 運算子判定失敗(`invalid streamRead`),現定義為可讀,與一般物件同走 JSON 具體化(通常為 `fileSize mismatch`);其作為 `pipe` 之**函數** Proxy 者自 wsemi 1.9.96 起 `isfun` 為 `true` → 像串流 → `invalid streamRead`(R36);理由:該形狀其餘行為全正常、JSON 序列化亦不讀 `has`,探針納入 `in` 則於序列化站點使「舊版照常成功」之 `has` 陷阱 Proxy 轉為失敗(與「上列以外之行為不變」相違)。

**改用 wsemi 之差異(2026-12-29,自寫探針 → `chkReadable`)**:以 53 種形狀 × 3 種位置(頂層、物件內、陣列內)× 深探與淺探共 318 格逐格比對,可讀與否不同者 12 格、4 種形狀,皆為深探:①String 包裝物件帶不可讀之自有鍵者改判可讀(序列化不讀該鍵,無影響);②陣列元素之存取器拋錯者探針改判可讀,序列化時仍拋錯而為[不能序列化];③陣列元素之存取器回傳不可讀之值者改判可讀,同物件之存取器(已知限制 L4);④只對特定屬性拋錯之 `get` 陷阱提早判為不可讀(原於序列化時才拋錯,結果相同)。淺探 0 格不同。元素數之上限明給 `Number.MAX_SAFE_INTEGER`(wsemi 之預設上限會把大陣列判為不可讀)。原因字串改為固定詞彙(`tag is unreadable`、`keys are unreadable` 等),不再含拋出之訊息。

**機械化保護**:`test/unit-encodeStrict.test.mjs`(2026-12-29 起取代 `unit-probeReadable`,改以 `encodeStrict` 之結果判可讀與否;探針之定義 S1–S6 與 L4:原始值、一般值、不可讀形狀、原因非空、ownKeys/getOwnPropertyDescriptor 陷阱、深探走訪與淺探不走訪、1000 層與 10 萬層、無副作用〔accessor、`toJSON`、方法、原型上之 getter〕、不展開二進位〔2 千萬位元組即時完成且不對二進位呼叫 `ownKeys`〕、函數值不展開、**序列化器不會走到者不展開〔有 `toJSON` 者、`Date`、`Error`、`DOMException`、陷阱代理〕**、循環與共享、`has` 陷阱為可讀、**可讀之值經 `encodeStrict` 與經 `obj2u8arr` 嚴格模式逐位元組相同〔13 種〕**、`encodeStrict` 之 `toJSON` 只一次、L4 已知限制之鎖定)、`test/api-hostileValueProbe.test.mjs`(行為表:A1–A5 之全部注入點 × 形狀,另 W-20、前端呼叫參數〔`cbProgress`、`opt.headers`、`opt.fdDownload`、`upload` 之 `input`、`getToken` 回傳〕與前後端建構選項〔含 `corsOrigins` 停用 CORS 與 `useInert` 告知之斷言〕)、`test/unit-ruleSites.test.mjs`(R3 之站點收斂、`encodeStrict` 內探針先於序列化、三處各恰一次呼叫、`hasPipe` 先探針再 `isfun`、帳本須含 R32)。**分辨力**(2026-11-19):修前(改動前 src + wsemi 1.9.69)`api-hostileErrorValues` 2 紅、`api-hostileValueProbe` 58 紅(A1 4、A2 2、A3 12、A4 28、A5 12);以 wsemi 1.9.68 跑現碼,探針相關案(A1–A5、`unit-probeReadable`)全綠、W-20 11 案與選項/呼叫參數 67 案轉紅(鎖的是 1.9.69 起之語意);變異 16／16 擊殺(探針之定義 8 項、三站點各自不探針 3 項、三個序列化站點各自繞過 `encodeStrict` 3 項、`hasPipe` 回 `false`、不深探、不先探),詳見 `sgud/state/state.md`。獨立複審(sonnet 子代理,唯讀)指出之假陽性(有 `toJSON` 者、`Date`、`Error` 之子圖被展開)已修並補差分測試。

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
