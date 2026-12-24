# 歷輪驗證紀錄(state 之分檔)

本檔為 2026-12-22 自 `sgud/state/state.md` 逐字搬出之歷輪「最近更新」與「驗證」各節(只搬移,未改寫);現況以 `state.md` 為準,只在需要某輪細節時以 Grep 查本檔。

## 歷次更新摘要(原 `state.md` 檔首)

最近更新:2026-12-03(hp844 輪:排程第 844 項,相依升 `wsemi ^1.9.96`〔`isfun` 改以 `typeof` 判定、`isblob`/`isfile` 改內建存取器〕;回呼型選項 `verifyConn`/`getToken`/`cbProgress`/`onTrace` 改經 `src/isCallbackFun.mjs`,下載串流清理改經 `hasPipe` 與可讀之 `destroy`,帳本 R36;`checkSlicesHash.wk.umd.js` 與 `dist/` 依 `toolg/` 重建〔`docs/` 未重建〕;套件版本 2.1.67〔`package.json` 之 version 本輪未改;未發布、未提交〕)。前次更新:2026-11-30(cv737b 輪:相依升 `wsemi ^1.9.88`,client 改回靜態匯入 `isPathInside` 並交 `opt.path`,帳本 R35;`checkTotalHash.wk.umd.js`、`mergeSlices.wk.umd.js` 依 `toolg/gDistRollupWorkerFuncs.mjs` 重建〔內嵌 wsemi 1.9.88 之檔案判定;`checkSlicesHash.wk.umd.js` 逐位元組不變〕;套件版本 2.1.58〔本輪未改;未發布、未提交〕;`dist/`、`docs/` 未重建)。前次更新:2026-11-30(cv737 輪:排程第 737 項,client 下載落檔之路徑內判定改用 wsemi `isPathInside` 並刪除本地之 `src/isPathInside.mjs`,帳本 R35;對外行為不變;相依 `wsemi ^1.9.87`、套件版本 2.1.58〔`package.json`,本輪未改;未發布、未提交〕;`dist/`、`docs/`、worker 產物未重建)。前次更新:2026-11-26(m667b2 輪:排程第 667 項下游遷移,wsemi 1.9.80 起列舉函數第 2 參數為設定物件、未給層數即窮舉,`checkTotalHash` 之 `fsGetFilesInFolder` 明寫 `{ levelLimit: 1 }`,帳本 R34;`checkTotalHash.wk.umd.js` 依 `toolg/gDistRollupWorkerFuncs.mjs` 重建,另兩個 worker 產物逐位元組不變;相依 `wsemi ^1.9.80`;套件版本 2.1.50〔`package.json`,本輪未改〕;`dist/`、`docs/` 未重建)。前次更新:2026-11-24(tcv1 輪:排程第 605 項 w-conver-hapi 部分,診斷輸出〔console〕改依跨套件規格〈診斷輸出與遮罩〉不印資料值,帳本 R33;取代 R16)。套件版本 2.1.42(`package.json`,本輪未改;未發布、未提交)。相依 **wsemi `^1.9.72`**(不變)、w-package-tools `^1.1.29`、devDependencies `w-playwright ^1.0.3`(不變)。**產品碼有改動**(`src/` 新增 `diagOpt.mjs`,改 `WConverhpClient`/`WConverhpServer`/`managerMergeSlices`/`checkTotalHash` 四檔;`checkTotalHash.wk.umd.js` 依 `script.txt` 之 `toolg/gDistRollupWorkerFuncs.mjs` 重建,另兩個 worker 產物逐位元組不變);`dist/`、`docs/` 未重建(發布時自動產製);前端 UMD 打包後 +177 位元組(170663 → 170840;`getDiag` 本已隨 wsemi 之 `evEmit` 入包)。

## 最近一次驗證(2026-12-23,ch1528 輪:驗證通過前不讀本體、`upload` 事件帶 `token`)

- **全套**(`quiet-run --lock -- npm test`,含 5 個 e2e 檔,凍結碼):**1075 passing／0 failing／0 pending**;其後 `token` 改為不可列舉並補一案,再跑全套(2026-12-23 18:21)**1076 passing／0 failing／0 pending**。eslint:改動之 14 個 `.mjs` 0 問題;`jsdoc -c .jsdoc`(輸出導向 `./tmp`)0 ERROR。
- **修前紅**(改前 `src/` 跑本輪測試檔 7 檔):68 passing／50 failing。
- **變異**(`src/WConverhpServer.mjs` 改動行全數,267 項):首輪 240 被殺、27 存活、0 逾時;補案後 3 項轉被殺,其餘 24 項為等價(`ok: false` 只以 `!x.ok` 判讀、欄位預設值之無差別、空監聽器、`utf8` 為預設編碼)。
- **互通**:現行、`dist` 2.1.85、改前 `src` 三種版本之前後端組合,上傳(含續傳、秒傳)與兩種下載皆成功。
- **已知行為**:未通過驗證而本體較大時,前端可能先收到連線重設而非 `permission denied`(`/ulctr` 自本輪起與 `/main` 相同;前端照常重試)。
- **未驗**:`dist/`、`docs/` 未重建(發布時產製);Linux、macOS 未實跑。

## 最近一次驗證(2026-12-22,ch1000 輪:上傳暫存片與下載之原子落檔、`pathUploadTemp` 無效值、改用 wsemi 既有函數)

- **全套**(`quiet-run --lock -- npm test`,含 5 個 e2e 檔,凍結碼):**1008 passing／0 failing／0 pending**。易偶發之 6 個測試檔另連跑 20 次皆綠(每次 69 案)。eslint:改動之 18 個 `.mjs` 0 問題;`jsdoc -c .jsdoc`(輸出導向 `./tmp`)0 ERROR。
- **修前紅**(改前 `src/` 跑本輪測試檔):111 passing／63 failing。
- **變異**(5 個改動之 `src/` 檔之改動行全數,337 項):首輪 290 被殺、26 存活、21 逾時;補案後 43 項轉被殺,其餘 4 項為等價(伺服器建夾前之存在判定、`offAbort` 與 `dispose` 互為備援、`fdDownload` 檢核之名稱引數與預設值)。
- **未驗**:`dist/`、`docs/` 未重建(發布時產製);Linux、macOS 未實跑(目標被占用時之改名行為與 Windows 不同,測試已依平台分支)。

## 最近一次驗證(2026-12-03,hp844 輪:`wsemi ^1.9.96`,函數型值之判定)

- **全套**(`quiet-run --lock -- npm test`,含 5 個 e2e 檔,凍結碼連跑 3 次):**925 passing／0 failing／0 pending**(改前以 1.9.96 跑:830 passing／4 failing;新增 91 案)。新增之兩測試檔另單獨連跑 10 次皆綠。eslint:改動之 9 檔 0 問題;`jsdoc -c .jsdoc`(輸出導向 `./tmp`)通過。
- **修前紅**(改前 src + wsemi 1.9.96):原 4 案(`api-optionsFailClosed` 1、`api-hostileValueProbe` 3)與 `api-callbackOptions` 42 案;另改前 src + wsemi 1.9.95 跑 `api-callbackOptions` 得 60 綠 15 紅(相對上一版之行為差異,見帳本 R36)。**變異**:17／17 轉紅。
- **建置**:`checkSlicesHash.wk.umd.js` 內嵌之 wsemi 雜湊函數隨升版改變,另兩個 worker 產物不變;`dist/` 重建(client 180,894 位元組、server 465,174 位元組;以同版 wsemi 建改前 src 為 176,533／459,370,差額主要為 `chkReadable`)。
- **未驗**:`docs/` 未重建(發布時自動產製);未於 polyfill `Blob` 之執行環境實測(帳本 R36 已知限制②)。

## 前次驗證(2026-11-30,cv737b 輪:`wsemi ^1.9.88`,`isPathInside` 改回靜態匯入)

- **全套**(`quiet-run --lock -- npm test`,含 5 個 e2e 檔):**834 passing／0 failing／0 pending**(前次 833 + `api-pathTraversal`「沒有 `process.getBuiltinModule`」1 案)。eslint:本任務改動之 8 檔 0 問題;`jsdoc -c .jsdoc`(輸出導向 `./tmp`)0 ERROR。
- **修前紅**(升版後、改接法前跑新測試):4 紅(沒有 `process.getBuiltinModule` 時 src 與建置產物之下載一律被拒、R35 站點鎖、產物執行期匯入清單)。**變異**:13 項皆轉紅;其中「恢復動態匯入(仍交 `path`)」只有兩個結構鎖紅、行為案全綠(行為等價)。
- **建置產物**:瀏覽器 client 之 UMD 表頭與改前相同、無 `require("path")`、執行期匯入只有 `fs`／`path`／`stream`;worker 產物之差異只來自相依版本(於 `./tmp` 鏡像根裝 1.9.87 重建,三個產物逐位元組等於改前)。
- **未驗**:`dist/`、`docs/` 未重建;以 webpack／vite 引用本套件之打包未實測(未安裝);未於 Node 20.16／22.3 以前之實機跑(以暫時拿掉 `process.getBuiltinModule` 模擬)。

## 前次驗證(2026-11-30,cv737 輪:路徑內判定改用 wsemi `isPathInside`)

- **全套**(`quiet-run --lock -- npm test`,含 5 個 e2e 檔):**833 passing／0 failing／0 pending**(前次 818 + 新增 15:`api-pathTraversal` 11、`unit-pathSafety` 2、`unit-ruleSites` R35 1、`unit-toolgBuild` 1)。eslint:變更之 8 檔 0 問題;`jsdoc -c .jsdoc`(輸出導向 `./tmp`)0 ERROR。
- **修前紅**(未改產品碼跑新測試):3 紅(NUL 檔名之落點判定、R35 本地檔仍在、帳本缺 R35);其餘案修前亦綠(行為保持)。**變異**:11 項皆轉紅(含回到兩種字串前綴判定、拿掉檢查、改靜態匯入、改字面量匯入)。**新舊對拍**:呼叫端形狀之輸入 win32／posix 各 10 萬組 0 差異。
- **未驗**:`dist/`、`docs/` 未重建;以 webpack／vite 引用本套件之打包未實測(未安裝)。

## 前次驗證(2026-11-26,m667b2 輪:wsemi 1.9.80 列舉函數遷移)

- **全套**(`quiet-run --lock -- npm test`,含 4 個 e2e 檔):**818 passing／0 failing**(前次 816 + `unit-checkTotalHashLevel` 2 案);`unit-workerBundles` 6 案綠(`.mjs` 與重建後之產物行為一致)。eslint:變更之 2 檔(`src/checkTotalHash.mjs`、新測試)0 問題。
- **建置可重現之對照**:升 wsemi 前於未改碼處先跑 `node toolg/gDistRollupWorkerFuncs.mjs`,`git status` 無任何變動(三個產物逐位元組相同);升 wsemi 並改碼後再跑,只有 `checkTotalHash.wk.umd.js` 變動(內嵌 wsemi 1.9.80 之列舉程式與 `{levelLimit:1}`)。
- **修前紅／變異**:見 `sgud/exp/experience.md`(升 wsemi 後未改 src:`.mjs` 紅、未重建之產物綠;6 項變異於鏡像根改碼並重建後,兩案皆紅)。

## 前次驗證(2026-11-24,tcv1b 輪:`e2e-consoleNoValues` 依 e2e 技能補比對)

tcv1 新增 `e2e-consoleNoValues` 時未調用 `role-coder-for-test-e2e` 技能(責在我:全域設定 §11 之觸發條件「凡接觸 e2e 測試檔」明載,我把派工所列兩技能當作完整清單,新增 e2e 檔當下未重掃觸發條件);本輪補做並逐項比對,結果見 `agent-out/tcv1b-修正報告.md`。改動:
- **`test/e2e-consoleNoValues.test.mjs` 重寫**(3 → 7 案):①伺服器改經共用層 `startServer`(原自寫 http 伺服器兼供靜態檔,屬第二份近似實作),後端 API 為跨來源之假後端;②console 收集改以各引數之 `jsonValue()` 判定(`collectConsole`,共用層),不依 `msg.text()` 對物件之展開寫法;③補變體案:非有效物件、`logDetail`、error 監聽器拋錯(預設與 `funLog`)——共 7 案(CNV-001 缺 output、002 非有效物件、003 重試字樣、004 logDetail、005 funLog、006 監聽器拋錯之 wsemi 通報、007 監聽器拋錯且給 funLog);④每案註解載 6 步 user path 與對應之帳本條文。
- **共用層**:`test/tools/e2e-setup.mjs` 之 `startServer` 原以固定 `delay(1200)` 等就緒,改 `await wsv.ready`(帳本 R30;4 個既有 e2e 檔皆經它,全套綠),新增 `collectConsole`;新增 `test/tools/fakeApi.mjs`(假後端,`api-consoleNoValues` 與 e2e 共用,原 api 測試內之區域實作移除);`test/tools/ports.mjs` 登記 `e2e-consoleNoValues` 2 埠。
- **修前紅／修後綠**(修前為 HEAD 之 src + 現行測試與輔助之鏡像根):7 案 5 紅 2 綠(CNV-003 重試字樣、CNV-006 預設通報為對照);修後 7 綠(連跑 5 次)。e2e 專項變異 8／8 擊殺(`tmp/tcv1b/mutate-e2e.mjs`)。
- **順帶修正之測試脆弱處**:`api-consoleNoValues` 之 `P2 logDetail 伺服器` 原以 `util.inspect` 之文字判定,同一行程先跑 e2e(載入 Playwright 後 `Error.prepareStackTrace` 被改)時 inspect 只印 `[[Stack unavailable]]` 而不含訊息、案時紅時綠(`mocha --parallel` 之 worker 可能先後跑兩類檔),改為斷言引數之 `message` 欄位。
- `test/_tmp/ports-claims`(埠認領登錄,測試執行之殘留)已清除。README 版號字樣改為「since 2.1.43」。
- **全套**(`quiet-run --lock --name tcv1b-full -- npm test`(主控之安靜執行器),凍結碼,連跑 2 次):**816 passing／0 failing／0 pending**(tcv1 之 812 + e2e 3 → 7 案之 4)。eslint:變更之 13 檔 0 問題。

## 前次驗證(2026-11-24,tcv1 輪:診斷輸出〔console〕不印資料值)

- **現況實測**(修前;`tmp/tcv1/probe-current.mjs`,假 http 後端回固定封包):前端 `invalid msg.output { func: 'f', secret: …, token: … }` 與 `msg is not an effective object 424242` 把整個回應值寫入 console;`wait 1.0(second) to retry...`、`retry n=1...` 為固定詞彙;傳 `silent`/`quiet`/`verbose`/`debug`/`log`/`logDetail`/`funLog` 任何選項皆無法關閉。伺服端 `console.log(label, err)` 原樣傾印錯誤(訊息原文、堆疊、`node_modules` 與專案路徑)、`invalid queueId[CANARY-QUEUEID]`、`pathFile`、packageId、切片檔名。
- **站點盤點**:前端 `ctx.log` 4 呼叫(2 固定詞彙留、2 印回應值改形狀);伺服端 `WConverhpServer` 12、`managerMergeSlices` 5、worker `checkTotalHash` 4(原 console 5 行)全改經 `diag`;其餘 `src/*.mjs` 0 個 console 呼叫(`unit-ruleSites` R33 逐檔鎖)。
- **修前紅**(HEAD 之 src + 新測試,鏡像根 `tmp/tcv1/pre/`;日誌 `tmp/quiet-run/*tcv1-pre-*`):`api-consoleNoValues` 24 案 4 綠(對照)20 紅;`e2e-consoleNoValues`(真 Chromium)3 案 1 綠 2 紅,瀏覽器 console 實見 `invalid msg.output {func: f, note: CANARY-RESP-NOTE, token: CANARY-RESP-TOKEN}`;`unit-ruleSites` 2 紅(R27、R33);`unit-consoleDiag` 缺 `src/diagOpt.mjs` 載入失敗。
- **修後綠**:新測試 `api-consoleNoValues` 24、`unit-consoleDiag` 10、`e2e-consoleNoValues` 3、`unit-ruleSites` 全綠;連跑 api＋unit 10 次、e2e 5 次全綠。**全套**(`quiet-run --lock --name tcv1-full2 -- npm test`(主控之安靜執行器),凍結碼):**812 passing / 0 failing / 0 pending**(前次 774 + 新增 38:api 24、unit-consoleDiag 10、e2e 3、unit-ruleSites R33 1)。eslint:變更之 11 檔新增 error／warning 0。
- **變異**:37／37 擊殺(前端 8、伺服端 19、合併佇列 6、worker 4;各以「行為測試」與「站點鎖」各跑一次);首輪存活 3 項〔C3 `ctx.log` 之中止守門被迴圈檢查遮住、C8 選項為拋錯 getter、S18 worker 記錄之 `code` 傳遞〕皆為測試缺口(非等價),補 3 案後擊殺;僅站點鎖擊殺者 1 項(`responseU8aStreamWithError` 之不可達退路);每項以 sha256 回驗已還原。腳本與結果見報告證據(`tcv1-evidence/`)。
- **未做**:§9.3 之「全套連跑 5 次」與「發布包解開目錄之另一配置全套」(派工規定全套於凍結碼跑一次);`dist/`、`docs/` 未重建(發布時自動產製)。

## 前次驗證(2026-11-19,cvh492i 輪:wsemi 1.9.69 之判斷函數回布林,不可讀值之探針)

- **升版後基準(改動前,wsemi 1.9.69)**:全套 549 passing / **2 failing**(`api-hostileErrorValues` 之 execute 拒絕案與 upload 合併消費案,皆為拋錯之 `Symbol.toStringTag`:`output can not be serialized` 變為 `{}`)。
- **差分探測 585 格**:舊版(1.9.68)對新版(1.9.69),改動前 src 有 **169 格差異**;依「防線是否因此失效」歸類——須修 5 處(序列化三站點、下載欄位、串流辨識;共 49 格)、設計通道 107 格(選項與呼叫參數為不可讀值,舊版建構子/入口意外拋出,現取預設或入口拒絕〔R11、R26、dspec K3〕)、W-20 9 格、只壞 `has` 陷阱 4 格。修後剩餘差異 **120 格 = 107(設計通道)+ 9(W-20)+ 4(has 陷阱)**,其餘 49 格逐格與舊版相同(事件文字之取因前綴不計)。
- **修前紅**(改動前 src + wsemi 1.9.69 跑新測試):`api-hostileValueProbe` 58 紅(A1 4、A2 2、A3 12、A4 28、A5 12)、`api-hostileErrorValues` 2 紅。**修後綠**:全套(`quiet-run --lock --name cvh492i-full-final2 -- npm test`(主控之安靜執行器),凍結碼)**774 passing / 0 failing / 0 pending**(基準 551 + 新增 223:`unit-probeReadable` 22、`api-hostileValueProbe` 201)。
- **以 wsemi 1.9.68 跑現碼**(新測試):探針相關之 A1–A5 與 `unit-probeReadable` 全綠(探針於舊版下行為不變);W-20 11 案與「建構選項/呼叫參數為不可讀值」67 案紅——即這兩類測試鎖的是 1.9.69 起之語意。
- **變異**:16／16 擊殺(探針不先探、探針不深探、三個站點各自不探針、三個序列化站點各自繞過 `encodeStrict`、`hasPipe` 回 `false`、探針展開二進位、探針呼叫 accessor、探針加讀 `has`、探針不排除有 `toJSON` 者／Error／類別原型上之 `toJSON`、原因可為空字串),每項以 sha256 回驗已還原。
- **獨立複審**(sonnet 子代理,唯讀,只給契約與新舊碼):找到 3 項假陽性(有 `toJSON` 者、`Date`、`Error` 之子圖被探針展開而序列化器不會走到)——已修(探針不展開此三類)並補差分測試;1 項已知限制(accessor/`toJSON` 回傳之拋錯 `Symbol.toStringTag` 物件,L4);陣列索引 accessor 被多讀一次(已知偏差,見 R32 規則 5);站點盤點未找到遺漏。
- `private-guard`:CLEAN。包裝物件舊字面盤點(`Object('`、`new String(`、`new Number(`、`new Boolean(`、`包裝物件`):`src/`、`test/` 改動前皆 0 命中。
- **未驗**:e2e(4 檔 43 案)含於全套且全綠;`dist/` 未重建故未跑 dist 冒煙(產品碼之新模組只依賴 wsemi,瀏覽器端打包由 `toolg/gDistRollup.mjs` 自 `src` 取,發布時產製)。

## 前次驗證(2026-11-13,pm-cvh 輪:測試改經 w-playwright 啟動瀏覽器)

- **全套**(`quiet-run --lock --name pm-cvh-full2 -- npm test`(主控之安靜執行器),凍結碼,log 在 `tmp/quiet-run/`):**551 passing / 0 failing / 0 pending**(前次 545,差額為新增 `unit-pwWiring` 6 案);4 個 e2e 檔 43 案全過(`e2e-execute` 6、`e2e-download` 19、`e2e-upload` 4、`e2e-abort` 14)。
- **修前紅**:`unit-pwWiring` 於修前碼(舊寫法直接用 `playwright`)跑 4／6 紅,以空的 `PLAYWRIGHT_BROWSERS_PATH` 使舊寫法無法啟動任何瀏覽器;修後 6／6 綠。**變異**:8／8 擊殺,皆以雜湊回驗還原(見 R31)。
- **錯誤次數**(Windows 帳號之 `BadPasswordAttempts`):跑全套與接線測試前後皆 0(本套件 e2e 只起 headless shell,設計上不增)。
- `R-PW-ONLY` 盤點:`src`／`test`／`toolg`／根層 0 命中,`package.json` 0 宣告;啟動點全集 1 處。標準圖:本套件無 pixel baseline,0 張。`toolg/` 未改(`src` 不匯入 playwright／w-playwright,`gDistRollup.mjs` 之 external／globals 無須同步)。

## 前次驗證(2026-11-05,ch309 輪:測試埠改作業系統配發)

證據在主控任務資料夾 `20261105000800` 之 `agent-out/ch309-evidence/`。

- **全套**(`quiet-run --lock --name ch309-final-full2 -- npm test`(主控之安靜執行器),凍結碼):**545 passing / 0 failing**(前次 540,差額為 `unit-ports` 由 7 案改為 12 案)。
- **修前紅**(改碼前,自建真實占用者占滿原固定段 8300~8392 跑全套):占 `127.0.0.1` → 218 passing／307 failing,被測碼打到占用者 713 次;占 `0.0.0.0` → 234／306,打到 720 次,另 89 次新連線被測試自己綁 `127.0.0.1` 之伺服器搶走。
- **修後綠**(最末碼,占用者分別綁 `127.0.0.1`、`0.0.0.0`、`::`、`::1` 占滿 8300~8392):四組皆 **545 passing / 0 failing**;占用者 PID 不變、仍回應、被測碼打到 **0 次**;執行期間對各被占埠發新連線 19344／26040／27156／25389 次,全由占用者接、被搶 0。
- **兩套件同跑**(與 w-highcharts-vue 之 8301～8305,以 `OPSRC_TEST_RESOURCE` 指向移除 `portGroups` 8301 之副本模擬主控交件後移除互斥):重疊約 98 秒,兩者皆全綠(本套件 545、對方 156)。
- **變異**(對配發機制、認領登錄、`api-executeError`/`api-optionsRange` 之修正處與產品預設埠共 14 項):**14／14 擊殺**,每項以雜湊回驗已還原。
- **獨立審查**(sonnet 子代理,唯讀):無確定性缺陷;採納其 10 項建議(含跨行程認領登錄、主模組判斷、`NODE_OPTIONS`、`listen` 攔截之還原路徑、字面值掃描盲區、單元測試用獨立模組實例)。
- **不穩定紀錄**:改碼後共約 13 次全套中,有 1 次(認領登錄版之首次全套,恰在我以工具中止自己的背景鏈之後)`api-envelopeShape` 2 案紅(`[#34b]` toJSON 實得 0、`[#33]` 等不到 poll-result);其後 6 次全套全綠、該檔單跑 16 次全綠。與埠無關(該檔 1 個埠由作業系統配發),成因未查明,見 ch309 報告。

## 前次驗證(2026-11-02,chp267 輪:建置腳本改回標準寫法)

- **全套**(`npm test`,`--lock` 取鎖,quiet-run 名 `chp267-full`):**540 passing / 0 failing**(前次 529,差額為新增 `unit-toolgBuild` 11 案)。
- **建置實跑**(`script.txt` 列序:`cleanFolder` → `jsdoc` → `gDistRollupWorkerFuncs` → `gDistRollup`,不含 addVersion/modifyReadme/git/deploy):離開碼皆 0;`src/*.wk.umd.js` 內嵌 worker 本體(base64 段)與改前逐位元組相同,外層少一層 UMD 包裝(每檔 −246 位元組);`dist/w-converhp-client.umd.js` 位元組不變;`dist/w-converhp-server.umd.js` −279 位元組;`docs/` 僅產生時間戳記一行不同。
- **dist 冒煙**(重建後之 `dist/w-converhp-server.umd.js` 起伺服器,src 之 client 做 execute 與 1mb.7z 切片上傳):execute 回 7、上傳 1058915 位元組且 sha256 與原檔相同。
- **變異**(`unit-toolgBuild` 對 toolg 關鍵行 11 項):殺 10;存活 1(伺服端 `runin` 改 `browser`:產物僅 +528 位元組、UMD 依賴清單與匯出皆同,屬行為近似等價,不以位元組比對硬殺)。

## 更早一次驗證(2026-10-29,tm-converhp 輪)

- **全套**(`mocha --parallel "test/*.test.mjs" --timeout 180000`,含 4 個 e2e 檔):**529 passing / 0 failing**,97 秒(第一把獨佔鎖內,quiet-run 名 `tm-converhp-final1`)。
- **負載試驗**(獨占鎖;24 檔代表批次 136 案;8 壓力行程 / lag 400:1000 / lag 1500:3000 各 5 次;改造前取動工前快照):C 類案失敗改造前 1 次(abortDuringAdmit「/main」於 lag 下 1/5)→改造後 0;(d)、B、鉤子失敗前後皆 0。舊測試於三種負載下幾乎不紅(測試與被測伺服器同在一個事件迴圈,計時器與 I/O 同被延遲而互抵),故以延遲啟動對照與變異為主證。
- **延遲啟動對照實驗**(`server.start()` 前插 1500ms):8 個鉤子代表檔新版全綠(等 `ready`)、舊版全紅(固定等待 600～1200ms)。
- **變異**:一般變異 40 項有效(另 1 項對照組單獨執行即紅而無效),新版擊殺 32(第一輪);存活 8 項為變異強度不足(多層冗餘防護、`ready` 提前 resolve 但啟動快),補強重做結果見本輪報告;新測試優於舊測試 2 項(`M-CA-466`、`M-uploadInputTypes-1`)。
- 詳見 `sgud/rule/rulebook.md` R30 之「分辨力」與本輪報告。
