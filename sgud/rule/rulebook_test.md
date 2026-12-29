# 規則帳本:測試與 e2e

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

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

**站點數(2026-12-29):test 根目錄 108 個測試檔 / `test/tools/` 16 個共用檔**(2026-12-29 +7 −1:`api-clientInput`、`api-serverStop`、`api-staticUploadTemp`、`api-vanishingOutput`、`unit-encodeStrict`、`unit-isSafeId`、`unit-mergeTwoCopies`,刪 `unit-probeReadable`;資產目錄 `test/pics/`、`test/_tmp/` 不在此列;2026-10-13 +5:`api-clientAbort`、`api-hostLifecycle`、`e2e-abort`、`unit-abortScope`、`unit-hostSideEffects`;第十二輪 +3:`api-uploadNoListener`、`api-optionsFailClosed`、`api-abortDuringAdmit`)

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
| `src/WConverhpClient.mjs`,或被其打包之模組(`isCallbackFun`、`encodeStrict`、`retryDelay`、`abortScope`、`sanitizeFilename`、`retryOnBusy`) | 全部 5 檔 |
| `src/WConverhpServer.mjs`(伺服端核心) | 全部 5 檔 |
| `src/managerMergeSlices.mjs`、`src/hashFile.mjs`、`checkTotalHash`／`checkSlicesHash`／`mergeSlices`(`.mjs` 與 `.wk.umd.js`) | `e2e-upload`、`e2e-abort` |
| `test/tools/e2e-setup.mjs`、`test/tools/ports.mjs`、相依升版、`toolg/` 建置設定 | 全部 5 檔 |
| 其餘(`api-*`／`unit-*` 測試、`sgud/`、註解) | 無 |

### 專案特有機制

- 「修正前」之瀏覽器端分辨力:Node 之 resolve hook 管不到 rollup 打包,於 `tmp/` 建副本並以 junction 指回 node_modules(經驗 E40)。
- 瀏覽器 console 之收集(`e2e-consoleNoValues`,2026-11-24):`collectConsole(page)`(`test/tools/e2e-setup.mjs`;須於 `goto` 之前掛)記每則之 `type`、`text` 與**各引數之 `jsonValue()`**,斷言一律依引數(物件引數有哪些鍵與值),不依 `msg.text()` 對物件之展開寫法(隨 Playwright／Chromium 版本而異);`settle()` 先以一次頁內往返為同步點(CDP 事件依序到達,不以固定毫秒等待)。瀏覽器自身對失敗請求另輸出 `type: 'error'` 之 `Failed to load resource`,不屬本套件,僅取 `type: 'log'` 與 wsemi 通報之 `[wsemi …]`。後端回應形狀不合須假後端(`test/tools/fakeApi.mjs`:`startFakeApi({ port, obj, cors })`,與真伺服器同一封包格式;瀏覽器端跨來源須 `cors: true` 回預檢),`api-consoleNoValues` 與 e2e 共用同一份。失敗路徑之造法:後端網址指向無人監聽之埠(`reserved.closed`),只影響目標請求,不用 `page.route` 攔截頁面其他請求。
- 決定性時點(e2e-abort):頁內掛鉤 `Blob.prototype.arrayBuffer`(client 轉換回應本體 = 回應已到、續行未執行)與 `encodeURIComponent`(下載管理器組網址 = 已取得 token、交出前);觸發一次即解除(經驗 E44)。

### 已知缺口 / 待辦

- 無。

---
