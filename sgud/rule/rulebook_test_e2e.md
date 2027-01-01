# 規則帳本:測試用埠、瀏覽器與 e2e

本檔由 `rulebook_test.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### R24 測試用 port 一律自集中配發表取得;不得手寫、不得隨機、不得衍生

**狀態:第十一輪新立(2026-09-12,使用者指出);2026-11-05 由「自 8300 起固定配發」改為「作業系統配發」,缺口 0**

**規則**:`test/` 下每個測試檔所用之 port,一律經 `test/tools/ports.mjs` 之 `portOf(檔名, i)` 取得;連線失敗用之埠一律用 `reserved.closed`。**不得手寫字面值、不得以 `Math.random` 產生、不得以 `port + 1` 衍生,且不再有任何固定的監聽埠**:`alloc` 只登記每檔「需要幾個」(不登記號碼),號碼由作業系統配發(`listen(0)`)。同一檔需要多台伺服器者,於 `alloc` 宣告數量並以索引取用;配額用盡時 `portOf` 拋錯,不靜默共用。

**why(使用者指出:「為何測試還要用 random 隨機產 port,這樣不會衝突嗎?沒有先訂好配發規則嗎」)**:mocha 以 `--parallel` 同時跑 61 個檔,port 撞號即 `EADDRINUSE`;而該錯誤看不出「誰跟誰撞」,下一次跑又可能因時序而過 —— 最難查的 flake。改為集中配發前之現況與**兩件實害**:

| 現況 | 後果 |
|---|---|
| 47 檔手寫固定值(散在 8184-8628) | 新增測試檔須自行 grep 找空號,靠註解「同時test故得要不同port」提醒,無任何機械化保證 |
| 2 檔以 `Math.random` 產生(9200+300、9600+300) | 不可重現之 flake;且其中一檔之隨機**在函式內**,是為了「每次起一台就要新號」,並非單純規避 |
| 3 處以 `port + 1` / `port + 2` 衍生,未納入任何盤點 | **已存在真實撞號**:`api-clientErrorEvents` 之 8497、8498 與 `api-startupErrors` 寫死者相同,兩檔皆在 `--parallel` 範圍內,僅靠時序僥倖未炸 |
| `api-executeWithU8a` 佔用套件預設值 8080 | `api-optionsRange` 之「port 非法時須取預設 8080」無法斷言,只能放寬為「建構不拋錯」 |

**2026-11-05 之改動(規格 `dspec/e2e埠與多套件同跑.md` E8;主控裁示:改作業系統配發,不新增依賴)**

*為何不再固定*:固定段(原 8300~8392,共 93 個)只保證「本套件內不互撞」,不保證不撞他人。①與 w-highcharts-vue 之 8301~8305 重疊,測試閘為此加 `portGroups` 8301 互斥,兩套件不能同跑;②他套件(或任何程式)占著其中任一埠時,測試要麼 `EADDRINUSE`,要麼**把請求打到別人的服務** —— Windows 允許占用者綁 `127.0.0.1`、`0.0.0.0`、`::`、`::1` 與我們並存綁定,不報錯。修前實測(自建占用者占滿 8300~8392 跑全套):占 `127.0.0.1` → 218 passing／307 failing,被測碼打到占用者 713 次;占 `0.0.0.0` → 234 passing／306 failing,打到 720 次,另有 89 次新連線被測試自己的伺服器(綁 `127.0.0.1`,較具體)搶走。

*機制*:`portOf(檔名, i)` 維持**同步**(測試檔多在 describe 本體同步取用,而 `listen(0)` 是 async)。首次取用某檔時,以同步子行程執行 `test/tools/portsAlloc.mjs`:同時持有該檔所需數量之 `listen(0)` 監聽器(保證互異),各埠到跨行程**認領登錄**(`test/_tmp/ports-claims/<埠>/owner`,`mkdir` 原子建立,內記持有者 pid)認領,再一併釋放。認領的理由:配發 → 釋放 → 綁定之間有空窗,Windows 暫時埠配發在多行程併發時不是單一遞增(獨立審查實測:8 行程各配發 240 次,4 輪中有 2 輪跨行程重複;模擬 14 個 worker 約 2000 次綁定出現 1 次 `EADDRINUSE`);`--parallel` 之 worker 正是併發配發者。持有者行程結束後,認領於下次配發時回收。

*保留值不是監聽埠*:`reserved.packageDefault`(8080)只作**期望值**(`api-optionsRange` 以攔截 `net.Server.prototype.listen` 判斷 hapi 被要求監聽的埠是否為 8080,並把實際監聽改到埠 0,故測試從未碰 8080);`reserved.closedLow`(1,特權埠)、`reserved.invalid`(70000,超出 TCP 值域)為不可綁定之輸入值;`reserved.closed`(連線失敗用)改為「向作業系統要一個後立即釋放且從不綁定」(原固定 8199,被他人占用時「連線失敗」測試會連到別人的服務)。

*不能用作業系統配發之處*:產品的 `port` 選項拒收 0(`ispint` 為正整數,0 會退回預設 8080),故 `new WConverhpServer({ port: 0 })` 不是辦法 —— 測試端須先向作業系統要埠、再交給伺服器(此即 `portOf` 之作法,存在配發到綁定之空窗,以認領登錄補上本套件內之互斥)。「port 非法取預設 8080」一案必須觀察 8080 這個固定值,改以攔截 `listen` 之引數作為判準。

**盤點指令**
```bash
npx mocha test/unit-ports.test.mjs        # 12 案全綠
```
站點全集之人工盤點(規格 §5 第 1 項):Grep 工具搜 `localhost:|127\.0\.0\.1:`(目錄 `test/`),命中須全為 `${...}` 衍生(`portOf`/`reserved.*`/實際監聽埠),唯一數字站點為 `unit-ports` 自身之說明。
`unit-ports` 各案:①登記表(名稱不重複、個數為正整數、每個登記名稱都有測試檔)②`portOf` 對未登記名稱與越界索引拋錯 ③同一行程內不同檔/索引之埠互異、同檔同索引回同一個 ④**埠由作業系統配發**:前一個模組實例的埠仍被占用時,後一個模組實例取得之埠不與之重疊且可綁定(固定編號做不到;以行為證明,不斷言「落在某範圍」,故與作業系統無關)⑤`reserved.closed` 無人監聽、行程內穩定、另一實例於其被占用時取得不同者 ⑥`allocFree` 互異且可綁定、非法 count 拋錯 ⑦認領登錄(已被存活行程認領之埠不得再發;持有者已結束可回收;腳本模式之持有者為父行程)⑧每個會啟動伺服器之測試檔都已登記 ⑨**測試檔不得手寫 port 字面值**(名稱含 port 之賦值、`//任意主機:`、`localhost:`/`127.0.0.1:`/`0.0.0.0:`/`[::1]:` 後綴、`listen`/`connect` 第一引數;允許 1 與 70000,`listen(0` 亦允許但 `port: 0` 不允許;且不得在 `reserved.packageDefault` 上連線或監聽)⑩`ports.mjs` 自身無疑似固定埠之數字字面值。⑨⑩是關鍵 —— 前面只證明「機制是對的」,這兩條才防止有人繞過機制。

**站點數(2026-12-29):85 個登記檔(`alloc`)/ 151 個 port(皆由作業系統配發,無固定號碼)+ 保留值 4 個(8080 期望值、1、70000 不可綁定、`closed` 動態)** —— 登記檔含 2026-10-13 新增之 `api-clientAbort`(3)、`api-hostLifecycle`(1)、`e2e-abort`(1);第十二輪新增之 `api-uploadNoListener`(3)、`api-optionsFailClosed`(13)、`api-abortDuringAdmit`(1;2026-12-23 起 2)。2026-11-05 起表序不再有意義(不再自 8300 連續配發),新增測試檔於 `alloc` 任意處加一行即可

> **第五條之判準須精確**:初版以 `\b8\d{3}\b|\b9\d{3}\b` 掃全檔,把 `timeout: 8000`、`pollUntilSettled(q, 8000, h)` 等**非 port 之數值**全部誤報(20 處)。誤報會使本條淪為雜訊而被繞過,故收窄為只認 port 之語法位置:`port 變數之賦值` / `物件之 port 鍵` / `localhost:` 與 `127.0.0.1:` 之後綴。

---

### R31 Chromium 系瀏覽器之啟動一律經 w-playwright;本套件不直接依賴 `playwright`／`playwright-core`

**狀態:2026-11-13 新立並套用(設計 §5.1、§8.4;對應 w-playwright 帳本 R-PW-ONLY、R-PW-WIRING),缺口 0**〔狀態細節見 `sgud/state/state.md`〕

**規則**:

1. 本套件產品碼(`src/`、`dist/`)不啟動瀏覽器;只有測試啟動,且啟動點只有一處:`test/tools/e2e-setup.mjs` 之 `launchBrowser`,一律 `wpw.launchChromium(...)`(`import wpw from 'w-playwright'`)。4 個 e2e 檔(`e2e-abort`、`e2e-download`、`e2e-execute`、`e2e-upload`)皆自共用層取得瀏覽器,不得自行啟動、不得直接呼叫 BrowserType 之 `launch` 系函數。
2. `package.json` 不宣告 `playwright`／`playwright-core`;`w-playwright` 列 `devDependencies`(測試專用,不列 `dependencies`)。Playwright 之版本由 w-playwright 擁有(`playwright-core` 精確 1.64.1,內附預設清單與之相符,否則啟動被 `E_PW_VERSION` 拒絕);本套件不另裝、不另釘。
3. e2e 一律無頭且不指定 `channel`/`executablePath`(Playwright 受管之 headless shell:不觸發 Chromium 之 LogonUser)。改用真 Chrome／Edge／完整 Chromium 即每次啟動 +1 錯誤密碼次數(10 分鐘內 10 次鎖帳號):屆時須改為每檔最多啟動一次(`before` 起、`after` 關),並於 w-playwright 之登入守門(`W_PLAYWRIGHT_LOGON_GUARD=1`)與錯誤次數前後比對下執行。
4. 受管瀏覽器之取得:`await wpw.ensureChromium()`,不寫 `npx playwright install`(依賴樹中他版被提升時會下載到不同版本);離線以 `PLAYWRIGHT_BROWSERS_PATH`(須在載入前設定)。`autoInstall` 刻意不開:本套件測試現行為「缺受管瀏覽器即報錯」,遷移不改此行為(不隱含網路下載)。`PWDEBUG`(inspector 值)與 `SELENIUM_REMOTE_URL` 不支援(`E_ENV`)。
5. 對外 API(`WConverhpServer`、`WConverhpClient`)與 `dist/` 無任何改動;`toolg/gDistRollup.mjs` 之 external／globals 無須同步(`src` 不匯入 playwright 或 w-playwright,產物不含瀏覽器啟動碼)。

**why**:Windows 上 Chromium 153 起,每啟動一個新根行程即以錯誤密碼替目前使用者呼叫一次 `LogonUser`;Playwright 自帶一串 `--disable-features`,呼叫端另給的守門串因 Chromium 只取最後一串而失效。w-playwright 於每次啟動合併為恰一串並含守門功能。本套件 e2e 若繞過 w-playwright 直接用 playwright,守門無聲失效,而 e2e 全綠不會有任何訊號 —— 故以盤點與接線測試補上訊號。

**盤點指令**(套件根為 cwd;命中數須為 0,允許清單:無)
```bash
rg -n --glob '*.{mjs,js}' --glob '!**/node_modules/**' --glob '!**/dist/**' "(from\s+|import\(\s*|require\(\s*)['\"\`]playwright(-core)?['\"\`/]" .   # 須 0 命中(rg 離開碼 1)
rg -n --glob '**/package.json' --glob '!**/node_modules/**' "\"playwright(-core)?\"\s*:" .                                                        # 須 0 命中
rg -n "wpw\.(launchChromium|launchChromiumPersistent)\(" src test toolg                                                                         # 啟動點全集:須恰 1 處 test/tools/e2e-setup.mjs
# 防空集合: 同一正則對 w-playwright 的 src/_pw.mjs 必命中(其 import 'playwright-core')
rg -n --glob '*.{mjs,js}' "(from\s+|import\(\s*|require\(\s*)['\"\`]playwright(-core)?['\"\`/]" <w-playwright 根>/src/_pw.mjs
```

**站點**:啟動點 1(`test/tools/e2e-setup.mjs` 之 `launchBrowser`);經它啟動之 e2e 檔 4;`beforeEach` 啟動 e2e 共約 43 次(每 case 一次)。**判準**:已套 1/1;未套 0;刻意不套 0。

**機械化保護**:`test/unit-pwWiring.test.mjs`(6 案,不啟動瀏覽器):①盤點正則之正例與反例(防空集合)②`src`／`test`／`toolg`／根層 `.mjs`／`.js` 無直接匯入(範圍含本檔自身與 e2e 共用層,檔數 >100)③`package.json` 無 `playwright`／`playwright-core`、`w-playwright` 在 `devDependencies` 而不在 `dependencies` ④`getPlaywrightInfo().tableMatch === true` ⑤啟動點全集恰一處且無直接 `.launch(`、4 個 e2e 檔皆 `await launchBrowser()` ⑥以 `wpw.setBrowserTypeForTest` 替身斷言 `launchBrowser` 確經 w-playwright(替身恰被呼叫 1 次)、`args` 恰一串 `--disable-features` 居末且含 `AutofillAiWalletPrivatePasses`、`headless === true`、無 `channel`／`executablePath`。真啟動路徑由 4 個 e2e 檔以 `launchBrowser()` 走真 headless shell。**分辨力**(2026-11-13):修前紅 4／6(用空的 `PLAYWRIGHT_BROWSERS_PATH` 使舊寫法無法啟動任何瀏覽器);變異 8／8 擊殺(`headless:false`、加 `channel:'chrome'`、不經 w-playwright、`e2e-setup` 加直接匯入 `playwright-core`、`package.json` 加宣告 `playwright`、新增直接 `.launch(` 站點、新增第二處 `wpw.launchChromium`、`e2e-upload` 不經共用層),皆以雜湊回驗還原。

---

## e2e 落地映射(規則帳本之一節;對應全域技能 role-coder-for-test-e2e §3 契約)

**狀態:2026-10-13 補立**。技能 §0 要求「專案映射表缺 → 先依範本補」;本套件之 e2e 定位原只寫在 `test/tools/e2e-setup.mjs` 檔頭,本節為其帳本版。

**定位**:w-conver-hapi 於瀏覽器端**沒有 UI**,是傳輸函式庫,對外只有 `execute` / `upload` / `download` 三個 JS API。e2e 存在之理由是瀏覽器端走 rollup 打包之 UMD(相依解析與 Node 不同、XHR 之進度與中止語意不同、下載管理器路徑只存在於瀏覽器),`api-*` 測不到。act 為頁內呼叫公開 API(使用者 = 應用程式碼),不是鍵鼠。

### 服務與 port

| 項目 | 值 |
|---|---|
| 後端 | 每個 e2e 檔各起一台 `WConverhpServer`(`startServer`),port 由 `test/tools/ports.mjs` 之 `portOf` 向**作業系統配發**(R24;2026-11-05 起,不再有固定埠、不依賴 `w-package-tools-e2e` 之 `reserveE2ePorts`),`pathStaticFiles: '.'` 供頁面與 bundle;頁面 URL 與測試內全部網址皆由實際埠衍生 |
| 前端 | 無前端服務;`buildClientBundle` 於測試時自 `src/WConverhpClient.mjs` 以 rollup 打包至 `test/_tmp/e2e-<pid>/`,`writePage` 寫測試頁 |
| e2e 執行 | 隨 `npm test` 一併執行;單檔:`npx mocha --no-parallel test/e2e-<flow>.test.mjs --timeout 180000` |
| 共用實作 | `test/tools/e2e-setup.mjs`(未引用 w-package-tools-e2e:其模組皆為截圖、比對、篩選、生命週期等像素管線,本套件不適用;瀏覽器之啟動依賴 `w-playwright`,R31) |
| 瀏覽器 | 每 case 一個 fresh browser(`beforeEach` 啟、`afterEach` 關;共 5 個 e2e 檔),皆為無頭 headless shell(R31):該啟動不觸發 LogonUser,故不採「每檔至多啟動一次」(該限制屬會啟動真 Chrome／Edge／完整 Chromium 之測試檔);日後若改用上列真瀏覽器,須改為每檔 `before` 起、`after` 關,並走 w-playwright 之登入守門與錯誤次數前後比對 |

### 契約映射

| 契約 | 本專案實名 / 模式 | 偏離與依據 |
|---|---|---|
| C1 launch wrapper | `launchBrowser()`(`wpw.launchChromium({ headless: true })`,`import wpw from 'w-playwright'`;2026-11-13 起,見 R31) | 不帶確定性渲染旗標:旗標之適用前提為像素比對,本套件無;不指定 `channel`/`executablePath`(Playwright 受管之 headless shell,不觸發 Chromium 之 LogonUser);`autoInstall` 不開(維持現行:缺受管瀏覽器即報錯,取得用 `await wpw.ensureChromium()`) |
| C2 server lifecycle | `startServer(opt)`(以 `await wsv.ready` 為就緒同步點,啟動失敗即拋錯——2026-11-24 起,原為固定 `delay(1200)`,R30;呼叫端一律給 `pathUploadTemp: test/_tmp/<案名>/`,各檔 `after` 中 `await wsv.stop()` 後刪除,帳本 R28);cleanup 只刪本行程之 `test/_tmp/e2e-<pid>/`,由每個 e2e 檔於檔案頂層各呼叫一次 `registerCleanup()` 登記(2026-12-24 起;原於模組載入時以 `globalThis.after` 註冊,`--parallel` 下同一工作行程依序執行多個檔而模組只載入一次,登記只屬第一個檔,其後各檔之打包產物遂殘留)。同一工作行程之下一檔見產物不存在即重新打包 | 每檔各起停自己的伺服器,不需 reuse 偵測;新增 e2e 檔而漏呼叫者由 `unit-ruleSites` 擋下 |
| C3–C5、C10、C12、C15 | 不適用 | 無換設定重啟、無持久資料、無登入與語系、無文字輸入、無動畫容器、畫面無時間戳 |
| C6–C9、C13 | 不適用 | 無 UI 故無標準圖、紅框、遮罩、pixel 比對與 regen;斷言一律為語意斷言(回傳值、事件數、下載事件、伺服端觀察) |
| C11 偵測等待 | 頁內以 `await` 公開 API 之結局為主;需等外部條件者以頁內輪詢(如 e2e-abort 之「等第一則事件」) | — |
| C14 端點 | `HOST = '127.0.0.1'`;埠一律為實際埠(`portOf`) | e2e-download 之跨來源案例刻意以 `localhost` 製造不同 origin(該檔檔頭載明) |
| 規格 `e2e埠與多套件同跑.md` E1～E8 | E1/E2/E3/E4/E5:**以作業系統配發取代「基準埠＋偵測占用＋換埠」**(主控 2026-11-05 裁示):沒有基準埠,故不存在「被占用」,也沒有衍生值要整組位移(本套件 e2e 為單一伺服器,頁面與 API 同源);本套件無依埠、依名稱、依命令列之下殺(伺服器在行程內,`stop()` 即釋放;全部下殺站點僅 `cp.kill()` ×3〔`api-clientAbort`、`api-hostLifecycle`、`unit-hostSideEffects`,對自己 spawn 之子行程的逾時兜底〕與 `loadTrial.mjs` 之 `stopBurners`〔手動負載工具,只殺自己起的壓力行程〕;`process.kill(pid, 0)` 僅為存在性探測)。E6:不印(埠由作業系統配發、失敗時由 `EADDRINUSE` 訊息載明埠)。E7:本套件 e2e 無標準圖、畫面不含埠(頁面為測試用空頁)。E8:全部測試之監聽埠(含 api 層)皆作業系統配發 | 唯一固定值:`api-optionsRange` 之「port 非法取預設 8080」需觀察 8080,改以攔截 `listen` 引數判斷、實際綁埠 0(見 R24) |

### 改動範圍 → e2e 檔

e2e 檔共 5:`e2e-abort`、`e2e-consoleNoValues`、`e2e-download`、`e2e-execute`、`e2e-upload`(皆經 `test/tools/e2e-setup.mjs`;瀏覽器端取自 `src/` 即時打包)。

| 改動範圍 | 須跑之 e2e |
|---|---|
| `src/WConverhpClient.mjs`,或被其打包之模組(`encodeStrict`、`retryDelay`、`genAbortScope`、`retryOnBusy`) | 全部 5 檔 |
| `src/WConverhpServer.mjs`(伺服端核心) | 全部 5 檔 |
| `src/managerMergeSlices.mjs`、`checkTotalHash`／`checkSlicesHash`／`mergeSlices`(`.mjs` 與 `.wk.umd.js`) | `e2e-upload`、`e2e-abort` |
| `test/tools/e2e-setup.mjs`、`test/tools/ports.mjs`、相依升版、`toolg/` 建置設定 | 全部 5 檔 |
| 其餘(`api-*`／`unit-*` 測試、`sgud/`、註解) | 無 |

### 專案特有機制

- 「修正前」之瀏覽器端分辨力:Node 之 resolve hook 管不到 rollup 打包,於 `tmp/` 建副本並以 junction 指回 node_modules(經驗 E40)。
- 瀏覽器 console 之收集(`e2e-consoleNoValues`,2026-11-24):`collectConsole(page)`(`test/tools/e2e-setup.mjs`;須於 `goto` 之前掛)記每則之 `type`、`text` 與**各引數之 `jsonValue()`**,斷言一律依引數(物件引數有哪些鍵與值),不依 `msg.text()` 對物件之展開寫法(隨 Playwright／Chromium 版本而異);`settle()` 先以一次頁內往返為同步點(CDP 事件依序到達,不以固定毫秒等待)。瀏覽器自身對失敗請求另輸出 `type: 'error'` 之 `Failed to load resource`,不屬本套件,僅取 `type: 'log'` 與 wsemi 通報之 `[wsemi …]`。後端回應形狀不合須假後端(`test/tools/fakeApi.mjs`:`startFakeApi({ port, obj, cors })`,與真伺服器同一封包格式;瀏覽器端跨來源須 `cors: true` 回預檢),`api-consoleNoValues` 與 e2e 共用同一份。失敗路徑之造法:後端網址指向無人監聽之埠(`reserved.closed`),只影響目標請求,不用 `page.route` 攔截頁面其他請求。
- 決定性時點(e2e-abort):頁內掛鉤 `Blob.prototype.arrayBuffer`(client 轉換回應本體 = 回應已到、續行未執行)與 `encodeURIComponent`(下載管理器組網址 = 已取得 token、交出前);觸發一次即解除(經驗 E44)。

### 已知缺口 / 待辦

- 無。

---
