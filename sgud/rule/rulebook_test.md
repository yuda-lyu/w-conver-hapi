# 規則帳本:測試

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

本檔於 2026-12-30 續拆為 `rulebook_test.md`(本檔)、`rulebook_test_e2e.md`(只搬移,標題與內容不變);各條所在之檔見 `rulebook.md` 之索引,或以條號 Grep 本資料夾.

### R8 以軸列舉之測試, 其成員清單須取自 fixture

**規則**:凡以某條軸(路由、模式、欄位、階段)列舉的測試,成員清單一律取自 `test/tools/api-axes.mjs`,不得在測試檔內手寫字面陣列;要少測某成員,須經 `downloadRouteKeys({ 成員: '理由' })` 或以軸上的屬性(`body`/`stages`/`requiredFields`)表達,理由與屬性皆須可被挑戰。

**why**:「下載路由」原本是一條**沒有名字的軸** —— 成員清單手寫在五個測試檔內且各檔不一致(`api-downloadShape`/`api-sourceTraps`/`api-downloadFraming` 跑 `['dw','dwgf']`,`api-downloadEvents` 跑三個)。少掉的成員不是被裁定不測,而是**沒有人記得它也在這條軸上**;#23 與 #32 都落在這條接縫上,而測試照樣全綠 —— 因為每個檔案都「跑完了自己陣列裡的每一個成員」。缺格因此不會以任何形式浮出來。

**盤點指令**
```bash
node tmp/measure_axis.mjs                                   # 每個成員被哪些測試檔觸及
grep -rn "\['dw', *'dwgf'\]" test/*.test.mjs | grep -v unit-axisCoverage    # 須為 0:不得再手寫成員陣列
```
(排除 `unit-axisCoverage.test.mjs`:該檔為本規則之執行者,其註解與正規式字面必然含此樣式。已實測本指令現為 **0**,且把字面陣列插回任一測試檔即轉為非 0。)

> **第九輪更正**:本條原指令為 `grep -rn "\['dw'\|'dwgf'," test/*.test.mjs # 須為 0`,而**實跑恆得 5**(從未為 0)。
> 5 個命中全是假陽性:3 個為 `call('dwgf', 'multi-fault')` 這類**函數呼叫**(`'dwgf',` 這個片段同時匹配到參數列),2 個在 `unit-axisCoverage.test.mjs` 的註解與正規式字面內。
> 亦即這條指令**宣稱須為 0 卻從未有人跑過** —— 若跑過,第一次就會發現它永遠不為 0。
> 已改為只匹配真正的字面陣列。教訓:盤點指令自身也要驗分辨力(先確認它在「違規存在時為非 0、不存在時為 0」兩種狀態下都正確),否則它只是一行看起來很嚴謹的散文。
> 真正的機械化保護在 `test/unit-axisCoverage.test.mjs`(其正規式較精確且已驗分辨力),本指令僅供手動速查。

**站點數:5 個測試檔皆已改取自 fixture(未套 0)**

| 測試檔 | 原成員陣列 | 現取法 | 少測之成員與理由 |
|---|---|---|---|
| `api-downloadShape` | `['dw','dwgf']` | `downloadRouteKeysByBody('stream')` | `dwgfn` 只回檔名封包、不讀 fileSize/fileType,取得檔名後即銷毀來源,不受交付本體之契約約束 |
| `api-downloadFraming` | `['dw','dwgf']` | `downloadRouteKeysByBody('stream')` | 同上(本檔驗 Content-Length 之框幀) |
| `api-sourceTraps` | `['dw','dwgf']` + 一段 `dwgfn` 特例迴圈 | `downloadRouteKeysByStage(階段)` 與 `downloadRoutes[route].fields` | 由軸上的 `stages`/`fields` 決定,原本的特例迴圈已消去 |
| `api-downloadEvents` | `['dw','dwgf','dwgfn']`、`['dwgfn','dw']` | `downloadRouteKeys()` 與 `downloadRouteKeysRequiring('filename')` | `/dwgf` 之 filename 為選用欄位,已改為軸上的 `requiredFields`,並補一條正面斷言其應然 |
| `api-characterization` | 各測試自選單一路由 | 請求形狀取自 `fetchDownload` | 各測試本就針對單一路由之特徵行為 |
| `api-uploadNoListener`(第十二輪新檔) | —(新檔,未曾手寫) | `ulctrModes` 之 `gated` 成員(第十二輪新軸:`/ulctr` 之 mode 全集與「無 upload 接聽者時是否被擋」) | `merge-slices-get` 不擋,理由寫在軸上之 `why`(已承接工作之查詢與回放);該軸另由 `unit-routeSpec` 對照 src 之 mode 合法性字面與閘門豁免字面(A 卷 ③-2) |
| `api-executeError`(拒絕值形狀)、`api-clientOutcomeShapes`(2026-10-14 新檔) | `api-executeError:133` 手寫 8 員,漏 `{reason:'cancelled'}`(wsemi `pmConvertResolve` 之取消形狀)與 `{response:{status:413}}`(`isNoRetry` 之形狀)—— 兩個以形狀判定結局之站點,測試清單都沒有其觸發形狀(經驗 E1 之第四次) | **形狀軸** `rejectShapes`(每員附 `why`)、**序列軸** `rejectSequences`(取消形狀出現在第 k 次)、**惡意值工廠** `hostileShapes()`(每次呼叫產生新值;只用於不經 codec 之值與伺服端拒絕值) | 無少測;惡意值經伺服器 codec 後必為錯誤封包(R6),故前端之惡意值格只取 getToken |

**2026-10-14 之延伸(形狀軸)**:軸之成員由**契約與判定站點**推導,不由已知缺陷推導(E1):契約「非 Error 者不論形狀皆原樣交出」(`classifyFailure` 之說明)→ 原始型別、空字串、陣列、物件;**每個曾以值之形狀判定結局之站點** → 其觸發形狀(`reason:'cancelled'`、`response.status:413`);codec 之前後 → 以 `toJSON` 產生取消形狀之成員(觸發面是「抵達前端時之形狀」)。新增判定站點時(R29 之盤點),其觸發形狀須同時加入本軸。

**機械化保護**:`test/unit-axisCoverage.test.mjs` —— ①軸自身資料自洽(`requiredFields ⊆ fields`、`requestOf` 之 url 對得上路由路徑)②測試檔不得再手寫成員陣列(鑑別力已驗:插回一個字面陣列即轉紅)③排除成員未附理由或成員名打錯須拋錯 ④覆蓋聯集等於成員全集,且每個成員至少被兩個檔案觸及(第十輪重跑 `node tmp/measure_axis.mjs`:dw 11 / dwgf 9 / dwgfn 7;原記 8 / 6 / 4 已過期)。

**第十輪:錯誤狀態碼成為軸上之資料**:`/dwgf` 之錯誤改為非 2xx(見 R6 之例外)後,原有約 11 條斷言以 `r.status === 200` 手寫。改為各路由宣告 `errorStatus: { permission, param, app, output }`,斷言一律 `downloadErrorStatus(route, kind)` —— 差異是契約,寫在軸上,不寫在各檔。

**副產物**:五個測試檔原本各自手寫一份請求組裝與回應拆解(差異只在有無 `Accept-Encoding`、有無逾時、`text` 之長度上限),已收斂為 `fetchDownload` 一個函數加選項。

> **本條在本輪的第一個產出**:把 `api-downloadEvents` 之「缺 filename」一條改為全成員列舉後,`/dwgf` 立刻紅 —— 它對缺 filename 回 200 全量本體。查證 `src/WConverhpServer.mjs` 之 `/dwgf` filename 註解後確認為刻意設計(未給則不帶 Content-Disposition,由 `<a download>` 或 URL 命名,向後相容),故改寫成軸上的 `requiredFields` 並補一條正面斷言。**原本這一格是空白,現在它有值了。**

---

### R25 `test/` 根目錄只放測試檔;非測試之共用 mjs 一律置於 `test/tools/`

**狀態:第十一輪新立(2026-09-12,使用者指示),缺口 0**

**規則(使用者指示)**:「test 內不屬於測試的 mjs,要放在 `./test/tools`」。`test/` 根目錄下只得有 `*.test.mjs`;軸、fixture、設定、工具一律置於 `test/tools/`。

**why**:三個共用檔(路由與六路由軸 `api-axes`、e2e 設定與瀏覽器工具 `e2e-setup`、port 配發表 `ports`)原與 60 個測試檔混在同一層 —— 「這個檔是不是一組測試」要逐檔打開才知道;而 runner 之白名單(`package.json` 之 test script 所列之 `test/api-*.test.mjs` 等)沒把它們當測試跑,只是**碰巧**因為命名不合,不是因為位置分明。目錄分層讓這件事變成結構上的事實。

**併同之命名要求(全域規範 §15.3)**:`test/` 根目錄之測試檔一律以 `api-` / `unit-` / `e2e-` 前綴標明層級。第十一輪改正四個舊命名檔 —— `executeWithU8a`、`executeWithFile`、`uploadLargeFile`、`downloadLargeFile` 皆起真伺服器並走真 HTTP、不經瀏覽器,屬 api 層,已加上 `api-` 前綴;`test/tools/ports.mjs` 之 `alloc` 鍵與各檔之 `describe` 名稱同步更名。

**盤點指令**
```bash
ls test/*.mjs | grep -v "\.test\.mjs$"                       # 須為空: 根目錄只放測試檔
ls test/*.test.mjs | sed 's|test/||' | grep -vE "^(api|unit|e2e)-"   # 須為空: 每個測試檔都有層級前綴
ls test/tools/                                                # 須為 16: 軸 api-axes、e2e 設定 e2e-setup、埠 ports 與 portsAlloc、替身 fakeApi 與 funShapes、console 攔截 consoleCapture、子行程伺服器 limitedServer、faultServer、streamServer 與 verifyServer、子行程前端 progressClient、合併產物重建後之驗證 checkMergeHandles、負載試驗 loadTrial 與 loadPreload、差分探測 probeDiff
```
機械化保護:`test/unit-ports.test.mjs` 之末兩條(`test 根目錄只得放測試檔`、`測試檔一律以 api- / unit- / e2e- 前綴標明層級`)。

**站點數(2027-01-01):test 根目錄 110 個測試檔 / `test/tools/` 16 個共用檔**(2027-01-01 +2:`api-pathFixedAtCall`、`unit-genIsInUploadTemp`;2026-12-29 +7 −1:`api-clientInput`、`api-serverStop`、`api-staticUploadTemp`、`api-vanishingOutput`、`unit-encodeStrict`、`unit-isSafeId`、`unit-mergeTwoCopies`,刪 `unit-probeReadable`;資產目錄 `test/pics/`、`test/_tmp/` 不在此列;2026-10-13 +5:`api-clientAbort`、`api-hostLifecycle`、`e2e-abort`、`unit-abortScope`、`unit-hostSideEffects`;第十二輪 +3:`api-uploadNoListener`、`api-optionsFailClosed`、`api-abortDuringAdmit`)

> 搬移之連動:54 個測試檔之 import 前綴改為 `./tools/`;`e2e-setup` 自身之 `../src/` 改為 `../../src/`、`projRoot` 之 `..` 改為 `.., ..`;`unit-ports` 之掃描範圍改為「test 根目錄 + tools」—— 只掃根目錄會讓「有人在 fixture 裡寫死 port」整個掉出視野。

**執行指令(使用者裁示,2026-09-12)**

```
"test": "mocha --parallel \"test/*.test.mjs\" --timeout 180000"
```

> **第十二輪更正**:本處原寫 `--timeout 60000`,與 `package.json` 現值(180000,全域規範 §16.5 之規定值)不符,屬帳本散文過期;以 `package.json` 為準。

| 項目 | 規定 |
|---|---|
| **不得有 `.mocharc.json`** | 該檔會影響套件之統一處理機制與流程。**連 `--no-config` 也不必加** —— 那是在防一個依本條不該存在的檔 |
| **`npm test` 跑全部測試,含 e2e** | 不分單元與 e2e。scripts **不為開發者一時之方便而設** —— 要跑特定範圍是執行者自己下 `npx mocha <檔>`,不在 package.json 留捷徑 |
| **不留 `test:e2e`** | 已刪除 |
| **`--timeout` 不可省** | 其語意為**每個 test 與每個 hook 各自**之上限,非全套總和(全套無上限)。省略則退回 mocha 預設 2000ms —— 實測 **14 failing**,為逾時與其連帶之斷言失敗 |
| **spec 用 `test/*.test.mjs`** | 單層萬用字元;不用 `test/**/*.test.mjs`(會遞迴掃入 `tools/`),亦不依賴 mocha 預設(其預設為 `test/*.mjs`,會連非測試檔一併抓) |

> **e2e 與單元測試同跑之前提:`test/tools/e2e-setup.mjs` 須為並發安全**。原本它假設「同一個 process 內只打包一次」,而 `--parallel` 使每個測試檔在獨立 worker process 執行,於是:
> ①module 層之 bundle 快取跨不了 process,三個 e2e 檔同時打包到同一路徑而互相覆蓋(實測 `e2e-upload` 6 條失敗於 `window.tUpload is not a function`);
> ②`cleanup` 註冊於 root after 並刪**整個** `test/_tmp`,而每個 worker 各有一份 root after,先結束者會刪掉他人正在使用之 bundle 與頁面,連 api 測試之上傳暫存夾亦一併刪除。
> 修法:bundle 與頁面落於 `test/_tmp/e2e-<pid>/`,`cleanup` 只刪該子夾。**當時我把這個缺陷誤讀為「e2e 不該與單元測試混跑」而去改執行指令 —— 那是拿指令繞開缺陷,不是修它。**
>
> **連帶之迴歸(同輪發現並修)**:原 `cleanup` 刪整個 `test/_tmp` 時,同時兼了「清自己」與「清各 e2e 檔之暫存夾與落地檔」兩個角色。改為只刪自己子夾後,`e2e-upload` 之 `uploadTemp-e2e-upload` 無人清 —— **第二次執行**時合併檔仍在,多切片案例改走去重路徑,`from` 得 `check-total-hash` 而斷言失敗。已由各 e2e 檔於自己的 `after` 清自己的產物(`e2e-upload` 之上傳暫存夾、`e2e-download` 之 `dl-manager-*`);`e2e-upload` 之清理須在 `after` 而非 `beforeEach`,因其末條「重複上傳須去重」依賴同一次執行內之殘留。
>
> **驗證方式**:此類「跨執行殘留」只有**連跑兩次**才會現形。定案後實測兩次皆 386 passing 且執行後無殘留。

---

### R28 測試建構伺服器一律給 pathUploadTemp(落 test/_tmp/<案名>/),測完即刪;不得取預設值而於 repo 根建立 uploadTemp/

**狀態:2026-10-13 新立,缺口 0**

**規則**:`test/` 下凡建構伺服器之處(`new WConverhpServer(`、`test/tools/e2e-setup.mjs` 之 `startServer(` 呼叫端;含子行程碼字串內者)一律給 `pathUploadTemp`,其值落在 `test/_tmp/<案名>/`(或其下),並由該測試檔之 `after` 刪除。只上傳不到檔案之測試亦同 —— 建構伺服器即建立該資料夾。

**why**:伺服器之 `pathUploadTemp` 預設為 `./uploadTemp`,測試以 repo 根為 cwd,故取預設者一律於 repo 根建立 `uploadTemp/`(全域規範 §16.4:測試中介資料一律落 `test/_tmp/<案名>/`,測完即刪)。2026-10-13 盤點:`api-uploadLargeFile` 取預設且其應用端只刪合併檔與 `.done`,合併查詢之結果檔(`.ro`)每跑一次留一個,自 2026-09-08 起累積 117 個;另 8 檔(`api-downloadLargeFile`、`api-downloadVariants`、`api-executeError`、`api-executeProgress`、`api-executeWithFile`、`api-executeWithU8a`、`e2e-download`、`e2e-execute`)不上傳,只是每次重建 repo 根之空資料夾。逐檔各自手寫路徑沒有問題,問題是**新增測試時忘了給**也不會有任何訊號 —— 故以機械鎖補上訊號。

**盤點指令**
```bash
git grep -n "new WConverhpServer(\|startServer(" -- "test/*.mjs" "test/tools/*.mjs"   # 站點全集(人工檢視用; 參數為 opt 等識別字者須看同檔之 let 物件)
npx mocha --no-parallel test/unit-ruleSites.test.mjs --grep R28 --timeout 60000
```
跑完 `npm test` 後之端到端判準:repo 根無 `uploadTemp/`(若有,即有站點取預設或有人手動跑 `srv.mjs`)、`test/_tmp/` 為空。

**站點數:126 個建構站點(`test/tools/e2e-setup.mjs` 之轉交定義不計),皆給 pathUploadTemp**(2026-12-25 重測;下表為 2026-10-13 盤點之 73 個)

| 類別 | 站點 | 狀態 |
|---|---|---|
| 直接寫在參數物件內 | 其餘 61 個 | 已套(原即如此,或同日補 after) |
| 參數為 `opt` 識別字(同檔 `let opt = { ... }`) | `api-uploadLargeFile`(同日改正)、`api-uploadVariants`(原即如此)、`api-downloadLargeFile`、`api-downloadVariants`、`api-executeError`、`api-executeProgress`、`api-executeWithFile`、`api-executeWithU8a`(同日改正) | 已套 |
| `startServer(` 呼叫端 | `e2e-upload`、`e2e-abort`(原即如此)、`e2e-download`、`e2e-execute`(同日改正) | 已套 |
| 轉交定義 | `test/tools/e2e-setup.mjs` 之 `new WConverhpServer({ pathStaticFiles: '.', ...opt })` | 刻意不計:值由呼叫端給,呼叫端皆在本掃描內 |

**不在本條**:`srv.mjs`(repo 根之手動示範伺服器)取預設 `./uploadTemp` —— 非測試,為開發者手動操作 `web.html` 之用,其產物不可歸因於測試(其所留之 3 個 `.ro` 即此來源)。

**機械化保護**:`test/unit-ruleSites.test.mjs` 之「R28」(掃 `test/*.mjs` 與 `test/tools/*.mjs` 剝註解後之每個建構站點,參數為識別字者解析同檔內最近之 `let <識別字> = {...}`;站點數 < 70 即判掃描失效)。

**分辨力**:把任一站點之 `pathUploadTemp` 拿掉即紅(已實測)。

---

### R30 計時器相關測試以被測物之事件或可觀察條件為同步點,不以等待毫秒;伺服器就緒等 `ready`、自有計時器以 `opt.onTrace`

**狀態:2026-10-29 新立並套用(tm-converhp 輪,主控裁定 2026-10-29;制式規格為主控 dspec 之〈計時器相關函數之觀察回調與測試〉P1–P7),缺口 0**〔狀態細節見 `sgud/state/state.md`〕

**規則**:

1. **同步點是被測物自身的事件或可觀察條件,不是時間**。測試不得以「`delay`/`sleep`/`setTimeout(resolve, N)` 之後斷言某效應**已發生**」(肯定斷言)同步被測物:高負載下被測物慢於固定等待時,正確實作也會失敗。
2. **伺服器就緒**:`new WConverhpServer(...)` 之後一律 `await wsv.ready`(自建伺服器:已監聽且建構期事件已派發;外部 `serverHapi`:路由註冊完成且建構期事件已派發;啟動失敗 resolve 為 `false` 而不 reject)。測試自建之 node `http` stub 以 `listen` 之回呼同步。`ready` 為本套件新增之對外 API(`src/WConverhpServer.mjs`,JSDoc `@returns`);其 resolve 刻意晚於建構期事件(再接一個同長度計時器,同長度計時器依建立順序觸發),使「建構期恰 N 則事件」可在 `await ready` 後直接斷言而無競態。
3. **本套件自有計時器**(client 之合併輪詢 `setInterval`、重試退避 `scope.delay`)提供 `opt.onTrace`(`import getTrace from 'wsemi/src/getTrace.mjs'`,單一擁有者在 wsemi):事件 `retry-wait`、`retry`、`poll-tick`(busy)、`poll-result`(state)、`poll-stop`(reason),欄位為原始值、凍結、回調同步呼叫不帶接收者、拋錯與 rejection 皆忽略、非函數忽略、未傳時不組事件物件。測試以事件為同步點(`api-envelopeShape` [#33]、`api-clientAbort` 之退避中中止)。**伺服端 `evEmitDelay`(建構期 1ms 脫勾派發)不加 onTrace**(主控裁定 ⑥):測試改等 `ready` 或被測物自己的 `error` 事件。
4. **無事件可等之效應**(檔案已刪、fd 已關、計數達到)以 `w.waitFun(條件, { timeInterval: 10, attemptNum: 3000 })` 等**斷言所需之效應本身**(條件成立才返回);`attemptNum` 為防懸置上限,不是同步點。
5. **效應「不該等慢路徑」類(效能時限,規格 P6)不以牆鐘斷言**(`Date.now() - t0 < N`、`lag < N`):使慢路徑由測試持有、永不自行完成(deferred / `hold` 夾具 / `timeout: 0`),被測物若錯誤地等待它則整案懸置到看門狗(`within`)而**必定失敗**(與機器快慢無關);正確實作於慢路徑仍未完成時即 settle。不以放大門檻或重試處理。
6. **否定觀察窗(固定等待之後斷言「沒有發生/計數為 0」)屬 A 類,允許**:負載只會漏抓不會誤判;窗保持短(≤2 秒)並註解「否定觀察窗」。**看門狗/防懸置上限(`Promise.race` 搭計時器)不是同步點**,其計時器須在 `finally` 清除。
7. 測試註解不得再寫「eeEmit 為 setTimeout 發送/派發」:`evEmit` 為**同步**派發(R11),僅建構期失敗事件以 `evEmitDelay` 脫勾。

**why**:`before` 啟動伺服器後 `await delay(600～1200)` 為 45 檔之同一樣式——高負載下啟動慢於等待即整檔失敗;直接 C 案以 `delay(N)` 當收尾之同步點(fd 關閉、刪檔、事件),負載下收尾較晚即誤失敗。計時器與 I/O 同在一個事件迴圈而互相抵銷,故單純 CPU 壓力常不誤失敗(規格 P7、`sgud/state/state.md` 負載試驗之誠實陳述),但事件同步消除了「固定時刻」假設。

**對標**:wsemi `waitFun`/`domDetect` 等(`opt.onTrace`);Node `net.Server` 的 `'listening'` 事件、hapi `server.start()` 之 promise;Playwright 以條件偵測等待而非固定 `waitForTimeout`。

**盤點指令**
```bash
git grep -nE "await (w\.)?delay\((500|600|700|800|900|1000|1200)\)" -- "test/api-*.test.mjs"        # 殘餘須全為 A 類(否定窗/輪詢間隔/settle), 逐項見下表; 新增者須先判類
git grep -nE "待伺服器啟動" -- test                                                                   # 須只剩 test/tools/e2e-setup.mjs(e2e 輔助, 不屬本輪)
git grep -nE "Date\.now\(\) - t0 <|lag < [0-9]" -- "test/api-*.test.mjs"                               # (d) 牆鐘斷言: 本輪 6 案已除, 殘餘須為 B 類(unit-abortScope 等)並有理由
git grep -n "\.ready" -- "test/api-*.test.mjs" | wc -l                                                  # 鉤子/輔助改等 ready 之站點數
npx mocha --no-parallel test/api-serverReady.test.mjs test/api-clientTrace.test.mjs --timeout 180000  # ready 與 onTrace 之語意/P3/P4(須獨占 port 區段, 用測試鎖執行)
```

**站點全集與判準**(2026-10-29 本輪確定,與 `timer-inv01-明細表` 之差異見 state.md):

| 類 | 站點 | 數量 | 狀態 |
|---|---|---|---|
| C 鉤子 | 45 檔之 `before` 內 `delay(600～1200)` → `await <wsv>.ready`(多台 `Promise.all`;stub http 以 `listen` 回呼) | 45 檔(另 `api-startupErrors` 3、`api-optionsFailClosed` 6 個案內啟動亦改) | 已套 |
| C 輔助 | `api-clientErrorEvents`/`api-noListener` 之 `mkServer`、`api-optionsFailClosed` 之 `corsCase` | 3 | 已套 |
| C 直接 | 20 案(abortDuringAdmit 2、clientAbort 4、envelopeShape 1〔onTrace〕、optionsFailClosed 5、optionsRange 2、processSafety 1、sliceAbort 1〔+對照組 1〕、sliceDurable 1、startupErrors 3) | 20 | 已套 |
| (d) 效能時限 | clientAbort 4(getToken 懸置、伺服端處理中、整檔雜湊、串流接收)、downloadShape 1、uploadInputTypes 1 | 6 | 已套(牆鐘斷言除,改邏輯順序) |
| B 順手 | `api-clientAbort` 退避中中止(以 `retry-wait` 事件取代落點估計與 lag) | 1 | 已套 |
| 刻意不動 | A 類否定窗/settle/fixture 延遲/看門狗;B 輪詢上限(`waitFor`、`pollUntilSettled`、`waitFile`);`unit-abortScope` 之 B 牆鐘 2 案;`api-hostLifecycle` 子行程輪詢 | — | 刻意不套(理由:否定窗負載只漏抓不誤判;輪詢上限已為條件式等待,上限即看門狗;abortScope 兩案為 B 而非 C/(d),非本輪範圍) |

**機械化保護**:`test/api-serverReady.test.mjs`(`ready` 語意:5 案)、`test/api-clientTrace.test.mjs`(`opt.onTrace` 事件語意與 P3/P4 五種回調形態)、`test/unit-ruleSites.test.mjs`(帳本須涵蓋 R30)。

**分辨力**(2026-10-29 實測;變異執行器對「新測試」與「改造前快照之舊測試」各跑一次同一份被變異之 src):
- **一般變異**(拿掉案所保護之行為)40 項有效(另 1 項 `M-CA-411` 因對照組單獨 `--grep` 執行即紅〔新舊版皆然,既有時序相依〕而無效),第一輪新版擊殺 32;存活之 8 項為(a)單層防線變異——`ctx.run` 入口競速／`signal` 皆有多層冗餘防護,單拿掉一層不使「中止即拒絕」失效(clientAbort 之 4 個 (d) 案),(b)`ready` 提前 resolve 但未同時讓啟動變慢(`api-serverReady` 自建模式 1 項、鉤子代表檔 3 項;本機 start 僅數 ms,首個請求仍晚於它)。該 8 項另以「多層同時拿掉」(`abortScope` 忽略 signal)與「提前 resolve + 啟動延遲 300ms」之補強變異重做(`own2`),結果見本輪報告 §5.3(`tm-converhp-修正報告.md`)。
- 新測試之分辨力優於舊測試者:`M-CA-466`(退避計時器不可被中止:新版以 `retry` 事件序擊殺,舊版 `lag<300` 因入口競速仍立即拒絕而存活)、`M-uploadInputTypes-1`(入口檢核晚於 getToken:新版持有 getToken 擊殺,舊版 `<1000ms` 存活)。
- **延遲啟動對照實驗**(`server.start()` 前插 1500ms,只讓被測伺服器單獨變慢)8 個鉤子代表檔:**新版 8／8 仍綠(等 `ready`)、舊版 8／8 紅**(clientToken 1 紅、failureNotSuccess 5 紅、uploadResultShape 1 紅、envelopeIntegrity 4 紅、optionsRange 5 紅、startupErrors 2 紅、sliceAbort 1 紅、abortDuringAdmit 1 紅)——舊鉤子之固定等待(600～1200ms)在啟動慢於它時整檔失敗,此即本規則要消除之假設。
- 負載試驗(8 壓力行程／lag 400:1000／lag 1500:3000 各 5 次,24 檔 136 案):C 類案失敗改造前 1(abortDuringAdmit「/main」於 lag 下 1/5)→改造後 0;鉤子失敗前後皆 0(同一事件迴圈內計時器與 I/O 同被延遲而互抵,見 state.md)。
