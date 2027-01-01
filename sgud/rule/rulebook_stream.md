# 規則帳本:串流與函數型值

本檔由 `rulebook_file.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### R7 宣告長度須等於實送位元組

**規則**:寫入 `Content-Length` 之值須等於實際送出之位元組數。

| 站點 | 現況 | 狀態 |
|---|---|---|
| 下載回應(`/dw`、`/dwgf` 之 `.header('Content-Length', fileSize)`) | 計數 Transform + `stream.pipeline` 保證;可具體化者先算長度 | 已套(第三輪 #20),由 `test/api-downloadFraming.test.mjs` 與 `api-downloadLength.test.mjs` 鎖住 |
| 本體不得由 hapi 壓縮(2027-01-01):寫 `Content-Length` 之三處(`responseU8aStream`、`/dwgf`、`/dw`)皆同時寫 `Content-Encoding: identity`。why:hapi 依 `mime-db` 判定型別可否壓縮,`application/octet-stream` 自 `mime-db` 1.54.0 起為可壓縮;壓縮時 hapi 移除 `Content-Length`,前端收不到總長,`execute` 之下載進度恆為 0。本庫鎖定檔之 1.52.0 不發生,使用端新安裝者才發生 | 路由寫死標頭 | 已套;`api-executeProgress`(以 hapi 之 `mime.override` 使該型別為可壓縮)、`unit-ruleSites` R2 |
| 控制封包(`responsePacket.mjs` 之 `smr.readableLength`) | 取 `smr.readableLength` | **已套**;由 `test/api-characterization.test.mjs` 之「[鎖定] 控制封包之 Content-Length 等於實際本體位元組數」鎖住 |

> **第九輪更正**:本表原記「控制封包……**無任何測試斷言**|未驗證(非缺口,但為 P-1 特徵測試項)」—— 該斷言其實早已存在,帳本未跟著更新。
> 另原表以行號(`:1607`/`:1765`/`:488`)標示站點,**行號會隨任何一次編輯而失效**;已改以「檔名 + 表達式」標示。
> 教訓:帳本內凡以行號標示者,下一次重構就會全部指錯。除非該行極穩定,否則一律用可 grep 的錨點。

---

### R36 使用端交來之函數型值:回呼型選項經 `isCallbackFun`,下載串流之清理經 `hasPipe` 與可讀之 destroy(2026-12-03)

**狀態:2026-12-03 新立並套用(wsemi 1.9.96 之 `isfun` 改以 `typeof` 判定),缺口 0**

**背景**:wsemi 1.9.96 起 `isfun` 即 `typeof v === 'function'`。與 1.9.95 之差(以差分實測,非僅其發布說明所列兩類):已撤銷之函數 Proxy、async generator 函數、**讀 `Symbol.toStringTag` 即拋之函數**、**`get`／`has` 陷阱拋錯之函數 Proxy**、偽標籤非函數之函數,皆由 `false` 變 `true`。本套件原以 `isfun` 判使用端之回呼,其中讀標籤即拋之 `verifyConn` 由「全部拒絕」變為「放行」。

**規則**
1. 回呼型值(`verifyConn`、`getToken`、`cbProgress`、`onTrace`)一律以 wsemi 之 `isCallbackFun` 判定(2027-01-01 前為本庫之同名檔;以 35 種形狀比對,只有「型別標籤第二次讀取才拋錯」者由不可用改為可用):可讀(wsemi `chkReadable`)、`typeof` 為 `function`、且非 async generator 函數。不得直接以 `isfun` 判使用端之回呼。不可用者走各站點既有之「非函數」處置:`verifyConn` 拒絕全部 API + 一則建構期事件(R26)、`getToken` 取預設 `''`、`cbProgress` 視為未給(R9)、`onTrace` 不通知(R30);四者皆**不呼叫**該值。`onTrace` 須先判再以 `getTrace({ onTrace })` 交 wsemi,不得以整份 `opt` 直交(其以 `isfun` 判定)。
2. **async generator 函數視為非函數**:呼叫只回傳 `AsyncGenerator` 物件、函式本體不執行 —— `verifyConn` 永遠得不到 `true`(靜默全拒、0 則事件)、`getToken` 送出 `Bearer [object AsyncGenerator]`、`cbProgress` 不執行。此為回呼之可用性判定(呼叫後須能取得結果),不是為舊呼叫端保留之相容層。
3. **不可讀者視為非函數**(R32;dspec〈輸入參數之檢測機制〉V11);只壞 `has` 陷阱之函數 Proxy 為可讀(R32),偽標籤之函數 `typeof` 為 `function`、屬函數(dspec §3.6 F1)。
4. 下載串流之 `pipe` 辨識(`hasPipe`)問的是「是否可呼叫」,以 `typeof`(`isfun`)判定:async generator 之 `pipe` 屬可呼叫 → 像串流 → `invalid streamRead`;不可讀者回 `null`(R32 A5)。
5. `destroyStreamRead` 只對 `isStreamRead(v)` 為真(`hasPipe` 為 `true`;為 `null` 者須是 Node 之 `Readable`)或呼叫端已確認為 Node 串流,且 `destroy` 為可讀之函數者呼叫(R32 B4)。`destroy` 與 `holdStreamRead`(R40)之 `on` 皆經 `callStreamRead`:**只讀一次**,先判可讀,以 `Reflect.apply(f, v, args)` 呼叫判定過之值(跨套件規格〈輸入參數之檢測機制〉K4);不可用者、拋錯者略過;取得、判定、呼叫三步與其結果之落定皆於同一個 wsemi `pm2resolve(async() => { … })()` 之內,拋錯與拒絕一併略過;回傳值不是該串流自身者一律於其內以 `await` 等其落定(不使 `callStreamRead` 之呼叫端等候),不以 `ispm` 判定(其依型別標籤,帶自訂標籤之 Promise 為 `false`)。
6. **刻意不套**:①sync generator 函數(`function*`)與 `class`:其處置未隨 wsemi 變更(改版前後皆視為函數;sync generator 作為 `verifyConn` 時靜默全拒,`class` 呼叫即拋)——是否拒收待裁示;②`opt.funLog`(經 wsemi `getDiag`,以 `typeof` 判定,本次未變);③`ev.on` 之監聽器(eventemitter3 自行檢查);④套件內部傳入之函數(`opt.diag`、`funThen`、合併佇列之 `funConsume`／`funLog`)與 axios 回應之 `resume`(Node 下宿主以共用 axios 之攔截器改寫它屬已知限制 L1)。
7. **已知限制**:①async generator 之辨識依型別標籤(`[object AsyncGeneratorFunction]`):自設其他標籤之 async generator 仍被視為可用、自設該標籤之一般函數被視為不可用——兩者之處置與改版前(lodash 依標籤判型)相同;②上傳之雜湊經 wsemi `getFileXxHash`,其 `isblob` 自 1.9.96 起以 `Blob.prototype.size` 存取器判定:全域 `Blob` 為不做品牌檢查之 polyfill 之執行環境,前端上傳於雜湊階段拒絕、伺服端略過切片(瀏覽器與 Node 之原生 `Blob` 不受影響;屬 wsemi 之設計,本套件不繞過)。

**盤點指令**
```bash
rg -n "isCallbackFun\(" src --glob "*.mjs"   # 呼叫 4(client 之 getToken、wrapProgress 之 cb、onTrace; server 之 verifyConn), 本庫沒有定義
rg -n "getTrace\(opt\)" src --glob "*.mjs"    # 須為空
rg -n "\bisfun\(" src --glob "*.mjs"         # 程式碼行: client 1、server 4、managerMergeSlices 5(2026-12-29 +2: isStopping、onMerge)、retryOnBusy 1(unit-ruleSites R36 以各檔數釘住; 註解內之字樣不計)
```

**站點表**

| 站點 | 值之來源 | 判定 | 不可用／不確定時 | 測試 |
|---|---|---|---|---|
| server `verifyConn` | 使用端建構選項 | `isCallbackFun` | 全部拒絕 + 一則建構期事件 | `api-callbackOptions` S3、`api-optionsFailClosed`、`api-hostileValueProbe` |
| client `getToken` | 使用端建構選項 | `isCallbackFun` | 預設 `()=>''` | `api-callbackOptions` S1、`api-hostileValueProbe` |
| client `ctx.wrapProgress` 之 `cb`(三個公開方法之 `cbProgress`) | 呼叫端 | `isCallbackFun` | 視為未給(可用者之拋錯與回傳之拒絕見 R13) | `api-callbackOptions` S2、`api-hostileValueProbe` |
| client `opt.onTrace` | 使用端建構選項 | `isCallbackFun`,可用者以 `getTrace({ onTrace })` | 不通知(`trace` 為 null) | `api-callbackOptions` S5、`api-clientTrace` |
| server `hasPipe` | 應用端 `streamRead.pipe` | `chkReadable` + `isfun` | `null` → `invalid streamRead` | `api-hostileValueProbe` A5、`api-callbackOptions` S4 |
| server `destroyStreamRead` | 應用端 `streamRead.destroy` | `isStreamRead`(或已確認為 Node 串流)+ `callStreamRead`:`chkReadable(f)` + `isfun(f)`,呼叫 `f` 本身 | 不銷毀 | `api-callbackOptions` S4、`api-downloadStreamFail` |
| server `holdStreamRead` | 應用端 `streamRead.on` | `callStreamRead`:同上 | 改以 `EventEmitter` 之 `on` 掛上(R40 規則 4) | `api-downloadStreamFail` |
| client `drainResponse`、server `responseU8aStreamWithError`／`procApp`、`managerMergeSlices` 五處、`retryOnBusy` | axios 回應、套件自傳、平台計時器之 `unref` | `isfun` | — | 不屬本條(規則 6 ④) |

**可讀性之判定來源**:本條與 R32 皆用 wsemi `chkReadable`(2026-12-29 起本套件不另有探針)。

**分辨力**(2026-12-03):修前(改前 src + wsemi 1.9.96)`api-callbackOptions` 75 案 42 紅;改前 src + wsemi 1.9.95 跑同一檔為 60 綠 15 紅,紅者為「只壞 `has` 陷阱／偽標籤之函數」作為四種回呼(12 案)、「async generator／`has` 陷阱函數作為 `pipe`」(2 案)與「`destroy` 只讀一次」(1 案)——即本輪相對上一版行為之差異全集(依本檔所列之形狀);修後全綠。變異 17／17 殺死(`isCallbackFun` 之 `chkReadable` 與第二次讀取之 `try/catch` 互為備援:單拿前者只被「讀到第二次」之前提斷言殺死,成對移除則 27 案紅)。

---

### R40 應用端交出之串流開啟或關閉失敗時,服務照常:交出之當下即經 `holdStreamRead`(2026-12-25)

**狀態:2026-12-25 新立並套用,2026-12-26 補規則 4(`on` 不可用者)、5(`pipe` 不可讀者)、8(未採用者)。站點 3(皆已套),另 1 處由 `stream.pipeline` 涵蓋;缺口 0**

**規則**
1. 應用端於 `download` 事件交出串流者,`streamRead` 於**交出之當下**(應用端呼叫 `pm.resolve` 之同一次呼叫內,先於原 `resolve`)由 `takeStreamRead` 讀取,為串流者即經 `holdStreamRead` 掛一個不做事之 `error` 監聽。不得延至其後之 `then`:該處晚於交出之當輪。
2. `streamRead` **只讀一次**,讀得之值沿用到底:`procDownload` 交回 `{ output, streamRead }`,`readDownloadFields` 取用該值而不再讀。應用端以 Promise 交出整個物件者,於其落定後才得其值,於此時讀取。
3. **同一串流物件只掛一次**(模組層 `WeakSet`):應用端以同一物件重複交出者,其監聽數不隨請求數增加。
4. 本套件自行取用 `on` 與 `destroy` 者一律經 `callStreamRead`(R36 規則 5:只讀一次、先判可讀、以串流為接收者呼叫判定過之值);不可用、呼叫時拋錯、回傳之 Promise 拒絕者皆略過,其後之處置照常(`on` 不可用者仍呼叫 `destroy`;能否關閉視該串流自身)。**掛監聽須確實掛上**:呼叫應用端之 `on` 前後各取一次 `EventEmitter.prototype.listenerCount`,沒有增加者改以 `EventEmitter.prototype.on` 對該物件掛上;以前後之數核對而不以監聽函數查找,`on` 把監聽函數包裝後才掛上者因而不重複掛。不是 Node 之 `EventEmitter` 者只經其 `on`。下載本體時由 `stream.pipeline` 與 Node 自身取用者不在此限:應用端之串流須具備正常之 `on` 與 `destroy`。
5. 確定不像串流者(`hasPipe` 為 `false`)不掛;`pipe` 讀取拋錯而無從判定者(`null`)照掛;其關閉依 `isStreamRead`:是 Node 之 `Readable` 者照常關閉,不是或其原型亦不可讀者不關閉(R32 B4)。
6. **應用端之串流只由本套件關閉,或經 `stream.pipeline`,不直接交給 hapi**:`HEAD` 不送本體,於建立回應之前即由 `buildDownloadSource` 之 `forHead` 關閉來源並改交空字串,標頭由路由給定(與 GET 相同)。該處已確認為 Node 串流,故以 `destroyStreamRead(streamRead, true)` 關閉,不再依 `pipe` 判定。
7. 監聽不改變回應,也不另發 `error` 事件(R5):取檔名、`HEAD` 與回錯誤封包者,回應與事件同正常之串流;於檢核狀態時已關閉者,依既有之檢核回錯誤封包。
8. **未採用者由本套件關閉**:一次 `download` 事件只採用第一次之 `pm.resolve` 或 `pm.reject`。其後以 `pm.resolve` 交出者,`streamRead` 同樣於交出之當下讀取並掛監聽,再由 `dropStreamRead` 關閉;與採用者為同一串流物件者不動,其由採用者之處置關閉。採用者或未採用者為 Promise 時,皆於落定後才判定;未採用之 Promise 拒絕者略過。

**盤點指令**
```bash
grep -nE "\btakeStreamRead\b" src/WConverhpServer.mjs | grep -vE ":\s*(//|\*)"        # 須為 2: 定義 1、procDownload 1(行尾註解內之字樣不計)
grep -n "get(.*'streamRead')" src/WConverhpServer.mjs                              # 須為 2: takeStreamRead 內 1(唯一讀取應用端物件者)、錯誤封包之清理取 rf.fields 1
grep -nE "\bholdStreamRead\(" src/WConverhpServer.mjs | grep -vE ":\s*(//|\*)"      # 須為 3: 定義 1、takeStreamRead 1、destroyStreamRead 1
grep -nE "\bcallStreamRead\(" src/WConverhpServer.mjs | grep -vE ":\s*(//|\*)"      # 須為 3: 定義 1、holdStreamRead 之 on 1、destroyStreamRead 之 destroy 1
grep -nE "\bdestroyStreamRead\(" src/WConverhpServer.mjs | grep -vE ":\s*(//|\*)"   # 須為 8: 定義 1、使用 7(應用端之串流只由此函數關閉)
grep -nE "\bdropStreamRead\b" src/WConverhpServer.mjs | grep -vE ":\s*(//|\*)"       # 須為 2: 定義 1、procDownload 1
grep -nE "\bisStreamRead\(" src/WConverhpServer.mjs | grep -vE ":\s*(//|\*)"        # 須為 2: 定義 1、destroyStreamRead 1
grep -nE "\bcountErrorListener\(" src/WConverhpServer.mjs | grep -vE ":\s*(//|\*)"  # 須為 3: 定義 1、holdStreamRead 2(呼叫 on 之前與之後)
grep -n "EventEmitter\.prototype\.on\.call(" src/WConverhpServer.mjs              # 須為 1: holdStreamRead
grep -n "source: streamRead" src/WConverhpServer.mjs                                # 須為空: 來源不直接交給 hapi
grep -n "stream.pipeline(streamRead, counter" src/WConverhpServer.mjs               # 須為 1
```

**站點表**

| 站點 | 經過之路由 | 作法 | 狀態 |
|---|---|---|---|
| `takeStreamRead`(`procApp` 之 `funTake`) | 三條下載路由與 `HEAD` | 交出之當下讀取 `streamRead` 並經 `holdStreamRead` | **已套** |
| `destroyStreamRead` | `/dwgfn` 之成功回應;三條下載路由(含 `HEAD`)之錯誤封包;`HEAD` 之成功回應 | 取 `destroy` 之前先經 `holdStreamRead`(交出時已掛者不重複掛) | **已套** |
| `dropStreamRead`(`procApp` 之 `funDrop`) | 三條下載路由與 `HEAD` | 未採用之串流經 `destroyStreamRead` 關閉 | **已套** |
| `buildDownloadSource` 之計數串流 | `/dwgf`、`/dw` 之本體 | `stream.pipeline` | 不另掛 |

**機械化保護**:`test/api-downloadStreamFail.test.mjs`(229 案:串流種類、其方法之異常、交出之方式 × 取檔名、`HEAD`、三條路由與 `HEAD` 之錯誤封包、下載本體;`streamRead` 與 `on` 之讀取次數、監聽數、未採用之串流;每案皆確認其後之請求得正確回應;另有對照案驗本檔之鑑別力)、`test/unit-ruleSites.test.mjs` 之 R40(站點與先後)、R36(`callStreamRead` 之判法)與 R1(`takeStreamRead` 於 `attempt` 內讀取)。

---
