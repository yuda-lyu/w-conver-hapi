# 規則帳本:破壞性變更紀錄

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## 破壞性變更紀錄

| 日期 | 情境 | 舊行為(2.1.8) | 新行為 | 可能受影響者 |
|---|---|---|---|---|
| 2026-10-14 | 應用端(execute、upload)或 getToken 以帶 `reason: 'cancelled'` 之物件拒絕 | 以 `''` 拒絕、0 則、不重試 | 以原值拒絕(getToken 之 Error 為其訊息)、每次嘗試一則、照常重試 | 依賴空字串者;等待時間依 retry 次數變長 |
| 2026-10-14 | 應用端或 getToken 以 `{ response: { status: 413 } }` 形之物件拒絕 | 不重試(1 則) | 照常重試 | 等待時間依 retry 次數變長 |
| 2026-10-14 | 宿主設 `axios.defaults.validateStatus` | 影響本套件之成敗判定(如 404 之下載被當成功並落檔) | 不再影響(本套件明給) | 刻意以全域設定放寬本套件狀態碼者 |
| 2026-10-14 | 非本套件之 2xx 下載回應(無 `Content-Disposition`:網址誤指 SPA 主機、代理錯誤頁) | resolve、本體落檔為 `unknown` | 以 `invalid download response from server` 拒絕、每次一則、照常重試、不落檔 | 外部 serverHapi 未曝露 `Content-Disposition` 之跨來源瀏覽器 blob 下載(JSDoc 本已載「download會失效」)由「以 unknown 檔名交出」改為失敗 |
| 2026-10-14 | upload 之雜湊計算失敗(輸入讀取失敗) | 以原始錯誤物件拒絕、0 則 | 一則事件 + `classifyFailure` 之訊息(字串)、不重試、不送出請求 | 以 `instanceof` 判此錯誤者 |
| 2026-10-14 | getToken 以惡意值拒絕 | 行程結束(未處理之 rejection)或呼叫永不 settle | 每次一則、照常重試、以原值拒絕 | — |
| 2026-10-14 | getToken 回 thenable 解出 undefined/null | 送 `Bearer undefined` | 送空 token(同原生 promise) | — |
| 2026-10-14 | 伺服端:應用端以惡意值拒絕 | 裸 HTTP 500、伺服器 0 則 | 錯誤封包 `output can not be serialized` + 一則事件 | — |
| 2026-11-19 | 建構選項(前端 `apiName`/`getToken`/`tokenType`/`sizeSlice`/`timeout`/`retry*`/`onTrace`/`url`、伺服端 `apiName`/`useInert`/`pathStaticFiles`/`pathUploadTemp`/`tokenType`/`sizeSlice`/`sizeMsg`/`corsOrigins`/`delayForSlice`)或呼叫參數(`cbProgress`、`opt.headers`、`opt.fdDownload`)為已撤銷之 Proxy、拋錯之 `Symbol.toStringTag` 等不可讀值 | 建構子或入口拋出原生 `TypeError`(判斷函數拋錯逸出;前端之 `cbProgress`/`opt.headers` 為不拋出之拒絕,值為該 `TypeError`、0 則事件) | 依「無效值」之既有契約處置:取預設,或 R26 之收緊並告知(`useInert`、`corsOrigins` 發一則事件),`fdDownload` 入口拒絕 + 一則事件;建構子不拋(R11) | 依賴「不可讀選項使建構子拋出」者(wsemi 1.9.69 之判斷函數回布林所致,非本套件主動變更) |
| 2026-11-19 | 包裝物件(`new String`/`new Number`/`new Boolean`)作為下載欄位(`filename`/`fileType`/`fileSize`)、`streamRead`、建構選項、`fdDownload` | 被視為字串/數值/布林(舊判斷函數收包裝物件):`/dw` 檔名等被接受;`streamRead` 之 String 包裝物件以其原始值為本體 | 視同非該型別之值(W-20):必要欄位 `invalid <欄位>`、選用之 `/dwgf` filename 視為未給、選項取預設、`fdDownload` 拒絕;`streamRead` 之 String 包裝物件走物件之 JSON 具體化(本體為 `"abc"` 含引號) | 以包裝物件交出上列值者(本套件 `src/`、`test/` 改動前 0 處) |
| 2026-11-19 | 應用端交出之值含 `Symbol.toStringTag` 讀取即拋錯者(頂層或巢狀):execute 輸出與拒絕值、upload 合併消費結果、前端 `execute` 之 `input` | wsemi 1.9.69 之判斷函數不再拋錯,若無探針則被靜默序列化為其可見之鍵(宣稱成功) | 與 wsemi 1.9.68 行為相同:`output can not be serialized` / `input can not be serialized: unreadable value: …` + 一則事件(R32 之探針補回) | 無(本欄記錄「未變」,供對照) |
| 2026-12-03 | `verifyConn`、`getToken`、`cbProgress`、`onTrace` 為只壞 `has` 陷阱之函數 Proxy,或偽造 `Symbol.toStringTag` 之函數(wsemi 1.9.96 起相依變更) | 視為非函數(取預設、拒絕或不通知) | 視為函數而使用(R32、dspec F1) | 實務上無(合成之形狀) |
| 2026-12-03 | download 事件之 `streamRead.destroy` 為 accessor | 讀兩次,呼叫第二次讀到者 | 讀一次,呼叫判定過之值(dspec K4) | 實務上無 |
| 2026-12-03 | download 事件之 `streamRead.pipe` 為 async generator 函數或只壞 `has` 陷阱之函數 Proxy | 不像串流 → JSON 具體化(通常 `fileSize mismatch`) | 像串流 → `invalid streamRead`(`streamRead must be a readable stream…`),並呼叫其 `destroy` | 實務上無(合成之形狀) |
| 2026-12-03 | 已撤銷之函數 Proxy、async generator 函數、讀標籤即拋之函數、`get` 陷阱拋錯之函數 Proxy 作為上列回呼或下載串流之方法 | 同現行(非函數) | **未變**:`isfun` 於 wsemi 1.9.96 改為 `true`,本套件以 `isCallbackFun` 與可讀判定維持原行為(R36) | 無(本欄記錄「未變」,供對照) |
| 2026-12-22 | 伺服端 `pathUploadTemp` 有給而無效(非字串、空字串、只含空白、含 NUL) | 靜默退回 `./uploadTemp` | 不寫任何資料夾、一則建構期事件、上傳相關請求以 `upload is unavailable` 拒絕且標示不可重試(R26) | 以空字串表示「用預設」者(改為不給或給 `null`) |
| 2026-12-22 | nodejs 下載之目標檔正被他行程開著(Windows) | 就地覆寫成功(讀取方可讀到半截內容) | 有限重試改名約 3 秒,仍占用即該次嘗試失敗(進重試鏈),舊檔不動(R37) | 於下載期間持續開著目標檔者 |
| 2026-12-22 | nodejs 下載之 `fdDownload` 只含空白或含 NUL | 進入下載而失敗(進重試鏈),或於 Windows 建出名稱為空白之資料夾 | 入口拒絕 + 一則事件(既有之固定訊息),不重試 | 實務上無 |
| 2026-12-22 | 暫存夾內接收中之切片名 | `<packageId>_<序號>`(與完成者同名) | `slc-<packageId>_<序號>-<隨機識別>.tmp`,收妥後才為 `<packageId>_<序號>`(R37) | 自行讀取暫存夾而以「同名存在」判斷「開始接收」者 |
| 2026-12-22 | 檔名淨化:`NUL .txt`、`COM0`／`LPT0`、`CONIN$`／`CONOUT$`、上標數字之裝置名、孤立代理碼元 | 原樣交出 | 前置 `_`(代理碼元換為 `_`)(R19) | 以此等名稱存檔者 |
| 2026-12-23 | `/ulctr`、`/dwgfn`、`/dw` 之本體上限 | `sizeMsg`(預設 100MB) | `sizeMsg` 與固定上限(16MB、64KB、64KB)之小者,超過回 413(R38) | 切片數逾約 46 萬片之上傳(須加大 `sizeSlice`);自行對此三路由送大本體者 |
| 2026-12-23 | 同三路由之 `Content-Encoding`(非 `identity`)、`Content-Type`(`application/x-www-form-urlencoded`、`text/*`、`application/octet-stream`)、頂層非物件之本體 | 解壓或解析後接受,或回參數錯誤 | `invalid request packet` + 一則事件(R38 之結果表) | 不經本套件前端而自行組請求者 |
| 2026-12-23 | 同三路由之無 `Content-Length` 而超過上限者 | 連線中斷 | 讀完丟棄後回 413(同 `/main`、`/slc`) | — |
| 2026-12-23 | 同三路由之無效封包 | 於 `verifyConn` 之前即回應並發 `error` 事件,不發 `handler` 事件 | 於驗證通過後才判定:未通過者 `permission denied`、0 則;通過者先發 `handler` 事件(R38) | 以 `error` 事件計數未授權請求者 |
| 2026-12-23 | `verifyConn` 之 `req.payload`(同三路由);外部 `serverHapi` 上讀取此三路由 `request.payload` 之擴充 | 已解析之物件 | 未讀取之串流,不可消耗(R38) | 以本體內容判定權限者(改以標頭或 query) |
| 2026-12-23 | 同三路由未通過驗證而本體仍在傳送者 | 收得到 `permission denied` | 本體較大時可能先收到連線重設(同 `/main` 一直以來之行為) | 切片數極多之上傳途中失去權限者 |
| 2026-12-24 | 瀏覽器內選檔後檔案被刪除或清空,而頁面未讀過其大小 | 以 0 位元組上傳完成並回報成功 | 以讀取錯誤之訊息(字串)拒絕、一則事件、不重試、不送出請求(R29) | 無(原結果為錯誤之成功) |
| 2026-12-24 | 上傳途中檔案被刪除、清空、縮短、增長或改寫 | 以網路錯誤之訊息、依 `retryUpload` 重試至次數用盡 | 以讀取錯誤之訊息拒絕、一則事件、不重試(R29) | 檔案只是短暫被鎖住者亦不再重試 |
| 2026-12-24 | `/slc` 標頭 `chunk-index`、`chunk-total` 與 `merge-slices-push` 之 `chunkTotal` | 收 `1e3`、`5.0`、`+1`、`05`、十六進位、超出安全整數者與序號不小於總數者 | 只收十進位整數字面之安全整數,序號須小於總數;不合者 `invalid chunkIndex｜chunkTotal …`、不可重試、不落檔(R4) | 不經本套件前端而自行組請求者 |
| 2026-12-24 | 三則回前端之錯誤訊息:`mode` 不合、切片寫入失敗、切片接收中斷 | 帶請求值、序號、識別或底層訊息 | 固定文字 `invalid mode in payload`、`write chunk error`、`receive chunk error`(R17);`error` 事件之文字不變 | 以訊息文字判斷者 |
| 2026-12-24 | `/main` 封包之元素數 | 不限(只限位元組) | 逾 `maxNodes`(預設 5,000,000)者 `too many elements in payload`、不可重試、一則事件(R38) | 單次 `execute` 送出大量紀錄者(改用型別陣列、分批,或調高 `maxNodes`) |
| 2026-12-24 | `verifyConn` 所回之 Promise 逾 10 秒才落定 | 照等 | `permission denied` + 一則事件(`checkTimeoutMs`,R12) | 驗證須逾 10 秒者(調高 `checkTimeoutMs`) |
| 2026-12-24 | `verifyConn` 未給 | 無提示 | 建構時於 console(或 `funLog`)提示一次(R26) | 比對 console 輸出或計數 `funLog` 者(給 `verifyConn: () => true`) |
| 2026-12-24 | 帶 `Content-Length` 而本體超過上限 | 於 `verifyConn` 之前即回 413,不觸發 `verifyConn` 與 `handler` 事件 | 驗證後才判定:未通過者 `permission denied`,本體較大時前端可能先收到連線重設,兩者皆照重試原則重試;通過者觸發 `verifyConn` 與 `handler` 後得 413(R38) | 以 413 判斷而未通過驗證之前端;計數 `verifyConn`、`handler` 者 |
| 2026-12-24 | 同上之 413(外部 `serverHapi`) | hapi 之 Boom | 一般回應(狀態碼、本體、訊息相同;R38) | 於 `onPreResponse` 以 `isBoom` 統一改寫錯誤者(改看狀態碼) |
| 2026-12-24 | `Content-Length` 大於 2^53−1 | hapi 於收下本體後回 413 | 不收本體,立即回 413 並關閉連線;仍不呼叫 `verifyConn`(R38) | 無(不是合法之請求) |
| 2026-12-24 | `/main`、`/slc` 之 `Content-Type` 不合格式;外部 `serverHapi` 以 `routes.payload.allow`、`failAction` 篩選者 | 於 `verifyConn` 之前即回 400、415,或以空的 payload 進入處理函數 | 不看 `Content-Type`:未通過驗證者 `permission denied`,通過者照常受理(R38) | 不經本套件前端而自行組請求者;以外部伺服器之 `routes.payload.allow` 限制本套件路由者 |
| 2026-12-24 | 建構選項 `port`、`sizeSlice`、`sizeMsg`、`delayForSlice` 為十六、八、二進位字串(`'0x10'` 等) | 轉為數值採用 | 視為無效而取預設(R4) | 以此寫法給值者 |
| 2026-12-24 | 執行參數類選項(`maxSizeUpload` 除外)之存取器拋錯 | 建構子拋出該錯誤 | 視為無效而取預設(R4) | 實務上無 |
| 2026-12-24 | `check-total-hash` 之 `fileSize` 為十六、八、二進位字串 | 轉為數值採用 | `check-total-hash: invalid fileSize in payload`(R4) | 不經本套件前端而自行組請求者 |
| 2026-12-24 | 自建伺服器之未命中請求(方法或路徑不合、路徑不合法)而帶本體 | hapi 收完整個本體才回 404 或 400,連線得以沿用 | 不收本體即回同一回應,本體未收完者關閉連線(R38);仍在傳送之前端可能先收到連線重設 | 不經本套件前端而自行組請求者;`url` 或 `apiName` 設錯之前端(原得 404,現可能為網路錯誤) |
| 2026-12-24 | 帶本體之 `OPTIONS`(自建伺服器) | hapi 收完整個本體後依其預檢規則回應 | 不收本體即回 404(R38 第 12 點) | 無(瀏覽器之預檢不帶本體) |
| 2026-12-24 | 請求目標不含路徑(如 `scheme://host`;兩種建立方式) | 由 hapi 處置,沒有路由之方法為 404 | 一律 400(R38 第 12 點) | 無 |
| 2026-12-24 | 外部 `serverHapi` 以 `server.rules` 之處理函數回傳 `ext.onPreAuth` | 作用於本套件之全部路由 | 不作用於五條 POST 路由(R38 第 9 點) | 以此法限制本套件路由者(改以 `routes.ext` 設定或以 `server.ext` 註冊) |
| 2026-12-23 | `upload` 事件之輸入 | `{ from, filename, filenameSafe, path }` | 另帶 `token`,為不可列舉之欄位(`withToken`):以 `input.token` 取得,展開、JSON 化、列印、序列化皆不含 | 無(把輸入原樣回覆或印出之既有應用端不會因此交出憑證) |
| 2026-12-25 | `merge-slices-push`、`merge-slices-get` 時合併檔、`.done`、`.error`、`.q<隊列>.ro` 暫時讀不到(權限、占用、開檔數過多) | 視為不存在:依站點重新合併、刪除 `.done`、改寫已儲存之結果而再次觸發 `upload`,或回終結之失敗 | 該次請求失敗(前端得 `merge-slices-push failed`、`merge-slices-get failed`),一則 `error` 事件(固定訊息)與一則診斷(帶 `errCode`),合併檔、切片與已儲存之結果不動;恢復後重送即得正確結果。查詢途中之驗證讀不到合併檔或寫不進 `.done` 者同此(原回終結之 `merge slices failed`)。合併完成後讀不到者由伺服器重試約 3 秒,用盡才以 `merge slices failed` 結束(原不重試);合併完成後 `.done` 寫不進去者同樣重試,用盡亦不結束而由其後之查詢補寫(原以 `merge slices failed` 結束);每次重試前重新核對合併檔,期間被改動者仍以 `merge slices failed` 結束(R39、R37、R18) | 狀態長期讀不到者:合併受理後前端持續查詢而不以失敗結束(可給 `opt.signal`);不經本套件前端而自行組請求者須重送 |
| 2026-12-25 | 應用端於 `download` 事件交出之串流開啟或關閉失敗 | 見 R40 | 服務照常 | 無 |
| 2026-12-25 | `HEAD` 下載網址之狀態碼與標頭,來源為 HTTP 回應者 | 併入來源自帶之狀態碼與標頭 | 與 `GET` 相同,只含路由所給者 | 以 `HEAD` 讀取上游標頭者 |
| 2026-12-26 | 應用端於同一次 `download` 事件再次 `pm.resolve`,或 `pm.reject` 之後才 `pm.resolve`,且交出另一個串流 | 不採用,亦不關閉 | 不採用,並由本套件關閉(R40 規則 8) | 另行使用該串流者 |
| 2026-12-26 | `verifyConn` 回傳帶自訂 `Symbol.toStringTag` 之 Promise,或 thenable | 不等候,一律 `permission denied` | 同一般之 Promise 等候其結果(`checkTimeoutMs` 內):`true` 即放行,拒絕或逾時為 `permission denied` + 一則事件(R12) | 以此類值回傳驗證結果者:原一律被拒之請求可能通過,須確認其結果正確 |
| 2026-12-26 | `verifyConn` 回傳讀取 `then` 即拋錯之值 | `permission denied`、0 則事件 | `permission denied` + 一則事件(R12) | 實務上無(合成之形狀) |
| 2026-12-26 | 前端 `cbProgress` 所回傳之 Promise(含 thenable)遭拒絕 | 本套件不處置 | 同其同步拋錯:每次呼叫只報首次一則 `error` 事件,不影響結果、不等候(R13) | 以行程之 `unhandledRejection` 事件得知此類錯誤者(改用前端之 `error` 事件) |
| 2026-12-26 | `download` 事件交出之 Node 串流其 `pipe` 讀取拋錯 | 不關閉(取檔名與回錯誤封包者) | 關閉(R40 規則 5) | 實務上無(合成之形狀) |
| 2026-12-29 | 靜態檔網址指向上傳暫存夾本身或其內之項目 | 依一般靜態檔處置 | 同檔案不存在之 404(R41) | 以靜態網址取用暫存夾內檔案之前端頁面(改以 `download` 事件交出,或於 `upload` 事件複製到其他資料夾) |
| 2026-12-29 | 前端 `url` 給了而無效(非字串、空字串、非 http 或 https、含 `?` 或 `#`、含空白;nodejs 內之相對網址) | 非字串者與空字串視為未給,其餘於每次請求失敗 | 建構時以固定訊息拋錯(R26) | 以空字串表示「用預設」者(改為不給或給 `null`) |
| 2026-12-29 | 前端 `getToken` 所回之 Promise 逾 10 秒才落定 | 照等 | 該次嘗試以 `getToken timeout` 失敗:一則事件、照常重試(`tokenTimeoutMs`,R27) | 取得 token 須逾 10 秒者,如等候登入(調高 `tokenTimeoutMs`,或於 token 備妥後才建構前端) |
| 2026-12-29 | 前端 `download` 之 `fileId` 為含孤立代理對之字串 | nodejs 照送;瀏覽器下載管理器路徑以引擎之 `URIError` 拒絕、0 則 | 各環境一律入口拒絕:固定訊息、一則事件、不重試、不送出請求(R5) | 實務上無 |
| 2026-12-29 | 前端 `url` 含帳號或密碼(含相對網址者;兩者皆空如 `http://@host` 除外) | 受理 | 建構時以固定訊息拋錯(R26) | 於網址帶帳密者(移除,身分改由 `getToken` 交出) |
| 2026-12-29 | 瀏覽器內前端 `url` 為 `/` 而 `apiName` 以 `/` 起首 | 受理 | 建構時以固定訊息拋錯(R26) | 該組合者(`apiName` 去除起首之 `/`;伺服器端本就不能以該寫法註冊路由) |
| 2026-12-29 | `getToken` 取得之字串含不能放入 HTTP 標頭之字元(定位以外之控制字元、`0x7F`、`0xFF` 以上,含孤立代理對) | 受理;孤立代理對於網址內編碼拋錯、0 則 | 該次嘗試失敗:固定訊息、一則事件、照常重試,不送出請求(R26) | token 帶換行(如自檔案讀入者)、中文者(移除或先編碼) |
| 2026-12-29 | 應用端於 `execute`、`upload` 交出之值帶 `toJSON` 而其回傳 `undefined`、函數或 Symbol | `execute` 以 `invalid msg.output` 拒絕、兩端 0 則;`upload` 得 `undefined` | 對端收到 `null`(R6) | 無(原為錯誤之結果) |
| 2026-12-29 | 應用端以 `pm.resolve` 直接交出讀取 `then` 即拋錯之值 | 引擎之訊息回前端、伺服器 0 則 | `output can not be serialized` + 一則事件(R5);每個值之 `then` 多讀一次 | 實務上無(合成之形狀) |
| 2026-12-29 | `fileHash`、`package-id` 為 Windows 之裝置名(`CON`、`NUL`、`COM1` 等,不分大小寫) | 受理 | 各平台一律 `invalid fileHash in payload`、`invalid packageId in headers`,不可重試 | 不經本套件前端而自行組請求者 |
| 2026-12-29 | 控制類三路由之本體含無效 UTF-8 位元組 | 換成替代字元後受理 | `invalid request packet` + 一則事件(R38) | 不經本套件前端而自行組請求者 |
| 2026-12-29 | 合併查詢時 `.error` 存在而其內容暫時讀不到 | 回終結之 `merge slices failed`、伺服器 0 則 | 該次查詢失敗,一則事件(固定訊息),前端繼續查詢(R39) | 無(暫時讀不到者原使上傳提早失敗) |
| 2026-12-29 | `stop` 之返回時機 | 等待中之切片回應須等滿 `delayForSlice`;合併進行中即返回 | 切片回應立即送出、不啟動新合併、等候進行中之合併(合計至多約 5 秒),逾時一則事件(R42) | 於合併進行中停止而不欲等候者 |
| 2026-12-29 | `pathUploadTemp` 為指向既有資料夾之目錄連結 | 建構期一則錯誤事件、上傳失敗 | 同該資料夾,照常使用 | 無 |
| 2026-12-29 | 編碼前之不可讀值檢查改用 wsemi 之函數:大量資料之耗時 | — | 100 萬筆物件約多 3 秒,數千筆以內者數毫秒(R32) | 單次傳送數十萬筆以上物件者 |
| 2026-12-29 | 不可讀之值之原因文字(前端 `execute` 之拒絕值、`error` 事件) | `unreadable value: <拋出之訊息>` | `unreadable value: <固定詞彙>`(R32〈改用 wsemi 之差異〉) | 以該段文字判斷者 |
| 2026-12-29(2.1.90 之後) | 靜態檔途中有連結而其實際位置暫時取不到(占用等) | 依路徑與檔案識別判定 | 同檔案不存在之 404(R41);取得到後照常 | 無(暫時之情形) |
| 2026-12-29(2.1.90 之後) | 應用端於 `execute`、`upload` 重複呼叫 `pm.resolve` | 其後之值仍被讀取 `then`,其原因可改寫第一次之 `error` 事件 | 只採用第一次交出者,其後之值不讀取 | 無 |
| 2026-12-30(2.1.91 之後) | 傳送 `Buffer`、`DataView` 與 `Uint8Array`、`Uint16Array` 以外之型別陣列 | 對端得一般物件(`Buffer` 為 `{ type, data }`),64 位元整數者拒絕;逐一計入 `maxNodes` | 以二進位段傳送,對端得同種類(沒有 `Buffer` 之環境得 `Uint8Array`),不計入 `maxNodes`(wsemi 1.9.130 之封包) | 自行把該物件還原者(移除);兩端須同為新版,舊版之一端明確拒收(伺服器 `invalid request packet`、前端 `invalid packet from server…`) |
| 2027-01-01(2.1.92 之後) | 前端 `opt.url` 之協定後不是恰兩個斜線(`http:a.com`、`http:/a.com`、`http:///a.com` 與反斜線寫法);瀏覽器之相對網址以 `///`、`/\`、`\\` 開頭 | 接受;於瀏覽器 `http:a.com` 可能成為頁面主機之路徑 | 建構時以固定訊息同步拋錯(wsemi `isHttpUrl`,R26) | 寫成該形式者,改寫為 `http://a.com` |
| 2027-01-01(2.1.92 之後) | 前端 `opt.signal` 為仿造之物件(具 `aborted` 與 `addEventListener`、或只改型別標籤) | 接受 | 以 `invalid opt.signal: must be an AbortSignal` 拒絕、一則事件(wsemi `isAbortSignal`,R27);他窗框之真 `AbortSignal` 照常 | 使用舊環境補丁套件之 `AbortController` 者 |
| 2027-01-01(2.1.92 之後) | `pathUploadTemp`、`pathStaticFiles`、`fdDownload` 給相對路徑,其後切換工作目錄;或 Linux、macOS 之 `連結/../x` | 每次讀寫時才依當時之工作目錄解析;`..` 經連結之目標往上 | 於呼叫當下定案(R43);`..` 依字面消去 | 依賴切換後之工作目錄者,改給絕對路徑 |
| 2027-01-01(2.1.92 之後) | `execute` 之回應,而所裝之 `mime-db` 為 1.54.0 以上 | hapi 壓縮之,沒有 `Content-Length`,下載進度恆為 0 | 一律 `Content-Encoding: identity` 並有 `Content-Length`(R7) | 依賴其壓縮者,改由反向代理壓縮 |
| 2027-01-01(2.1.92 之後) | 三個原因文字:`fileId` 不能序列化、合併檔改名失敗、合併檔讀不到 | 引擎之原文,或 `can not read the state of the upload files` | 固定文字(後二者為 `operation failed (code X)`) | 比對該文字者 |

---
