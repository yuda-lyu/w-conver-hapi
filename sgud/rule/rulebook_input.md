# 規則帳本:外來值之讀取、檢核與轉碼

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

### R1 應用端可控值之屬性讀取一律在 try 內

**規則**:凡讀取應用端交出之物件的屬性(欄位擷取、型別辨識、狀態查詢、具體化),該讀取本身須在 try 內;失敗收斂為套件錯誤封包 + 一則帶真因之 error 事件,不得逸出成裸 HTTP 500。

**why**:應用端可用 getter 或 Proxy 包裝其值(觀測、記錄之常見手法),任何屬性讀取都可能拋錯。`instanceof` 會觸發 `getPrototypeOf` trap,typed-array 之 `.length` 對 Proxy receiver 會拋 `Method get TypedArray.prototype.length called on incompatible receiver`。

**盤點指令**(`node tmp/measure_sites.mjs` 為同一組正規式之完整版)
```bash
# 第十一輪起 attempt / buildDownloadSource / readDownloadFields / validDownloadField / destroyStreamRead 皆依 R20 併入 server,
# 故盤點改掃 server 並以「函式區段」判定歸屬; 權威判定在 test/unit-ruleSites.test.mjs 之 sect()(其 readCode 另剝除 JSDoc, 避免註解內之範例被計入)
grep -n "get(r, '" src/WConverhpServer.mjs                      # 扣除 encodeOut 區段後須為 0:路由層不得直接讀應用端欄位
grep -c "attempt(" src/WConverhpServer.mjs                      # 須為 7:定義 1 + takeStreamRead 1 + buildDownloadSource 3 + readDownloadFields 1 + validDownloadField 1
grep -n "streamRead instanceof\|streamRead\.readableObjectMode\|streamRead\.destroyed\|streamRead\.readableEnded\|Buffer\.isBuffer(streamRead)\|buf\.length\|stream\.pipeline(streamRead" src/WConverhpServer.mjs   # 9 處, 且須全部落在 buildDownloadSource 區段內
```
**狀態:#32 已修(2026-09-09),本條之缺口為 0**

修法為引入 `attempt(stage, fn)` 原語並把所有觸碰收斂到兩處。**第十一輪起 `attempt`、`buildDownloadSource`、`readDownloadFields`、`validDownloadField`、`destroyStreamRead` 皆依 R20 併入 `WConverhpServer.mjs`**(只被一檔使用且無獨立單元測試),下表之「位置」由檔名改為 server 內之函式;`unit-ruleSites` 以 `sect()` 取函式區段為錨,斷言未放寬:

| 觸碰類別 | 位置 | 收斂方式 | 狀態 |
|---|---|---|---|
| 欄位擷取(三路由共 10 處) | server 之 `readDownloadFields`;`streamRead` 由 `takeStreamRead` 於交出之當下讀取(R40) | 逐欄一個 `attempt`;各路由只讀自己需要的欄位(`/dwgfn` 僅 streamRead+filename,不讀 fileSize/fileType 以維持既有行為) | **已套** |
| 辨識(`instanceof`,觸發 Proxy 之 `getPrototypeOf` trap) | `buildDownloadSource.mjs` 之 `identify streamRead` | `attempt` | **已套** |
| 狀態讀取(`readableObjectMode`/`destroyed`/`readableEnded`) | 同上一段 | 同上 | **已套** |
| pipeline 建立(內部讀 `.pipe` 等方法) | `buildDownloadSource.mjs` 之 `setup pipeline` | `attempt` | **已套** |
| 具體化(`Buffer.isBuffer`、`instanceof Uint8Array`、`buf.length`) | `buildDownloadSource.mjs` 之 `materialize streamRead` | `attempt` | **已套** |
| 清理與掛監聽(`v.pipe`/`v.destroy`/`v.on`,及其原型與監聽數) | server 之 `hasPipe` 與 `callStreamRead`(`destroy`、`on` 皆經後者;R36、R40);原型由 `isStreamRead`、`countErrorListener` 判定,監聽數由後者讀取 | 各自之 try | **已套**(第四輪 #31;2026-12-26 補原型與監聽數) |
| **擷取失敗時已讀到之資源之清理** | server 之 `readDownloadFields` 回傳 `fields`,三條下載路由於 `!rf.ok` 時 `destroyStreamRead(get(rf.fields, 'streamRead'))` | — | **已套**(第九輪) |
| **擷取值之型別判定**(`isestr`、`isValidFileSize` 皆經 `Object.prototype.toString.call`,會觸發值之 `Symbol.toStringTag` getter) | server 之 `validDownloadField` | 三欄(filename/fileSize/fileType)之判定與正規化整段於 `attempt` 內;三條下載路由皆經之且沿用既有檢核順序 | **已套(第十輪 A5)**:原為 7 格裸 HTTP 500 + 0 則事件,`/dw` 之串流且未銷毀 |

**第九輪新增之站點(擷取失敗時之清理)**:`streamRead` 一律排在 `keys` 之首,故凡**後續**欄位之 getter 拋錯者,該串流**已經在套件手上**。原本 `readDownloadFields` 只回 `{ ok:false, field, cause }` 而不回已讀到之欄位,路由層無從清理 —— 應用端交出之串流(常為 `fs.createReadStream`)就此失去引用且 fd 持續開啟。實測(`tmp/probe_r9_rest.mjs` 第 1 節):四欄之中**後三欄拋錯時串流皆為 `destroyed=false`**。

三條下載路由原有之註解「讀取失敗時尚未取得串流引用, 無從清理(屬呼叫端責任)」**僅對「首欄即拋錯」成立**,對後續欄位不實 —— 該註解正是 §2.1 第 5 條所說「講不出為什麼擋這個不擋那個,卻被寫成註解替它背書」的形狀,已一併更正。

**機械化保護**:`test/api-failureNotSuccess.test.mjs` 之兩條(三條下載路由 × 三個後續欄位,成員取自路由軸遵 R8)。分辨力已驗:停用該清理後 **1 failing**;對照組驗證正常交付後亦不得殘留未銷毀之串流。

**盤點期望值**:server 內 `get(r, '` 為 **0**;`buildDownloadSource.mjs` 內來源觸碰 **9** 處、`attempt` **3** 段;`readDownloadFields.mjs` 內 `attempt` **1** 段。

**取因不可再拋錯**:`attempt` 之 catch 以 wsemi 之 `getErrorMessage` 取原因。該處若用 `get(err,'message', String(err))` 會因預設值即時求值而在 `err.toString()` 拋錯時**於 catch 內再拋**,使外層 try 形同虛設。
wsemi 1.8.90 起 `getErrorMessage` 改為候選階梯(不做型別分派、每階獨立 try、整體再包一層 try),契約為**於任何輸入下皆不拋錯且回傳必為字串**;`tmp/probe_geterrmsg_190.mjs` 以 25 種惡意輸入實測(循環物件、含 BigInt、`message`/`toString`/`toJSON`/`cause`/`Symbol.toStringTag` 為拋錯 getter、Proxy 之 get/has/getPrototypeOf 陷阱全拋、已撤銷之 Proxy、無原型物件、TypedArray 之 Proxy、深巢狀 30 層):**0 拋錯、0 非字串**。
故本套件原本的 `src/causeOf.mjs`(以 try 包住 `getErrorMessage` 並以 `String` 為退路)已刪除。其唯一殘餘職責是「取不到內容時給非空字串」—— `getErrorMessage` 對 `new Error()`、已撤銷之 Proxy、`null`/`undefined`/`NaN` 等回空字串(25 例中 9 例),故 `attempt` 於呼叫處補一行 `isestr(cause) ? cause : 'unknown error'`;`buildDownloadSource` 之序列化失敗處則因下游本就以 `isestr` 分流而直接用其回傳值。

**機械化保護**:`test/unit-ruleSites.test.mjs` 鎖住上述期望值,`test/api-sourceTraps.test.mjs` 以六種形狀驗證收斂結果(分辨力:修正前 5 failing)。

> **本條之歷史**:第四輪修 #31 只套了清理那兩處(被投訴點名者);第五輪自審發現欄位擷取與兩個狀態屬性,編為 #32;第五輪外部複審再指出辨識、pipeline、具體化三階段仍在。**同一條規則被分三次發現** —— 這正是本帳本存在的理由。第六輪一次套完全部站點。

---

### R2 寫入回應標頭之值一律經值域檢核

**規則**:凡寫入 HTTP 回應標頭之值,若來源非套件內固定常數,須先通過 `isValidHeaderValue`(node `http.validateHeaderValue`)或等效之編碼(RFC 5987 / base64);未通過者收斂為錯誤封包,不得交給 node 拋錯而回裸 500。

**盤點指令**
```bash
grep -n "\.header('\|\.type(" src/WConverhpServer.mjs   # 須為 14; 第十一輪起 responsePacket 併入 server(R20), 其 6 處亦計入本檔
```
**站點數:14(已套 6 / 刻意不套 8 / 未套 0)** —— 2026-09-10 修 #25 後重掃;第十一輪 `responseU8aStreamWithError` 併入 `responseU8aStream` 同檔,站點數不變

| # | 站點 | 值之來源 | 狀態 |
|---|---|---|---|
| 1–3 | `responsePacket.mjs` 之 Cache-Control、Content-Type、Content-Length | 套件常數與套件計算 | 刻意不套;Content-Length 另受 R7 約束 |
| 4 | `responsePacket.mjs` 之 Return-Type | 套件常數 `'success'`/`'error'` | 刻意不套(常數) |
| 5 | **`responsePacket.mjs` 之 Return-Msg** | **可含請求端可控字串**(`invalid mode[${mode}]`) | **已套**(#25):以 `isValidHeaderValue` 檢核,不合法者**略過該標頭**而非使回應失敗 —— 完整訊息仍在本體之 error 封包內 |
| 6 | `responsePacket.mjs` 之 `responseU8aStreamWithError` 之 Return-Retryable | 套件常數 `'false'` | 刻意不套(常數) |
| 7、11 | `/dwgf`、`/dw` 之 `.type(fileType)` | 應用端 | **已套**(各自先以 `isValidHeaderValue` 驗) |
| 8、12 | 兩路由之 Content-Encoding | 套件常數 `'identity'` | 刻意不套(常數) |
| 9、14 | 兩路由之 Content-Length | 應用端 `fileSize` | **已套**(先以 `isValidFileSize` 驗並以 `cint` 正規化) |
| 10 | `/dwgf` 之 Content-Disposition | `encodeRfc5987` 產物(僅 attr-char 與 %XX) | **已套**(編碼保證) |
| 13 | `/dw` 之 Content-Disposition | `str2b64` 產物(ASCII) | **已套**(編碼保證) |

> **本條之歷史**:第三輪修 #19‴(fileType 含 CR/LF → 裸 500)時建立本規則並套到站點 7、11;站點 5 為**同型**缺口(請求端可控字串 → 標頭 → node 拒絕 → 裸 500 + 0 則事件),自第四輪列為「待討論」歷經兩輪未修,即 #25。第六輪把回應出口抽成模組後於該處一次修掉 —— **同一條規則的最後一個站點,在規則有了單一擁有者之後才被關上。**

---

### R3 codec 呼叫一律以嚴格模式取狀態

**規則**:凡呼叫 `obj2u8arr` / `u8arr2obj`,一律帶 `{ returnWithStateAndMsg: true }` 並判斷 `state`;不得把「底層沒拋錯」當成功。內容確定為套件自產字串者可列為刻意不套,但須逐一列出理由。

> **⚠ 盤點之陷阱(第十一輪實測)**:`unit-ruleSites` 之 `readCode` 只剝**行註解**(`^\s*//`),**不剝 JSDoc 之區塊註解**。故凡 JSDoc 內出現與本條正規式同形之表達式(如 `obj2u8arr({ success: undefined })`),即被計為一個真站點。
> 實例:`canonProtocolValue` 併入 `encodeOut` 時,其 JSDoc 的一句說明範例使總數由 9 變 10、寬鬆由 2 變 3(該檔原不在掃描清單內故從未被計入)。**凡以 `readCode` 為基礎之計數,其掃描範圍內的 JSDoc 不得出現與盤點正規式同形之表達式** —— 措辭改為「以編碼器對 `{...}` 編碼」即可。此為 E18(觀察工具自身失真)之同型,併檔時最易觸發(見 R20)。

**why**:wsemi 之 JSON 序列化對 `undefined`/function/Symbol **不拋錯而直接丟鍵**(見 `node_modules/wsemi/src/obj2stru8arr.mjs` 檔頭之失真集合),故 `state:'success'` 不代表封包仍有協定鍵。

**盤點指令**
```bash
grep -hn "obj2u8arr(\|u8arr2obj(" src/*.mjs | grep -v "import \|^[0-9]*:\s*//\|^[0-9]*:\s*\*"   # 須為 7(2026-11-19 起; 原 9: 序列化之三個嚴格站點收斂為 encodeStrict, 見下方更新與 R32)
```
> **2026-11-19 更新(R32,wsemi 1.9.69)**:下表站點 2(client `sendPkg`)、4(server `encodeOut`)、9 之 encode 半(`managerMergeSlices` 之 `consume`)三處原各自呼叫 `obj2u8arr` 之嚴格模式,現一律改呼叫 `src/encodeStrict.mjs`(探針 + `obj2u8arr` 嚴格模式)—— 單一擁有者,其內恰 1 個嚴格 `obj2u8arr`。故 `src/*.mjs` 之命中由 9 變 7(server/client/mmg 合 6:嚴格 `u8arr2obj` 4 + 寬鬆 `obj2u8arr` 2〔站點 3、6,刻意不套,不變〕;`encodeStrict` 內 1),`unit-ruleSites` 之 R3 同步改期望值並加斷言:三處各恰一次 `encodeStrict(`、`encodeStrict` 內探針先於序列化。原因:wsemi 1.9.69 起判斷函數對不可讀值不再拋錯,序列化器不再因此回 error(見 R32)。
> **第十輪更正**:原指令為 `grep -n ... | grep -v "import \|^\s*//"` —— `grep -n` 之輸出行首已是 `src/檔名:行號:`,`^\s*//` 恆不命中,註解行(`canonProtocolValue.mjs:8`、`managerMergeSlices.mjs:28`、server 之被註解掉之測試碼)全數混入而裸跑得 12。改為 `-h`(不帶檔名)後過濾即生效。下方站點表之行號亦已過期,以表達式為準。
> 同屬雙模 codec 而未列入本條者:`str2b64`(`/dw` 之檔名)、`b642str`(client 之檔名)。前者之寬鬆模式吞掉孤立代理對之 URIError 而回空字串(第十輪 A7),已由 `validDownloadField` 於編碼前正規化;後者之輸入為伺服器自產之 base64,列刻意不套。
**站點數:9(已套 7 / 刻意不套 2 / 未套 0)** —— 2026-09-10 修 #26 後重掃,**本條缺口歸零**

| # | 站點 | 方向 | 內容來源 | 狀態 |
|---|---|---|---|---|
| 1 | `WConverhpClient.mjs:553` | decode | 伺服器回應 | **已套** |
| 2 | `WConverhpClient.mjs:709` | encode | 呼叫端 input | **已套** |
| 3 | `WConverhpServer.mjs:523` | encode | 套件自產字串(`responseU8aStreamWithError` 之 msg,28 個呼叫點全為字面或模板字串) | 刻意不套(此為最終退路,其自身失敗無處可退) |
| 4 | `WConverhpServer.mjs:569` | encode | 應用端(`encodeOut`) | **已套**;後置條件已補強:協定鍵之值先經 `canonProtocolValue` 正規化(undefined/function/symbol → null;2026-12-29 起含 `toJSON` 之回傳值為此三種者),使該鍵**結構上不可能消失**(#34) |
| 5 | `WConverhpServer.mjs`(`/main` 請求本體) | decode | 前端/傳輸 | **已套**(#26):解不出或非有效物件即回錯誤封包、發一則 error 事件、且**不觸發任何應用端事件**。修正前對壞封包回 `{}` 而以 `func` 為空字串觸發 execute, 最後「回報成功」 |
| 6 | `WConverhpServer.mjs`(`/slc`) | encode | 套件自產字串(成功/失敗訊息) | 刻意不套 |
| 7 | `WConverhpServer.mjs`(`/dwgfn`) | encode | 應用端 filename | **已套**(#34 + 第九輪補齊):改走 `encodeOut`,**且 filename 於放進封包前先以 `attempt` + `cstr` 正規化為字串基本型** |

> **#34 只修了一半(第九輪外部複審指出並實測)**:原記之理由已寫明兩種失真 —— `toJSON` 回 BigInt 則**序列化拋錯**、回 `undefined` 則 **filename 鍵消失**。而 `encodeOut` 只擋得住前者:其 `canonProtocolValue` 正規化的是**最外層之協定鍵**(`success`/`error`),蓋不到協定鍵**之內**的 `filename`。
>
> 實測(`tmp/probe_r9_final.mjs` 之 F2):filename 給一個帶 `Symbol.toStringTag='String'`(故 `isestr` 為真)且 `toJSON()` 回 `undefined` 之物件 → 回應為 **HTTP 200 + `Return-Type: success` + 本體 `{"success":{}}` + 0 則事件**;client 之 `get(resMg,'filename','')` 取得空字串,隨即 `a.download=''`,瀏覽器改以 URL 末段(`dwgf`)命名檔案。
>
> 教訓:**寫下了兩種失真,卻只驗了其中一種就標「已套」。** 帳本內凡列舉多種失效形狀者,每一種都要各有一次實測;否則「已套」只涵蓋你當時想到的那一格。
| 8 | `managerMergeSlices.mjs:94` | decode | 磁碟 `.ro` | **已套**(P0a 修 #35);另要求解出之值為物件且**自有 `ro` 鍵**,不符者視為未儲存而落到 S2 重新消費 |
| 9 | `managerMergeSlices.mjs:135`、`:145` | encode / decode | 應用端 upload 結果 | **已套**;`:145` 為 #34b 之修正:落地後解回 canonical 值並以之作為首次回應,使首次與重送必然相同、`toJSON` 只執行一次 |

> **#35 之殘餘(原「本套件側修不掉」;2026-10-29 已解)**:舊版 wsemi 於二進位區截尾時 decode 仍回 `state:'success'`(`TypedArray.slice` 只縮短不拋錯),站點 8 的兩道檢核皆通過而無從分辨,須由 wsemi 於 decode 時驗證分塊 framing。wsemi 1.9.29 之 decode 已驗證(`invalid pks, total length exceeds the packet`),截尾之 `.ro` 走與隨機壞位元組相同之「壞包 → 視為未儲存並重新消費」路徑;`test/api-storedResult.test.mjs` 原 `[凍結待修 · 待 wsemi]` 一格已依該格註記改判為「須視為未儲存並重新消費」。

> **本條即本帳本存在的理由**:第四輪立下本規則時套了 4 個站點,剩下 3 個真缺口(5、7、8)被編成 **#26、#34、#35**,分別在第四輪、第五輪、第五輪「發現」。**三次發現是同一次遺漏。**

---

### R4 數值選項一律經述詞 + sink 上限

**規則**:凡建構選項之整數,須以 `isp0int`/`ispint` 之 `{ useLimitSafe: true }` 檢核,**或經 wsemi `getOptReader` 之 `rd.int`**(恆限安全整數,值域以 `use`、`min` 給;伺服端自 2026-12-24 起),無效時不取預設者(`maxSizeUpload`、請求之 `fileSize`)直接以同一述詞 `iseint` 判定,並另檢核其 sink 之值域上限(TCP port 65535、node 計時器 2^31-1);不符者取預設。請求所帶之切片序號與總數經 `parseCount`(只收十進位整數字面之安全整數)。其他請求參數與內部已驗值可列為刻意不套。

**盤點指令**
```bash
grep -n "isp0int(\|ispint(" src/*.mjs | grep -v "import "      # 須為 14 行(安全模式 7: client 5〔optSafe〕、server 1〔isValidFileSize〕、checkTotalHash 1)
grep -n "iseint(" src/*.mjs | grep -v "import "                  # 須恰 2 處: maxSizeUpload、/ulctr 之 fileSize
grep -n "rd\.int('" src/WConverhpServer.mjs                      # 須恰 6 處: port、sizeSlice、sizeMsg、maxNodes、delayForSlice、checkTimeoutMs
grep -n "parseCount(" src/WConverhpServer.mjs | grep -v "//以下"    # 須為 4 處: 定義 1、/ulctr 之 chunkTotal 1、/slc 之 chunkIndex 與 chunkTotal 2
```
**站點數:述詞 14(安全模式 7 / 刻意寬鬆 7 / 未套 0)+ `rd.int` 6 + `iseint` 2 + `parseCount` 3** —— 2026-12-24 `maxSizeUpload` 與 `/ulctr` 之 `fileSize` 先後由 `isp0int` 改為 `iseint`(16 → 15 → 14、9 → 8 → 7;原述詞把十六、八、二進位字串轉為數值採用,與其餘整數選項不一致)。同日稍早由 21(11 / 10)改:伺服端四個整數選項移至 `rd.int`(−4、−4)、切片序號與總數移至 `parseCount`(−3 寬鬆)、`maxSizeUpload` 與其比較對象 `fileSize` 加入(+2、+2)。更早之更正:第十輪前本行原寫 19 而表列 18(漏列 19、20 兩列),第十輪 +1(第 21 列)

| # | 站點 | 用途 | 狀態 |
|---|---|---|---|
| 1–5 | `WConverhpClient.mjs:147,153,159,165,171` | sizeSlice / timeout / retryMain / retryUpload / retryDownload | **已套**(timeout 另受 maxTimer 約束) |
| 6–9 | `WConverhpServer.mjs` 之 `rd.int('port'｜'sizeSlice'｜'sizeMsg'｜'delayForSlice')` | port / sizeSlice / sizeMsg / delayForSlice | **已套**(2026-12-24 起經 `rd.int`:port 用 `use: 'port'`,delayForSlice 用 `use: 'timer'` 而收 0,其餘 `min: 1`) |
| 6a–6b | 同檔之 `rd.int('maxNodes'｜'checkTimeoutMs')` | `/main` 之元素數上限(R38)、等候 `verifyConn` 之時限(R12) | **已套**(2026-12-24 新增) |
| 10 | `WConverhpClient.mjs:286` | `send` 內部 `retry` 之防呆 | 刻意不套:僅收到 1–5 已正規化之值 |
| 11–12 | `WConverhpClient.mjs:506,522` | 進度計算之 `ispint(total)` | 刻意不套:`total` 為 Content-Length 字串(`'1058915'`),嚴格模式會擋掉字串而使進度失效 |
| 13 | `WConverhpClient.mjs:856` | 伺服器回傳 sizeSlice 之比對 | 刻意不套:異常值只會觸發 mismatch reject |
| 14–16 | `WConverhpServer.mjs` 之 `parseCount(chunkTotal)`(`/ulctr`)、`parseCount(chunkIndex)`、`parseCount(chunkTotal)`(`/slc`) | 請求參數 chunkTotal / chunkIndex / chunkTotal | **已套**(2026-12-24 改判;五輪原裁定刻意不套):只收十進位整數字面(`0`,或不以 0 起首之數字串)且為安全整數,切片總數至少 1,序號須小於總數;不符者 `invalid chunkIndex｜chunkTotal …`、不可重試、不落檔、0 則。原裁定之依據(路徑不會逸出、逐片存在檢查兜底)只說明「不致危害」,而寬鬆檢核實測收下 `1e3/2000`、`1e21/1`、`5/3`、`0x1/3` 並落檔為永遠不會被合併取用之切片。字面規則比建構選項嚴屬標頭契約(規格 K6、V21):自家前端送出者皆為數值轉成之十進位整數 |
| 17 | `checkSlicesHash.mjs:43` | 請求之切片索引 | 刻意不套:非法者略過,不參與路徑組裝 |
| 18 | `checkTotalHash.mjs:112` | 磁碟檔名回解析之索引 | 刻意不套:只解析已在暫存夾之檔名,不依其值配置陣列 |
| 19 | `checkTotalHash.mjs` 之 `isp0int(fileSize, { useLimitSafe: true })` | 請求參數 fileSize | **已套**(第九輪;原表漏列)。2026-12-24 起為第二層:路由先以第 23 列判定並轉換,本處所收只為數值或 `null`,由其回 `invalid fileSize in payload` |
| 20 | `WConverhpServer.mjs` 之 `isValidFileSize` 內之 `isp0int(v, { useLimitSafe: true })`(第十一輪起併入同檔) | 應用端 fileSize | **已套**(原表漏列) |
| 21 | `checkSlicesHash.mjs` 之 `isp0int(s)` | 暫存夾內實存切片檔名之索引段(本套件自產) | 刻意不套:另以 `String(cint(s)) === s` 要求正規寫法(第十輪 F4) |
| 22 | `WConverhpServer.mjs` 之 `iseint(maxSizeUpload, { min: 1 })` | 建構選項 maxSizeUpload(R26、R38) | **已套**(2026-12-24):與 `rd.int` 同一述詞(十進位之數字字串亦收,十六、八、二進位字串視為無效);不經 `rd.int`,因其無效時須收緊而非取預設(R26) |
| 23 | 同檔 `/ulctr` 之 `iseint(fileSize, { min: 0 }) ? cint(fileSize) : null` | 請求參數 fileSize(與上限比較,並交給 worker) | **已套**(2026-12-24):與第 22 列同一述詞,下限 0(空檔);不合者不在此拒絕,以 `null` 交給 worker 回 `invalid fileSize in payload`(訊息、順序、不標示 retryable 皆不變)。自家前端恆送原生數字 |

> 本條之述詞部分**目前無缺口**。列入帳本之目的是固化「刻意不套」的 7 個理由(10–13、17、18、21) —— 否則下一次「順手統一」會把 11–12 一起改掉而使 #27 之修正失效。

> **2026-12-24:伺服端執行參數類選項之讀取**(規格〈輸入參數之檢測機制〉K3、V11、V19、V20)。`port`、`apiName`、`tokenType`、`sizeSlice`、`sizeMsg`、`maxNodes`、`delayForSlice`、`checkTimeoutMs` 一律經 `getOptReader`:給了而無效者改用預設、0 則事件、建構子不拋出(業務鍵之存取器拋錯者亦視為無效);`opt.debug` 為 `true` 時逐鍵提示(不含傳入之值),未宣告之鍵(如誤拼者)另提示。先以 `get` 取出各鍵、最後才讀 `debug` 與 `funLog`,再組成一般物件交給讀取器,各鍵恰讀一次;不把 `opt` 直接交出之理由見 R26。前端建構選項為同型,尚未套(`state.md` 待辦)。
> 收受範圍之差:`rd.int`(與 `iseint`)不收十六、八、二進位字串(`'0x10'` 等),原述詞收;其餘(`'1e3'`、`'5.0'`、前後空白、`'+5'`、`'05'`)兩者相同(已逐值比對,見〈破壞性變更紀錄〉)。
> 機械化保護:`api-optionsNotice`(提示、不含值、誤拼之鍵、類別實例與繼承屬性、存取器只讀一次)、`api-optionsRange`、`api-optionsNumericString`、`api-sliceNumbers`(字面表)、`unit-ruleSites` 之 R4(站點數、`getOptReader(` 恰一處、不得另以 `get(opt, '<鍵>')` 讀取)。

### R4b 檢核與正規化須成對(`isp0int`/`ispint` → `cint`)

**規則**:`isp0int`/`ispint` 縱使帶 `useLimitSafe` 仍接受**數字字串**(`ispint('1048576', {useLimitSafe:true})` 為 `true`,與 `isValidFileSize` 同一契約)。故凡以此二述詞檢核而其值會流入 `===`/`!==` 比較、或會原樣送上線路者,**須另以 `cint` 正規化**。

**why**:算術與關係運算會自動轉型(`3000000 / '1048576'`、`1 > '5'` 皆正確),**只有嚴格相等會壞**。這使未正規化的站點在多數路徑上看起來正常,直到踩到那一個比較。

**盤點指令**
```bash
grep -n "isp0int(\|ispint(" src/WConverhpClient.mjs src/WConverhpServer.mjs | grep -v "import "
grep -n "= cint(" src/WConverhpClient.mjs src/WConverhpServer.mjs
```

**站點數:12(已套 12 / 未套 0)** —— 第七輪補齊 9 個建構選項;第九輪加入請求參數 1 個並修正;2026-12-24 加入 `maxSizeUpload` 與其比較對象 `fileSize`(述詞為 `iseint`,同樣收數字字串;各以 `cint` 轉換後才比較)。server 之 `port`、`sizeSlice`、`sizeMsg`、`delayForSlice` 同日起經 `rd.int`,其回傳即為數值,故不再各有一行 `= cint(`

> **第九輪之教訓**:第七輪把本條的站點清單寫成「**9 個建構選項**」,而規則本身寫的是「凡以此二述詞檢核而其值會流入 `===`/`!==` 比較者」—— **清單的範圍比規則窄**。
> 於是 `checkTotalHash` 那個以 `isnum`(比 `isp0int` 更寬鬆,連負數與小數都收)檢核後直接 `===` 比對的請求參數,不在任何人的視野內。
> 盤點指令亦同:兩條指令都只掃 `WConverhpClient.mjs` 與 `WConverhpServer.mjs`,**不掃 `checkTotalHash.mjs`**。
> 立規則時,站點清單的範圍必須等於規則陳述的範圍;窄一格,就漏一格。

| 站點 | sink | 未正規化之後果 | 狀態 |
|---|---|---|---|
| client `sizeSlice` | `resUpCkt.sizeSlice !== sizeSlice`(`sendDataSlice`) | **兩端組態實為同值卻判為 mismatch,整個上傳被拒**(實測) | **已套**(第七輪) |
| server `sizeSlice` | 原樣回傳給 client 供上述比對 | 同上 | **已套**(第七輪) |
| client `timeout` | axios timeout → setTimeout | 轉型後正確,無實害 | 已套(一致性) |
| client `retryMain`/`retryUpload`/`retryDownload` | `n > retry` | 關係運算轉型後正確,無實害 | 已套(併同 R4c 之封頂) |
| server `port` | hapi port | hapi 接受字串,無實害 | 已套(一致性) |
| server `sizeMsg` | hapi `maxBytes` | 無實害 | 已套(一致性) |
| **請求參數 `fileSize`**(`checkTotalHash.mjs`) | 與 `fs.statSync().size` 之 `===` 比對 | 曾使**整檔去重路徑靜默失效,已上傳過之大檔每次重傳** | **已套(第九輪)**:述詞由 `isnum` 改為 `isp0int` 之安全模式(與 `isValidFileSize` 同一契約), 並補 `cint` |
| server `delayForSlice` | `setTimeout` | — | 已套(原就有) |
| client `resUpCkt.sizeSlice`(`sendDataSlice` 之 `ispint(resUpCkt.sizeSlice) && resUpCkt.sizeSlice !== sizeSlice`) | `!==` | 伺服器端已以 `cint` 正規化後才回傳,恆為數值 | 刻意不套(第十輪 B 卷指出原未分類) |
| 應用端 `fileSize`(下載) | Content-Length 與實送長度之 `===` | — | **已套**;第十輪起判定與 `cint` 同處收歸 server 之 `validDownloadField`;第十一輪起其呼叫者收斂為 `readOutput` 一處,「哪些路由驗 fileSize」由 `src/routeSpec.mjs` 之 `fields` 表達(與 `test/tools/api-axes.mjs` 對照,`unit-routeSpec`) |

**機械化保護**:`test/api-optionsNumericString.test.mjs`(分辨力:修正前 3 failing / 5 passing,修正後 5 passing),含一條對照組確保 sizeSlice 真的不同時仍須拒絕。

> **本條之由來**:第六輪已為 `fileSize` 立下「檢核與正規化須成對」並以測試鎖住(見上表之 cint 兩處),但**只登記了那一個站點**。第七輪以同一條規則盤點建構選項,立刻找到兩個會使上傳整個失敗的未套站點。又一次:規則對了,站點清單少了。

### R4c 重試次數與退避延遲須各自有上限

**規則**:重試次數上限 20(`WConverhpClient` 之 `maxRetryTimes`),單次退避延遲上限 180 秒(`src/retryDelay.mjs` 之內部常數 `maxDelay`)。兩者成對 —— 只封其一,另一者即失效。

> **第十一輪**:`maxDelay`/`nToPeak`/`baseDelay` 為該模組之**內部**常數,**不匯出**(原僅為了讓單元測試取用而匯出)。本條之規格值(1 秒起、第 10 次達 180 秒)由 `test/unit-retryDelay.test.mjs` 以**字面值**斷言,不再自實作取常數 —— 否則改了常數測試照樣綠(現狀指紋)。

**why**:原實作把「成長率之校準常數 10」與「迴圈上限(呼叫端可設之 `retry`)」當成同一件事,兩者實無關聯。實測退避曲線:

| n | 單次等待 | 累計 |
|---|---|---|
| 10 | 180 s | 0.11 h |
| 20 | **16.0 h** | 36.6 h |
| ≥ 27 | **超過 2^31−1,`setTimeout` 溢位 → 實際等 1 ms** | 退避塌陷為熱迴圈打伺服器 |

超過上限之次數採**截為上限**而非取預設 —— 取預設會**減少**重試次數,與本檔開頭之重試原則相牴觸;呼叫端給大值的意圖正是要多重試。封頂只限制單次等待,不減少次數。

**機械化保護**:`test/unit-retryBackoff.test.mjs`(7 條,含「任何 n 皆不得超過 32 位元計時器上限」之 200 點掃描)。

**同一規則之既有站點**:`WConverhpClient.mjs` 之 `maxTimer`(timeout)、`WConverhpServer.mjs` 之 `maxTimer`(delayForSlice)、`maxPort`(port)。第七輪之前,**三個計時器 sink 有兩個有上限**。

---

### R9 選用之回呼參數一律於呼叫前補預設

**規則**:公開方法之選用回呼參數(`cbProgress` 等),凡有直接呼叫該回呼之處,該處須自行補預設(可用性判定經 `isCallbackFun`,R36);不得倚賴另一層已補過。

**why**:`send` 對其 `opt.cbProgress` 已補預設(`WConverhpClient.mjs:291-294`),故 `execute` 與 `download` 省略該參數皆正常;而 `sendDataSlice` 直接呼叫 `cbProgress`(不經 `send`),未補預設,`upload` 於**首片上傳完成時**才拋 `cbProgress is not a function`。**三個公開方法對同一個選用參數行為不一致**,且失敗點在流程中段而非入口。

**盤點指令**
```bash
grep -n "cbProgress(" src/WConverhpClient.mjs        # 每一個呼叫點所在之函數都須有補預設
grep -n "isCallbackFun(cb)" src/WConverhpClient.mjs  # 2026-10-13 起為 1: ctx.wrapProgress(補預設之唯一擁有者; 原為 isfun(cbProgress) 2 處: send 與 sendDataSlice; 2026-12-03 起判定經 isCallbackFun)
grep -nE "ctx\.wrapProgress\((get\(opt, 'cbProgress'\)|cbProgress)\)" src/WConverhpClient.mjs   # 須為 2: send 與 sendDataSlice 各於第一次使用前經之
```

**站點數:3(已套 3 / 未套 0)**

| 呼叫點 | 所在函數 | 預設補在哪 | 狀態 |
|---|---|---|---|
| `:523`、`:539`(上傳/下載進度) | `send` | `send` 開頭 | 已套(原就有) |
| `:806`、`:814`(切片累計/合併完成) | `sendDataSlice` | `sendDataSlice` 開頭 | **已套**(第七輪) |
| **`fdDownload`** | `downloadNodejs` 入口 | `downloadNodejs` 開頭以 `isestr` 檢核後即拒絕 | **已套(第九輪)** |

> **2026-10-13**:前兩列之補預設由兩處手寫收斂為呼叫層級之 `ctx.wrapProgress` 一處(帳本 R27 之進度出口,兼 R13 之拋錯保護與「中止後不呼叫」);站點(`send`、`sendDataSlice`)不變,擁有者由 2 個變 1 個。

**第九輪新增之站點(`fdDownload`)**:本條原只盤點 `cbProgress`,而規則陳述為「公開方法之**選用參數**,凡有直接使用之處,該處須自行補預設」。`download` 之 `opt.fdDownload` 同屬選用參數且同樣被直接使用,未給時 `fs.mkdirSync('')` 拋 `ENOENT: no such file or directory, mkdir ''`(實測 `tmp/probe_r9_hostile.mjs` E1),再經 `send` 之重試鏈重試 `retryDownload` 次(預設 2,含 1.0s + 1.78s 退避)後才以 ENOENT 訊息失敗 —— **呼叫端不會知道是自己沒給參數**。屬「可證明不需重試」(結果僅由 client 自身參數決定),應於入口即以明確訊息拒絕。

**與 R13 之分工**:本條管「參數缺漏」,R13 管「呼叫時拋錯與所回傳之拒絕」。`:523`/`:539` 兩格本條已套(有補預設)而 R13 未套(拋錯無保護)—— 兩條規則各管一半,不可互相假設。

**機械化保護**:`test/api-optionsNumericString.test.mjs` 之「三個公開方法省略選用之 cbProgress 時行為須一致」。

> **為何六輪沒發現**:**全部 18 處既有 upload 測試都寫了 `() => {}`** —— 測試取自使用範例,而範例一律帶著該參數。這一格是被自己的 fixture 遮住的,不是被漏列的。

---

### R15 切割結構化字串前須先確認它真的是那個結構

**狀態:第九輪新立並於同輪修正(2026-09-11),缺口 0**

**規則**:凡以固定長度或固定分隔切割請求端可控之字串以取出其中一段者,須先確認該字串**確實具有該結構**;不符者視為未提供,不得把切出來的殘段當成有效值往下傳。

**why**:`/dwgfn` 與 `/dw` 原以 `authorization.slice(cstr(tokenType).length + 1)` 無條件切,**從不驗前綴**。實測(`tmp/probe_r9_final.mjs` 之 Q4,server 設 `tokenType: 'Token'`):

| 送出之 Authorization | 應用端於 download 事件收到之 token |
|---|---|
| `Token abc123`(相符) | `"abc123"` ✔ |
| `Bearer abc123` | `" abc123"` —— 帶前導空白之殘段 |
| `Basic dXNlcjpwYXNz` | `"dXNlcjpwYXNz"` —— **整個 Basic 憑證原樣成為 token** |
| `abc123`(無方案) | `""` |

兩個殘段皆可通過 `isestr`,應用端無從察覺自己拿到的不是 token。而同為「兩端須一致」之 `sizeSlice` 早有明確的 mismatch 訊息(見 R4b)—— **同一種組態不一致,一個有明確訊息、一個靜默交出錯值**。

**盤點指令**
```bash
grep -c "slice(cstr(tokenType).length + 1)" src/WConverhpServer.mjs   # 須為 0(不得再無條件切; 注意不可只搜 authorization.slice —— 修正後之寫法仍含該片段)
grep -c "startsWith(pfxToken)" src/WConverhpServer.mjs                          # 須為 1(第十一輪起切割只在 ctxOf 一處; 原 /dwgfn 與 /dw 各一份)
grep -c "authFrom: 'query'" src/routeSpec.mjs                                   # 須為 1(/dwgf: authorization 由 query 之 token 合成)
```

**站點數:4(切割 1 擁有者 / 合成 1 刻意 / 既有 2)** —— 第十一輪:切割收斂為 `ctxOf`(依 `routeSpec.authFrom` 查表),並登記「合成」為同一軸之第三個成員(B 卷 B4)

| 站點 | 狀態 |
|---|---|
| header 路由(`/main`、`/ulctr`、`/slc`、`/dwgfn`、`/dw`)之 token 提取 | **已套**:`ctxOf` 先 `startsWith(pfxToken)` 才切(第九輪立、第十一輪收斂為一處) |
| `/dwgf` 之 authorization | **刻意(登記)**:token 走 query string,authorization 由套件**合成**為 `<tokenType> <token>`,使應用端 `verifyConn` 於六路由所見同一形狀。原未登記 —— 若統一為「從標頭取」,`/dwgf` 之 verifyConn 輸入靜默變為空字串而 325 條測試全綠(B 卷 B4);現由 `routeSpec.dwgf.authFrom = 'query'` 表達,`test/api-errorEventOnce.test.mjs`(六路由所見 authorization)與 `unit-routeSpec`(與測試軸對照)鎖住,分辨力已驗 |

**同一規則之既有站點(已套)**:`fileHash`/`packageId` 之 `isSafeId`、`queueId` 之 `sep(id,'|')` 後檢查段數為 3 且三段皆 `isSafeId`(`managerMergeSlices.mjs`)。

**覆蓋缺口(第九輪指出,未補)**:`grep -rn "tokenType" test/` 為 **0** —— 45 個測試檔、299 條測試**無一設過非預設 tokenType**,連 JSDoc 範例都硬編碼 `strdelleft(authorization, 7)`(即寫死 `'Bearer '` 之長度)。此為 R8「軸取自契約」之同型缺口:`tokenType` 是一條有成員的軸,而測試只跑了預設那一個成員。

---

### R19 不可信之外來值,交出時須標明其可信度;誰要拿它做危險操作誰處理,只轉交者不得改寫

**狀態:第十一輪新立並於同輪修正(2026-09-12),缺口 0**

**規則**:凡來自對端之識別值(檔名等),交給誰、誰要用它做什麼決定處置:**套件自己要拿它做危險操作**(組路徑落地、寫標頭)者由套件負責淨化或編碼;**套件只是轉交**給應用端者不得代為改寫,須原樣交出並**標明不可信**,另給一個已淨化之值且命名可分辨。判準是「誰要用它」,不是「方向」。

**why(第十一輪 N4 與兩份複審)**:原規劃為「client 檔名於伺服器就地淨化後才交應用端」,理由是「client 對伺服器檔名已淨化,兩方向須對稱」。兩份複審獨立反駁:①本套件之檔案系統**不吃** client 之 `filename`(切片與合併檔皆以經 `isSafeId` 之 `fileHash`/`packageId` 命名),它只進 `procUpload` 之 `ri` 交給應用端 —— 套件側沒有要關的攻擊面;②`sanitizeFilename` 會不可逆地改寫 12 種 Linux 合法檔名(`a:b.txt`、`what?.md`、`CON.txt`…),且 `a/b/c.txt → c.txt` 毀掉瀏覽器 `webkitdirectory` 之相對路徑這個真實用法;③我自己引的對標 multer 是 `originalname`(原樣、明載不可信)**外加** `filename`(安全值),express-fileupload 之 `safeFileNames` 為 opt-in —— 對標推出的應然與原規劃相反。而 client 對伺服器檔名之就地淨化(`decodeFilenameFromHeader`)是對的:那個值套件自己要拿去 `path.resolve` 落地。

**盤點指令**
```bash
grep -cE "^\s*(let filenameSafe|filenameSafe,)" src/WConverhpServer.mjs   # 須為 3(定義 1 + check-total-hash 與 merge-slices-get 之 ri 各 1); 裸搜 filenameSafe 會得 5(另 2 為註解與 JSDoc)
grep -nE "(return|=) sanitizeFilename\(" src/*.mjs     # 須為 2: server 之 filenameSafe(轉交, 另給安全值)、client 之 decodeFilenameFromHeader(落地, 就地淨化); 裸搜 sanitizeFilename( 另含定義 1 與註解 1
grep -rn "sanitizeFileName(" src/*.mjs                 # 程式碼行須恰 1: src/sanitizeFilename.mjs(唯一引用 wsemi 版之處; 該版對三種輸入較寬或契約不同, 不得於他處直接使用, 見下)
grep -c "encodeRfc5987(\|str2b64(" src/WConverhpServer.mjs   # 須為 2(寫標頭者編碼: /dwgf 之 filename*、/dw 之 base64)
```

**站點數:3(已套 3)**

| 站點 | 誰要用它 | 處置 | 狀態 |
|---|---|---|---|
| 伺服器 → client 之 Content-Disposition 檔名(`WConverhpClient.mjs` 之 `decodeFilenameFromHeader`) | 套件自己拿去 `path.resolve` 落地(另有 wsemi `isPathInside` 第二道防線,R35) | **就地淨化** | 已套(第八輪) |
| client → 伺服器之 `payload.filename`(`/ulctr` 入口讀一次,交 upload 事件之 `ri`) | 只轉交應用端(顯示、存 DB、或自行落地) | **原樣 `filename`(JSDoc 明載不可信)+ `filenameSafe`**;未給或全為非法字元者 `filenameSafe` 為空字串,套件不代為發明 `unknown`(B 卷 B7);回前端封包之 `filename` 亦維持原值(B 卷 B6) | **已套(第十一輪 N4')**;`test/api-uploadFilenameSanitize.test.mjs`(7 種 × 兩路徑 + 4 種空值) |
| 應用端 download 事件之 `filename` 寫入標頭(`/dw` 之 `str2b64`、`/dwgf` 之 `encodeRfc5987`) | 套件自己要寫標頭 | **編碼**(孤立代理對以 U+FFFD 取代,見 `validDownloadField`) | 已套(第十輪 F8) |

**淨化之實作**(2026-12-22):字元替換、孤立代理碼元、尾端點與空白、Windows 保留裝置名一律由 wsemi 之 `sanitizeFileName` 判定,`src/sanitizeFilename.mjs` 為薄包裝。以 114 個輸入對拍(舊實作對 wsemi 版),包裝只補 wsemi 版較寬或契約不同之三處,**不得改為直接使用 wsemi 版**:

| 輸入 | wsemi 版 | 本套件(包裝後,同改前) |
|---|---|---|
| 含 DEL(U+007F) | 原樣保留 | 換為 `_` |
| 結尾為分隔字元或 `..`、`.`(`a/b/`、`a/..`) | 取最後分隔字元之後 → 替代檔名 | 取最末**有效**路徑段(`b`、`a`) |
| 整理後為空而 `def` 為 `''` | `def` 不合法而改用 `unknown` | 回 `''`(伺服端以空字串表示無可用檔名,見上表 `filenameSafe`) |

隨 wsemi 版收緊(改前原樣交出,現前置 `_` 或替換):`NUL .txt`(副檔名前有空白)、`COM0`／`LPT0`、`CONIN$`／`CONOUT$`、上標數字之 `COM¹`…`LPT³`、孤立代理碼元。`test/unit-pathSafety.test.mjs` 逐項釘住。

**機械化保護**:`test/api-uploadFilenameSanitize.test.mjs`(應用端須同時收到原值與安全值;`docs/2024/report.pdf` 之原值須保留目錄結構、`a:b.txt` 之原值不動);`test/api-uploadLargeFile.test.mjs` 鎖 `./1mb.7z` 原樣交出(本輪一度改為 `1mb.7z` 又改回,即為就地淨化被推翻之痕跡)。

---
