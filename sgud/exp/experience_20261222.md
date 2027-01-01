# 累積經驗(較早之章節)

本檔由 `experience.md` 於 2026-12-26 抽出(只搬移,標題與內容不變),索引見該檔.內文之「本檔」「上節」等為抽出前之說法.

以下為〈執行經驗〉之〈判讀〉節之 E23～E59.

本檔於 2026-12-30 續拆為 `experience_20261222.md`(本檔)、`experience_20261105.md`(只搬移,標題與內容不變);各條所在之檔見 `experience.md` 之索引,或以條號 Grep 本資料夾.

**E53 修前紅不得啟動真瀏覽器時:讓「舊寫法」自己啟動失敗,而不是不跑;盤點正則之正例不得以字面寫在掃描範圍內的檔案**(2026-11-13,測試改經 w-playwright 啟動)

①要證明「接線測試修前會紅」,但派工禁止以舊寫法(直接 `playwright`)啟動任何真瀏覽器時:把 `PLAYWRIGHT_BROWSERS_PATH` 指向一個**空資料夾**再跑修前版。舊寫法呼叫 `launch` 即得 `Executable doesn't exist`(沒有任何瀏覽器行程被起),接線測試依「替身未被呼叫」紅,盤點測試依「找到直接匯入」紅;共 4／6 紅,另 2 案(盤點正則之正例反例、版本相符)本即應綠,報告分開列。依賴須先裝好(w-playwright 與舊 `playwright` 並存一輪),改完碼再移除舊依賴。②盤點測試之正例(證明正則抓得到 `from 'playwright'` 這類寫法)若字面寫在測試檔內,而掃描範圍含該檔自身,則掃描器會命中自己(同 E48):正例以字串相接組成(`'import x from ' + q('playwright')`,引號與名稱在原始碼中不相鄰),且斷言掃描範圍**含本檔自身**,不為此豁免本檔。③變異腳本(`tmp/` 內以 Write 寫成)對 repo 檔案「改一處 → `quiet-run --lock` 跑單檔 → 還原」,還原必在 `finally` 並以雜湊回驗、新建檔案確認已刪;8 項各自一次執行,總共約 1.5 分鐘。④`rg` 在此環境的 Git Bash 以 `which` 查不到但可直接呼叫(成因未查),盤點指令照 w-playwright 帳本原文執行即可,並以 w-playwright 的 `src/_pw.mjs` 做防空集合。

**E54 上游函式由「拋錯」改為「回值」(wsemi 1.9.69 之判斷函數)後,找出「借其拋錯而成立之防線」:用差分探測,不要讀碼猜,也不要只看全套綠不綠**(2026-11-19)

①*全套只紅 2 案,實際失效站點共 5 處*:升 1.9.69 後全套 549 passing / 2 failing,2 案皆為「序列化嚴格模式不再因拋錯之 `Symbol.toStringTag` 回 error」;但同一成因在另外 3 處(下載欄位之選用 filename 被當成未給、`hasPipe` 之三態、具體化階段之 JSON 路徑)無測試覆蓋之格同樣失效且全綠。*測試只覆蓋當初被投訴之形狀(E1),綠燈不證明無站點*。
②*作法(差分探測,工具 `test/tools/probeDiff.mjs`)*:同一組「不可讀形狀 × 注入點」矩陣(本輪 585 格)分別對 ⓐ 改動前 src + 舊版 wsemi、ⓑ 改動前 src + 新版 wsemi、ⓒ 改動後 src + 新版 wsemi 取結果(狀態碼、Return-Type、錯誤封包、事件數與文字、前端之拒絕值與事件),ⓐ 與 ⓑ 不同之格即候選站點(本輪 169 格),再依「防線是否因此失效」歸類:修(5 處)、設計通道(建構選項由拋錯變為取預設,不修)、W-20(包裝物件,不修)。ⓒ 對 ⓐ 之剩餘差異即為「已知差異」清單(只壞 `has` 陷阱之 Proxy、W-20、選項)。舊版相依裝於 `./tmp/<名>/old`(`npm --prefix`),src 複本放其子層使 `node_modules` 解析到舊版;該 `package.json` **不得帶 `"type": "module"`**,否則 `*.wk.umd.js` 被當 ESM 而 `import ... from './mergeSlices.wk.umd.js'` 報無 default 匯出。
③*探針之定義須與舊版逐格對照,不能憑直覺放寬或收緊*:第一版探針含 `Symbol.toStringTag in x`(has 陷阱),差分立即顯示「只壞 has 陷阱之 Proxy」於序列化站點由舊版之成功變成失敗(舊版之序列化器內之判斷函數只讀 `Object.prototype.toString`,不讀 `in`);改為只讀型別標籤(同控制端建議之 `Object.prototype.toString.call`)後該差異消失,並以 `unit-probeReadable` 之「has 陷阱為可讀」鎖住定義。**探針之目的是「恢復舊版之失敗通道」,不是「更嚴」**。
④*探針之三條不可踩之線*:ⓐ 不呼叫 `toJSON`、accessor(`[#34b]` 之 `toJSON` 只執行一次;深探以屬性描述子讀資料屬性,不以 `x[k]` 讀);ⓑ 不展開二進位(對 2 千萬位元組之 `Uint8Array` 呼叫 `Reflect.ownKeys` 會配置 2 千萬個字串,淺探與深探皆須在標籤判定後即跳過);ⓒ 深探以堆疊走訪,10 萬層巢狀不溢位。三者各有 `unit-probeReadable` 之案,變異(改成 `x[k]`、取消二進位跳過、取消深探)皆被擊殺。
⑤*寫新測試前先分辨「既有語意」與「本規則範圍」*:頂層 `pm.resolve(<已撤銷之 Proxy>)` 並不經序列化,Promise 之 resolve 程序讀 `then` 即以該 `TypeError` 拒絕(與 wsemi 版本無關,差分探測舊新逐格相同);函數型別之拒絕值(含已撤銷之函數 Proxy)經 `canonProtocolValue` 正規化為 `null`。第一版測試把它們寫成「應為 `output can not be serialized`」而紅 7 案——應以差分結果核對期望而非憑條文猜,並於測試內明列為既有語意。
⑥*變異腳本*(`tmp` 內以 Write 寫成,改一處 → `quiet-run --lock` 跑相關 4 檔 → 還原 + sha256 回驗,16 項)宜一次寫好並對「編輯目標須恰命中一次」做硬檢查;繞過類變異(讓呼叫端改回舊寫法)須連 import 一併改,否則是「未定義」而非「繞過」。**目標檔為 CRLF 時,編輯字串之 `\n` 須換成 `\r\n`**(本套件 `src/` 多為 CRLF;首輪 4 項因此「命中 0 次」而被硬檢查擋下,未執行——硬檢查正是為此)。
⑦*獨立複審(唯讀子代理,只給契約與新舊碼)找到我自己沒想到之假陽性*:探針走訪「所有資料屬性」,而序列化器對有 `toJSON` 者(含 `Date`、類別原型上之 `toJSON`)、`Error`(wsemi 轉字串)根本不走其子圖——這些物件若帶不可讀之屬性,探針把「序列化器本可成功者」判為失敗(200 萬節點之被遮蔽子圖並耗 0.86 秒、+121MB)。修法:有 `toJSON`(以描述子沿原型鏈查、不讀值)、`Error`、`DOMException` 者不展開子圖,並補「可讀之值經 `encodeStrict` 與經 `obj2u8arr` 嚴格模式逐位元組相同」之差分斷言(13 種)。**教訓:探針之「走訪範圍」須等於被保護者之走訪範圍,多走即假陽性,少走即假陰性(L4);單元測試只驗「不可讀者被抓到」不夠,須另驗「可讀者行為不變」。**

**E55 診斷輸出(console)改經共用出口、預設不印資料值:站點盤點不能只數 `console.`,worker 與「共用實作之輸出」各有死角**(2026-11-24,帳本 R33)
①*先實測再改*:以假 http 後端回固定封包(`obj2u8arr({ success: … })`)即可在 Node 逼出前端之 `invalid msg.output`(整個回應物件入 console);連「傳 `silent`/`quiet`/`funLog` 等任何選項是否能關閉」也一併實測(修前全不能)。前端 console 站點全集只有 `ctx.log` 一個出口(R27 之成果:出口唯一則改一處即全改),伺服端才有 16 處散點。
②*worker 之 console 不經主執行緒之 `console` 替換,也拿不到使用端之 `funLog`*:`checkTotalHash` 於 worker 執行緒內印路徑與錯誤;測試之攔截須同時看 `process.stdout.write`(worker 輸出經它回主執行緒),修法為 worker 不印、以記錄隨結果回傳(`r.diag`)、由 `internal` 取出經實例出口輸出並自結果移除。**結構化複製不帶 `Error` 之自有屬性(如 `code`)**,故記錄之 `err` 為 `{ message, code }` 純物件,主執行緒重建 `Error` 後交 `diag.brief`——此傳遞鏈之 `code` 以「指向不存在目標之 junction」於暫存夾製造**真實**之 `ENOENT`(`fs.symlinkSync(不存在之路徑, 連結, 'junction')`,Windows 免提權,取得後以 `fs.rmdirSync(連結)` 只拆連結)端到端驗證;無法建立者 `this.skip()`。
③*共用實作之輸出另有一條路徑*:wsemi 之 `evEmit` 通報(監聽器拋錯)自己讀 `opt.logDetail/funLog`,各套件須把同一組設定併入傳給它之 opt(`src/diagOpt.mjs` 之 `pickDiagOpt` 單一讀取點),否則使用端給了 `funLog`,本套件自身輸出關了,wsemi 之通報仍寫 console(變異 C5、S15 證明有測試擋)。
④*「console 數為 0」之站點鎖不夠*:可改走 `diag` 卻把原始值放第二引數(safe)——故 `unit-ruleSites` R33 對**每個診斷呼叫逐行**以正規式鎖引數形狀(第一引數字面標籤、第二引數只可為 `diag.brief(變數)`/`getDiagShape(變數)`/`undefined`、原始值只可在第三引數之惰性細節),站點數亦鎖。行為面以「預設輸出 deepEqual 為 `[label, { errType, errCode }]`」逐站點鎖。
⑤*變異首輪存活 3 項皆為測試缺口,非等價*:ⓐ `ctx.log` 之中止守門被迴圈內之 `isAborted()` 遮住(R27 之「最佳化之等待點」與「出口」互為備援),須在「兩者之間」製造中止——`onTrace` 於 `retry` 事件內呼叫 `abort()`,其後緊接 `ctx.log('retry n=…')`,才單獨暴露出口之守門;ⓑ 選項為拋錯之 getter(只壞 `logDetail`/`funLog` 兩鍵,其餘鍵正常,否則建構子早於他處即拋);ⓒ worker 記錄之 `code` 傳遞(見②)。另「不可達之退路」(`responseU8aStreamWithError` 之非字串訊息)只能由站點鎖擊殺,據實列為「僅靜態」,不為擊殺而造假入口。
⑥*以 `fs` 方法替身驗被測檔時,判「呼叫者」須看堆疊第 3 列(直接呼叫者),不能看「堆疊內任一列含檔名」*:wsemi 之內部呼叫之上游即被測檔,後者會使替身誤套到 wsemi 之內部呼叫(實測第一版使整檔判定誤走另一路徑而記錄數不符)。
⑦*修前紅之鏡像*:`git archive HEAD` 解到 `tmp/<案>/pre/`、複製新測試與現行 sgud/CLAUDE.md、`node_modules` 以 junction 指回本庫(**結案前以 `fs.rmdirSync` 拆除並回驗目標完好**);新增模組(`diagOpt.mjs`)缺失者以 `ERR_MODULE_NOT_FOUND` 為修前紅(各檔單獨跑,否則一個載入失敗使整批不執行)。
⑧*新增 e2e 檔之當下須重掃全域設定之觸發條件,不只看派工所列之技能*(同日補):本次新增 `e2e-consoleNoValues` 時未調用 `role-coder-for-test-e2e`——全域 §11 明載「凡接觸 e2e 測試檔」即加調用,我把派工所列兩技能當完整清單;即使派工漏列,失誤仍在我。補比對後改了三處:自寫之 http 伺服器(兼供靜態檔)與 `api-consoleNoValues` 內之假後端屬第二份近似實作 → 改經共用層 `startServer` 與 `test/tools/fakeApi.mjs`;console 斷言改依各引數之 `jsonValue()`(`collectConsole`),不依 `msg.text()` 之物件展開;補變體案(非有效物件、`logDetail`、監聽器拋錯)。順帶發現共用層 `startServer` 以固定 `delay(1200)` 等就緒(R30 之反例),改 `await wsv.ready`。
⑨*測試以 `util.inspect` 之文字判定「物件副本內有某訊息」不可靠*:同一行程先載入 Playwright(`Error.prepareStackTrace` 被改)後,wsemi 遮罩之 Error 副本被 inspect 成 `[[Stack unavailable]]`,訊息不見;`mocha --parallel` 之 worker 可能先後跑 e2e 與 api 檔,案因而時紅時綠。斷言一律取欄位(`message`),不取文字化。單獨跑該檔全綠、與 e2e 同行程才紅,即此型。

**E56 升 wsemi 而上游函式之預設改變(未給即窮舉):worker 產物內嵌舊版 wsemi,測試要同時測 `.mjs` 與產物**(2026-11-26,帳本 R34)
①*升 wsemi 後之修前紅只有一半*:升至 1.9.80、尚未改 src 時,`unit-checkTotalHashLevel` 之 `.mjs` 案紅(窮舉多計 `slks` 之 5、9),**產物案綠**——`checkTotalHash.wk.umd.js` 之 base64 內嵌段含打包當時之 wsemi 列舉程式(舊預設 1 層)。這不是產物沒問題:下次重建(發布流程必跑 `gDistRollupWorkerFuncs`)才會吃到新預設,屆時才現形。故凡「上游預設改變」類之遷移,測試對 `.mjs` 與 `.wk.umd.js` 各一案,且變異須在鏡像根**改碼後重建產物**再跑。
②*先用「未改碼之重建」驗建置可重現*:升 wsemi 前先跑一次 `node toolg/gDistRollupWorkerFuncs.mjs`,`git status` 無任何變動(三個產物位元組相同),之後之產物差異才能全歸因於本次改動。升 wsemi 並改碼後再跑,只有 `checkTotalHash.wk.umd.js` 變動,另兩個產物(`checkSlicesHash`、`mergeSlices`,未使用列舉函數)位元組不變。
③*只跑 `gDistRollupWorkerFuncs.mjs`,不跑 `gDistRollup.mjs`*:前者只寫 `src/*.wk.umd.js`;後者產 `dist/*`,依任務不得改 `dist/`、`docs/`(發布時自動產製)。驗收看 `git status` 只多 `src/checkTotalHash.wk.umd.js`、`dist/` 無變動。
④*產物之驗證指令*:解開 base64 內嵌段後找字樣,`levelLimit:1`(呼叫端之寫法,壓縮後無空白)與 `invalid opt: must be an object`(內嵌者為 1.9.80 之列舉程式)皆須在(指令見 R34)。
⑤*變異驗證(鏡像根)*:`tmp/<案名>/mirror` 複製 `src/`、`toolg/`、`package.json`、`babel.config.js`、新測試;每項變異先改鏡像之 `src/checkTotalHash.mjs`,於鏡像根(`quiet-run --cwd`)重建產物,再跑測試;裸名匯入向上解析至 repo 根 `node_modules`,不建目錄連結。對照(原碼)綠 2/2;改回舊式數字、省略、`{ levelLimit: 2 }`、`{ levelLimit: null }`、`{}`、`{ levelLimit: 0 }` 共 6 項皆 2/2 轉紅(數字者因 `invalid opt` 拋錯,其餘因 `slks` 多出子層之切片)。

**E57 以上游之 nodejs 函數取代本地複本前,先看瀏覽器打包產物之表頭;只作第二道防線之判定,測試須繞過第一道**(2026-11-30,帳本 R35)
①本地複本把相依(此例 `path`)當參數收,可能正是為了讓檔案進得了瀏覽器打包。上游版頂層匯入該相依時(wsemi 1.9.87 之 `isPathInside`),靜態匯入會使 client 之 UMD 表頭多出 `require("path")`／`define(["path"])`;換之前以 `rollupFile`(同 `toolg/gDistRollup.mjs` 之 client 選項)於 `./tmp/` 打包比對表頭。wsemi 1.9.88 起改為呼叫時取得,本庫靜態匯入並**交 `opt.path`**(省略時舊版 Node 取不到而一律回 `false`,在新版 Node 上測試照綠——要以暫時拿掉 `process.getBuiltinModule` 之案才看得到);相依下限由 R35 站點鎖守。守門測試為 `unit-toolgBuild`(表頭無 `require`;產物於 nodejs 實際下載落檔)。
②落點判定之前有檔名淨化,公開 API 走不到判定之拒絕分支:測試鏡像一份 `src/` 到 `test/_tmp/`、只把淨化檔換成原樣回傳,經真實下載流程驗每一格(`api-pathTraversal`)。
③新舊判定函數對拍須分「任意字串」與「呼叫端實際形狀」兩組:舊版先 `path.resolve` 再 `path.relative` 解析第二次,而 Windows 之 `\\?\` 起首且含 `..` 之字串解析非冪等,任意字串組會有差異;呼叫端形狀(實際路徑 + `resolve` 之結果)組為 0。

**E58 上游判型函數改版時,影響範圍以新舊版差分實測為準,不以其發布說明所列類別為準**(2026-12-03,帳本 R36)
①wsemi 1.9.96 之 `isfun` 改 `typeof`,說明列出者為「已撤銷之函數 Proxy」與「async generator」;以同一支腳本對新舊版(舊版以 `npm pack` 解到 `./tmp`)跑函數形狀矩陣,另得讀 `Symbol.toStringTag` 即拋之函數、`get`／`has` 陷阱拋錯之函數 Proxy、偽標籤之函數亦由 `false` 變 `true`——其中讀標籤即拋之 `verifyConn` 在未修碼下由「全部拒絕」變「放行」,而當時全套只有 4 案紅、沒有一案涵蓋它。
②「相對上一版發布之行為差異」以鏡像根取得:`git archive HEAD src` + 目前之 `test/` + `node_modules/wsemi` 放舊版(其餘相依向上解析,先印出實際解析到之版本),跑新測試;紅者即差異全集,逐一確認是否刻意。
③回呼需要「呼叫後取得結果」,`typeof` 不足以判:async generator 呼叫只回物件、本體不執行,「有沒有被呼叫」要以 `Proxy` 之 `apply` 陷阱計數才看得到(未包 `Proxy` 者無從觀察)。
④讀碼時看到「某函數對某值回 X」之註解先實測:client 原註稱 `isblob` 對 `File` 回 `false`,1.9.95 時即已為 `true`。

**E59 把直接寫入改為「暫存名再改名」時,等待、錯誤碼、狀態機三處都要重看**(2026-12-22,帳本 R37)
①改用檢查結果之檔案函數前,先量它失敗時之等待:wsemi `fsRenameFileSafe`、`fsDeleteFileSafe` 之內建重試為同步等待,目標被占用時預設 3 次約 311～341 毫秒、1 次約 61～65 毫秒,都擋住伺服器全部請求;給 `retries: 0`、等待移到計時器後,主執行緒只剩單次嘗試(不到 1 毫秒)。
②Windows 上目標為資料夾時改名同樣回 `EPERM`,與占用分不開;每次重試前先判目標種類,否則永遠不會成功之情形也等到用盡。
③同步改非同步後,原本「看不到的中間狀態」變成看得到:合併改名等待期間,查詢若先看 `.error` 再看「合併中」,會回上一代之失敗。等待點之前先登記進行中,查詢先判進行中(帳本 R18)。
④`.error` 一寫出,前端就可能重新推送;失敗收尾須先刪 `.merging` 再寫 `.error`,順序反過來,新一代合併會與舊檔之刪除相撞。
⑤注入占用之替身:伺服器端 `import fs from 'fs'` 者置換 `fs.promises.rename` 即可;前端以動態 `import('fs')` 取 namespace 者,置換後須 `syncBuiltinESMExports()` 才反映到 namespace。案內一併斷言替身被呼叫之次數,替身沒接上時才看得出。
⑥Windows 上以一般 `openSync` 持檔,可重現改名取代之失敗(本輪實測 `EPERM`),重現不出刪除之失敗(Node 開檔帶刪除共用旗標);後者用替身。
⑦掃描原始碼之守門測試以裸字面(如錯誤碼)比對時,會配到行尾註解;改比對帶引號之字面。
