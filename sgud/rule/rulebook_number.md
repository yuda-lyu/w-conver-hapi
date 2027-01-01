# 規則帳本:數值選項

本檔由 `rulebook_input.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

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
