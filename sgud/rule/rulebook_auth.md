# 規則帳本:請求之驗證

本檔由 `rulebook_access.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

### R38 驗證通過前不得讀入、解壓、解析請求本體,不得發事件(2026-12-23)

**狀態:2026-12-23 新立並套用(需求出處:跨套件盤查〔HTTP 路由〕);2026-12-24 補第 9～11 點(超限本體、元素數、單檔大小)、第 2 點之 `override` 與 `allow`、第 9 點之過大宣告值,以及第 12、13 點(自建伺服器之未命中請求、收取時未預期之例外),缺口 0**

**規則**
1. **順序固定**:`admit`(呼叫 `verifyConn`)→ 收本體 → 解析 → 參數檢核 → 接聽者 → 副作用。`verifyConn` 被呼叫當下,請求本體須為尚未被讀取之串流。
2. **五條 POST 路由之 hapi 本體設定一律經 `payloadOf`,只得為 `output: 'stream'` 加 `parse: false`**。`parse: true` 會使 hapi 於 handler 之前就讀入、解壓並解析本體,等於驗證前處理。`failAction` 只得為預設之 `'error'`,不得以函數於驗證前自行處置或發事件;外部伺服器之 `ignore`、`log` 會使處理失敗之請求以空的 payload 進入 handler。`override` 與 `allow` 亦須明給:`parse: false` 時 hapi 仍解讀 `Content-Type`,不合格式或不在 `allow` 者於驗證之前即收下本體並回 400、415。各鍵皆於路由層明給,不給者取外部伺服器之 `routes.payload`。
3. **`admit` 通過之前 0 則事件**;唯一例外為 `verifyConn` 自身拋錯之診斷(`verifyConn error for apiType[…]`,屬應用端之缺陷)。
4. **收至記憶體者只有 `readBody`**(`/main` 與控制類三路由共用;`/slc` 落檔而另有其 `receive`),**解析控制類本體者只有 `parseControlPacket`**(經 `readControl`)。各路由讀取欄位一律寫 `get(rc.inp, '<欄>', <預設>)`:`api-hostileRequestJson` 之欄位軸由此寫法自原始碼掃出,寫法不同者會漏列。
5. **控制類路由之本體上限為固定值與 `opt.sizeMsg` 之小者**:`/ulctr` 16MB、`/dwgfn` 與 `/dw` 64KB。`/ulctr` 最大之本體為切片雜湊清單,每片約 36 位元組,16MB 約可容 46 萬片,以預設 `sizeSlice` 計約 450GB 之檔案;更大者須前後端一併加大 `sizeSlice`。
6. **不解壓**:控制類路由之 `Content-Encoding` 有給而非 `identity` 者為無效封包。本套件之前端從不壓縮請求本體。
7. **由套件自行解析後,接受之範圍不得比 hapi 寬鬆**(見下方結果表);名為 `__proto__` 之鍵(含以跳脫表達者、任一層)一律拒絕,與 hapi 所用之 `@hapi/bourne` 相同。以原文比對而非 `JSON.parse` 之 reviver:後者對每一鍵呼叫一次,較大之切片雜湊清單實測慢約 10 倍且記憶體倍增。
8. **無效封包之原因為固定詞彙**(`readControl` 只轉出六種字串;2026-12-29 加入 `body is not valid UTF-8`:本體一律嚴格解碼,不以替代字元續行;BOM 不去除,帶者非 JSON,與 `/main` 一致),不轉出引擎之訊息:後者帶本體片段。
9. **本體之大小上限亦於 `admit` 之後才判定**(2026-12-24;規格〈服務端之檢測原則〉D3)。hapi 之 `payload.maxBytes` 只憑標頭即於 handler 之前收下並丟棄超限本體再回 413,未通過驗證者亦然;故五條 POST 路由一律給 `Number.MAX_SAFE_INTEGER`(hapi 不收 `Infinity`),改由本套件判定。給 `serverHapi` 時,此 413 為一般回應而不是 hapi 之 Boom:宿主於 `onPreResponse` 以 `isBoom` 統一改寫錯誤者不會收到,須改看狀態碼。
   - 未通過驗證 → 立即回 `permission denied`,不收本體(不論大小與 `Content-Type`)。
   - `Content-Length` 大於 `Number.MAX_SAFE_INTEGER` → 於驗證之前即回 413 並關閉連線,不收本體(路由層之 `extOver`,`onPreAuth`);hapi 不收更大之 `maxBytes`,不攔截者由 hapi 收下本體後才回 413。路由之擴充一律於路由層設定,不得於外部伺服器以 `server.ext` 註冊(會套到其其他路由;自建伺服器另見第 12 點);外部伺服器以 `routes.ext.onPreAuth` 設定者須併入而排在前面,因 hapi 以路由層者整組取代。宿主自己以 `server.ext` 註冊者由 hapi 合併,不受影響。
   - 外部伺服器以 `server.rules` 之處理函數回傳 `ext.onPreAuth` 者**不作用於五條 POST 路由**(`GET /dwgf` 與宿主自己之路由不受影響):其結果於 hapi 註冊路由時才算出,本套件無從事先併入。宿主須改以 `routes.ext` 設定或以 `server.ext` 註冊。JSDoc 與 README 載明,`api-overLimit` 釘住現況。
   - 已通過而超限 → 收下並丟棄(`drainPayload`:不存、不解壓、不解析),收完或滿 60 秒(內部常數 `msDrain`)即回 413(`replyOver`,狀態碼、本體、訊息同 hapi)。帶 `Content-Length` 者以 `refuseOver` 判定,不帶者計數,兩者共用同一個丟棄收尾。
   - 判定順序:`admit` → 大小 → `refuseUpload` → 參數檢核 → 單檔大小 → 接聽者 → 副作用。`/slc` 以標頭即可判定超限者不開寫入串流。
   - 計時器於收完、斷線、出錯時皆清除;丟棄終結後之連線錯誤不另發事件。未超限而傳送緩慢或停住之已驗證請求不設時限(既有行為,避免大檔傳輸中斷)。
10. **`/main` 封包之元素數有上限**(2026-12-24;`opt.maxNodes`,預設 5,000,000):由 wsemi `u8arr2obj` 於解析之前計數。只限位元組數時,大量極小元素之封包解析後之記憶體可為本體之數十倍。超過者 `too many elements in payload`、不可重試、恰一則事件、`execute` 0 次;以 wsemi 之完整訊息(`msgOverNodes`)且狀態為失敗辨識,字串由 `api-maxNodes` 釘住。無效之選項值須先換為預設再交出:wsemi 對無效值一律回失敗。
11. **單檔大小上限 `opt.maxSizeUpload`**(2026-12-24;未給為不限):`check-total-hash` 之 `fileSize`,與 `/slc`、`merge-slices-push` 之切片總數(`ceil(maxSizeUpload / sizeSlice)`,以片計故至多多出不足一片)。超過者 `file is too large`、不可重試、0 則,先於接聽者判定與任何落檔。無效值之處置見 R26。

12. **自建伺服器之未命中請求於收取本體之前即回應**(2026-12-24):方法或路徑未命中任何路由者 404,路徑不合法者 400;狀態碼、本體、標頭(含 CORS)同 hapi 對同一請求之回應,只有本體未收完者之 `connection` 為 `close`。不呼叫 `verifyConn`,0 則事件。
   - 與 hapi 自身不同者二:①**帶本體之 `OPTIONS`**(`Content-Length` 非 0 或有 `Transfer-Encoding`,判定唯一出處 `hasBody`)不是預檢,而自建伺服器別無 `OPTIONS` 之路由,故同未命中者回 404(hapi 內建之預檢路由先收下整個本體才回應);②**請求目標不含路徑者**一律 400(hapi 對沒有路由之方法為 404)。
   - 外部 `serverHapi` 只註冊 `extNoPath`:只處置請求目標不含路徑者(不屬宿主之任何路由)而回 400,其餘一律放行。
   - 作法:`startServer` 內以 `server.ext('onRequest', extMiss)` 註冊,`extMiss` 以 `server.match` 判定,未命中或拋錯即 `takeover()`。hapi 自己即時回 400 而不收本體者(請求目標無法解析)放行。
   - **`extMiss` 只得註冊於自建伺服器**:`server.ext` 為伺服器層,註冊於外部 `serverHapi` 即作用於宿主之其他路由;外部伺服器之未命中請求由宿主負責。
   - 不得以 `method` 為 `*` 之收尾路由為之:先於 hapi 內建之跨域預檢路由命中,預檢即失效。
   - 不得改變:預檢(不帶本體)、`HEAD`、靜態檔、六條 API、不帶本體之未命中請求。
13. **收取本體之函數拋出未預期之例外後不再收取**(2026-12-24;`readBody`、`/slc` 之 `receive`):其後到達之本體不得再計數或 `reject`(`bAbort`),否則該 promise 已無人等待而成為未處理之 rejection;剩餘本體經 `drainPayload` 收完(至多 60 秒)才回應,使仍在傳送之前端收得到。`/slc` 回固定訊息並發一則事件(R17);收進記憶體之四路由向外拋出而由 hapi 回其 500、0 則事件(既有行為)。`drainPayload` 自身失敗者不得掩蓋原例外,亦不得留下計時器;計數超限處之 `drainPayload` 失敗者仍回 413。

**why**:控制類三路由原為 hapi 之 `parse: true`,而 `/main`、`/slc` 早已先驗證後收取,三者為同一規則之未套站點。未通過驗證之請求仍耗用伺服器之記憶體與運算(壓縮本體尤其不成比例);解析失敗者另由 `failPayload` 於驗證前發 `error` 事件,使未通過驗證者得以左右應用端之紀錄。

**盤點指令**
```bash
grep -nE "^\s*(parse: (true|false)|output: 'stream'|failAction:)" src/WConverhpServer.mjs   # 須為 parse: false ×1、output: 'stream' ×1、failAction: 'error' ×1(皆在 payloadOf); parse: true 0 處
grep -nE "override: mime|allow: mime|ext: extOver|isOver\(|settings\.routes\.ext\.onPreAuth" src/WConverhpServer.mjs   # 須為 10 行: override ×1、allow ×1(payloadOf); ext: extOver ×5(五條 POST 路由); isOver ×2(refuseOver、extOver; 定義為箭頭函數不計); 外部伺服器之 onPreAuth 併入 ×1
grep -nE "await (admit|readBody|readControl)\(|req\.payload\.pipe\(|payload: payloadOf\(" src/WConverhpServer.mjs   # 依行號: 每條路由之 admit 皆早於其收取(readBody / readControl / pipe); admit ×6、readControl ×3、readBody ×2(/main 與 readControl 內)、pipe ×2(readBody 與 /slc)、payloadOf ×5(octet-stream ×2、json ×3)
grep -nE "maxBytes: |await refuseOver\(|drainPayload\(|\.code\(413\)" src/WConverhpServer.mjs | grep -v "//以下"   # maxBytes: 一處而為 maxBytesOff(payloadOf); refuseOver ×2(readBody 開頭、/slc 與 admit 同一行); drainPayload ×6(定義; 超限: refuseOver、readBody 與 /slc 之計數; 收取時未預期之例外: readBody、/slc); .code(413) ×1(replyOver)
grep -nE "= refuseSize\(|^let msgOverNodes|=== msgOverNodes" src/WConverhpServer.mjs   # refuseSize ×2(/ulctr 與 /slc, 皆先於 requireListener); msgOverNodes ×2(定義與 /main 之辨識)
grep -nE "server\.(ext|match)\(|function startServer|pmStart = startServer|method: '\*'" src/WConverhpServer.mjs   # server.ext ×2(extMiss 於 startServer 內、extNoPath 於 serverHapi 之分支)與 startServer 之定義 ×1、呼叫 ×1(只於非 serverHapi 之分支); server.match ×1(extMiss); method: '*' 0 處
grep -nE "^[^/]*(JSON\.parse\(|parseControlPacket\()" src/WConverhpServer.mjs         # JSON.parse 1 處(parseControlPacket 內); parseControlPacket 2 處(定義 + readControl)
npx mocha test/api-verifyBeforeBody.test.mjs                                          # 行為表: 路由由伺服器之路由表列舉而與 test/tools/api-axes.mjs 之 allRoutes 比對, 漏列即紅
```

**站點表**(6 路由 + 外掛模式 + 自建伺服器之未命中請求;皆已套)。上限一律於 `admit` 之後由本套件判定(第 9 點),hapi 之 `maxBytes` 不作為上限

| 站點 | 本體 | 收取(於 `admit` 之後) | 上限(超過回 413) | 解析 |
|---|---|---|---|---|
| `/main` | 封包 | `readBody` | `sizeMsg` | `u8arr2obj` 嚴格模式(R3),另限 `maxNodes` |
| `/ulctr` | JSON | `readControl` | `min(sizeMsg, 16MB)` | `parseControlPacket` |
| `/slc` | 切片 | 該路由之 `receive`(串流落檔,R37) | `sizeSlice` | 不解析 |
| `/dwgfn` | JSON | `readControl` | `min(sizeMsg, 64KB)` | `parseControlPacket` |
| `/dwgf` | 無(GET,參數在 query) | 不觸碰 `req.payload` | — | — |
| `/dw` | JSON | `readControl` | `min(sizeMsg, 64KB)` | `parseControlPacket` |
| `serverHapi` 外掛模式 | 同上六路由 | 同上 | 同上;`maxBytes`、`timeout`、`output`、`parse`、`override`、`allow`、`failAction` 於路由層明給,外部伺服器之 `routes.payload` 所設者不影響(`api-overLimit` 以 `failAction` 為 `ignore`、`log` 與 `allow` 為 `application/json` 三種伺服器驗);外部伺服器之 `routes.ext.onPreAuth` 照常執行 | 同上 |
| 自建伺服器之未命中請求 | 任意 | 不收取(`extMiss`,第 12 點) | — | — |

**驗證前即被拒絕之情形(只憑請求行與標頭;不收本體、本體未收完者於回應後關閉連線、`verifyConn` 不被呼叫、0 則事件)**:①`Cookie` 標頭不合格式者,由 hapi 回 400(六路由皆然;hapi 於驗證之前即解析 cookie,本套件不改其設定);②`Content-Length` 大於 2^53−1 者,由本套件之 `extOver` 回 413;超過 2^64−1 者由 Node 於剖析標頭時即回 400,不進入 hapi;③自建伺服器之未命中請求與帶本體之 `OPTIONS`,由本套件之 `extMiss` 回 404 或 400(第 12 點);④`Host` 標頭不合格式者(如含空白或 `@`),由 hapi 回 400(兩種建立方式、六路由皆然,本套件不改);⑤請求目標不含路徑者,由本套件回 400(兩種建立方式皆然,第 12 點)。`Content-Type` 不合格式、不為外部伺服器所收者,2026-12-24 起於五條 POST 路由皆不再於驗證之前被拒:`/main`、`/slc` 不看其值,控制類三路由於驗證之後判定。

**刻意不套(2026-12-24)**

| 對象 | 理由(可挑戰) |
|---|---|
| 前端解析伺服器回應之 `u8arr2obj` 不設 `maxNodes` | 回應來自前端自己所連之伺服器,不是不可信之來源;設限會使既有之大量資料回應失敗 |
| `check-slices-hash` 不判 `maxSizeUpload` | 只比對既有切片之雜湊、不落檔;清單已受 16MB 本體上限限制 |
| 控制類三路由之 `JSON.parse` 不限元素數 | 已知限制 L6 |
| 外部 `serverHapi` 之未命中請求(請求目標不含路徑者除外,見第 12 點) | 屬宿主之其他路由或其自訂之處置,本套件不得介入 |
| 60 秒之丟棄時限不設公開選項 | 只影響已通過驗證而違反上限者何時得到 413,不影響合法請求 |

**控制類三路由之結果表**(三路由逐格相同;「改前」為 hapi `parse: true`)

| 請求 | 改前 | 改後 |
|---|---|---|
| `Content-Type` 未給、`application/json`(含參數、不分大小寫)、`application/<x>+json` | 接受 | 接受 |
| `text/plain`、`text/json`、`application/octet-stream` | 本體為字串或 Buffer 而進入路由,回參數錯誤(不可重試),0 則 | 無效封包 + 一則 |
| `application/x-www-form-urlencoded` | 解析為欄位而**接受** | 無效封包 + 一則 |
| `multipart/form-data`、其他媒體類型、不合格式、重複 `charset` | 無效封包 + 一則 | 無效封包 + 一則 |
| `Content-Encoding` 未給、空字串、`identity` | 接受 | 接受 |
| `gzip`、`deflate` | 解壓後接受 | 無效封包 + 一則 |
| 其他值(未知之編碼、多重編碼) | 不解壓、以原文解析 | 無效封包 + 一則 |
| 空本體、`null`、陣列、數字、字串、布林 | 進入路由,回參數錯誤(不可重試),0 則 | 無效封包 + 一則 |
| `{}` | 參數錯誤(不可重試),0 則 | 同改前 |
| 截斷之 JSON、BOM 起首、含 `__proto__` 鍵 | 無效封包 + 一則 | 無效封包 + 一則 |
| 含無效 UTF-8 位元組之本體(2026-12-29) | 以替代字元續行 | 無效封包 + 一則 |

「無效封包」皆為 HTTP 200 + `Return-Type: error` + `invalid request packet`(不標示 retryable)。改後之無效封包於驗證通過後才判定,故先發一則 `handler` 事件(改前於 handler 之前即被 hapi 拒絕者為 0 則),與 `/main` 相同。

**被拒者之連線**:驗證未通過即回應,不讀完本體;hapi 對未讀完之本體於回應帶 `Connection: close`。前端若仍在傳送較大之本體,可能於讀到回應前先收到連線重設(進重試鏈),`/main`、`/slc` 一直如此,控制類三路由改後相同。`/dwgfn`、`/dw` 之本體至多 64KB,實測皆收得到 `permission denied`;`/ulctr` 只有切片數極多時之 `check-slices-hash` 才會較大,而其前之 `check-total-hash` 本體很小,權限不足者於該請求即得知。通過驗證者一律讀完本體才回應(含 `upload is unavailable`,故 `/ulctr` 之 `refuseUpload` 位於 `readControl` 之後),連線得以沿用。

**使用端須知**:`verifyConn` 所收之 `req.payload` 於各 POST 路由皆為未讀取之串流(控制類三路由原為已解析之物件),判定須以標頭與 query 為之,不可讀取本體。

**測試對照**:`api-overLimit`(五條 POST 路由之超限:本體未送完即得 `permission denied`、停住者於時限後得 413、丟棄期間斷線、不留暫存檔;攔截 60 秒計時器而不真的等待,R30;另含 `Content-Type` 之寫法 × 帶與不帶 `Content-Length`、過大之宣告值、不合格式之 `Cookie`、外部伺服器之 `routes.payload` 與 `routes.ext`、`server.rules` 之現況、413 不為 Boom)、`api-missRoute`(未命中與不合法之路徑 × 四種本體 × 三種 CORS 設定,以設定相同之純 hapi 伺服器為對照;伺服器端收到之位元組數;預檢、`HEAD`、靜態檔不變)、`api-replyFixedMessage`(收取時未預期之例外:不掛 `unhandledRejection` 監聽之子行程 × 五條 POST 路由)、`api-maxNodes`、`api-maxSizeUpload`、`api-verifyBeforeBody`(六路由 × 兩種建立方式 × 五種本體;限制記憶體之子行程)、`api-controlBody`(上限邊界與結果表逐格)、`api-abortDuringAdmit`(等待驗證期間與收取途中中斷、路由之本體設定)、`api-payloadParseFail`、`api-mainMaxBytes`、`unit-ruleSites` 之 R38(站點與位置鎖)。

---
