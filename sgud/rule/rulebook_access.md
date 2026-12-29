# 規則帳本:存取控制、請求之驗證與嘗試之結局

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

### R26 曝露與存取控制選項有給而無效時須收緊並告知;未給者依預設

**狀態:第十二輪新立並於同輪修正(2026-10-13);2026-12-22加入寫入位置之選項 `pathUploadTemp`;2026-12-24加入 `maxSizeUpload` 與「未設定驗證」之提示,缺口 0**

**規則**:決定「誰可以呼叫本套件之 API」「哪些來源可跨來源讀取回應」「哪些檔案不經授權即公開」「他人上傳之檔案寫到哪裡」,以及「預設為不限制之上限」(`maxSizeUpload`)之建構選項,**有給(非 undefined、非 null)而無效時,不得退回最寬鬆之預設**,須收緊(拒絕/停用/不提供)並於建構期以一則 error 事件告知;建構子不得因此同步拋出(建構期失敗之通道見 R11)。**未給**者依 JSDoc 之預設(本套件慣例以 null 表示未給)。

**why**:四個選項原本與數值選項(R4)同一處置 ——「無效取預設」—— 而它們的預設正是最寬鬆之值:`verifyConn` 給錯(`false`、字串、物件)即全部放行;`corsOrigins` 給錯(字串、`[]`、`{}`、`['']`)即 `['*']` 放行任何來源;`useInert` 給錯(環境變數之字串 `'false'`、數值 `0`)即公開整個靜態資料夾(JSDoc 範例之 `pathStaticFiles: '.'` 即專案根目錄);皆 0 則事件 —— 使用端以為擋了/關了,實際沒擋且不留任何訊號。同一道關卡之回傳值本就只認 `=== true`(checkConn),型別判定卻放寬,兩層規則相反。另 `corsOrigins: [123]`、`['*', x]` 與拋錯之 Proxy 型 verifyConn 使建構子同步拋出(違反 R11 之通道)。對標:Express 4.22.2 之 `app.use(非函數)` 於設定時拋 TypeError(`lib/application.js:217`)、hapi 之路由設定驗證、w-serv-webdata 之選填 `methods` 有給而非陣列即拋錯且 null 視同未給(`WServWebdataServerExec.mjs:63-69`)—— 方向皆為 fail-closed;本套件之差異只在通道(事件而非拋錯,R11/A13),且採「照常啟動、API 一律 permission denied + 建構期事件」而非「不啟動」:外部 serverHapi 模式下擋不了宿主,而「路由在、一律拒絕 + 事件」比「路由不存在(宿主回 404)」易察覺。

**各選項之處置**

| 選項 | 未給 | 合法 | 有給而無效 |
|---|---|---|---|
| verifyConn | 全部放行;**建構時提示一次**(2026-12-24,見下方〈未設定驗證之提示〉) | sync/async 函數(可用性經 `isCallbackFun`,R36) | API 一律 permission denied(靜態檔不經 verifyConn,不受影響)+ 一則事件;async generator 函數與不可讀之值(已撤銷之 Proxy、讀 `Symbol.toStringTag` 即拋)亦屬此 |
| corsOrigins(自建) | `['*']` | `false`、`''`、`[]`(含只有空字串者)→ 停用 CORS 且**不告知**(明示不允許跨來源讀取之合法寫法;否則使用端沒有不帶錯誤事件之寫法);非空字串 `s` → `[s]`;陣列 → 剔除空字串元素後**交 hapi 判定** | 其他型別 → 停用 CORS + 一則事件;hapi 建構時拒絕之陣列(`[123]` 之 TypeError、`['*', x]` 之 assert 等)→ 以停用 CORS 重建 + 一則事件(不在本套件重寫一份 hapi 之規則,A 卷 ③-4、B 卷 ①-4) |
| corsOrigins(serverHapi) | — | — | 有給即一則事件告知不作用(跨來源政策由外部伺服器決定;使用端之白名單被靜默忽略即「以為擋了」) |
| useInert(自建) | true | 布林 | 不提供靜態檔 + 一則事件 |
| pathStaticFiles(自建且提供靜態檔時) | `'dist'` | 非空字串 | 不提供靜態檔 + 一則事件(無從得知使用端要公開哪個資料夾,改公開 dist 即擅自曝露) |
| pathUploadTemp(2026-12-22) | `'./uploadTemp'` | 非空、非只含空白、不含 NUL 之字串(以 wsemi `chkPath(…, { nonBlank: true })` 判定) | 不建立亦不寫入任何資料夾;`/slc` 與 `/ulctr` 全部 mode 於 `admit` 之後一律以固定訊息 `upload is unavailable` 拒絕(`refuseUpload`;未通過權限者仍只得 permission denied);其他功能不受影響;一則事件。原取預設:位置給錯型別時他人上傳之檔案靜默寫到工作目錄下。逐請求不再發事件(同 verifyConn);以 `reply.param` 回覆而標示 `retryable: false`(只由建構參數決定,不涉及權限、應用端、磁碟、網路;主控 2026-12-22 裁示,對照組見 `api-noRetry`) |
| maxSizeUpload(2026-12-24) | 不限制單檔大小 | 安全正整數(以 `iseint` 判定,同 `rd.int`;十進位之數字字串亦收而轉為數值,`'0x10'` 等前綴寫法為無效) | `/slc` 與 `/ulctr` 全部 mode 一律以 `upload is unavailable` 拒絕(同 `pathUploadTemp` 之 `refuseUpload`);同時把值換成 `Infinity`,因其後仍參與切片總數之換算,`BigInt`、已撤銷之 Proxy 等留著會使建構子拋錯(違反 R11;`api-hostileValueProbe`);其他功能不受影響;一則事件 `invalid maxSizeUpload: must be a positive integer, all upload requests will be rejected`。與 `sizeMsg` 不同處:`sizeMsg` 之預設本身即上限,取預設不失去保護;本選項之預設為不限,取預設即靜默失去保護 |

**前端之連線目標 `opt.url`(2026-12-29;規格〈輸入參數之檢測機制〉之連線目標)**:有給而無效者於建構時**同步拋錯**,固定訊息 `invalid opt.url: must be an http: or https: URL string without a query or fragment`,不含所給之值(網址可帶憑證);未給(undefined、null)者用預設 `http://localhost:8080`。有效者:去除頭尾空白後不含空白與控制字元、不含 `?` 與 `#`,且可剖析為 http 或 https 之字串(`isUsableUrl`);瀏覽器內可為相對網址,以頁面網址為基底。通道與上表不同(拋錯而非事件)之理由:前端沒有建構期事件通道,而給了無效之位址表示設定有誤,不以預設位址代替。讀取該選項即拋錯者同以固定訊息拋出。測試:`api-clientInput`、`api-hostileValueProbe`。

**`opt.url` 不得含帳號或密碼;`opt.apiName` 不得改變主機(2026-12-29,主控裁定)**:
- 上述檢核通過之網址帶帳號或密碼者,建構時同步拋出 `invalid opt.url: must not contain a username or password`(不含所給之值)。以剖析後之 `username`、`password` 判定,兩者皆為空字串者(如 `http://@host`)等同未帶。
- 剖析一律經 `parseUrl`(相對網址之基底同請求實際所用者)。基底先去除帳密:相對網址會承襲基底之帳密,而頁面網址自帶帳密者並非 `opt.url` 所帶,照常可用。
- `opt.url` 與 `opt.apiName` 組成之網址須與 `opt.url` 同協定、主機與埠,且不得帶帳密,否則建構時同步拋出 `invalid opt.apiName: must not change the host of opt.url`。完整網址者 `apiName` 皆位於路徑內而不受影響(66,439 種 `apiName` × 14 種完整網址,0 種改變主機);相對網址為 `/` 者,以 `/` 起首之 `apiName` 不可用。伺服器端以 `/` 起首之 `apiName` 本就不能註冊路由。
- 盤點:`grep -n "new URL(" src/WConverhpClient.mjs` 須為 2 行,皆在 `parseUrl` 內;`grep -n "hasUserInfo(" src/WConverhpClient.mjs` 須為 3 行(定義 1、`opt.url` 1、組成之網址 1)。

**前端送出之 token 只能含可放入 HTTP 標頭之字元(2026-12-29,主控裁定)**:定位(0x09)、0x20～0x7E、0x80～0xFF。以 Node 與無頭瀏覽器各送出 0x00～0xFF 全部與 7 個較大之字元(置於開頭、中間、結尾)實測:上列字元伺服器端收到相同之值;其餘由 axios 自標頭移除而不報錯,送達者為另一個值。故 `fetchToken`(取 token 之唯一擁有者)對字串以 `isHeaderToken` 判定,不合者為該次嘗試之失敗:`invalid token from opt.getToken: must contain only characters allowed in an HTTP header`,一則事件、照常重試、不送出請求。瀏覽器下載管理器路徑之 token 走網址,用同一規則,使同一 token 於各路徑之結果一致(該路徑為入口失敗,不重試,R13 #4b)。結尾之空白與定位於傳輸時去除,屬 HTTP 之規則,不拒絕。測試:`api-clientInput`(不可用者 14 種;可用者 224 個字元逐一送出並比對伺服器端所收到者)。

**未設定驗證之提示(2026-12-24;規格〈服務端之檢測原則〉D4)**:`verifyConn` 為 undefined 或 null(含鍵名誤拼,如 `verifyconn`)時放行行為不變,建構時經診斷出口 `diag`(R33)以 `warn` 恰提示一次 `[w-conver-hapi] no verification is set, anyone who can connect can use this service; set opt.verifyConn to require it`,安全摘要 `{ fn: 'w-conver-hapi', reason: 'noVerifyConn' }`;有 `opt.funLog` 者只交它。不發 error 事件、不受 `opt.debug` 影響;有給函數者 0 則(刻意公開者給 `() => true`);有給而非函數者只走本條之 error 事件,不另提示。測試:`api-optionsNotice`。

**`opt` 為類別實例或帶繼承屬性者之刻意偏離(2026-12-24)**:wsemi 之 `getOptReader` 與規格〈輸入參數之檢測機制〉V4 只認一般物件之自有屬性(非一般物件整份視為 `{}`)。照做則類別實例內之 `verifyConn` 變成未給而**全部放行**,與本條之方向相反;故一律先以 `get(opt, '<鍵>')` 取值(含繼承),再組成一般物件交給讀取器。本條各選項之存取器拋錯者仍使建構子拋出(不得因讀取失敗而變成未給);執行參數類選項之存取器拋錯者視為無效而取預設(R4)。

「停用 CORS」之真實語意(C 卷 ①-8):交 hapi 之 `routes.cors` 為 `false`,不回 CORS 授權標頭,瀏覽器無法跨來源讀取回應、非簡單請求之預檢失敗而不送出;**伺服器端之存取控制仍由 verifyConn 決定**(簡單請求仍會進 handler)。

**盤點指令**
```bash
grep -n "errsOpt.push(" src/WConverhpServer.mjs               # 須恰 8 處: useInert、pathStaticFiles、pathUploadTemp、maxSizeUpload、verifyConn、corsOrigins(serverHapi 不作用、其他型別、hapi 拒絕)
grep -n "refuseUpload(reply)" src/WConverhpServer.mjs         # 須恰 2 處: /slc 與 admit、refuseOver 同一行(admit 在前, 大小次之); /ulctr 於 readControl 之後(2026-12-23 起, 本體讀完才回應, R38)
grep -n "noVerifyConn" src/WConverhpServer.mjs                # 須恰 1 處(未設定驗證之提示; 位於 getDiag 之後、error 事件之外)
grep -n "pickDiagOpt(opt)" src/WConverhpServer.mjs            # 須恰 1 處(debug、funLog 晚於業務各鍵讀取)
grep -n "for (let msg of errsOpt)" src/WConverhpServer.mjs    # 須恰 1 處, 位於 evEmitDelay 定義之後、路由定義之前(R11 位置鎖)
grep -n "isCallbackFun(verifyConn)" src/WConverhpServer.mjs   # 須恰 1 處(判定永不拋錯, R36)
```

**站點數:6 選項 / 8 告知點(已套 8)**

| 刻意不套 | 理由(可挑戰) |
|---|---|
| port、sizeSlice、sizeMsg、maxNodes、delayForSlice、checkTimeoutMs(R4)、apiName、tokenType | 非曝露/存取控制/寫入位置:無效值取預設不會使未授權者得以呼叫、跨來源讀取或讀到檔案;其中 sizeMsg、maxNodes、checkTimeoutMs 之預設本身即為上限。「告知」之方式 2026-12-24 已定(規格 K3):預設靜默,`opt.debug` 為 `true` 時逐鍵提示(R4) |
| client 之 `getToken` 有給而非函數(含 async generator 與不可讀者, R36) → 視為不帶 token | 方向本為收緊(不帶憑證);client 依設計無建構期事件通道(`unit-ruleSites` 斷言 client 之 evEmitDelay 為 0);伺服器端關卡若要求 token 即以 permission denied 使其可察覺。JSDoc 已寫明(A 卷 ②-6、B 卷 ②-5;C 卷主張改為每次嘗試失敗,未採) |
| 選項物件本身為惡意 Proxy(本條各選項之 `get(opt, ...)` 即可拋) | 選項由程式設計者給,非請求端可控(R1 之範圍為應用端交出之值) |

**機械化保護**:`test/api-optionsFailClosed.test.mjs`(pathUploadTemp:13 種無效值 × 建構期恰一則、`/slc` 與 `/ulctr` 全部 mode〔取自軸〕固定訊息、工作目錄下不建立任何資料夾、`/main` 與下載照常;未通過權限者先得 permission denied;未給/合法之對照組;verifyConn:`false` 之伺服器六路由皆 permission(狀態碼取自軸)、handler 0 則、應用端 0 次、建構期 1 則;`null` 對照組;值域十一種無效值(含已撤銷之 Proxy)與五種合法寫法以未啟動之外部 serverHapi + `inject` 驗;useInert/pathStaticFiles 以 `GET /package.json` 驗是否公開 + 合法對照組;corsOrigins 之無效(物件、`[123]`、`['*', x]`)、明示停用(`false`、`[]`、`['']`)、合法寬鬆寫法(單一字串、含空字串之陣列)三組,各以實際請求與預檢之 ACAO 及同源請求驗;serverHapi × corsOrigins 有給之告知)。分辨力:修正前除對照組外全紅(見當輪回報);`['', x]` 之格修正前即綠 —— 為「既有之合法行為不得被收緊誤殺」之對照組(A 卷 ①-4)。

---

### R29 一次嘗試之結局不得以外來值之形狀判定;不需重試以自建包裝之參照識別;成功須以肯定式證明

**狀態:2026-10-14 新立並套用(審計與其修正,主控裁示 1–4);2026-12-24加入第 6 點,缺口 0**

**規則**:client 判定「一次嘗試之結局」(成功或失敗、是否重試、交出何值)時:

1. **不得以外來值之形狀判定**。外來值指:伺服器轉交之應用端值(經 codec 之後)、應用端回呼(getToken)之值、宿主掛在共用 axios 實例上之攔截器之值。嘗試之結果由本套件自己的 try/catch 分類,**不得交給帶隱含慣例之通用輔助函式**(如 wsemi `pmConvertResolve` 之 `reason === 'cancelled'` 第三態)。
2. **「可證明不需重試」一律於失敗之來源標示,以本套件自建之包裝之參照識別**(`noRetrySet`,WeakSet)。HTTP 413 只在 axios 之錯誤上讀(`axios.isAxiosError(err)`),不在重試迴圈對任意值讀 `response.status`。
3. **讀取外來值之型別或屬性(`instanceof`、`get`)一律在 try 內**;讀不出者視為非 Error 而**原樣交出**(惡意值原樣,其讀取由監聽器與呼叫端自行負責)。
4. **成功須以肯定式證明是本套件之回應**:封包路由以嚴格解碼與協定鍵;串流下載以本套件之下載標頭(`Content-Disposition`)。不得以「沒看到錯誤標記」判成功。
5. **請求之狀態碼判定以本套件之 `validateStatus` 為準**(明給於請求組態),不取宿主之 `axios.defaults`。
6. **上傳輸入已無法讀取者不重試**(2026-12-24;主控裁定之例外,涉及磁碟狀態):雜湊計算失敗者(既有),以及切片送出失敗而當下實際試讀該片讀不到者。判定以**試讀之結果**為證,不以錯誤訊息之文字或錯誤碼推測:
   - 試讀之條件全部成立才做:本次請求為切片、送出之資料為 `Blob`、錯誤為 `axios.isAxiosError` 為真者、沒有 `response`、尚未中止。HTTP 413 之判定在前。
   - 讀得到 → 即為網路之失敗,原錯誤照舊進重試(次數、事件、訊息、退避皆不變);讀不到 → 以讀取之錯誤經 `wrapNoRetry` 於來源標示。
   - 試讀經 `ctx.scope.race`:試讀中被中止者以中止之 reason 拒絕、0 則(R27)。
   - **取捨**:檔案只是短暫被鎖住者亦不再重試,與雜湊計算失敗之處置一致。
   - **偵測不到者**:同長改寫且修改時間亦未變,瀏覽器與 Node 皆視為未改動而照常讀取;由伺服端合併後之雜湊核對擋下(既有行為)。

**why**(審計:48 列 432 格):`callApi` 以 `pmConvertResolve` 分類嘗試結果 —— 應用端或 getToken 以 `{reason:'cancelled',…}` 拒絕即以 `''` 結束、0 則、不重試(execute、upload 去重、upload 合併之事件、全部 8 條經 send 之 getToken 路徑、瀏覽器同;failTwice 以取消形狀實作即破);惡意之 getToken 拒絕值使其 `.catch` 內讀 `reason` 拋錯 → 呼叫永不 settle + 未處理之 rejection(Node 行程結束);`isNoRetry` 以 `get(msg,'response.status') === 413` 對任意失敗值判不重試;下載以「沒有 `Return-Type: error`」判成功 → 網址誤指 SPA 主機時把 HTML 存成檔並 resolve;宿主 `axios.defaults.validateStatus = () => true` 時 404 下載被當成功落檔。既有 492 條測試無一能分辨上述任一格 —— 本條為「沒有規則、沒有軸」之補位(形狀軸見 R8)。

**對標**:axios 之 `isCancel` 只認其自建錯誤上之命名空間旗標 `__CANCEL__`;p-retry 之不重試以自己之類別 `instanceof AbortError` 判;axios-retry 之重試判定只讀 AxiosError 之 `code`/`response.status`/`config.method`、不讀回應本體;WHATWG 之中止以呼叫端自己之 signal 判。本套件之重試原則(CLAUDE.md:預設重試,例外須可證明)比 p-retry 更嚴,故例外只能以自建物件之參照識別。

**盤點指令**
```bash
git grep -n "pmConvertResolve\|pm2resolve" -- src/WConverhpClient.mjs   # 剝註解後須為 0(說明由來之註解除外; 權威判定在 unit-ruleSites)
git grep -n "response\.status'" -- src/WConverhpClient.mjs              # 須為 1: callApiCore 之 axios 失敗處, 同一運算式含 axios.isAxiosError(帶結尾引號: 不帶時另命中 classifyFailure 之 response.statusText 與 2 行註解, 2026-10-14 重掃更正)
git grep -n "noRetrySet" -- src/WConverhpClient.mjs                     # 不需重試之唯一識別(定義、wrapNoRetry 之 add、isNoRetry 與 unwrapNoRetry 之 has)
git grep -n "content-disposition" -- src/WConverhpClient.mjs            # downloadStream: 先證明有本套件之下載標頭, 才解檔名與落檔
git grep -n "dd.arrayBuffer()" -- src/WConverhpClient.mjs               # 須為 1: callApiCore 之 axios 失敗處(試讀切片), 位於 413 判定之後
git grep -n ": new Blob(\[inp\])" -- src/WConverhpClient.mjs           # 須為 1: calcHash 只對非 Blob 者包裝(已是 Blob、File 者直接交 getFileXxHash)
git grep -n "validateStatus:" -- src/WConverhpClient.mjs                # 須為 1: send 之請求組態(帶冒號: 不帶時另命中 JSDoc @returns 之說明, 2026-10-14 重掃更正)
npx mocha --no-parallel test/unit-ruleSites.test.mjs --grep R29 --timeout 60000
```

**站點數:判定站點 8(已套 8)+ 刻意不套 3**(2026-10-14 盤點 6;2026-12-24 +2)

| # | 站點 | 判定之內容 | 狀態 |
|---|---|---|---|
| 1 | `callApi` 之 `attempt` | 嘗試結果之分類(自身 try/catch,不經 `pmConvertResolve`) | 已套 |
| 2 | `callApiCore` 之 axios 失敗處 | 413 → 不需重試(只對 `axios.isAxiosError` 為真者) | 已套 |
| 3 | `noRetrySet`(`wrapNoRetry`/`isNoRetry`/`unwrapNoRetry`) | 不需重試之識別(WeakSet 只比參照,不觸發外來值之任何陷阱) | 已套 |
| 4 | `classifyFailure` | 本地 Error → 訊息;其餘(含 `instanceof` 讀不出者)原樣 | 已套 |
| 5 | `downloadStream` | 成功之肯定式判定(`Content-Disposition`) | 已套 |
| 6 | `send` 之請求組態 | `validateStatus` 明給(2xx 為成功) | 已套 |
| 7 | `callApiCore` 之 axios 失敗處(413 之後) | 切片送出失敗而無回應者之試讀 → 讀不到即不需重試 | 已套(2026-12-24):原依 `retryUpload` 重試至次數用盡,訊息為網路錯誤 |
| 8 | `calcHash` | 輸入已是 Blob(含 File)者直接交 `getFileXxHash`,不再包一層 | 已套(2026-12-24):瀏覽器內選檔後檔案消失而頁面未讀過其大小者,`new Blob([file])` 之大小為 0 而讀取成功,整個上傳以 0 位元組完成並回報成功;直接交出者由 wsemi(1.9.125 起)實際讀一次而拒絕。成功須以肯定式證明(第 4 點)之同型 |
| — | `executeCore` 之成功殼檢查、`checkMerging` 之 `res.state`、`sendDataSlice` 之 `resUpCkt` 欄位 | 檢視者為伺服器自建之協定殼(非外來值);其異常形狀與配對伺服器不可達(全盤 r38、r39) | 刻意不套 |
| 9 | 伺服端 `checkConn` | `verifyConn` 之回傳值:不是布林者一律等候,不依型別標籤判定(R12 之 N3) | 已套(2026-12-26;原以 `ispm` 判定,thenable 與帶自訂標籤之 Promise 不等候而不通過) |
| — | 下載管理器導覽前之 getToken 失敗(`downloadBrowser`) | 刻意為入口失敗(`getToken error: <訊息>`、一則、不重試;R13 #4b),值經 `getErrorMessage`(全域不拋) | 刻意不套 |

**機械化保護**:`test/unit-ruleSites.test.mjs` 之「R29」(位置鎖:不得 import `pmConvertResolve`/`pm2resolve`;`response.status` 只在 axios 失敗處且經 `axios.isAxiosError`;`isNoRetry`/`unwrapNoRetry` 只以 `noRetrySet.has`;`downloadStream` 先驗下載標頭;`validateStatus` 明給;伺服端 `canonProtocolValue` 不用 `isfun`)、`test/api-clientOutcomeShapes.test.mjs`(行為表:形狀軸 × 來源 × 路徑、序列、惡意值、codec 後之形狀、非本套件之 2xx 回應、宿主 validateStatus、雜湊失敗)、`test/api-noRetry.test.mjs`(413 形狀之對照組)、`test/api-hostileErrorValues.test.mjs`(伺服端拒絕值之惡意值)、`test/api-clientToken.test.mjs`(thenable)、`test/api-clientAbort.test.mjs`(中止 reason 為取消形狀、A5)、`test/api-uploadUnreadable.test.mjs` 與 `test/e2e-upload.test.mjs`(第 6 點與站點 7、8:刪除、清空、縮短、增長、同長改寫五種;讀得到者之重試不變;試讀中中止;切片全數送完後才刪檔仍成功)。

**分辨力**(2026-10-14 實測):新增與修改之測試 26 條中,修前 **23 條紅**(api/unit 於 src 仍為 HEAD 時直接跑;e2e 以 `git show HEAD:src/*` 之 repo 副本跑,因 e2e 自 src 打包)—— `api-clientOutcomeShapes` 11/12(對照組綠)、`api-executeError` 1、`api-noRetry` 1、`api-clientToken` 1、`api-hostileErrorValues` 2、`unit-ruleSites` 3(R5 總量、R27 錨點、R29)、`api-clientAbort` 之 A5 1、e2e 3(`e2e-execute` 2、`e2e-download` 1);修前即綠之 3 條為守門(新檔之對照組、C5 之取消形狀 reason、帳本須涵蓋 R29)。修後 `npm test` **512 passing / 0 failing**(基準 492 + 新增 20;`node toolg/gDistRollup.mjs` 重建前後各一次)。

---

### R38 驗證通過前不得讀入、解壓、解析請求本體,不得發事件(2026-12-23)

**狀態:2026-12-23 新立並套用(需求出處:跨套件盤查〔HTTP 路由〕);2026-12-24 補第 9～11 點(超限本體、元素數、單檔大小)、第 2 點之 `override` 與 `allow`、第 9 點之過大宣告值,以及第 12、13 點(自建伺服器之未命中請求、收取時未預期之例外),缺口 0**

**規則**
1. **順序固定**:`admit`(呼叫 `verifyConn`)→ 收本體 → 解析 → 參數檢核 → 接聽者 → 副作用。`verifyConn` 被呼叫當下,請求本體須為尚未被讀取之串流。
2. **五條 POST 路由之 hapi 本體設定一律經 `payloadOf`,只得為 `output: 'stream'` 加 `parse: false`**。`parse: true` 會使 hapi 於 handler 之前就讀入、解壓並解析本體,等於驗證前處理。`failAction` 只得為預設之 `'error'`,不得以函數於驗證前自行處置或發事件;外部伺服器之 `ignore`、`log` 會使處理失敗之請求以空的 payload 進入 handler。`override` 與 `allow` 亦須明給:`parse: false` 時 hapi 仍解讀 `Content-Type`,不合格式或不在 `allow` 者於驗證之前即收下本體並回 400、415。各鍵皆於路由層明給,不給者取外部伺服器之 `routes.payload`。
3. **`admit` 通過之前 0 則事件**;唯一例外為 `verifyConn` 自身拋錯之診斷(`verifyConn error for apiType[…]`,屬應用端之缺陷)。
4. **收至記憶體者只有 `readBody`**(`/main` 與控制類三路由共用;`/slc` 落檔而另有其 `receive`),**解析控制類本體者只有 `parseControlPacket`**(經 `readControl`)。各路由讀取欄位一律寫 `get(rc.inp, '<欄>', <預設>)`:`api-hostileRequestJson` 之欄位軸由此寫法自原始碼掃出,寫法不同者會漏列。
5. **控制類路由之本體上限為固定值與 `opt.sizeMsg` 之小者**:`/ulctr` 16MB、`/dwgfn` 與 `/dw` 64KB。`/ulctr` 最大之本體為切片雜湊清單,每片約 36 位元組,16MB 約可容 46 萬片,以預設 `sizeSlice` 計約 450GB 之檔案;更大者須前後端一併加大 `sizeSlice`。
6. **不解壓**:控制類路由之 `Content-Encoding` 有給而非 `identity` 者為無效封包。本套件之前端從不壓縮請求本體。
7. **由套件自行解析後,接受之範圍不得比 hapi 寬鬆**(見下方結果表);名為 `__proto__` 之鍵(含以跳脫表達者、任一層)一律拒絕,與 hapi 所用之 `@hapi/bourne` 相同。以原文比對而非 `JSON.parse` 之 reviver:後者對每一鍵呼叫一次,較大之切片雜湊清單實測慢約 10 倍且記憶體倍增。
8. **無效封包之原因為固定詞彙**(`readControl` 只轉出六種字串;2026-12-29 加入 `body is not valid UTF-8`:本體一律嚴格解碼,不以替代字元續行;BOM 不去除,帶者非 JSON,與 `/main` 一致),不轉出引擎之訊息:後者帶本體片段。
9. **本體之大小上限亦於 `admit` 之後才判定**(2026-12-24;規格〈服務端之檢測原則〉D3)。hapi 之 `payload.maxBytes` 只憑標頭即於 handler 之前收下並丟棄超限本體再回 413,未通過驗證者亦然;故五條 POST 路由一律給 `Number.MAX_SAFE_INTEGER`(hapi 不收 `Infinity`),改由本套件判定。給 `serverHapi` 時,此 413 為一般回應而不是 hapi 之 Boom:宿主於 `onPreResponse` 以 `isBoom` 統一改寫錯誤者不會收到,須改看狀態碼。
   - 未通過驗證 → 立即回 `permission denied`,不收本體(不論大小與 `Content-Type`)。
   - `Content-Length` 大於 `Number.MAX_SAFE_INTEGER` → 於驗證之前即回 413 並關閉連線,不收本體(路由層之 `extOver`,`onPreAuth`);hapi 不收更大之 `maxBytes`,不攔截者由 hapi 收下本體後才回 413。路由之擴充一律於路由層設定,不得於外部伺服器以 `server.ext` 註冊(會套到其其他路由;自建伺服器另見第 12 點);外部伺服器以 `routes.ext.onPreAuth` 設定者須併入而排在前面,因 hapi 以路由層者整組取代。宿主自己以 `server.ext` 註冊者由 hapi 合併,不受影響。
   - 外部伺服器以 `server.rules` 之處理函數回傳 `ext.onPreAuth` 者**不作用於五條 POST 路由**(`GET /dwgf` 與宿主自己之路由不受影響):其結果於 hapi 註冊路由時才算出,本套件無從事先併入。宿主須改以 `routes.ext` 設定或以 `server.ext` 註冊。JSDoc 與 README 載明,`api-overLimit` 釘住現況。
   - 已通過而超限 → 收下並丟棄(`drainPayload`:不存、不解壓、不解析),收完或滿 60 秒(內部常數 `msDrain`)即回 413(`replyOver`,狀態碼、本體、訊息同 hapi)。帶 `Content-Length` 者以 `refuseOver` 判定,不帶者計數,兩者共用同一個丟棄收尾。
   - 判定順序:`admit` → 大小 → `refuseUpload` → 參數檢核 → 單檔大小 → 接聽者 → 副作用。`/slc` 以標頭即可判定超限者不開寫入串流。
   - 計時器於收完、斷線、出錯時皆清除;丟棄終結後之連線錯誤不另發事件。未超限而傳送緩慢或停住之已驗證請求不設時限(既有行為,避免大檔傳輸中斷)。
10. **`/main` 封包之元素數有上限**(2026-12-24;`opt.maxNodes`,預設 5,000,000):由 wsemi `u8arr2obj` 於解析之前計數。只限位元組數時,大量極小元素之封包解析後之記憶體可為本體之數十倍。超過者 `too many elements in payload`、不可重試、恰一則事件、`execute` 0 次;以 wsemi 之完整訊息(`msgOverNodes`)且狀態為失敗辨識,字串由 `api-maxNodes` 釘住。無效之選項值須先換為預設再交出:wsemi 對無效值一律回失敗。
11. **單檔大小上限 `opt.maxSizeUpload`**(2026-12-24;未給為不限):`check-total-hash` 之 `fileSize`,與 `/slc`、`merge-slices-push` 之切片總數(`ceil(maxSizeUpload / sizeSlice)`,以片計故至多多出不足一片)。超過者 `file is too large`、不可重試、0 則,先於接聽者判定與任何落檔。無效值之處置見 R26。

12. **自建伺服器之未命中請求於收取本體之前即回應**(2026-12-24):方法或路徑未命中任何路由者 404,路徑不合法者 400;狀態碼、本體、標頭(含 CORS)同 hapi 對同一請求之回應,只有本體未收完者之 `connection` 為 `close`。不呼叫 `verifyConn`,0 則事件。
   - 與 hapi 自身不同者二:①**帶本體之 `OPTIONS`**(`Content-Length` 非 0 或有 `Transfer-Encoding`,判定唯一出處 `hasBody`)不是預檢,而自建伺服器別無 `OPTIONS` 之路由,故同未命中者回 404(hapi 內建之預檢路由先收下整個本體才回應);②**請求目標不含路徑者**一律 400(hapi 對沒有路由之方法為 404)。
   - 外部 `serverHapi` 只註冊 `extNoPath`:只處置請求目標不含路徑者(不屬宿主之任何路由)而回 400,其餘一律放行。
   - 作法:`startServer` 內以 `server.ext('onRequest', extMiss)` 註冊,`extMiss` 以 `server.match` 判定,未命中或拋錯即 `takeover()`。hapi 自己即時回 400 而不收本體者(請求目標無法解析)放行。
   - **`extMiss` 只得註冊於自建伺服器**:`server.ext` 為伺服器層,註冊於外部 `serverHapi` 即作用於宿主之其他路由;外部伺服器之未命中請求由宿主負責。
   - 不得以 `method` 為 `*` 之收尾路由為之:先於 hapi 內建之跨域預檢路由命中,預檢即失效。
   - 不得改變:預檢(不帶本體)、`HEAD`、靜態檔、六條 API、不帶本體之未命中請求。
13. **收取本體之函數拋出未預期之例外後不再收取**(2026-12-24;`readBody`、`/slc` 之 `receive`):其後到達之本體不得再計數或 `reject`(`bAbort`),否則該 promise 已無人等待而成為未處理之 rejection;剩餘本體經 `drainPayload` 收完(至多 60 秒)才回應,使仍在傳送之前端收得到。`/slc` 回固定訊息並發一則事件(R17);收進記憶體之四路由向外拋出而由 hapi 回其 500、0 則事件(既有行為)。`drainPayload` 自身失敗者不得掩蓋原例外,亦不得留下計時器;計數超限處之 `drainPayload` 失敗者仍回 413。

**why**:控制類三路由原為 hapi 之 `parse: true`,而 `/main`、`/slc` 早已先驗證後收取,三者為同一規則之未套站點。未通過驗證之請求仍耗用伺服器之記憶體與運算(壓縮本體尤其不成比例);解析失敗者另由 `failPayload` 於驗證前發 `error` 事件,使未通過驗證者得以左右應用端之紀錄。

**盤點指令**
```bash
grep -nE "^\s*(parse: (true|false)|output: 'stream'|failAction:)" src/WConverhpServer.mjs   # 須為 parse: false ×1、output: 'stream' ×1、failAction: 'error' ×1(皆在 payloadOf); parse: true 0 處
grep -nE "override: mime|allow: mime|ext: extOver|isOver\(|settings\.routes\.ext\.onPreAuth" src/WConverhpServer.mjs   # 須為 10 行: override ×1、allow ×1(payloadOf); ext: extOver ×5(五條 POST 路由); isOver ×2(refuseOver、extOver; 定義為箭頭函數不計); 外部伺服器之 onPreAuth 併入 ×1
grep -nE "await (admit|readBody|readControl)\(|req\.payload\.pipe\(|payload: payloadOf\(" src/WConverhpServer.mjs   # 依行號: 每條路由之 admit 皆早於其收取(readBody / readControl / pipe); admit ×6、readControl ×3、readBody ×2(/main 與 readControl 內)、pipe ×2(readBody 與 /slc)、payloadOf ×5(octet-stream ×2、json ×3)
grep -nE "maxBytes: |await refuseOver\(|drainPayload\(|\.code\(413\)" src/WConverhpServer.mjs | grep -v "//以下"   # maxBytes: 一處而為 maxBytesOff(payloadOf); refuseOver ×2(readBody 開頭、/slc 與 admit 同一行); drainPayload ×6(定義; 超限: refuseOver、readBody 與 /slc 之計數; 收取時未預期之例外: readBody、/slc); .code(413) ×1(replyOver)
grep -nE "= refuseSize\(|^let msgOverNodes|=== msgOverNodes" src/WConverhpServer.mjs   # refuseSize ×2(/ulctr 與 /slc, 皆先於 requireListener); msgOverNodes ×2(定義與 /main 之辨識)
grep -nE "server\.(ext|match)\(|function startServer|pmStart = startServer|method: '\*'" src/WConverhpServer.mjs   # server.ext ×2(extMiss 於 startServer 內、extNoPath 於 serverHapi 之分支)與 startServer 之定義 ×1、呼叫 ×1(只於非 serverHapi 之分支); server.match ×1(extMiss); method: '*' 0 處
grep -nE "^[^/]*(JSON\.parse\(|parseControlPacket\()" src/WConverhpServer.mjs         # JSON.parse 1 處(parseControlPacket 內); parseControlPacket 2 處(定義 + readControl)
npx mocha test/api-verifyBeforeBody.test.mjs                                          # 行為表: 路由由伺服器之路由表列舉而與 test/tools/api-axes.mjs 之 allRoutes 比對, 漏列即紅
```

**站點表**(6 路由 + 外掛模式 + 自建伺服器之未命中請求;皆已套)。上限一律於 `admit` 之後由本套件判定(第 9 點),hapi 之 `maxBytes` 不作為上限

| 站點 | 本體 | 收取(於 `admit` 之後) | 上限(超過回 413) | 解析 |
|---|---|---|---|---|
| `/main` | 封包 | `readBody` | `sizeMsg` | `u8arr2obj` 嚴格模式(R3),另限 `maxNodes` |
| `/ulctr` | JSON | `readControl` | `min(sizeMsg, 16MB)` | `parseControlPacket` |
| `/slc` | 切片 | 該路由之 `receive`(串流落檔,R37) | `sizeSlice` | 不解析 |
| `/dwgfn` | JSON | `readControl` | `min(sizeMsg, 64KB)` | `parseControlPacket` |
| `/dwgf` | 無(GET,參數在 query) | 不觸碰 `req.payload` | — | — |
| `/dw` | JSON | `readControl` | `min(sizeMsg, 64KB)` | `parseControlPacket` |
| `serverHapi` 外掛模式 | 同上六路由 | 同上 | 同上;`maxBytes`、`timeout`、`output`、`parse`、`override`、`allow`、`failAction` 於路由層明給,外部伺服器之 `routes.payload` 所設者不影響(`api-overLimit` 以 `failAction` 為 `ignore`、`log` 與 `allow` 為 `application/json` 三種伺服器驗);外部伺服器之 `routes.ext.onPreAuth` 照常執行 | 同上 |
| 自建伺服器之未命中請求 | 任意 | 不收取(`extMiss`,第 12 點) | — | — |

**驗證前即被拒絕之情形(只憑請求行與標頭;不收本體、本體未收完者於回應後關閉連線、`verifyConn` 不被呼叫、0 則事件)**:①`Cookie` 標頭不合格式者,由 hapi 回 400(六路由皆然;hapi 於驗證之前即解析 cookie,本套件不改其設定);②`Content-Length` 大於 2^53−1 者,由本套件之 `extOver` 回 413;超過 2^64−1 者由 Node 於剖析標頭時即回 400,不進入 hapi;③自建伺服器之未命中請求與帶本體之 `OPTIONS`,由本套件之 `extMiss` 回 404 或 400(第 12 點);④`Host` 標頭不合格式者(如含空白或 `@`),由 hapi 回 400(兩種建立方式、六路由皆然,本套件不改);⑤請求目標不含路徑者,由本套件回 400(兩種建立方式皆然,第 12 點)。`Content-Type` 不合格式、不為外部伺服器所收者,2026-12-24 起於五條 POST 路由皆不再於驗證之前被拒:`/main`、`/slc` 不看其值,控制類三路由於驗證之後判定。

**刻意不套(2026-12-24)**

| 對象 | 理由(可挑戰) |
|---|---|
| 前端解析伺服器回應之 `u8arr2obj` 不設 `maxNodes` | 回應來自前端自己所連之伺服器,不是不可信之來源;設限會使既有之大量資料回應失敗 |
| `check-slices-hash` 不判 `maxSizeUpload` | 只比對既有切片之雜湊、不落檔;清單已受 16MB 本體上限限制 |
| 控制類三路由之 `JSON.parse` 不限元素數 | 已知限制 L6 |
| 外部 `serverHapi` 之未命中請求(請求目標不含路徑者除外,見第 12 點) | 屬宿主之其他路由或其自訂之處置,本套件不得介入 |
| 60 秒之丟棄時限不設公開選項 | 只影響已通過驗證而違反上限者何時得到 413,不影響合法請求 |

**控制類三路由之結果表**(三路由逐格相同;「改前」為 hapi `parse: true`)

| 請求 | 改前 | 改後 |
|---|---|---|
| `Content-Type` 未給、`application/json`(含參數、不分大小寫)、`application/<x>+json` | 接受 | 接受 |
| `text/plain`、`text/json`、`application/octet-stream` | 本體為字串或 Buffer 而進入路由,回參數錯誤(不可重試),0 則 | 無效封包 + 一則 |
| `application/x-www-form-urlencoded` | 解析為欄位而**接受** | 無效封包 + 一則 |
| `multipart/form-data`、其他媒體類型、不合格式、重複 `charset` | 無效封包 + 一則 | 無效封包 + 一則 |
| `Content-Encoding` 未給、空字串、`identity` | 接受 | 接受 |
| `gzip`、`deflate` | 解壓後接受 | 無效封包 + 一則 |
| 其他值(未知之編碼、多重編碼) | 不解壓、以原文解析 | 無效封包 + 一則 |
| 空本體、`null`、陣列、數字、字串、布林 | 進入路由,回參數錯誤(不可重試),0 則 | 無效封包 + 一則 |
| `{}` | 參數錯誤(不可重試),0 則 | 同改前 |
| 截斷之 JSON、BOM 起首、含 `__proto__` 鍵 | 無效封包 + 一則 | 無效封包 + 一則 |
| 含無效 UTF-8 位元組之本體(2026-12-29) | 以替代字元續行 | 無效封包 + 一則 |

「無效封包」皆為 HTTP 200 + `Return-Type: error` + `invalid request packet`(不標示 retryable)。改後之無效封包於驗證通過後才判定,故先發一則 `handler` 事件(改前於 handler 之前即被 hapi 拒絕者為 0 則),與 `/main` 相同。

**被拒者之連線**:驗證未通過即回應,不讀完本體;hapi 對未讀完之本體於回應帶 `Connection: close`。前端若仍在傳送較大之本體,可能於讀到回應前先收到連線重設(進重試鏈),`/main`、`/slc` 一直如此,控制類三路由改後相同。`/dwgfn`、`/dw` 之本體至多 64KB,實測皆收得到 `permission denied`;`/ulctr` 只有切片數極多時之 `check-slices-hash` 才會較大,而其前之 `check-total-hash` 本體很小,權限不足者於該請求即得知。通過驗證者一律讀完本體才回應(含 `upload is unavailable`,故 `/ulctr` 之 `refuseUpload` 位於 `readControl` 之後),連線得以沿用。

**使用端須知**:`verifyConn` 所收之 `req.payload` 於各 POST 路由皆為未讀取之串流(控制類三路由原為已解析之物件),判定須以標頭與 query 為之,不可讀取本體。

**測試對照**:`api-overLimit`(五條 POST 路由之超限:本體未送完即得 `permission denied`、停住者於時限後得 413、丟棄期間斷線、不留暫存檔;攔截 60 秒計時器而不真的等待,R30;另含 `Content-Type` 之寫法 × 帶與不帶 `Content-Length`、過大之宣告值、不合格式之 `Cookie`、外部伺服器之 `routes.payload` 與 `routes.ext`、`server.rules` 之現況、413 不為 Boom)、`api-missRoute`(未命中與不合法之路徑 × 四種本體 × 三種 CORS 設定,以設定相同之純 hapi 伺服器為對照;伺服器端收到之位元組數;預檢、`HEAD`、靜態檔不變)、`api-replyFixedMessage`(收取時未預期之例外:不掛 `unhandledRejection` 監聽之子行程 × 五條 POST 路由)、`api-maxNodes`、`api-maxSizeUpload`、`api-verifyBeforeBody`(六路由 × 兩種建立方式 × 五種本體;限制記憶體之子行程)、`api-controlBody`(上限邊界與結果表逐格)、`api-abortDuringAdmit`(等待驗證期間與收取途中中斷、路由之本體設定)、`api-payloadParseFail`、`api-mainMaxBytes`、`unit-ruleSites` 之 R38(站點與位置鎖)。

---

### R41 靜態檔之路由不提供上傳暫存夾(2026-12-29)

**狀態:2026-12-29 新立並套用,站點 1,缺口 0**

**規則**
1. 自建伺服器之靜態檔路由一律不提供 `pathUploadTemp` 本身與其內任何項目,回應(狀態碼、本體、標頭)與檔案不存在者相同。
2. `pathStaticFiles` 等於或包含 `pathUploadTemp` 者不拒絕建構、不發事件,只是取不到;其他靜態檔照常。
3. 判定由 `isInUploadTemp` 單一擁有,掛於路由之前置處理 `preStatic`,先於 inert:以請求所指項目與暫存夾兩者之**實際位置**(wsemi `fsRealPath`)經 `isPathInside`(`includeSelf`)比較,不只比網址或路徑之字串;取不到實際位置者(占用等):該項目往上至靜態夾之各層皆不是連結(`isPlainPath`)者以路徑與檔案識別判定,途中有連結或某層狀態讀不到者依第 4 點視為在內(連結可指到暫存夾之下層,其上各層皆不是暫存夾本身;2026-12-29 外審 1c)。例外:兩夾於建構時判定為互不包含(`bApart`),且該項目往上至靜態夾之各層皆不是連結、位於同一磁碟區者(`isPlainPath`),實際位置必在暫存夾之外,直接判為在外而不取實際位置。
4. 無從判定者(判定時拋錯,或實際位置取不到而途中有連結)視為在內。
5. 資料夾之網址(根網址或以 `/` 結尾)由 inert 改送其索引頁,故該索引頁一併判定。
6. 上傳功能停用(`pathUploadTemp` 給了而無效,R26)者沒有暫存夾,不判定。
7. 日後另增靜態路由者,須掛同一個 `preStatic`。外部 `serverHapi` 之靜態檔由宿主自行註冊,不經本套件,宿主須自行避免公開該夾。

**why**:暫存夾為本套件之內部資料(上傳之內容與應用端之結果),不是供瀏覽之靜態檔;靜態檔案不經 `verifyConn`。要交給前端者一律走 `download` 事件。

**盤點指令**
```bash
grep -nE "^[^/]*(directory|file): \{|h\.file\(|Inert" src/WConverhpServer.mjs     # directory 1 處(靜態路由); Inert 之匯入與註冊各 1
grep -n "preStatic\|isInUploadTemp" src/WConverhpServer.mjs                      # preStatic: 定義 1、掛上 1; isInUploadTemp: 定義 1、使用 1
```

**代價**:兩夾互不包含者每次請求只多取各層之狀態,單次請求約多 0.1 毫秒(3,000 次之中位數 1.16～1.25 → 1.32～1.33 毫秒,本機量測);靜態夾包含暫存夾者每次多取二次實際位置,約多 0.7 毫秒(1.08～1.13 → 1.80～1.87 毫秒)。只比較建構時之位置:執行中把兩夾之一改為指向他處者,須重新啟動。

**機械化保護**:`test/api-staticUploadTemp.test.mjs`(兩夾之關係:暫存夾在靜態夾之內、相同、靜態夾在暫存夾之內、互不相干,及同一夾之實際位置寫法不同者;經連結、索引頁;狀態或實際位置取不到、判定時拋錯者;網址之各種等價寫法 × 與不存在者逐項比對;對照:其他靜態檔照常)、`test/unit-ruleSites.test.mjs` 之 R41(恰一條靜態路由且掛前置處理、以實際位置判定、拋錯者視為在內)。

---
