# 規則帳本:存取控制與嘗試之結局

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

本檔於 2026-12-30 續拆為 `rulebook_access.md`(本檔)、`rulebook_auth.md`(只搬移,標題與內容不變);各條所在之檔見 `rulebook.md` 之索引,或以條號 Grep 本資料夾.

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

### R41 靜態檔之路由不提供上傳暫存夾(2026-12-29)

**狀態:2026-12-29 新立並套用,站點 1,缺口 0**

**規則**
1. 自建伺服器之靜態檔路由一律不提供 `pathUploadTemp` 本身與其內任何項目,回應(狀態碼、本體、標頭)與檔案不存在者相同。
2. `pathStaticFiles` 等於或包含 `pathUploadTemp` 者不拒絕建構、不發事件,只是取不到;其他靜態檔照常。
3. 判定由 `src/genIsInUploadTemp.mjs` 單一擁有(2027-01-01 自伺服器抽出):`genIsInUploadTemp(pathUploadTemp, pathStaticFiles)` 產生判定函數,未給 `pathUploadTemp` 者取與伺服器相同之預設(`readPathUploadTemp`,R43);掛於路由之前置處理 `preStatic`,先於 inert:以請求所指項目與暫存夾兩者之**實際位置**(wsemi `fsRealPath`)經 `isPathInside`(`includeSelf`)比較,不只比網址或路徑之字串;取不到實際位置者(占用等):該項目往上至靜態夾之各層皆不是連結(`isPlainPath`)者以路徑與檔案識別判定,途中有連結或某層狀態讀不到者依第 4 點視為在內(連結可指到暫存夾之下層,其上各層皆不是暫存夾本身;2026-12-29 外審 1c)。例外:兩夾於建構時判定為互不包含(`bApart`),且該項目往上至靜態夾之各層皆不是連結、位於同一磁碟區者(`isPlainPath`),實際位置必在暫存夾之外,直接判為在外而不取實際位置。
4. 無從判定者(判定時拋錯,實際位置取不到而途中有連結,或往上走到磁碟根仍未遇到靜態夾)視為在內。往上逐層走訪者須以「上一層與本層相同」為終止條件:靜態夾為磁碟根而大小寫與項目不同時,只比對路徑字串永遠不會相等。
5. 資料夾之網址(根網址或以 `/` 結尾)由 inert 改送其索引頁,故該索引頁一併判定。
6. 上傳功能停用(`pathUploadTemp` 給了而無效,R26)者沒有暫存夾,不判定。
7. 日後另增靜態路由者,須掛同一個 `preStatic`。外部 `serverHapi` 之靜態檔由宿主自行註冊,不經本套件,宿主須自行避免公開該夾;可匯入 `w-conver-hapi/src/genIsInUploadTemp.mjs` 取得相同之判定(README〈自行提供靜態檔案〉)。
8. 尚不存在之項目依其最近之既存上層判定;目標不存在之連結依其目標判定;連結循環、占用、沒有權限者為無從判定,依第 4 點。

**why**:暫存夾為本套件之內部資料(上傳之內容與應用端之結果),不是供瀏覽之靜態檔;靜態檔案不經 `verifyConn`。要交給前端者一律走 `download` 事件。

**盤點指令**
```bash
grep -nE "^[^/]*(directory|file): \{|h\.file\(|Inert" src/WConverhpServer.mjs     # directory 1 處(靜態路由); Inert 之匯入與註冊各 1
grep -n "preStatic\|isInUploadTemp" src/WConverhpServer.mjs                      # preStatic: 定義 1、掛上 1; isInUploadTemp: 定義 1(其內呼叫 genIsInUploadTemp 1 次)、使用 1
```

**代價**:兩夾互不包含者每次請求只多取各層之狀態,單次請求約多 0.1 毫秒(3,000 次之中位數 1.16～1.25 → 1.32～1.33 毫秒,本機量測);靜態夾包含暫存夾者每次多取二次實際位置,約多 0.7 毫秒(1.08～1.13 → 1.80～1.87 毫秒)。只比較建構時之位置:執行中把兩夾之一改為指向他處者,須重新啟動。

**機械化保護**:`test/api-staticUploadTemp.test.mjs`(兩夾之關係:暫存夾在靜態夾之內、相同、靜態夾在暫存夾之內、互不相干,及同一夾之實際位置寫法不同者;經連結、索引頁;狀態或實際位置取不到、判定時拋錯者;網址之各種等價寫法 × 與不存在者逐項比對;對照:其他靜態檔照常;上層為連結者;沒有 `process.getBuiltinModule` 者)、`test/unit-genIsInUploadTemp.test.mjs`(判定函數本身:預設、無效值、連結、大小寫、`..`、尾端分隔、不存在、無從判定)、`test/unit-ruleSites.test.mjs` 之 R41(恰一條靜態路由且掛前置處理、以實際位置判定、拋錯者視為在內)。

---
