# 累積經驗:〈驗收〉〈派工〉(至 2026-11-02)

本檔由 `experience_20261102.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `experience.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### 驗收

**E10 改了 src 必重建,且 `src/` 內有三個檔本身就是建置產物**

重建指令為 **`node toolg/gDistRollup.mjs`**(發布流程見 `script.txt`,**該檔為使用者所有,不得修改**;`package.json` 之 scripts 內沒有這條)。它做兩件事、順序不可對調:先由 `src/{checkTotalHash,checkSlicesHash,mergeSlices}.mjs` 產出**同目錄**的 `.wk.umd.js`,再打包 `dist/*.umd.js`。

**最沒有訊號的一種失敗**:那三個 `.mjs` 被**零個**模組 import —— 全專案的 import 都指向 `.wk.umd.js`(`WConverhpServer.mjs:41,43`、`managerMergeSlices.mjs:20`),對應的 `.mjs` import 全是註解,`test/` 也沒有任何檔案 import 它們。所以改了 `.mjs` 而不重建:

| 訊號 | 顯示 |
|---|---|
| 行為 | 零變更 |
| 288 個測試 | 全綠 |
| eslint | 全過 |
| `git diff` | 看得到你的改動 |

四項全部顯示「已修正」,實際跑的是舊碼。**驗收方式**:重建後看 `git status` 有沒有連帶出現 `.wk.umd.js` 與 `dist/*` 的變動;沒有就是重建沒生效。

`dist/` 另以 `tmp/probe_r7_dist_hostile.mjs` 對打包產物實際打一次(惡意值注入 verifyConn 與監聽器),看行為而非看建置離開碼。

(2026-11-02 依 dspec〈自有套件之發布與建置腳本〉撤,改回標準寫法:上述「兩件事」現拆為 `toolg/gDistRollupWorkerFuncs.mjs`〔先產 `src/*.wk.umd.js`,`rollupWorkerCore`〕與 `toolg/gDistRollup.mjs`〔產 `dist/*.umd.js`〕,`script.txt` 依序列出,順序仍不可對調,驗收方式不變。)

**E10b 「什麼都沒發生」偵測不到,別想用 try/catch 抓**

套件所有偵測手段都是「發生了某件事 → 攔截它」:`try/catch` 攔拋出、`.catch()` 攔 rejection、`funSettle` 攔監聽器拋錯、串流 `'error'` 攔串流出錯。而以下四種是**非事件**,一則錯誤都不會有:

| 形狀 | 為何攔不到 |
|---|---|
| `verifyConn` 回永不 settle 之 promise | `await m` 不回來,而 `catch` 只攔拋出 |
| 監聽器 `pm.resolve(pending promise)` | Promises/A+ 之採納狀態;應用端確實呼叫了 resolve、監聽器確實存在,每道檢查皆通過 |
| 應用端串流永不 `end` | `pipeline` 之 callback 只在出錯或完成時觸發 |
| 完全無監聽器 | 沒有任何程式碼被執行 |

要偵測非事件只有兩條路:**計時**(需要一個套件無從決定的常數,且與「刻意關閉 server/socket 逾時」牴觸)、或**改為偵測另一件真的會發生的事**(如呼叫端斷線之 socket 事件 —— `/slc` 的 `onAbort` 已在做,三條 RPC 路由沒有)。「無監聽器」是唯一例外:`listenerCount` 可同步查出,不必等。

**測試側之徵狀**:這類缺陷讓測試**逾時**而不是**失敗**,而 `Timeout of 60000ms exceeded` 長得像測試寫壞了,不像產品缺陷 —— 看到逾時先問「是不是產品根本沒回應」。

**E11 wsemi 升版後先跑全測 —— 破壞形式可能是整個測試行程中斷**

wsemi 1.8.91 移除 `evem` 之 `type:'safe'` 時,徵狀是 `Runner._uncaught` → 整個 mocha 行程掛掉,**不是某個測試變紅**。只看「幾個 failing」會誤判為沒事。跑完要確認「有沒有正常印出 passing/failing 統計」。

**E12 新測試要先驗分辨力**

新增的測試須在**修正前**為紅、修正後為綠,並把「修正前 N failing / M passing」寫進回報。沒驗過分辨力的測試可能什麼都沒測到。

- **修正已套上才寫的測試**,以 `git stash push -- <該檔>` 暫時還原被修的那一個檔、單跑該測試看它紅,再 `git stash pop` 並回驗改動還在(第十輪 getToken 之測試即如此驗)。
- **命中率不是分辨力**。第十輪 R14 之字面值比對在三個 worker 上「7/7 命中」,當時據以寫「可行性已驗」;外部複審以「改了 `.mjs` 而不重建」之 8 種變異實測,**只抓到 2 種**(刪敘述、只改邏輯者皆漏)。命中率只證明「現況一致時它是綠的」,分辨力要用「故意弄壞」來量。

**E39 「中止後 0 次」要量 `abort()` 返回後(含其同步期間),不是 settle 之後;第三方會在取消時補送** —— 2026-10-13 審計

我量「settle 之後進度回呼 0」就判「中止後不呼叫 cbProgress」;實際上 axios 之進度為節流(`helpers/throttle.js`,3Hz),取消時會 flush:瀏覽器在 `abort()` 的同步呼叫之內(`adapters/xhr.js` 之 `onCanceled` → `done()` → `flushDownload`),Node 在其後數 ms(`adapters/http.js` 之 `flushOnFinish` 經 nextTick)。這是 E3b 之第四次:拿「settle 之後」這個好量的時點代替「abort 之後」這個要量的時點。另一個窗口是「回應已通過 axios、續行尚未執行」—— 以 axios response interceptor 呼叫 `abort()` 可決定性地打中(複審之作法,`tmp/<案名>/r1_races.mjs`)。

**E40 e2e 自 src 打包(rollup),Node 之 resolve hook 管不到;驗瀏覽器端要用 tmp 副本** —— 2026-10-13 審計

`test/tools/e2e-setup.mjs` 於測試時以 rollup 自 `src/WConverhpClient.mjs` 打包,`NODE_OPTIONS=--import` 之 resolve hook 只影響 Node 之 import(E37 之作法對 api/unit 有效、對 e2e 無效)。要在不動受追蹤檔案之前提下驗瀏覽器端,於 `tmp/` 建副本(src、e2e 測試檔、test/tools、package.json、babel.config.js),`node_modules` 以 junction 指回;以 spawnSync 指定 cwd 跑 mocha;**另放一個只存在於副本之檢查檔斷言打包產物含模擬版獨有字面**(否則「全綠」可能是打包了原版);清理時先 `unlinkSync` junction 再刪副本(E22)。範例:`tmp/<案名>/e2ecopy_run.mjs`。

**E42 「拒絕當下」與「等一下之後」是兩個時點:「不留 X」之契約要在呼叫端收到結果的那一刻量** —— 2026-10-13

nodejs 下載中止之測試等 500ms 才查資料夾,據以判「不留不完整檔」;以真實呼叫端之寫法(catch 內立刻看資料夾)驗收時才發現**拒絕當下 10/10 仍在**(pipeline 之錯誤分支於串流銷毀、寫入 fd 關閉之後才刪,`setImmediate` 後才消失)。這是 E3b、E39 之第五次:拿「等一下之後」這個好量的時點,代替「呼叫端收到結果」這個要量的時點。順著它又找出兩個窗口:「取消後立刻重下載同一檔」時,晚到之刪除可刪到新檔、晚到之建檔(標頭已到時中止,續行仍走進落檔)可截斷新檔。對策:①這類斷言放在 `await` 該呼叫之後的**第一行**(其續行之微任務內),之後才等;②清理改在 `abort()` 之同步期間完成,已中止者不建檔;③驗收要照**使用者的寫法**跑(取消 → 立刻看 / 立刻重試),不是照測試的寫法(取消 → 等 → 看)。

**E43 子行程以 `node --input-type=module -e` 執行時,worker thread 繼承 execArgv,產物之 CJS worker 以「require is not defined」失敗;而我把「失敗」也算成「已執行」** —— 2026-10-13

`process.execArgv` 含 `--input-type=module -e <碼>`,`worker_threads` 預設繼承 → 產物內之 worker 碼(CommonJS)整個跑不起來。我第一版 `unit-hostSideEffects` 寫 `['resolved', 'rejected'].includes(ran)` —— 失敗也過,「執行 worker 一次」實際上沒有執行,測試照綠(假成功,完成判準③所指之形狀)。同一原因使 `api-hostLifecycle` 之子行程卡 40 秒被殺(check-total-hash 之 worker 失敗 → client 重試退避)。對策:子行程碼寫成檔案(`test/_tmp/<案名>/child.mjs`)再執行;「有執行」以該操作之**實際回傳值**斷言(與 `.mjs` 同一 fixture 之結果),不以「有結局」斷言。

**E44 同步計算之等待點,計時器中止會落在它之後;要決定性地中止在「等待中」,於呼叫返回後同步中止** —— 2026-10-13

upload 之整檔雜湊(xxhash 之 `hasher.update` 為同步計算),30ms 之計時器要等雜湊算完才觸發 → 中止落在 check-total-hash 已送出之後(伺服端收到 1 個請求)。`upload()` 返回時其雜湊必停在第一個 await,於此同步 `abort()` 即決定性。瀏覽器端同理:「回應已到、續行未執行」以頁內掛鉤 `Blob.prototype.arrayBuffer`(client 轉換回應本體之呼叫)、「已取得 token、交出下載管理器前」以掛鉤 `encodeURIComponent` 取得;blob 下載之續行只有微任務而無可掛鉤之呼叫 —— 該格誠實標「入口競速同一程式」,不硬湊時序。

**E45 `process.getActiveResourcesInfo()` 會列出「回呼正在執行之計時器」與 Node 內部之 unref 計時器;判「無殘留計時器」改看行程是否自然結束** —— 2026-10-13

伺服器 stop 後 300ms 取快照得 `['Timeout']`;以 async_hooks 追到兩個:快照本身之 setTimeout(回呼執行中仍在列)、`node:internal/http` 之 `utcDate` 快取(`setUnrefTimeout`,不阻止結束)。行程於 stop 後 301ms 自然結束。資源快照排除 Timeout 並寫明理由;計時器之洩漏改以「不呼叫 process.exit 時,stop 或中止後多久自然結束」判(洩漏之 setInterval 使其不結束,未清之退避使其延到期滿)。

**E46 殘留檔之歸因要看內容,不看檔名;「殘留有沒有改變測試路徑」要實測對照** —— 2026-10-13

repo 根 `uploadTemp/` 之 120 個 `.ro` 檔名皆為同一雜湊(= `test/1mb.7z`),看檔名會整批歸給測試;以 `u8arr2obj` 解內容取 `ro.filename` 後分出 117 個 `./1mb.7z`(全 repo 只有 `api-uploadLargeFile` 以此名上傳,`git grep` 為證)與 3 個 `1mb.7z`(`web.html` 以 `file.name` 上傳,經 `srv.mjs` 手動操作),只刪前者。「舊殘留是否使測試改走另一條路徑」以「殘留副本 vs 空資料夾」各跑一次、比對請求序列與應用端之 `from` 來答(本次相同:殘留只有 `.ro`,合併檔與 `.done` 每次被應用端刪掉),不以讀碼推論。

**E47 主控預估之站點數係依改動前之結構估算;結構收斂後要重算,並把差異寫在測試註解、帳本、報告三處** —— 2026-10-13

裁示寫「R5 client 總量 10 → 11」(新增 `invalid opt.signal`)。同一輪我把兩處手寫之 cbProgress 保護收斂為 `ctx.wrapProgress` 一處(−1),實際為 10;R10 之 30 → 29 同因。照抄預估值會使鎖紅,或逼人為了數字留一個多餘站點。照實改並寫明「+1 −1」,讓下一個讀的人知道數字為何與裁示不同。

**E48 「哪些測試取預設值」要以呼叫站點為單位盤點,參數為識別字者要解析;寫進帳本之盤點指令不得依賴 `./tmp/`;掃描器之字串字面值會命中自己** —— 2026-10-13

①以檔為單位 grep「檔內有沒有 `pathUploadTemp`」會漏掉「同檔一站點有、另一站點沒有」者(如 `api-startupErrors` 有 3 個建構站點),故以括號配對取出**每一次呼叫**之參數判斷;而參數為 `opt` 等識別字時(`new WConverhpServer(opt)`)參數文字裡看不到選項,文字盤點會報 8 個假陽性 —— 機械鎖(帳本 R28)須解析同檔內該識別字所指之 `let opt = {...}`。②機械鎖第一版把**自己**列為違規:判斷式 `m[0] === 'new WConverhpServer('` 是含掃描樣式之字串字面值,而 `readCode` 只剝註解不剝字串;改為不含樣式之寫法(`m[0].startsWith('new ')`)。掃描器自身之樣式、範例訊息皆可能命中自己,寫完先對全樹跑一次看「被點名者是不是真站點」。③帳本之盤點指令原寫 `node tmp/<案名>/inv_sites.mjs` —— `./tmp/` 是代理暫存區,隨時會被清,帳本之指令要指向權威之測試(`--grep R28`)與 `git grep`,不指向暫存腳本。

**E20 由自己的規則翻譯出來的測試,會把規則的盲點一起凍結成規格**

帳本 R6 寫「應用端形狀錯誤一律 HTTP 200」,於是約 11 條斷言鎖著 `/dwgf` 之錯誤為 200 —— 而 `/dwgf` 的唯一消費者是瀏覽器下載管理器,只看狀態碼,錯誤封包因此被存成使用者的檔案。九輪沒人發現,因為**測試照規則全綠**。

動作:立規則時把它的**前提**寫下來(R6 之前提是「回應由 JS 解析」);逐一檢查每個成員是否符合前提,不符者列為例外並寫理由,不是讓規則自動套到它身上。

### 派工

**E13 派工複審前先做能力探測**

用**與正式派工相同的權限選項**跑一次最小任務(讀某檔第 N 行原文輸出 + 在指定目錄建一個檔),並**驗產物真的落地**。權限不足的徵狀是 exit 0 + 看似正常的回覆 + 什麼都沒做,`validate: 'nonempty'` 會放行。

**E14 派工複審要求的是「找我漏的格」,不是「確認我對」**

prompt 依序要求:①挑戰矩陣完整性(缺軸、缺格、格內現況不屬實,附 `file:line`)②審對標與對稱 ③最後才審方案。表沒建好就不派工 —— 沒有表就派審方案,等於把漏格帶進實作。

**E15 承諾與擁有權**(自 R11 之教訓提取,可轉移部分)

- **不要對外承諾一件由相依套件實作的事**。本套件 JSDoc 曾承諾「監聽器出錯不會使行程崩潰」,而那是靠 wsemi 之 `evem({type:'safe'})` 兌現;wsemi 移除該能力(且該移除是對的)後承諾即落空,**落空的形式是整個測試行程中斷,不是編譯錯誤**。
- **自製保護層自身會長洞,而且長的是同一類的洞**。曾自寫 `emitSafe`,一小時內在自己的新模組裡找到四個洞,其中三個**是保護層自己去碰應用端回傳值才產生的** —— 原本的 `emit` 根本不碰那個值。修不完的具體形狀:補的是「手工重建呼叫堆疊」的枝節,而不是那個切斷堆疊的決定。
- **自有能力該由誰擁有,判準是「有沒有公開契約」,不是「哪邊寫得比較好」**。依賴 `_` 開頭的私有檔來兌現本套件的公開承諾,是把上一條的錯誤再犯一次,且犯在更沒有訊號的一層(私有檔改名連建置都不報錯)。

**E21 長複審會被 1 小時上限截斷 —— 要求「每完成一節即落檔」**

第十輪 B 卷在 1 小時上限被砍,報告只寫出 §一(矩陣挑戰),§二以後(方案細審、Q1–Q4 意見)全部沒有 —— 而其模擬產物(`tmp/r10B_*`)都在,只是沒寫進報告。派工 prompt 應明文要求:①先寫摘要骨架 ②每完成一節即 append 落檔,不要最後一次寫;③stdout 之摘要與報告同步。另:兩卷最有價值的產出都是**把規劃套到 src 副本上模擬**(推翻 R-A 之字面、R-F 之包裝、R-G 之分辨力),派工時可明示「可複製 src 至 tmp 模擬規劃」。第十一輪照此要求後兩卷皆於 1 小時內完整落檔(A 54KB、B 65KB)。

**E35 三卷並行複審(兩家模型)之實務與收穫** —— 第十二輪

設定:每卷各一個 HEAD 之 worktree(E22)、各自一段 port(8940–8948 / 8950–8958 / 8960–8968)、明文禁跑 `test/` 與 `npm test`(三卷同時跑會撞 port);能力探測帶與正式派工逐字相同之限制段(探測驗「讀中文原文 + 寫檔落地 + 起本機 port」三件,Codex 不需開網路即可連 127.0.0.1);Codex 讀檔一律 `rg -n '^' --`,首行 CANARY 原文比對。三卷皆約 26 分鐘、各自完整落檔(34KB / 27KB / 27KB)。

收穫的形狀:**每一卷都有別卷沒找到的高嚴重度格**——C(GPT-6.1-Sol)以真實操作證明「合併佇列在途消費跨實例共用」與「admit 期間斷線之 fd 洩漏」,A/B(Opus 5.5)抓到 `['*', x]` 仍同步拋與 useInert 之同型。主代理自認完整之表被補了 S2 在途、N6、跨實例、`'*'` 混用、useInert、兩個既有測試檔之連動 —— 全域規範 §9.1「自審的表一定有洞」又一次成立。三卷交集處(如 `appEvent` 不可改名)可直接採納;只有一卷提出者逐條回原始碼或重跑其探針再定。等待期間主代理把規劃套到副本(`tmp/r12/sim/`)先跑新測試與變異,複審到齊時已有可對照之實作。

**E41 複審者之探針輸出是證據:重跑其探針前先另存** —— 2026-10-13 審計

我拿複審者之 `r1_races.mjs` 對改正後之模擬版重跑,它把結果寫回同名之 `r1_races.out.json`,覆蓋了複審者對 v1 之原始證據;只能改以 v1 重跑重產(結論相同,但已不是原檔)。重跑他人探針前先 `cp` 為 `.v1.out.json`,或改寫輸出路徑。另:本輪派一個 Opus 子代理(只讀+探針、禁跑測試套件、專用埠段)複審自認無空白格之矩陣,仍找出 22 條(其中缺軸 1、現況不屬實 1),且附了可直接採用之替代設計與實測 —— 全域規範 §9.1「自審的表一定有洞」又一次成立。

**E22 複審者讀的是快照:以 `git worktree` 給 HEAD 副本,主代理可同時動工**

第十一輪把兩位複審者的 `cwd` 指向 `git worktree add --detach tmp/_r11wt HEAD`,主代理在主目錄同時實作不干擾其讀碼與跑測試。三個實務點:①`CLAUDE*.md` 與 `tmp/` 皆在 `.gitignore`,worktree 內沒有,須手動複製進去;②`node_modules` 以 junction 指向主目錄(`fs.symlinkSync(target, path, 'junction')`;`cmd /c mklink` 對含中文之路徑會失敗);③**清理前先 `fs.unlinkSync` 該 junction 再 `git worktree remove`**,否則遞迴刪除可能穿過 junction 刪掉主目錄之 `node_modules`。另一個坑:在 Bash 工具內 `cd` 進 worktree 會使 harness 把它當成主工作目錄(含相對路徑之探針與 mocha 全部指錯樹),一律用絕對路徑或 `cd` 回主目錄。
