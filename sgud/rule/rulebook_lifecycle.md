# 規則帳本:應用端呼叫、請求之終結與中止

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

### R12 應用端呼叫須有接聽者;一次請求之終結不得取決於應用端是否回話

**狀態:第九輪新立並於同輪修正(2026-09-10),缺口 0**。實作為 server 之 `callApp`(應用端呼叫之唯一出口),`WConverhpServer.mjs` 之 `procApp` 取代原 `procDeal`/`procUpload`/`procDownload` 三份複本

**規則**:凡以事件呼叫應用端並等待其 `pm` 回覆者(`execute`、`upload`、`download`),派發前須確認**該事件有接聽者**;無接聽者即以錯誤封包回應並發一則 error 事件,不得等待一個不存在的回覆。

**why**:路由層刻意關閉 `timeout.server` 與 `timeout.socket`(大檔傳輸本就超過任何固定值),宿主的兜底因此不存在;而套件未自建替代出口。實測(`tmp/probe_r9_hang.mjs`、`probe_r9_hang2.mjs`):

| 情境 | 結果 |
|---|---|
| 未註冊 `execute` → `/main` | **6000ms 未回應,0 則事件** |
| 未註冊 `download` → `/dw` | **未回應,0 則事件** |
| 未註冊 `upload` → `/ulctr` merge-slices-get | **未回應**,且 `managerMergeSlices` 之 `consuming` Map **永久保留**一個永不 settle 之 promise(其 `.finally` 不執行) |
| 對照組:正常註冊 | HTTP 200,10ms |

對標:Node 之 `emit('error')` 無監聽器即拋、hapi 對 handler 回傳 `undefined` 即拋 `handler method did not return a value`、gRPC 回 `UNIMPLEMENTED` —— 三者皆認定「沒人接」須立即終結。

**判準不可用 `evEmit` 之回傳值**(實測 `tmp/probe_r9_emitret.mjs`):

| 情境 | `evEmit` 回傳 | funSettle | error 事件 |
|---|---|---|---|
| 完全無監聽器 | `false` | 0 | 0 |
| 有監聽器但同步拋錯 | **`false`** | 1 | **1** |
| 有監聽器且正常 | `true` | 0 | 0 |

`wsemi/src/evEmit.mjs:107` 於監聽器拋錯之 catch 分支亦 `return false`,與「無監聽器」不可分辨;而拋錯那格已由 `funSettle` settle 過且已發一則事件,以回傳值判定會**再發一則**而違反 R5。**須於派發前以 `ev.listenerCount(name) === 0` 判定**(`listenerCount` 為 eventemitter3 公開 API,`wsemi/src/evEmit.mjs:92` 自身即依賴之;對「`once` 已消費」回 0 為正確語意,對「監聽器執行中移除自己」因判定在派發前而不受影響)。

**盤點指令**
```bash
grep -c "listenerCount(" src/*.mjs | grep -v ":0"     # 須僅 src/WConverhpServer.mjs 為 1(callApp 於第十一輪依 R20 併入 server, 仍為判定之唯一擁有者)
grep -c "callApp(" src/WConverhpServer.mjs            # 須為 2(函式定義 1 + procApp 內之唯一呼叫 1; 併入前為 1)
grep -nE "evEmit\('(execute|upload|download)'" src/WConverhpServer.mjs   # 須為 0: 三個 RPC 事件不得繞過 procApp 直接派發
node tmp/probe_r9_hang.mjs                            # A/C 須為 HTTP 200 + 1 則事件; B 須維持懸置(已裁定為呼叫端責任)
```

**機械化保護**:`test/api-noListener.test.mjs`(6 條,軸 = 三個 RPC 事件 × 其入口,下載路由成員取自 `test/tools/api-axes.mjs` 遵 R8)。分辨力已驗 —— 同一支探針 `tmp/probe_r9_hang.mjs` 修正前為「6000ms 未回應 / 0 則事件」,修正後 `/main` 24ms、`/dw` 5ms,各回 HTTP 200 + error 封包 + 一則事件。該檔另含兩條對照組:①正常註冊須成功且 0 則事件 ②**監聽器同步拋錯時仍須只發一則**(此條專門擋住「以 evEmit 回傳值判定」那個錯誤修法 —— 該修法會使此格變兩則)。

**站點數:6(已套 6 / 未套 0 / 刻意不套 2)** —— 第十一輪更正(A 卷 A5):本表原仍逐列標「未套」、合計行寫「已套 0 / 未套 6」,與狀態行「缺口 0」矛盾;實作(server 之 `callApp` 為唯一擁有者)與測試(`api-noListener`)早已到位,屬散文過期

| # | 事件 × 入口 | 狀態 |
|---|---|---|
| 1 | execute × `/main` | **已套(第九輪)** |
| 2 | upload × `/ulctr` check-total-hash | **已套(第九輪)** |
| 3 | upload × `/ulctr` merge-slices-get | **已套(第九輪)**(`consuming` 之 promise 隨之終結) |
| 4 | download × `/dwgfn` | **已套(第九輪)** |
| 5 | download × `/dwgf` | **已套(第九輪)**;第十一輪起回 404(`routeSpec.dwgf.statusOf.app`) |
| 6 | download × `/dw` | **已套(第九輪)** |
| — | `handler` 事件 | 刻意不套:不帶 pm,無人接聽不影響回應 |
| — | `error` 事件 | 刻意不套 —— 理由見下方「error 事件無人接聽之裁定」 |

**⚠ 本表原記之理由為假(第九輪外部複審指出並實測)**:原文為「刻意不套:無人接聽時由 wsemi 走 `console.error` 留痕」。實測 —— `wsemi/src/evEmit.mjs` 之 `console.error` 整段位於 `catch (err)` 內,**只在監聽器拋錯時可達**;無監聽器時 `:75` 之 `emit` 正常回 `false`,catch 從不執行,stdout/stderr **0 行**。該說法把 client 註解裡的「其 error 監聽器**出錯**者走 console.error」抄成了「**無人接聽**時」。教訓:帳本裡「由某某代為處理」這類把責任推給相依套件的理由,**必須實測過才能寫**(E15 之同型)。

**error 事件無人接聽之裁定(2026-09-10):不加 console 退路**

事實(`tmp/probe_r9_errsink.mjs`):server 端 26 個 error 站點,應用端未註冊 `error` 監聽器時全部靜默;eventemitter3 對無監聽器之 `error` 回 `false` 不拋錯(node 原生 EventEmitter 則拋)。

**不做之理由**:

1. **R12 之分界線是必要條件,不是充分條件。** 「能在確定時點判出來」只排除了做不到的情形,不蘊含「凡判得出來就該做」—— 本表之 `handler` 一列即為反證:`listenerCount('handler')` 一樣判得出,照樣刻意不套,因為**沒有東西壞掉**。`execute` 無人接聽時套件有「在途請求」這個**自己的未了義務**,且補救走既有通道(錯誤封包);`error` 之 `emit` 已同步執行完畢,套件無未了義務,補救需要一條**契約外、呼叫端無法改道**的新通道。
2. **@returns 逐字檢視後未有承諾落空**:動詞一律為「發 / 以…通知」,受詞一律為「事件」,且「**可**監聽」為明文 opt-in;無任何一句承諾留痕、可見或不遺失。
3. **可逆性不對稱(決定性)**:不做 → 想要輸出者寫一行 `wo.on('error', console.error)`,那是本 API 的正常用法;做 → 想要安靜者只剩「註冊一個空監聽器去騙 `listenerCount`」這種變通。而「刻意不聽」與「忘了聽」不可分辨 —— 依 R12 之精神,不可分辨之事由**有權決定者畫界**,而那條界本來就在應用端手上(註冊與否)。
4. 「診斷全部消失」須收窄:26 格中 19 格另有**請求端**這個受眾(錯誤封包帶訊息),唯一以事件為唯一受眾者為合併佇列之兩格,其中一格之「不回傳前端」本身即刻意設計。

**已排除之其他做法**:建構期報一次(偽陽性率 100%,且以現在斷言未來,違 E3c)、首次派發後 latch(只降噪不解決)、`stop()` 彙總(不保證發生)、新增開關(把今天的行為變成一個要維護的組態態)。

**不採用「測試會被 console 噴爆」作為理由** —— 實測 41 檔僅 1 檔會噴共 2 行、0 檔變慢、0 檔變紅。理由要站得住腳,不能拿站不住的來湊。

**「監聽器註冊了但不 settle pm」不屬本條 —— 裁定為呼叫端責任**(2026-09-10):

分界為**該事實之資訊在誰手上**:「無接聽者」是 `ev.emit()` 已同步回傳、值已在套件手上只是被丟棄;「不 settle」則在應用端函數體內,套件只能裝計時器並猜一個值。後者與「以匿名函數持有參照而使物件無法 GC」同類,無任何函式庫會為此裝設監測;且強制逾時將與「刻意關閉 server/socket 逾時」「不替使用者決定次數與頻率」兩條既定設計牴觸。**連 JSDoc 警語都不加** —— 加警語等於宣稱套件對此有責任。故不列缺陷、不寫測試。

### 本條之分界線(2026-09-10 裁定,適用於全部「請求永不終結」之形狀)

**判準**:**套件須能在確定時點、只用手上的值、不挑任何時間長度把它判出來。**

**本判準為必要條件,不是充分條件。** 它只回答「這件事套件**有沒有資格**負責」——判不出來即一定不是套件責任;判得出來則還要再問**第二個問題**:

> **套件對這件事有沒有一個自己的未了義務?** 有(如「有一個在途請求還沒回應」)才是套件責任,且補救應走**既有通道**;沒有(事情已經同步做完了)則不是。

反證在本表內:`handler` 事件之 `listenerCount` 一樣判得出,卻刻意不套 —— 因為沒有東西壞掉。把必要條件當成充分條件,會推導出「凡判得出來的都要管」,那是本輪差點犯的錯(見下方「error 事件無人接聽之裁定」)。

「請求永不終結」共五種形狀,判定如下:

| 形狀 | 套件如何得知 | 與之**不可分辨**之合法形狀 | 判定 |
|---|---|---|---|
| **N1 完全未註冊監聽器** | `ev.listenerCount(name)` 回 0 —— **現在的狀態** | 無 | **套件責任,修** |
| N2 註冊了但忘記呼叫 pm | 只能裝計時器 | 監聽器很慢但正常 | 呼叫端責任,不修 |
| **N3 `verifyConn` 回永不 settle 之 promise** | 只能裝計時器 | `verifyConn` 很慢但正常(本檔 JSDoc 範例內之 `await w.delay(3000)` 低於 10 秒之預設) | **套件責任,已修(2026-12-24 改判;原判呼叫端責任)**:依跨套件規格〈服務端之檢測原則〉D1(2026-12-23)「非同步之檢查須有時限」。`verifyConn` 為安全檢查,於讀取本體之前執行,懸置者占用連線與處理函數而無任何紀錄;時限由使用端以 `opt.checkTimeoutMs` 決定(預設 10000),故不是套件代為判斷「永遠不會」,見下方〈N3 之實作〉 |
| N4 監聽器 `pm.resolve(一個 pending promise)` | 可同步得知「resolve 了 thenable」,但那是**合法用法** | 該 promise 只是稍後才 settle | 呼叫端責任,不修 |
| N5 應用端串流永不 `end` | pipeline 回 `ERR_STREAM_PREMATURE_CLOSE` | **使用者主動取消下載**(實測 `tmp/probe_r9_n5.mjs` 之 A 與 E:錯誤碼相同、來源皆 `destroyed=true`、事件皆 0 則) | 呼叫端責任,不修 |
| **N6 前端於 handler 訂閱本體事件前即中斷**(第十二輪新列) | 訂閱時 `req.payload.destroyed` 已為真 —— **現在的狀態** | 無(本體送達但未讀取者並非 destroyed,已以對照組實測) | **套件責任,修(第十二輪)**:套件有自己開的 fd 與在途 handler(未了義務) |

**分界線在 N1(及第十二輪之 N6)與 N2、N4、N5 之間。** N1 判的是**現在的狀態**;N2、N4、N5 判的都是「**永遠不會**」—— 對無限未來的斷言,而任何有限時點都與「還沒好」不可分辨。E4 之「資訊在誰手上」即為此句之另一種說法。N3 原同屬後者,2026-12-24 依跨套件規格 D1 改判:安全檢查須有時限,界線由規格與使用端之選項畫定。

**N2、N4、N5 一律不修、不寫 JSDoc 警語、不寫測試。** 寫警語等於宣稱套件對此有責任;寫測試等於把它收編為套件契約。

**N3 之實作(2026-12-24;2026-12-26 擴及全部非布林之回傳值)**:`checkConn` 對 `verifyConn` 之回傳值,布林者直接採用而不等候,其餘一律以 `async` 函數包成原生 Promise 後經 wsemi `pmTimeout(…, checkTimeoutMs)` 等候,不依型別標籤判定(Promise、其子類別、帶自訂 `Symbol.toStringTag` 之 Promise、thenable 同一處置);逾時即 reject 而走既有之 catch:`permission denied` + 一則 `verifyConn error for apiType[…]: timeout[…ms]`。只有等得(或同步回傳)恰為 `true` 才放行;不具 `then` 方法之值(`1`、`'true'`、物件、`undefined`)等得其自身而不通過、0 則事件。`ispm` 只用於套件自建之 Promise(`evEmit` 之 `pm`、建構期之 `pmStart` 2 處),不用於應用端之回傳值。逾時後才落定者不採用、0 則事件、不成為未處理之 rejection。同步函數執行中無法中斷,時限對其無效(JSDoc 明載)。已開始之等候不隨連線中斷或 `stop()` 取消,未落定之 Promise 使行程於 `stop()` 後最長延後該時限才結束(JSDoc 明載;`pmTimeout` 之擴充見 `sgud/feedback/feedback.md` #25)。不用 `pm2resolve`:其對 `reason: 'cancelled'` 之特例會改掉事件文字(R29)。盤點:`grep -n "pmTimeout(" src/WConverhpServer.mjs` 須恰 1 處(`checkConn` 內);`grep -nE "\bispm\(" src/*.mjs | grep -vE ":\s*(//|\*)"` 須恰 3 處(皆於 server,對象為 `pm` 與 `pmStart`)。測試:`api-verifyTimeout`(51 案:六路由、遲到之 `true` 與 reject、同步函數、選項值域、回傳值之各種形式〔以子行程執行,每案確認其後之請求照常〕、布林者不起計時器)、`unit-ruleSites` R12。

**已否決之修法(附否決理由,勿重提)**:

| 修法 | 否決理由 |
|---|---|
| **以「呼叫端消失」為終結條件**(偵測 `req.raw.res` 之 close / `request.active()`) | 「呼叫端消失」與「應用端不回話」是**獨立兩事**。實測逐格:對 N2 有效(但 N2 已裁定不修)、N3 無對象(`checkConn` 之 `await m` 沒有 pm 可 settle)、N4 為 no-op(`resolve(thenable)` 後 reject 無效)、N5 無增益(來源現況已 `destroyed=true`)。**真正關上的唯一一格,就是已裁定不修的那一格。** 另:三條 RPC 路由中斷時套件**沒有自己的資源**要清(不同於 `/slc` 之 `onAbort`,那清的是套件自己開的寫入 fd),故「對稱破缺」之論證不成立 |
| 於 `buildDownloadSource` 之 pipeline callback 對 `ERR_STREAM_PREMATURE_CLOSE` 發事件 | **每一次使用者取消下載都會變成一則 error 事件**(實測 A 與 E 不可分辨),且與 `:120` 之既有刻意設計「來源自身出錯或前端中斷則不另報」直接牴觸 |
| 對 N2、N4、N5 強制逾時 / 可選逾時選項 | 與「刻意關閉 server/socket 逾時」及「套件不替使用者決定次數與頻率」牴觸。`verifyConn`(N3)不在此列:2026-12-24 依規格 D1 設 `opt.checkTimeoutMs` |
| 契約由 settle pm 改為回傳值 | 回傳值一樣可為永不 settle 之 promise,對五格零效益;且須自建派發機制,重蹈 R11 教訓其二 |

**唯一可處理 N2、N4、N5 者為「期限傳遞」**(client 把自身 `opt.timeout` 以標頭傳給 server,server 據以設該次請求上限)。其之所以可行,正是因為它**不試圖判斷**「永遠不會」,而是讓呼叫端畫線 —— 不可分辨之事,本就該由有權決定者畫界。業界慣例為 gRPC 之 `grpc-timeout` 標頭(HTTP/REST 無統一標準,多用 `x-deadline` 類自訂標頭)。**代價**:①會一併終結已裁定不修之 N2 ②`timeout: 0`(套件明載之「不逾時」語意)時整個機制失效 ③新增協定表面。**列為獨立提案,不在第九輪範圍。**

### R12 之第十二輪延伸(2026-10-13):上傳管線之受理點;admit 期間之中斷;在途消費之跨實例隔離

**規則之延伸**:**受理新上傳工作之請求**(`/slc`、`/ulctr` 之 check-total-hash、check-slices-hash、merge-slices-push)於任何副作用前須確認 upload 有接聽者;無者回錯誤封包 `no listener for event[upload]`(不標 retryable:接聽者可能稍後註冊,屬狀態不穩)並發一則事件。**已承接工作之查詢、結果回放與狀態復原**(merge-slices-get:S3 回放、S2 在途共用、S7/S6 補標記)不經閘門,需派發應用端者(S2 未派發)由 callApp 於派發點判定。順序:權限(admit)→ 路由層參數 → 接聽者 → 副作用;worker 內檢核之參數(fileSize、fileSliceHashs)在閘門之後(明載於 `requireListener` 註解)。

**why**:上傳管線之前段請求不派發事件,原本無人接聽時照樣落檔並回 success —— verifyConn 未給時任何匿名請求皆可寫入 pathUploadTemp(切片任意數量;push 於切片不在時亦寫 `<fileHash>.error`),不用上傳者永遠不會清理;client 之 `upload()` 亦把整檔傳完、合併完(留下合併檔與 `.done`)才於 merge-slices-get 失敗。對標:S3 之 UploadPart 須先 CreateMultipartUpload(否則 `NoSuchUpload`)、tus 之 Creation 先以 POST 建立資源(超量回 413)—— 受理不了就在傳任何資料前失敗。本套件無 session,每片皆重判,故上傳途中才移除接聽者者留下可續傳之切片(已知取捨)。

**單一擁有者**:頂層 `noListenerOf(ev, name)` 為全檔唯一呼叫 `listenerCount` 之處,`callApp` 與 `requireListener` 共用。閘門之事件名取 `routeSpec.<路由>.event`(第十二輪新欄),派發之事件字面(`procDeal`/`procUpload`/`procDownload` 之 `procApp` 第一參數)須與之相等 —— 兩者為同一事實之兩份來源,由 `unit-ruleSites` 斷言一致(B 卷 ③-D5)。

**站點(閘門)**

| # | 入口 | 狀態 |
|---|---|---|
| 7 | `/slc`(packageId 檢核後、`createWriteStream` 前) | **已套(第十二輪)** |
| 8 | `/ulctr` check-total-hash | **已套(第十二輪)** |
| 9 | `/ulctr` check-slices-hash | **已套(第十二輪)** |
| 10 | `/ulctr` merge-slices-push | **已套(第十二輪)** |
| — | `/ulctr` merge-slices-get | 刻意不套:已承接工作之查詢與回放。S3 之儲存結果回放不呼叫應用端(重送冪等);S2 在途消費由同隊列共用(實測 `once` 已消費、listenerCount 為 0 時第二個併發查詢仍須共用在途結果);擋下即使已處理完之上傳於回應遺失後之重送變失敗 |

**站點(N6:前端於 handler 訂閱本體事件前即中斷)**:`/main`、`/slc` 皆於 `await admit` 之後才訂閱 end/error/close;前端於 verifyConn 等待期間中斷者,那些事件已發過而不會再發 → handler 永不終結、0 則事件,`/slc` 另漏寫入 fd 與殘片(實測 `tmp/r12/probe_abort_admit.mjs`;C 卷 ①-2)。判定為「現在的狀態」(訂閱時 `req.payload.destroyed` 已為真)且套件有自己開的 fd 與在途 handler,屬套件責任(見上表 N6)。補判:監聽註冊之後同步檢查 —— `/main` 發一則 `receive payload error: closed before receive` 並 reject;`/slc` 走既有 onAbort(中斷收尾之唯一路徑)。控制類三路由原由 hapi 於 handler 前讀完本體而不在此列;2026-12-23 起亦於驗證後才收取(R38),與 `/main` 共用 `readBody` 而同受補判。

| # | 入口 | 狀態 |
|---|---|---|
| 11 | `/main` | **已套(第十二輪;2026-12-23 起在 `readBody` 內)** |
| 12 | `/slc` | **已套(第十二輪)** |
| 13–15 | `/ulctr`、`/dwgfn`、`/dw` | **已套(2026-12-23,經 `readBody`)** |

**附:合併佇列在途消費之跨實例隔離(C 卷 ①-1)**:`consuming` 原以 queueId 為鍵,檔頭理由「不同實例撞號須同秒、同亂數、同 fileHash」只涵蓋偶然撞號 —— 他實例(不同 pathUploadTemp)以蓄意重送之 queueId 查詢、且其暫存夾亦有同一檔之合併檔時,即共用本實例之在途消費而回本實例之應用端結果(即使他實例無接聽者)。改以含絕對暫存夾之 `ps.fpr` 為鍵,同一實例內 fpr 與 queueId 一一對應,併發共用之語意不變。

**盤點指令**
```bash
grep -c "listenerCount(" src/WConverhpServer.mjs                  # 須為 1(noListenerOf 內)
grep -c "noListenerOf(" src/WConverhpServer.mjs                   # 須為 3(定義 + callApp + requireListener)
grep -n "requireListener(spec, reply)" src/WConverhpServer.mjs    # 須恰 2 處; 位置(/ulctr 於 merge-slices-get 以外之條件內且早於 procCore、/slc 早於 createWriteStream)由 unit-ruleSites 斷言
grep -n "req.payload.destroyed" src/WConverhpServer.mjs           # 須恰 2 處(readBody 與 /slc 之 receive 內, 皆位於監聽註冊之後)
grep -n "consuming\.\(get\|set\|delete\)(" src/managerMergeSlices.mjs   # 鍵皆須為 key(= ps.fpr), 不得為 id
node tmp/r12/probe_abort_admit.mjs src                            # /main、/slc 各一則 closed before receive、/slc 無殘片
```

**機械化保護**:`test/api-uploadNoListener.test.mjs`(閘門四入口,模式取自 `test/tools/api-axes.mjs` 之 `ulctrModes`(R8);`/slc` 既有切片之內容哨兵與 `createWriteStream` 次數;S0、S2 × 無接聽者、`once` 在途共用、S3 回放、損毀 `.ro`、跨實例隔離、client `upload()`);`test/api-abortDuringAdmit.test.mjs`(N6 五站點 + 「本體已送達」之對照組);`test/api-errorEventOnce.test.mjs` 之無人接聽列改以 `event` 涵蓋六路由(`appEvent` 保留,拋錯/拒絕兩列仍以其篩選);`test/unit-ruleSites.test.mjs` 之 R12 擁有者與位置鎖;`test/unit-routeSpec.test.mjs` 之 `event` 欄與 ulctr 模式軸(對照 src 之 mode 合法性字面與閘門豁免字面)。**分辨力已驗**:修正前新測試紅;變異「閘門擴及 merge-slices-get」使 S0、在途共用、S3 對照組轉紅;變異「consuming 鍵還原為 queueId」使跨實例格轉紅(數字見當輪回報)。

> **本條第九輪之站點表宣稱 upload 兩站點(#2、#3)以 `api-noListener` 保護,實際該檔沒有 upload 之 it**(檔頭列了而無對應 it;`no listener for event[upload]` 於 test/ 0 命中,第十二輪 A 卷 ①-11、B 卷 ①-13)—— 帳本宣稱之保護與實際不符,與 E25「被懷疑三輪的非缺陷要寫進帳本」同族之反面:**寫進帳本的保護也要能指到具體的 it**。今由 `api-uploadNoListener` 補上。

---

### R13 應用端交出之回呼一律於套件之保護內呼叫

**狀態:第九輪新立並於同輪修正(2026-09-10),缺口 0**。實作為 `WConverhpClient.mjs` 之 `cbProgressSafe`(2026-10-13 起收斂為呼叫層級之 `ctx.wrapProgress`,見 R27)

**規則**:凡套件主動呼叫應用端交出之函數(事件監聽器、`cbProgress`、`getToken`、`verifyConn`),該呼叫須在套件之保護內,其同步拋錯與所回傳之 Promise(含 thenable,不看型別標籤)之拒絕皆不得成為行程級例外。事件監聽器所回傳之 Promise 除外(依 EventEmitter 之規範不取用,見 R11)。

**why**:server 側已由 `evEmit` 兌現此保證(R11,且 JSDoc 明文承諾「不會使伺服器行程崩潰」),**client 側完全沒有**。實測(`tmp/probe_r9_verify.mjs` 第 3 節):

```
uncaughtException: cbProgress boom
  at onUploadProgress   (src/WConverhpClient.mjs:523)
  at onDownloadProgress (src/WConverhpClient.mjs:539)
  at axios/lib/helpers/progressEventReducer.js:54
```

`cbProgress` 由 axios 於 progress 回呼內呼叫,其同步拋錯直接成為 `uncaughtException` → **node 行程死亡**。而同一個 `cbProgress` 於 `sendDataSlice:812/:820` 之呼叫則只會使該次 promise reject —— **同一個參數在同一個檔案內有兩種安全等級**。

**盤點指令**
```bash
grep -n "cbProgress(\|fetchToken(ctx)\|verifyConn(" src/WConverhpClient.mjs src/WConverhpServer.mjs
grep -c "getToken()" src/WConverhpClient.mjs      # 須為 1: getToken 之呼叫只在 fetchToken 內(取值 + await + undefined/null → 空字串之唯一擁有者; 處置留在兩個呼叫點)
grep -c "Promise.resolve(cb(msg)).catch(report)" src/WConverhpClient.mjs   # 須為 1: ctx.wrapProgress 接住 cbProgress 回傳值之拒絕(不等候)
grep -c "await ctx.callApp(() => fetchToken(ctx))" src/WConverhpClient.mjs   # 須為 2(callApiCore 每次嘗試、downloadBrowser 管理器路徑於 dwgfn 成功後); 2026-10-13 起經呼叫層級之出口 ctx.callApp: 已中止即不呼叫、懸置中不再等待(R27)
```

**站點數:7(已套 7 / 未套 0)** —— 第十一輪更正(A 卷 A4):原站點 4 之括號內自承「`downloadBrowser` 為組 URL 另取一次」,而「已套」之敘述(在 async 函數內、拋錯進重試)只對 `callApiCore` 成立,**涵蓋不到第二個呼叫點**;該點無 `undefined/null` 正規化(URL 帶 `token=undefined`,伺服器 `isestr('undefined')` 為真而以 `Bearer undefined` 交 verifyConn)、拋錯原樣逸出 `download()`。教訓可轉移:**凡「已套」那一列的敘述裡出現第二個站點名,該站點就要各自有一列與各自的判準**

| # | 呼叫點 | 保護 | 狀態 |
|---|---|---|---|
| 1 | server 之三事件監聽器 | `evEmit` 之 try + funSettle | 已套(R11) |
| 2 | server 之 `verifyConn`(`checkConn`) | `checkConn` 之 try | 已套(R10) |
| 3 | client 之 `cbProgress`(`sendDataSlice` 內) | 於 `sendDataSlice` 內包裝,拋錯只留一則事件、不影響上傳結果 | 已套 |
| 4a | client 之 `getToken`(`callApiCore` 內每次嘗試一次,經 `fetchToken`) | 於 async 函數內,拋錯為該次嘗試之失敗而進入重試(每次嘗試恰一則事件,見 R5) | 已套(第十輪 F11) |
| 4b | client 之 `getToken`(`downloadBrowser` 管理器路徑,經 `fetchToken`,於 `/dwgfn` 成功後、導覽前) | 呼叫點之 try:拋錯為入口失敗,一則事件 + 拒絕 `download()`;`undefined/null → ''` 由 `fetchToken` 統一 | **已套(第十一輪 N2、N2')**;`test/e2e-download.test.mjs`(真 Chromium)鎖 URL 不含 `undefined` 與取用順序(dwgfn 帶第 1 次之 token、dwgf 帶第 2 次) |
| 5 | **client 之 `cbProgress`(`:523` onUploadProgress)** | **無** | **未套 —— 行程死亡** |
| 6 | **client 之 `cbProgress`(`:539` onDownloadProgress)** | **無** | **未套 —— 行程死亡** |

> **2026-10-14 更正(審計與其修正,主控裁示 1、2)**:#4a 之「已套」修正前於下列形狀**不成立** —— getToken 以 `{reason:'cancelled'}`(含同步拋、thenable 拒絕、Error 帶該欄)拒絕:`''`、0 則、不重試;以已撤銷之 Proxy 或 `reason` 為拋錯 getter 之物件拒絕:wsemi `pmConvertResolve` 之 `.catch` 內讀 `reason` 拋錯 → 呼叫永不 settle + 未處理之 rejection(**Node 行程結束**,即本條所禁之行程級例外);以 `{response:{status:413}}` 拒絕:不重試;回 thenable 解出 undefined:送字面 `Bearer undefined`(wsemi `ispm` 不認 thenable,跳過 `fetchToken` 之正規化)。修法:嘗試結果以自身之 try 分類、不需重試以自建包裝之參照識別、`classifyFailure` 之讀取包 try(R29);`fetchToken` 一律 `await`。**#4a 之判準自此為**:getToken 之任何拋出或拒絕值(含惡意值)皆為該次嘗試之失敗 —— 每次嘗試一則事件、照常重試、最終以**原值**拒絕(Error 者為其訊息;惡意值原樣交出,其讀取由監聽器與呼叫端自行負責,主控裁示 2);機械化保護:`test/api-clientOutcomeShapes.test.mjs`(getToken 之形狀軸、序列、惡意值)、`test/api-clientToken.test.mjs`(thenable)。

以上 5、6 兩格已於第九輪修正:新增 `cbProgressSafe`,交予 axios 之兩個 progress 回呼一律經之。**只報首次** —— 進度回呼於單次請求內會觸發數十至數百次,逐次通報會把 error 通道灌爆;「本次請求之進度回呼壞了」為一個事實,故一則。

> **2026-10-13**:#3、#5、#6 三格之保護(`cbProgressSafe` 與 `sendDataSlice` 之包裝,同一保護兩處手寫)收斂為呼叫層級之 `ctx.wrapProgress` 一處,並加「中止後不呼叫」—— axios 於取消時補送節流中之進度(瀏覽器於 `abort()` 同步期間、nodejs 於其後數 ms),傳輸層不保證取消後不再回呼(R27)。#4a、#4b 之 `getToken` 經 `ctx.callApp`。保護之語意(拋錯只報首次一則、不影響結果)不變。

> **2026-12-26**:#3、#5、#6 之保護原只涵蓋同步拋錯,`cbProgress` 所回傳之 Promise 遭拒絕者無人接手。`ctx.wrapProgress` 改為以 `Promise.resolve` 採納回傳值並接住其拒絕,與同步拋錯共用同一個只報首次之出口(`report`);不等候,故不影響進度之次序與呼叫之結果;中止後才拒絕者由 `ctx.emit` 不發。機械化保護:`test/api-callbackOptions.test.mjs`(三個公開方法 × 回傳值之形式,以子行程驗行程仍在執行)、`test/unit-ruleSites.test.mjs` 之 R27(位置鎖)。

**`sendDataSlice` 之三個呼叫點原判「刻意不套」,第九輪外部複審推翻並實測**:理由原為「落在呼叫鏈之 promise 內,拋錯使該次 promise reject 而非殺行程」—— 對其中兩個成立,對第三個不成立。

| 呼叫點 | 原本之下場 |
|---|---|
| 切片進度(`cbProgressSlice`) | 142ms reject —— 上傳失敗 |
| `bAllHash` 去重路徑之完成通知 | reject —— 上傳失敗 |
| **合併完成通知(`checkMerging` 內)** | **12000ms 未 settle** —— 例外沿 `.then` 傳到 `.catch(() => {})` 被吞掉,`pm` 永不 settle,`upload()` **永久懸置**且 0 則事件、0 行 console |

**同一個 `cbProgress` 三種下場,其中一種是懸置。** 第三格同時是 R10 結構層(settle 須排在回報之前)之未登記站點。

修法兩層:①**排序** —— `pm.resolve(res.msg)` 移到 `cbProgressMerge(...)` 之前;②**收斂** —— 於 `sendDataSlice` 內把 `cbProgress` 包一層,拋錯不影響上傳結果、只留一則 error 事件(只報首次)。收斂後三格下場一致:**進度回呼是通知通道,其失敗不決定上傳成敗**。

**機械化保護**:`tmp/probe_r9_verify.mjs` 第 3 節。分辨力已驗 —— 修正前行程級例外 5 次且 `execute` 從未 settle(行程死亡),修正後 **0 次**且 `execute` 正常 resolve。

> **本條之由來**:R9 已為 `cbProgress` 立過規則(「選用之回呼參數一律於呼叫前補預設」),但那條只管**參數缺漏**,不管**呼叫時拋錯**;R11 管了呼叫時拋錯,但只套在 server 之事件監聽器上。兩條規則各管一半,而 `:523`/`:539` 這兩格**兩條都沒蓋到**。又一次:規則對了,站點清單少了。

---

### R27 一次公開呼叫對外之全部輸出經其 ctx 之出口;公開 promise 與中止競速

**狀態:2026-10-13 新立並套用(前端中止,`opt.signal`),缺口 0**。實作為 `src/WConverhpClient.mjs` 之 `openCall`(入口)、`genCallCtx`(出口)與 `src/abortScope.mjs`(中止範圍)

**規則**:client 之每一次公開呼叫(`execute`、`upload`、`download`)於入口由 `openCall` 建立**唯一**之呼叫層級脈絡 `ctx`,並明傳至 `send`、`sendPkg`、`sendDataSlice`、`checkMerging`、`attemptFailed`、`downloadNodejs`、`downloadBrowser`。該呼叫對外之全部輸出一律經 `ctx` 之出口,出口於中止後一律不輸出:

| 輸出通道 | 出口 | 中止後 |
|---|---|---|
| error 事件 | `ctx.emit` | 不發 |
| console 訊息(重試訊息、回應形狀異常之診斷) | `ctx.log`(2026-11-24 起經 `diag`,不直接呼叫 console;見 R33) | 不印 |
| 應用端 `cbProgress` | `ctx.wrapProgress`(兼補預設;拋錯與回傳之拒絕合計只報首次,R9、R13) | 不呼叫;中止前所回傳之 Promise 於中止後才拒絕者亦不發事件 |
| 應用端 `getToken` | `ctx.callApp(() => fetchToken(ctx))` | 已中止不呼叫;懸置中不再等待,其時限之計時器於中止當下清除 |
| 公開 promise 之結局 | `ctx.run`(入口競速:本體與中止競速) | 尚未 settle 者一律以 `signal.reason` 拒絕 |

唯一例外:`openCall` 內之 `invalid opt.signal`(型別錯誤時尚無中止範圍,以 `evEmit` 直接發出)。各等待點之判斷(`send` 開頭、重試迴圈、切片迴圈、合併輪詢之 `.then`)**只是提早停工、釋放資源之最佳化,不是正確性之來源**——漏判不構成契約缺陷,只延後資源之釋放。**例外為不可撤銷之副作用前之判斷**(交給瀏覽器下載管理器之 `a.click()` 前、nodejs 落檔之建檔前):入口競速只決定 promise 之結局,擋不住已發生之副作用,故此二處是正確性之一環,以 `unit-ruleSites` 之 R27 位置鎖守住(取 token 之後、`a.click()` 之前判中止;建檔前判中止、建檔後註冊刪除)。

**why**:前端原無「一次公開呼叫」之範圍概念,對外輸出散在各站點直接呼叫。審計時之模擬版 v1 把「判中止」手寫在 8 個等待點,獨立複審找出之 4 個缺口全部是「下一個沒被手寫到之站點」:

| 缺口(複審編號) | 機制 |
|---|---|
| 中止後仍呼叫 cbProgress(R1) | axios 之進度節流(`helpers/throttle.js`,3Hz)於取消時 flush:瀏覽器於 `abort()` 之同步期間(`adapters/xhr.js` 之 `onCanceled` → `done()` → `flushDownload`),nodejs 於其後數 ms(`adapters/http.js` 之 `flushOnFinish` 經 nextTick) |
| 中止後拋錯之 cbProgress 仍發 `cbProgress error`(R2) | 同上 |
| 回應已到、續行未執行之窗口內中止 → 以值 resolve、sizeSlice mismatch 仍發、切片回應後仍呼叫進度(R3) | 等待點已過,續行無守門 |
| 已中止仍呼叫 getToken 一次(R4) | `race(fetchToken())` 先求值 |

逐站點補 `if` 只會在下一個新增之 await 再漏(同一規則手寫 ≥2 處即補丁堆積)。改為兩個擁有者後,上述四格皆由出口與入口競速擋下。

**分界(與既有規則)**:

| 規則 | 關係 |
|---|---|
| R5(同一次失敗恰一則) | 中止不是一次嘗試之失敗:中止後之失敗不發(ctx.emit 擋);中止前已發者不收回。client 之 error 站點總量改以 `(evEmit|ctx.emit)('error'` 計 |
| R9、R13(cbProgress 之預設與保護) | 兩處手寫之保護(send 之 cbProgressSafe、sendDataSlice 之包裝)收斂為 `ctx.wrapProgress` 一處 |
| 專案 CLAUDE.md 之重試原則 | 不變。中止不是錯誤類型,是呼叫端撤回請求;「可證明不需重試」之例外清單不增項 |
| R12(請求永不終結之分界線) | 中止是「讓有權決定者畫線」之一種:呼叫端以 `AbortSignal.timeout()` 為整個呼叫設上限,套件不自訂期限 |

**盤點指令**
```bash
grep -cE "evEmit\('error'" src/WConverhpClient.mjs                 # 剝註解後須為 1: 只在 openCall(invalid opt.signal); 裸跑 2(executeCore 內另有一行註解掉之舊派發), 權威判定在 unit-ruleSites
grep -cE "ctx\.emit\('error'" src/WConverhpClient.mjs              # 須為 12(見下表; 2026-10-14 +1: sendDataSlice 之雜湊計算失敗; 2026-12-29 +2: download 之 fileId、downloadBrowser 之網址組成)
grep -cE "console\.\w+\(" src/WConverhpClient.mjs                  # 剝註解後須為 0(2026-11-24 R33 起): 診斷輸出只經 genCallCtx 之 ctx.log → diag(裸跑另含註解內之字樣, 權威判定在 unit-ruleSites)
grep -cE "ctx\.callApp\(\(\) => fetchToken\(ctx\)\)" src/WConverhpClient.mjs   # 須為 2: callApiCore、downloadBrowser 管理器路徑
grep -cE "ctx\.wrapProgress\(" src/WConverhpClient.mjs             # 剝註解後須為 2: send、sendDataSlice; 裸跑 4(另 2 行為說明之註解), 權威判定在 unit-ruleSites
grep -cE "openCall\(opt\)" src/WConverhpClient.mjs                 # 須為 3: execute、upload、download
grep -cE "ctx\.run\(" src/WConverhpClient.mjs                      # 須為 3: execute、upload、download 各 1(2026-12-29 起 download 於 ctx.run 內先檢核 fileId 才依環境分支; 其前為 4)
grep -nE "new AbortController\(|addEventListener\('abort'" src/WConverhpClient.mjs   # 須為空: 由 src/abortScope.mjs 擁有
```

**站點數:出口 5 類 / 入口 3 方法;error 站點 13(ctx.emit 12 + evEmit 1)**(2026-12-29 盤點;2026-10-14 為 11,2026-10-13 為 10)

| ctx.emit('error' 之站點 | 所在 |
|---|---|
| 一次嘗試之失敗 | `attemptFailed`(呼叫點:`callApi` 之重試迴圈、`checkMerging` 之 state:error) |
| cbProgress 拋錯或回傳之 Promise 遭拒絕 | `ctx.wrapProgress`(send 與 sendDataSlice 共用) |
| JSON 本體無法序列化 | `send` |
| execute 輸入無法序列化 | `sendPkg` |
| sizeSlice mismatch | `sendDataSlice` |
| invalid state(不可達) | `executeCore` |
| upload 輸入不支援 | `uploadCore` |
| 未給 fdDownload | `downloadNodejs` |
| 管理器路徑 getToken 拋錯 | `downloadBrowser`(catch 內先判中止,中止者不發) |
| 字串之 `fileId` 含孤立代理對(2026-12-29) | `download`(各環境一致,不送出請求、不重試) |
| 下載網址無法組成(2026-12-29;字串以外之 `fileId` 或 token 於編碼時拋錯) | `downloadBrowser` 管理器路徑 |
| upload 之雜湊計算失敗(2026-10-14) | `sendDataSlice` 之 `hashOf`(catch 內先判中止,中止者以 reason 拒絕、不發;其餘一則事件 + `classifyFailure` 之值、不重試) |

| 最佳化之等待點(非正確性來源) | 所在 |
|---|---|
| 已中止不送出 | `send` 開頭 |
| 迴圈開頭、attemptFailed 之後(監聽器內中止之重入)判中止 | `callApi` |
| 可中止之退避 | `ctx.scope.delay(t)` |
| 雜湊之等待 | `sendDataSlice` 之 `hashOf`(內為 `ctx.scope.race(() => calcHash(...))`;整檔雜湊與各切片雜湊共用;2026-10-14 起失敗者為入口失敗,中止者以 reason 拒絕) |
| 切片迴圈開頭 | `sendDataSlice` |
| 合併輪詢:onAbort 清 interval;`.then` 開頭判中止 | `checkMerging` |
| 交給瀏覽器下載管理器前(**不可撤銷之副作用,正確性之一環**) | `downloadBrowser`:取 token 之後、`a.click()` 之前 |
| 交 axios 之 signal | `send` 之組態 `signal: ctx.scope.signal` |
| nodejs 落檔(驗收時補,見下;2026-12-22 改寫暫存檔) | `saveStreamToFile(..., ctx.scope)`:本體寫入同夾之暫存名(`w-conver-hapi-<隨機識別>.tmp`,`wx` 同步建立),收妥後改名為正式名(R37)。建檔前判中止(已中止者不建檔);建檔後以 `scope.onAbort` 註冊,中止時於 `abort()` 之同步期間關閉寫入並刪除**本次之暫存檔**,其後錯誤分支不再刪;改名之每次嘗試前先判中止,且判定與改名(`renameSync`)之間不讓出執行緒,故已中止者不再改動正式名;等待占用解除中之中止當下即結束等待。**正式名於任何時點皆為完整檔(舊檔或新檔),失敗、中止、改名用盡皆不動舊檔** |

**機械化保護**:`test/unit-ruleSites.test.mjs` 之「R27」(上列之數字與位置鎖:直接 evEmit('error' 只在 openCall 內、console.log 只在 genCallCtx 內、fetchToken 皆經 ctx.callApp、sendDataSlice 於第一次呼叫 cbProgress 前即包裝、client 不得自建 AbortController)、`test/unit-abortScope.test.mjs`(中止範圍之單元)、`test/api-clientAbort.test.mjs`(Node 側之入口 × 中止階段 × 觸發時序 × cbProgress 之行為表,斷言量 `abort()` 返回後含其同步期間)、`test/e2e-abort.test.mjs`(真 Chromium:XHR 中止、blob 下載中止與 `abort()` 期間之進度 flush、下載管理器交出前後)。

**分辨力**:`api-clientAbort` 對 HEAD 之 client(無 opt.signal)與審計時之模擬版 v1(只在等待點判中止)皆紅。

> **使用者視角驗收時發現並修正(2026-10-13)**:以真實呼叫端寫法於 nodejs 下載中途取消,**拒絕當下**不完整檔仍在(10/10;`setImmediate` 後才刪)—— pipeline 之錯誤分支於串流銷毀、寫入 fd 關閉之後才執行。原測試於拒絕後等 500ms 才查,量不到「拒絕當下」(與審計時之「settle 之後」代替「abort 之後」同型,經驗 E3b 之第五次)。且「取消後立刻重新下載同一檔」時,晚到之刪除可刪到新檔、晚到之建檔(標頭已到時中止,續行仍進落檔)可截斷新檔。修法見上表「nodejs 落檔」列;`api-clientAbort` 之 D1、T1 改於拒絕當下查(修正前紅、修正後綠),另增「標頭已到時中止後立即重下載同一檔」一格(修正前亦綠:本機時序下舊呼叫之建檔與刪檔皆早於新下載建檔,只作回歸守門);`unit-ruleSites` 之 R27 鎖「建檔前判中止、建檔後註冊」之位置。

---

### R42 停止伺服器時收尾背景工作(2026-12-29)

**狀態:2026-12-29 新立並套用,站點:切片回應之延遲 1、合併之啟動 1,缺口 0**

**規則**
1. `stop` 返回後,本實例不再寫入上傳暫存夾,行程得自行結束。凡於請求處理函數返回之後仍會執行之工作(計時器、未等候之 Promise),皆須由 `stop` 收尾:立即完成、取消,或於時限內等候。
2. **等待 `delayForSlice` 之切片回應**:只由 `delayReply` 起計時器;停止時立即送出(內容與正常者相同,該切片已就位),停止後到達者不再延遲。
3. **停止後不啟動新合併**:伺服器以 `opt.isStopping` 交給 `managerMergeSlices` 之 `push`;判定與登記合併須在同一同步段內(其間不得有 `await`),使停止者不是看到已登記之合併,就是合併未啟動。該次請求以既有之 `merge-slices-push failed` 回應,切片不動,重新上傳可續用。
4. **等候進行中之合併**:每次啟動之合併以 `opt.onMerge` 登記,其 Promise 不論成敗皆 resolve;`stop` 於 hapi 停止之後等候全部已登記者。
5. **時限**:在途請求與合併共用 `msStop`(5 秒,同 hapi `server.stop` 之預設值),由開始停止起算。逾時者發一則 `error` 事件(`stop server error: merging slices is still in progress`)即返回,不強制終止合併(強制終止會留下寫到一半之暫存檔)。在途請求已用盡時限者,剩餘時限為 0 毫秒:仍以計時器等候一輪事件迴圈,其到期前結束之合併算完成;不得視為不限時,亦不得不等候即判為逾時。
6. 停止狀態由設定者還原:停止途中再次呼叫 `stop` 者會被 hapi 拒絕,不得解除前一次之停止狀態。給予 `serverHapi` 者停止後可由宿主重新啟動,故還原;宿主自行停止其伺服器者不經 `stop`,本條不適用(JSDoc 明載)。
7. 停止時檔案系統之有限重試(`retryOnBusy`)與刪除暫存檔之背景續試不另取消:前者在合併之內而受規則 4 等候,後者之計時器不阻止行程結束。

**why**:延遲中之切片回應屬在途請求,使 hapi 之停止等滿延遲或時限;合併則不在 hapi 所等候之範圍內,合併進行中時,`stop` 早於合併結束即返回,呼叫端隨後清理暫存夾或結束行程,合併結果即不確定。

**盤點指令**
```bash
grep -nE "^[^/]*setTimeout\(" src/WConverhpServer.mjs src/managerMergeSlices.mjs     # server 3: 收取本體之時限(drain)、delayReply、ready; managerMergeSlices 1: 合併之脫勾
grep -n "delayReply(" src/WConverhpServer.mjs                                       # 呼叫 1(/slc 之成功回應)
grep -n "isStopping\|onMerge" src/WConverhpServer.mjs src/managerMergeSlices.mjs    # 傳入 1 處、判定 1 處、登記 1 處
```

**機械化保護**:`test/api-serverStop.test.mjs`(停止之耗時、等待中之切片回應、合併進行中之停止與停止後暫存夾不再改變、停止後不啟動新合併、逾時之事件、時限已用盡時之兩種結局、行程自行結束)、`test/unit-ruleSites.test.mjs` 之 R42(各只有一處、`stop` 內之順序、判定與登記之間沒有 `await`)。

---
