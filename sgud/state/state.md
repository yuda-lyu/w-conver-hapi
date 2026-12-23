# 現況(state)

本檔記**當前已開發功能之最新狀態**(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本);**只記現況、不寫過程**(過程寫入 `sgud/exp/experience.md`)。接續工作先讀本檔。

歷輪驗證紀錄:`sgud/state/state_rounds_20261222.md`(2026-10-29～2026-12-03 各輪,逐字搬出;需要某輪細節時才 Grep)。套件版本以 `package.json` 為準;`dist/`、`docs/` 於發布時自動產製。

## 功能現況

| 功能 | 狀態 | 規則帳本 | 主要測試檔 |
|---|---|---|---|
| 伺服端(`WConverhpServer`):execute / upload(切片、合併佇列、去重、續傳) / download / handler / error 事件,verifyConn,曝露與存取控制選項,建構期失敗以 error 事件通知 | 完成 | R1–R29 | `api-*`(見 `test/`) |
| **伺服端就緒 `wsv.ready`**(Promise,恆 resolve:true 已監聽且建構期事件已派發、false 啟動/路由註冊失敗) | 完成(2026-10-29 新增,對外 API 擴充,未傳參數之既有行為不變) | R30 | `api-serverReady` |
| **上傳暫存片與合併之原子落檔**(`/slc` 各請求寫 `slc-<packageId>_<序號>-<唯一碼>.tmp`,寫完改名為 `<packageId>_<序號>` 後才回成功;合併亦先寫 `.merging` 再改名;占用類錯誤經 `src/retryOnBusy.mjs` 非同步重試 7 次、合計約 3.2 秒,用盡走原失敗通道) | 完成(晚於 2.1.85,帳本 R37):中斷、超限、寫入失敗、改名失敗只刪自己之暫存檔,已傳成功之片不受同片之另一請求影響 | R37、R18、R17 | `api-sliceParallel`(28 案,含 15 格狀態組合表)、`unit-mergeBusy`、`unit-retryOnBusy`、`api-sliceAbort` |
| **驗證通過前不讀本體**(六路由與 `serverHapi` 外掛模式:`admit` → 收本體 → 解析 → 參數檢核;`/main` 與控制類三路由共用 `readBody`,控制類經 `readControl`、`parseControlPacket`) | 完成(晚於 2.1.85,帳本 R38):控制類之本體上限為 `sizeMsg` 與固定值(`/ulctr` 16MB、`/dwgfn` 與 `/dw` 64KB)之小者;不解壓、只收頂層為物件之 JSON,其餘回 `invalid request packet`;未通過驗證者 0 則事件;`verifyConn` 所收 `req.payload` 為未讀取之串流 | R38、R6、R12 | `api-verifyBeforeBody`、`api-controlBody`、`api-abortDuringAdmit`、`api-mainMaxBytes`、`api-payloadParseFail` |
| **`upload` 事件帶 `token`**(`check-total-hash` 去重與 `merge-slices-get` 合併完成兩處,來源同 `download` 事件) | 完成(晚於 2.1.85):以雜湊與大小即可對應既有合併檔,應用端須以 `token` 反查身分決定是否受理;`token` 為不可列舉之欄位,應用端把整個輸入回覆或印出時不含它;去重範圍不變(跨使用者共用) | R38〈破壞性變更紀錄〉 | `api-uploadToken` |
| **`pathUploadTemp` 給了而無效**(非字串、空白、含 NUL) | 完成(晚於 2.1.85,帳本 R26):不改寫預設夾、不建任何夾,建構期發一則 error 事件,上傳兩入口固定回 `upload is unavailable` 並標示不可重試(前端立即失敗);未給者維持 `./uploadTemp` | R26 | `api-optionsFailClosed`、`api-noRetry` |
| 前端(`WConverhpClient`):execute / upload / download,重試(retryMain/Upload/Download),中止(`opt.signal`) | 完成 | R27、R29 | `api-clientAbort`、`api-clientOutcomeShapes`… |
| **nodejs 端下載之原子落檔**(`saveStreamToFile`:同夾暫存名 `w-conver-hapi-<唯一碼>.tmp`,`pipeline` 成功後改名) | 完成(晚於 2.1.85,帳本 R37):中途失敗、中止、改名失敗時舊檔逐位不變且無暫存殘留;目標被占用逾重試上限即 reject,不就地覆寫;`fdDownload` 無效者於入口以固定訊息 reject、不進重試 | R37、R35、R27 | `api-downloadAtomic`(16 案)、`api-downloadAbort` |
| **前端觀察回調 `opt.onTrace`**(重試退避 `retry-wait`/`retry`、合併輪詢 `poll-tick`/`poll-result`/`poll-stop`) | 完成(2026-10-29 新增;未傳時行為與效能不變;單一擁有者 `wsemi/src/getTrace.mjs`) | R30 | `api-clientTrace` |
| 測試以事件/可觀察條件同步(非等待毫秒) | 完成(本輪範圍:鉤子 45 檔 + 輔助 3 + 直接 C 20 案 + (d) 6 案);A 類否定窗與 B 輪詢上限刻意不動 | R30 | 見 R30 站點表 |
| **發布與建置腳本**(`toolg/`,依 dspec〈自有套件之發布與建置腳本〉) | 完成(2026-11-02 改回標準寫法):`addVersion`/`modifyReadme`/`cleanFolder` 一行呼叫 w-package-tools;`gDistRollupWorkerFuncs.mjs`(`rollupWorkerCore` 產 `src/{checkTotalHash,checkSlicesHash,mergeSlices}.wk.umd.js`)→ `gDistRollup.mjs`(`rollupFile` 產 `dist/w-conver-hapi-{server,client}.umd.js`),列序見 `script.txt`(使用者所有)。套件無自創建置規則 | R14 | `unit-toolgBuild`(副本+指定 cwd 執行)、`unit-workerBundles` |
| **測試埠配發**(`test/tools/ports.mjs`、`test/tools/portsAlloc.mjs`) | 完成(2026-11-05 ch309,規格 `dspec/e2e埠與多套件同跑.md` E8):**不再有任何固定的監聽埠**,`alloc` 只登記每檔個數,`portOf` 首次取用時以同步子行程向作業系統要埠(`listen(0)`)並到跨行程認領登錄認領;`reserved.closed` 改為「向作業系統要一個後釋放、從不綁定」;「port 非法取預設 8080」一案改以攔截 `listen` 引數判斷、實際綁埠 0。產品碼未動 | R24 | `unit-ports`(12 案)、`api-optionsRange`、`api-executeError` |
| **測試啟動瀏覽器一律經 w-playwright**(`test/tools/e2e-setup.mjs` 之 `launchBrowser` → `wpw.launchChromium({ headless: true })`) | 完成(2026-11-13 pm-cvh,排程第 442 項遷移輪):啟動點全集 1 處,4 個 e2e 檔(共 43 案,每案一個 fresh browser)皆經它;無頭、不指定通道,即 Playwright 受管之 headless shell(不觸發 Chromium 之 LogonUser);`playwright` 自 `package.json` 移除。受管瀏覽器取得 `await wpw.ensureChromium()`(README〈Testing〉);`autoInstall` 刻意不開。產品碼未動 | R31 | `unit-pwWiring`(6 案,不啟動瀏覽器)、`e2e-abort`、`e2e-download`、`e2e-execute`、`e2e-upload` |
| **不可讀值之探針**(`src/probeReadable.mjs` 探針、`src/encodeStrict.mjs` 序列化唯一入口) | 完成(2026-11-19 cvh492i 輪,帳本 R32;**對外 API 無改動**,可讀之值行為不變,不可讀之值走原失敗通道):序列化三站點(伺服端 `encodeOut`、`managerMergeSlices` 之 `consume`、前端 `sendPkg`)經 `encodeStrict`〔深探〕;下載欄位(`validDownloadField`)、串流辨識(`hasPipe`、具體化階段)經淺探 | R32、R3(站點收斂) | `unit-probeReadable`(22 案)、`api-hostileValueProbe`(行為表,201 案)、`api-hostileErrorValues`(原 2 紅案) |
| **診斷輸出(console)不印資料值**(前後端皆經單一出口 `diag`〔wsemi `getDiag`〕;wsemi `pickDiagOpt` 為 `logDetail`/`funLog` 單一讀取點;worker 不寫 console,診斷以 `r.diag` 回傳) | 完成(2026-11-24 tcv1 輪,帳本 R33):預設只輸出固定詞彙與安全摘要(`{ errType, errCode }`、`{ msgShape }`、`chunkNo/chunkTotal`),不輸出回應物件、錯誤原文、堆疊、請求值、路徑;**新增公開選項 `opt.logDetail`、`opt.funLog`**(前後端建構子;未給則行為即為上述預設,不需使用端改碼;`funLog` 給函數時全部診斷改交它,`() => {}` 即關閉 console);重試提示與啟動訊息字樣不變;error 事件與回前端訊息不變 | R33(取代 R16)、R27(console 出口) | `api-consoleNoValues`(24 案)、`unit-consoleDiag`(10 案)、`e2e-consoleNoValues`(7 案,真 Chromium;2026-11-24 tcv1b 輪依 e2e 技能重寫)、`unit-ruleSites` R33 |
| **上傳暫存夾切片列舉僅第 1 層**(`src/checkTotalHash.mjs` 之 `fsGetFilesInFolder(pathUploadTemp, { levelLimit: 1 })`;伺服器實際執行 `checkTotalHash.wk.umd.js`) | 完成(2026-11-26 m667b2 輪,帳本 R34;**對外 API 與回傳形狀無改動**,行為保持第 1 層):子資料夾內之同前綴檔不計入 `slks`;產物已重建,內嵌 wsemi 1.9.80 之列舉程式 | R34、R14 | `unit-checkTotalHashLevel`(2 案:`.mjs` 與 `.wk.umd.js` 各一)、`unit-workerBundles` |
| **下載落檔之路徑內判定**(`WConverhpClient` 之 `saveStreamToFile`:wsemi `isPathInside`,以 `realpathSync` 正規化後之 `fdDownload` 為基準,基準本身為外;目標為符號連結另拒;靜態匯入並交 `opt.path`,瀏覽器打包不含 Node 模組依賴) | 完成(2026-11-30 cv737/cv737b,帳本 R35;本庫無本地複本、無其他自寫之路徑內判定;相依下限 `wsemi ^1.9.88`) | R35、R19 | `api-pathTraversal`、`unit-pathSafety`、`unit-toolgBuild`(表頭與產物下載)、`unit-ruleSites` R35 |
| **使用端交來之函數型值**(`src/isCallbackFun.mjs`:可讀且非 async generator;`verifyConn`、`getToken`、`cbProgress`、`onTrace` 經之;下載串流之 `destroy` 只讀一次、只呼叫判定過之值) | 完成(2026-12-03 hp844,帳本 R36;對外行為與上一版之差只在合成形狀〔見帳本〈破壞性變更紀錄〉〕) | R36 | `api-callbackOptions`(75 案)、`unit-isCallbackFun`(15 案)、`unit-ruleSites` R36 |
| **差分探測工具**(`test/tools/probeDiff.mjs`) | 完成(2026-11-19):同一組「不可讀形狀 × 注入點」585 格,對「舊版 wsemi + 改動前 src」「新版 + 改動前 src」「新版 + 改動後 src」取結果比對;用法見檔頭與 `sgud/exp/experience.md` E54 | R32(如何找到站點) | 無(工具,非測試) |

## 最近一次驗證(2026-12-23,ch1528 輪:驗證通過前不讀本體、`upload` 事件帶 `token`)

- **全套**(`quiet-run --lock -- npm test`,含 5 個 e2e 檔,凍結碼):**1075 passing／0 failing／0 pending**;其後 `token` 改為不可列舉並補一案,再跑全套(2026-12-23 18:21)**1076 passing／0 failing／0 pending**。eslint:改動之 14 個 `.mjs` 0 問題;`jsdoc -c .jsdoc`(輸出導向 `./tmp`)0 ERROR。
- **修前紅**(改前 `src/` 跑本輪測試檔 7 檔):68 passing／50 failing。
- **變異**(`src/WConverhpServer.mjs` 改動行全數,267 項):首輪 240 被殺、27 存活、0 逾時;補案後 3 項轉被殺,其餘 24 項為等價(`ok: false` 只以 `!x.ok` 判讀、欄位預設值之無差別、空監聽器、`utf8` 為預設編碼)。
- **互通**:現行、`dist` 2.1.85、改前 `src` 三種版本之前後端組合,上傳(含續傳、秒傳)與兩種下載皆成功。
- **已知行為**:未通過驗證而本體較大時,前端可能先收到連線重設而非 `permission denied`(`/ulctr` 自本輪起與 `/main` 相同;前端照常重試)。
- **未驗**:`dist/`、`docs/` 未重建(發布時產製);Linux、macOS 未實跑。

## 已知缺口與待辦

- 待辦(hp844,已隨 2.1.85 以前之版本發布;由主控排程第 848 項統一處理,低):①偽標籤之函數、只壞 `has` 陷阱之函數 Proxy 作 `verifyConn` 時,上一版全部拒絕、現呼叫之並依其回傳放行(授權變多,僅合成形狀;現況依 dspec F1 與帳本 R32);若要維持拒絕,`isCallbackFun` 改為 `chkReadable(v, { fun: true })` 加型別標籤限一般／async／generator 函數即與上一版一致;②sync generator 函數與 `class` 作回呼是否比照 async generator 拒收(現況與上一版相同:接受;sync generator 作 `verifyConn` 時靜默全拒);③下載事件之 `streamRead.pipe` 為 async generator 時現走 `invalid streamRead`(上一版走 JSON 具體化)。
- 待辦(低,只影響測試暫存):全套以 `--parallel` 執行後 `test/_tmp/` 留下 `e2e-<pid>` 夾;推測為 `test/tools/e2e-setup.mjs` 之收尾只在模組首次載入時登記一次,同一工作行程接著跑第二個 e2e 檔時不再收尾(未實測確認)。
- 待辦(hp844):`src/probeReadable.mjs` 另輪評估收斂為 wsemi `chkReadable`(見 `sgud/feedback/feedback.md` 2026-12-03)。
- 已知限制(維持,依使用者「不以連結作工作資料夾」之裁示):伺服端 `pathUploadTemp` 為目錄連結(junction／符號連結)時不可用——切片上傳於 `check-total-hash` 失敗(wsemi 列舉函數拒收連結形式之資料夾,舊版 worker 產物亦同),wsemi 1.9.86 起建構期另發一則暫存夾建立失敗之 error 事件(`fsIsFolder` 不認連結)(2026-11-30 cv737 實測)。
- 使用端須知(tcv1 輪,已發布):①公開選項 `opt.logDetail`、`opt.funLog`(前後端建構子)為公開選項(同 wsemi 家族之 `getDiag` 慣例,預設行為即不印資料值);②伺服端預設不再於 console 印錯誤堆疊與原文(細節仍由 error 事件取得),營運端若要還原須設 `logDetail: true` 或 `funLog`;③使用端若包裝本套件之建構選項,須自行把 `funLog` 透傳才能關閉本套件之 console 輸出(本套件不替使用端決定)。
- 全新機器(含 `.github/workflows/ci-test.yml` 之 `npm install` → `npm test`)沒有受管瀏覽器時,4 個 e2e 檔於 `launchBrowser` 以 `E_BROWSER_MISSING` 失敗;工作流程內無安裝步驟(遷移前後相同,遷移前為 Playwright 之 `Executable doesn't exist`)。要自動取得時,於 `launchBrowser` 給 `autoInstall: true`(會在測試中下載瀏覽器,屬行為變更,待使用者裁示;帳本 R31 規則 4)。
- 待主控(本套件外,不在本輪範圍):測試閘 `tools/test-resource.json` 之 `portGroups["8301"] = ["w-conver-hapi", "w-highcharts-vue"]` 已無依據(本套件測試不再監聽 8300 段,任何固定埠皆無),可移除;本套件亦不需加入 `portGroups["8080"]`(`api-optionsRange` 不再綁 8080)。
- 測試埠配發之限制:`portOf` 取號到伺服器綁定之間有空窗,以跨行程認領登錄(`test/_tmp/ports-claims`)擋掉**本套件測試彼此**取得同號;與他套件之同號由作業系統保證不發出仍被綁定之埠,但釋放後之空窗內被他套件的 `listen(0)` 取走在理論上存在(獨立審查曾實測 8 行程併發配發有跨行程重複,本輪重跑 0/1920 未重現);被撞上時為明確 `EADDRINUSE`,不會靜默連到別人的服務。
- `api-envelopeShape` 曾有 1 次無法重現之 2 案紅(見 `state_rounds_20261222.md` 之「不穩定紀錄」),成因未查明;再現時先查 `test/_tmp/uploadTemp-api-envelopeShape` 有無前一輪被中斷所留之殘留。
- 刻意不動(非本輪範圍,見 R30 站點表「刻意不動」):A 類否定觀察窗;B 輪詢上限(`waitFor`/`pollUntilSettled`/`waitFile`/`api-hostLifecycle` 子行程輪詢);`unit-abortScope` 兩案(B 牆鐘:`delay` 立即拒絕);`WConverhpServer` 之 `evEmitDelay`(依主控裁定 ⑥ 不加 onTrace)、`managerMergeSlices` 之 `setTimeout` 脫勾與 `abortScope.delayAbortable`(測試以檔案狀態/退避事件觀察,不需另加 onTrace)。
- `dist/` 為發佈時自動產製(`package.json` 之 main 指向 `dist/`;e2e 自 `src/` 即時打包,不依賴 `dist/`)。2026-11-02 chp267 輪依 `script.txt` 實跑建置:`src/*.wk.umd.js` 與 `dist/w-converhp-server.umd.js(.map)` 位元組已隨 `rollupWorkerCore` 改變(內嵌 worker 本體逐位元組不變),`dist/w-converhp-client.umd.js` 不變,`docs/` 僅 jsdoc 產生時間戳記一行(13 檔)不同。

## 重跑指引

- 建置(套件根執行,依 `script.txt` 列序):`node toolg/cleanFolder.mjs` → `./node_modules/.bin/jsdoc -c .jsdoc` → `node toolg/gDistRollupWorkerFuncs.mjs` → `node toolg/gDistRollup.mjs`。改了 `src/{checkTotalHash,checkSlicesHash,mergeSlices}.mjs` 必須重建(R14)。建置腳本之測試:`test/unit-toolgBuild.test.mjs`(副本+指定 cwd)。

- 全套:`quiet-run --lock --name <名> -- npm test`(主控之安靜執行器)(`mocha --parallel "test/*.test.mjs" --timeout 180000`)。
- 負載試驗執行器:`test/tools/loadTrial.mjs`、`test/tools/loadPreload.mjs`(複製自 wsemi,不跨套件引用);用法見檔頭;獨占鎖 `quiet-run --lock-exclusive`。
