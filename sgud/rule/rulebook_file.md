# 規則帳本:檔案、串流與合併

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

### R7 宣告長度須等於實送位元組

**規則**:寫入 `Content-Length` 之值須等於實際送出之位元組數。

| 站點 | 現況 | 狀態 |
|---|---|---|
| 下載回應(`/dw`、`/dwgf` 之 `.header('Content-Length', fileSize)`) | 計數 Transform + `stream.pipeline` 保證;可具體化者先算長度 | 已套(第三輪 #20),由 `test/api-downloadFraming.test.mjs` 與 `api-downloadLength.test.mjs` 鎖住 |
| 控制封包(`responsePacket.mjs` 之 `smr.readableLength`) | 取 `smr.readableLength` | **已套**;由 `test/api-characterization.test.mjs` 之「[鎖定] 控制封包之 Content-Length 等於實際本體位元組數」鎖住 |

> **第九輪更正**:本表原記「控制封包……**無任何測試斷言**|未驗證(非缺口,但為 P-1 特徵測試項)」—— 該斷言其實早已存在,帳本未跟著更新。
> 另原表以行號(`:1607`/`:1765`/`:488`)標示站點,**行號會隨任何一次編輯而失效**;已改以「檔名 + 表達式」標示。
> 教訓:帳本內凡以行號標示者,下一次重構就會全部指錯。除非該行極穩定,否則一律用可 grep 的錨點。

---

### R18 完成標記須證明其所指之內容;新一代開始前舊標記須失效

**狀態:第十輪新立並於同輪修正(2026-09-11);2026-12-25 規則①增列「核對與寫入之間有等待者,須重新核對」並套用於 `.done` 之重試;缺口 0,另有已知曝險 3 處(改名之等待、核對之讀取途中、標記寫成之後),見站點表**

**規則**:凡以一個標記檔證明「某內容已完成」者(本套件為合併佇列之 `.done`),須同時滿足:①**寫入標記前核對內容**(雜湊 = fileHash),**核對後隨即寫入**——兩者之間有等待者(遇占用而重試),等待之後須重新核對才可寫入;②**標記之寫入者只在單一模組**;③**新一代寫入內容之前,舊標記先失效**,且須確認真的刪掉了;④正式名之內容只由「暫存名寫完 → 核對 → rename」產生;⑤「合併或驗證進行中」之登記(`merging`)為**行程共用**(掛於 `globalThis` 之 `Symbol.for('w-conver-hapi.merging.v1')`),不放模組變數:同一行程載入本套件兩份(不同版本,或原始碼與建置檔並用)而共用同一暫存夾時,兩份須看得見彼此之登記。跨行程不加鎖,以文件規定一個暫存夾只供一個行程之一個伺服器使用。登記之內容改變格式時須換鍵名之版號。不變式:**`.done` 存在 ⇒ 合併檔之雜湊 = fileHash**。

**why(第十輪 D1,本輪最嚴重之缺陷)**:原本 `.done` 由 worker 合併完即寫(不核對),且新一代合併不清除舊 `.done`。實測(`tmp/probe_r10_crash.mjs`,序列式:S4 → 補切片 → push → 合併途中殺行程 → 重啟 → 查詢):**134217728 bytes 之檔以 success 交出 3342336 bytes**;補傳切片重推亦被 qPush 判為已完成而 no-op —— **此後該檔每次上傳皆交出同一個殘檔**。另兩個觸發:用戶端送出錯誤內容(ArrayBuffer 只送 1 byte,D2)、同檔並發時他請求以寫入模式重開切片而截斷(A 卷實測交出 12574654/16764871 bytes)。
同一個「此檔即 fileHash」之宣稱,去重路徑(`checkTotalHash`)與中止復原(`verifyMerged`)皆核對,**唯獨一般合併不核對**;對標 S3 CompleteMultipartUpload、GCS resumable finalize、tus Checksum 皆於完成時核對,git/cacache 以暫存名 + rename 使正式名只指向就緒內容。

**why(核對後隨即寫入,2026-12-25)**:`.done` 之寫入遇占用時重試,合計等待約 3 秒。只重試寫入而不重新核對者,期間合併檔被他方改動或截短,重試成功即以 `.done` 證明錯的內容:實測前端得成功而應用端收到內容不符之檔。首次寫入於改名成功後立即進行,不重算:合併檔很大時每次重算須讀完整檔,只在寫入失敗後才付出。

**盤點指令**
```bash
grep -c "writeFileSync" src/mergeSlices.mjs                            # 須為 0(worker 不寫標記; 修正前為 2。不可搜 \.done —— 本檔註解即含該字而恆為 2, 無分辨力)
grep -n "writeFileSync(ps.fpd" src/managerMergeSlices.mjs              # 須為 2(合併後核對相符之首次寫入、verifyAndMark 核對相符)
grep -nE "\bverifyAndMark\(" src/managerMergeSlices.mjs                # 須為 2(verifyMerged、合併完成後寫 .done 之重試); 重試而不經此函數者即未重新核對
grep -A2 "h = await hashFile(ps.fp)" src/managerMergeSlices.mjs         # 其後二行須依序為 if (h === fileHash) { 與寫入 ps.fpd(雜湊相符之次行即寫 .done, 兩者之間不得有其他敘述)
grep -n "renameFile(ps.fpm, ps.fp)" src/managerMergeSlices.mjs         # 須為 1(正式名之唯一來源; 改名本身經 R37 之占用重試)
grep -n "removeStateFile(ps.fpd)" src/managerMergeSlices.mjs           # 須為 1(新一代合併前)
node tmp/probe_r10_crash.mjs                                           # 須判「未交出殘檔」
grep -c "streamWrite.writableFinished" src/WConverhpServer.mjs         # 須為 1(/slc 之 done 以寫入串流 finish 為肯定式證明, 第十一輪 N1)
```

**站點數:4(寫入者 2 + 失效點 1 + 切片之 done 1)** —— 第十一輪併入 `/slc`:「done」亦是一種完成標記

| 站點 | 作法 | 狀態 |
|---|---|---|
| `/slc` 之成功回應(N1) | 原於 request 本體 `end` 即排程回 done,而 pipe 於 end 時只是把最後一片**交給**寫入串流,其 fs.write 尚未完成 —— 慢磁碟下(實測 `tmp/probe_r11_a.mjs` P1:每次寫入延後 400ms)前端已送出 merge-slices-push,合併讀到短切片而以 `merge slices failed` 告終;且 end 之後(flush 階段)才發生之寫入失敗,錯誤晚於 `delayForSlice` 到達時 pm 已 resolve,不完整切片被當成功。現於寫入串流 `close` 時以 `bEnded && streamWrite.writableFinished`(肯定式,被 destroy 中斷者恆為假)判定收妥,再把本請求之暫存檔改名為正式名,**改名成功才**排程 resolve(2026-12-22,R37)。**措辭**:done 代表切片已**交給 OS**(fd 已關),非持久化(無 fsync) | **已套(第十一輪 N1)**;`test/api-sliceDurable.test.mjs`(慢寫入 + flush 階段失敗,修正前各 1 紅) |
| 一般合併(qPush) | worker 合併至 `<fileHash>.merging` 並回傳雜湊;mmg 核對相符 → rename → 寫 `.done`;不符 → 刪暫存、寫 `.error`。`.done` 寫不進去者依 R37 重試,自第 2 次起每次先以 `verifyAndMark` 重新核對:相符即寫入;不符(等待期間被改動)即為合併失敗(記診斷、寫 `.error`);被移走者不寫任何檔,其後之查詢得 `no merge task`;讀不到者照常重試。用盡只記診斷而不寫 `.error`(合併檔未見不符),由其後之 `verifyMerged` 補寫(R39 第 7 點)。**已知曝險**:改名遇占用而重試(R37)之等待期間 `.merging` 被他方改動者,首次寫入不重算而不察覺(實測;2.1.87 以前即如此) | **已套(第十輪 F1;2026-12-25 `.done` 之重試與重新核對)** |
| `verifyMerged`(S7、及 qPush 遇「合併檔 + `.done` 並存」) | 以 `verifyAndMark` 核對並登記合併中;驗證相符才寫 `.done`;不符寫 `.error`;驗證本身出錯者(合併檔讀不到、`.done` 寫不進去)不寫 `.error`、不重新合併、不回終結狀態,以例外交由前端重送 push 或查詢(R39);驗證途中合併檔被移走者為不存在。**已知曝險**:核對之讀取途中(長度為讀完整檔之時間),已讀過之部分被他方改動者不察覺;為先核對後寫入之固有限制,凡經 `verifyAndMark` 者皆同(含上列 `.done` 之重試) | **已套**(qPush 之 `.done` 並存分支為第十輪新增:原直接 no-op) |
| 新一代合併之前(qPush) | 先登記 `merging`,再以 `removeStateFile` 刪 `.done` 與 `.error`(遇占用以計時器重試,R37),刪不掉即解除登記並拋出、不合併。刪除等待期間舊 `.error` 仍在,故 `qGet` 之 S1(`merging` 判定)須先於 S5(`.error`),否則以上一代之失敗回答本代之查詢 | **已套(第十輪 F1、A17;2026-12-22 改非同步)** |
| qGet 之 S2 | 信任 `.done`(不變式由寫入端守住) | 刻意不加驗證:A 卷模擬 RAV 使三條既有測試紅,且不變式成立時為重複成本。`.done` 寫成之後、消費之前合併檔才被他方改動者,因此不察覺(**已知曝險**) |
| `merging` 登記(2026-12-29) | 行程共用之 `Set`(規則⑤),存於 `globalThis` 之 `Symbol.for('w-conver-hapi.merging.v1')`,為伺服器端引用時唯一新增之全域鍵(`unit-hostSideEffects` K2 只容許此鍵,前端與 worker 產物不得有);改前為模組變數,兩份各持一份而同時合併同一檔,互刪對方之切片與暫存檔,兩者皆以 `merge slices failed` 告終 | **已套** |

**被排除之做法(附理由)**:只刪殘留 `.done` 而不改為暫存名(即第十輪原規劃 R-A 之字面)—— A、B 兩卷各自模擬證實 E2/E4 兩格仍 success 交出殘檔(刪除位於 qPush 之早返之後);合併時邊寫邊算雜湊以省二次讀 —— 須自行重寫 wsemi 之 `fsMergeFilesCore`,而實測二次讀之增量僅 13–20%(1GB +539ms)。

**機械化保護**:`test/unit-mergeGeneration.test.mjs`(新一代合併之 push 回傳當下舊 `.done` 須已不存在;修正前 1 failing)、`test/api-uploadMergeIntegrity.test.mjs`(切片雜湊不符須以失敗終結、不寫 `.done`、不呼叫應用端;修正前 1 failing)、`test/unit-workerBundles.test.mjs` 之 mergeSlices 差分(worker 不寫 `.done`)、`test/unit-mergeUnreadable.test.mjs` 與 `test/api-mergeUnreadable.test.mjs`(寫 `.done` 之重試期間合併檔被改動、截短、移走、讀不到;首次不重算;真前端得 `merge slices failed`、應用端 0 次,再次上傳即得正確結果)、`test/unit-ruleSites.test.mjs` 之 R18(寫入者、核對與寫入之順序、雜湊相符之次行即寫 `.done`)、`test/unit-mergeTwoCopies.test.mjs`(同一行程兩份模組共用一夾同時合併同一檔)。

> **本條測試之設計教訓**:最初以探針直接造出「殘檔 + 舊 `.done`」之靜態狀態來寫測試 —— 但修正後該狀態**本應不可達**(開始合併之 push 已先刪 `.done`),拿它當測試會使修正後仍紅、而且測到的是錯的東西。改為驗「使該狀態不可達之不變式有被維持」,真正之中止則以子行程序列式驗收(見 `sgud/exp/experience.md`)。

---

### R35 路徑是否位於資料夾內一律以 wsemi 之 `isPathInside` 判定,不自寫;呼叫端交 `opt.path`(2026-11-30)

**規則**
1. 「路徑是否位於基準資料夾內」之判定,一律呼叫 wsemi 之 `isPathInside(fdBase, fp, { path })`(嚴格版:基準資料夾本身為外;兩路徑之根不同亦為外)。本庫不自寫分段比對,亦不以字串前綴判定(`startsWith(base + sep)` 於磁碟根目錄誤判;`startsWith('..')` 把名稱以 `..` 起首之子項判為在外)。若某站點需「基準資料夾本身亦為內」,寫為 `isPathInside(b, p, { path }) || <同一路徑之判定>`,不另寫比對。
2. **一律交 `opt.path`**:未給時 wsemi 於呼叫時以 `process.getBuiltinModule` 取執行平台之 `path`,Node 20.16、22.3 以前取不到而回 `false`(落點判定即一律拒絕)。client 交的是 nodejs 落檔分支以變數字串動態匯入之 `path`。
3. `src/WConverhpClient.mjs` 亦被打包給瀏覽器:`isPathInside` 以靜態匯入引用,其前提是 wsemi 1.9.88 起該模組之匯入圖不含 Node 內建模組,故 `package.json` 之 wsemi 下限**不得低於 `^1.9.88`**;`path`、`fs`、`stream` 仍只以變數字串動態匯入,不得改為靜態匯入。
4. 基準以 `realpathSync` 正規化後傳入(`fdReal`),目標已存在而非一般檔案者(符號連結、目錄連結、資料夾)另拒(`lstatSync`):`isPathInside` 只判定字串,不存取檔案系統。資料夾於 2026-12-22 納入:改名至既存之資料夾必失敗,而 Windows 回 `EPERM`,與占用無從區分。
5. 本體寫入之暫存名(R27、R37)同樣須經落點判定,與正式名同一處一起判。

**盤點指令**
```bash
grep -nE "\.relative\(|startsWith\(\s*['\"\`]\.\.|startsWith\([^)]*\bsep\b" src/*.mjs   # 須為空
grep -nE "isPathInside" src/*.mjs   # 靜態匯入 1 處、呼叫 1 行 2 次(client 之落點判定: 正式名與暫存名, 皆帶 { path }), 其餘為註解
grep -n '"wsemi"' package.json      # 下限不得低於 ^1.9.88
```

| 站點 | 用途 | 狀態 |
|---|---|---|
| `src/WConverhpClient.mjs` 之 `saveStreamToFile` | 下載檔名(已淨化,R19)落檔前之第二道防線 | 已套 |
| `src/isSafeId.mjs`、`src/sanitizeFilename.mjs` | 識別字白名單、檔名淨化(皆非「是否位於資料夾內」之判定) | 不屬本條 |
| `src/checkSlicesHash.mjs`、`src/checkTotalHash.mjs` 之 `startsWith(<切片檔名前綴>)` | 切片檔名比對 | 不屬本條 |

**測試對照**:`test/api-pathTraversal.test.mjs` 之「落點判定(第二道防線)」(鏡像 `src/`、僅檔名淨化改為原樣回傳:`..foo`、`..`、`../x`、基準本身、子項、兄弟資料夾、絕對路徑在外、NUL、Windows 之大小寫與另一磁碟、`fdDownload` 為目錄連結);`test/unit-pathSafety.test.mjs`(所依賴之 `isPathInside` 語意,`path.win32`／`path.posix` 注入);`test/unit-toolgBuild.test.mjs`(瀏覽器產物表頭不依賴 Node 模組、執行期匯入只有 `fs`／`path`／`stream`;產物於 nodejs 下載落檔);規則 2 由「沒有 `process.getBuiltinModule` 時」之兩案守(`api-pathTraversal`、`unit-toolgBuild`);`test/unit-ruleSites.test.mjs` 之 R35(站點鎖與相依下限)。

---

### R36 使用端交來之函數型值:回呼型選項經 `isCallbackFun`,下載串流之清理經 `hasPipe` 與可讀之 destroy(2026-12-03)

**狀態:2026-12-03 新立並套用(wsemi 1.9.96 之 `isfun` 改以 `typeof` 判定),缺口 0**

**背景**:wsemi 1.9.96 起 `isfun` 即 `typeof v === 'function'`。與 1.9.95 之差(以差分實測,非僅其發布說明所列兩類):已撤銷之函數 Proxy、async generator 函數、**讀 `Symbol.toStringTag` 即拋之函數**、**`get`／`has` 陷阱拋錯之函數 Proxy**、偽標籤非函數之函數,皆由 `false` 變 `true`。本套件原以 `isfun` 判使用端之回呼,其中讀標籤即拋之 `verifyConn` 由「全部拒絕」變為「放行」。

**規則**
1. 回呼型值(`verifyConn`、`getToken`、`cbProgress`、`onTrace`)一律以 `src/isCallbackFun.mjs` 判定:可讀(wsemi `chkReadable`)、`typeof` 為 `function`、且非 async generator 函數。不得直接以 `isfun` 判使用端之回呼。不可用者走各站點既有之「非函數」處置:`verifyConn` 拒絕全部 API + 一則建構期事件(R26)、`getToken` 取預設 `''`、`cbProgress` 視為未給(R9)、`onTrace` 不通知(R30);四者皆**不呼叫**該值。`onTrace` 須先判再以 `getTrace({ onTrace })` 交 wsemi,不得以整份 `opt` 直交(其以 `isfun` 判定)。
2. **async generator 函數視為非函數**:呼叫只回傳 `AsyncGenerator` 物件、函式本體不執行 —— `verifyConn` 永遠得不到 `true`(靜默全拒、0 則事件)、`getToken` 送出 `Bearer [object AsyncGenerator]`、`cbProgress` 不執行。此為回呼之可用性判定(呼叫後須能取得結果),不是為舊呼叫端保留之相容層。
3. **不可讀者視為非函數**(R32;dspec〈輸入參數之檢測機制〉V11);只壞 `has` 陷阱之函數 Proxy 為可讀(R32),偽標籤之函數 `typeof` 為 `function`、屬函數(dspec §3.6 F1)。
4. 下載串流之 `pipe` 辨識(`hasPipe`)問的是「是否可呼叫」,以 `typeof`(`isfun`)判定:async generator 之 `pipe` 屬可呼叫 → 像串流 → `invalid streamRead`;不可讀者回 `null`(R32 A5)。
5. `destroyStreamRead` 只對 `isStreamRead(v)` 為真(`hasPipe` 為 `true`;為 `null` 者須是 Node 之 `Readable`)或呼叫端已確認為 Node 串流,且 `destroy` 為可讀之函數者呼叫(R32 B4)。`destroy` 與 `holdStreamRead`(R40)之 `on` 皆經 `callStreamRead`:**只讀一次**,先判可讀,以 `Reflect.apply(f, v, args)` 呼叫判定過之值(dspec〈輸入參數之檢測機制〉K4);不可用者、拋錯者略過;回傳值不是該串流自身者一律以 `Promise.resolve(r).catch(() => {})` 接住其拒絕,不以 `ispm` 判定(其依型別標籤,帶自訂標籤之 Promise 為 `false`)。
6. **刻意不套**:①sync generator 函數(`function*`)與 `class`:其處置未隨 wsemi 變更(改版前後皆視為函數;sync generator 作為 `verifyConn` 時靜默全拒,`class` 呼叫即拋)——是否拒收待裁示;②`opt.funLog`(經 wsemi `getDiag`,以 `typeof` 判定,本次未變);③`ev.on` 之監聽器(eventemitter3 自行檢查);④套件內部傳入之函數(`opt.diag`、`funThen`、合併佇列之 `funConsume`／`funLog`)與 axios 回應之 `resume`(Node 下宿主以共用 axios 之攔截器改寫它屬已知限制 L1)。
7. **已知限制**:①async generator 之辨識依型別標籤(`[object AsyncGeneratorFunction]`):自設其他標籤之 async generator 仍被視為可用、自設該標籤之一般函數被視為不可用——兩者之處置與改版前(lodash 依標籤判型)相同;②上傳之雜湊經 wsemi `getFileXxHash`,其 `isblob` 自 1.9.96 起以 `Blob.prototype.size` 存取器判定:全域 `Blob` 為不做品牌檢查之 polyfill 之執行環境,前端上傳於雜湊階段拒絕、伺服端略過切片(瀏覽器與 Node 之原生 `Blob` 不受影響;屬 wsemi 之設計,本套件不繞過)。

**盤點指令**
```bash
rg -n "isCallbackFun\(" src --glob "*.mjs"   # 呼叫 4(client 之 getToken、wrapProgress 之 cb、onTrace; server 之 verifyConn)+ 定義 1
rg -n "getTrace\(opt\)" src --glob "*.mjs"    # 須為空
rg -n "\bisfun\(" src --glob "*.mjs"         # 程式碼行: client 1、server 4、managerMergeSlices 5(2026-12-29 +2: isStopping、onMerge)、isCallbackFun 1、retryOnBusy 1(unit-ruleSites R36 以各檔數釘住; 註解內之字樣不計)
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

### R37 收取中之內容只寫入本次專用之暫存名,收妥後才改名為正式名;改名與刪除遇占用之重試由 `retryOnBusy` 單一擁有(2026-12-22)

**狀態:2026-12-22 新立並套用(需求出處:使用端與跨套件盤查〔檔案寫入與暫存名〕),缺口 0**

**規則**
1. **收取中之內容不得直接寫正式名**:`/slc` 之切片與 nodejs 下載之落檔,先寫入同一資料夾內、本次請求專用之暫存名(排他 `wx` 建立),確認收妥後才改名為正式名。故「正式名存在 ⇒ 其為某次已收妥之完整內容」。合併檔之同一要求見 R18。
2. **只動自己之暫存檔**:中斷、超限、寫入失敗、改名失敗、中止,只刪本次建立之暫存檔(`/slc` 以 `open` 事件確認係本請求建立),不得刪除或截斷正式名——同名者可能為他方(同時上傳同一檔者、前次下載)已完成之內容。
3. **回成功(`done`、resolve)須在改名成功之後**。改名用盡即依各自「寫入失敗」之路徑處置(`/slc`:一則事件 + 固定訊息;下載:一次嘗試失敗),**不退回就地覆寫**(會失去原子性,讀取方可讀到半截檔)。
4. **暫存名之形式**:切片 `slc-<packageId>_<序號>-<隨機識別>.tmp`,下載 `w-conver-hapi-<隨機識別>.tmp`。切片者不得以 `<packageId>_` 起首(`checkTotalHash`、`checkSlicesHash` 以此前綴掃描切片),亦不得與 `<fileHash>.merging`／`.done`／`.error`／`.q<隊列>.ro` 相撞;`-` 不在 `isSafeId` 之字集內,故 `slc-` 不可能為任何 `packageId` 之前綴。暫存名不含伺服器給之檔名。
5. **改名、刪除、合併結果之雜湊與合併完成標記(`.done`)之寫入,其重試只有一個擁有者 `src/retryOnBusy.mjs`**:目標或原檔被他行程開著(防毒、索引、合併中之 worker)時 Windows 回 `EPERM`／`EBUSY`／`EACCES`,行程或系統之開檔數達上限時回 `EMFILE`／`ENFILE`(2026-12-25 納入),皆為暫時性;以計時器等待 50、100、200、400、800、1600 毫秒,共 7 次嘗試、合計 3150 毫秒,用盡以最後一次之原因拒絕。**無人等待其結果之刪除**(伺服器 `removeTemp`、下載端 `removePartial`)給 `background: true`:用盡後續等 3200、6400、12800 毫秒各試一次(共 10 次、合計 25550 毫秒),後三次之計時器不使行程延後結束;主機忙碌時防毒可占用新檔達數秒,以 3150 毫秒為限者該檔即永久留下。改名、合併結果之雜湊、`.done` 之寫入與合併端之刪除有人等待,不給。**不得使用 wsemi Safe 系內建之重試**(同步阻塞:預設 3 次重試實測 311～341 毫秒、1 次 61～65 毫秒,於伺服器主執行緒即擋住全部請求),須以 `retries: 0` 使用;Safe 系以回傳 `{ error }` 表達失敗而不拋,須經 `mustOk` 檢查。
6. **`EPERM` 不只代表占用**:改名之目標為既存資料夾時 Windows 亦回 `EPERM` 而永不成功;`/slc` 以 `canRetry` 排除之,下載於收取本體之前即以 `lstat` 拒絕(R35 規則 4)。
7. `retryOnBusy` 以嘗試之次序(自 1 起)呼叫單次嘗試函數,供重試時須多做一步者分辨(`.done` 之重新核對,R18)。它會隨 client 打包給瀏覽器,不得匯入 Node 內建模組,亦不得匯入 wsemi 之 `fs*` 函數。**首次嘗試須於呼叫當下同步執行**(中止時於 `abort()` 之同步期間刪除暫存檔依賴此性質,R27)。

**why**:`packageId` 即整檔雜湊,兩人(或同一人兩個分頁)同時上傳同一檔時共用同一組正式名。原直接寫正式名:後到者開檔即截斷前者已完成之片,任一方中斷即刪掉他方已完成之片,他方合併必失敗(`merge slices failed`)。下載同形:重新下載同名檔時開檔即截斷舊檔,失敗或中止再刪除,原本完整之舊檔消失。

**改名等待占用解除期間請求中斷**(規則 3 之細節):本體已收完,中斷不取消發布——占用解除後照常改名,切片完整可供續傳,0 則事件;占用未解除至用盡者恰一則事件、暫存檔刪除;兩者 handler 皆終結。

**盤點指令**
```bash
grep -nE "retryOnBusy\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"      # 須為 2 + 2 + 3(client、server、managerMergeSlices 各改名 1、刪除 1, managerMergeSlices 另有合併後之寫 .done 1)+ mergeSlices 1(合併結果之雜湊); 另 1 行為 src/retryOnBusy.mjs 之宣告
grep -nE "createWriteStream\(" src/*.mjs | grep -vE ":[0-9]+:\s*//"                  # 須為 2: server(pathFileTemp, wx)、client(fpTemp, 以 wx 開檔之 fd)
grep -nE "fs(Delete|Rename)FileSafe\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"     # 程式碼行須為 2(managerMergeSlices), 皆 retries: 0 且在 mustOk 內
grep -nE "fsDeleteFile\(|'(EPERM|EBUSY|EACCES|EMFILE|ENFILE)'" src/*.mjs                            # 須恰 1: src/retryOnBusy.mjs 之 codesBusy(不檢回傳之 fsDeleteFile 0 處)
```

**站點表**(8)

| 站點 | 操作 | 用盡或失敗時 | 測試 |
|---|---|---|---|
| server `/slc` 之 `close`(收妥) | 暫存名 → 正式名(`fs.promises.rename`,`canRetry` 排除資料夾) | `failWrite`:一則事件 + 固定訊息,刪暫存檔 | `api-sliceParallel`(組合表 15 格、等待中斷線) |
| server `/slc` 之 `removeTemp` | 刪本請求之暫存檔(背景續試) | 只記診斷(暫存名唯一,殘留不影響任何切片;由應用端依修改時間清理) | `api-sliceParallel` |
| client `saveStreamToFile` 之 `publish` | 暫存名 → 正式名(`renameSync`,每次嘗試前判中止) | 該次嘗試失敗(進下載重試鏈),舊檔不動 | `api-downloadAtomic` |
| client `saveStreamToFile` 之 `removePartial` | 刪本次之暫存檔(背景續試) | 不影響 reject | `api-downloadAtomic` |
| mmg `renameFile` | `.merging` → 合併檔(R18);每次嘗試前先以 `hasFile` 取原檔之狀態,讀不到者亦重試(R39) | 寫 `.error`(終結,前端須重傳整檔) | `unit-mergeBusy`、`unit-mergeUnreadable` |
| `src/mergeSlices.mjs`(worker) | 合併結果取雜湊(`hashFile`,只讀;R18、R39) | 該次合併失敗,由 mmg 寫 `.error`(同上);錯誤碼隨原因交回(R39) | `unit-mergeUnreadable`(同執行緒) |
| mmg `qPush` 之合併完成後 | 寫 `.done`(R18);第 2 次起先重新核對合併檔,不符即以合併失敗終結;等待期間 `merging` 仍登記,查詢回 merging | 只記診斷,不寫 `.error`;合併檔保留,由其後之查詢或合併請求驗證後補寫(R39 第 7 點) | `unit-mergeUnreadable`、`api-mergeUnreadable` |
| mmg `deleteFile` | 刪舊 `.done`／`.error`(R18)、失敗後之 `.merging` | 前者不合併並拋出;後者只記診斷 | `unit-mergeBusy` |

**刻意不套**(暫存名):狀態標記檔(`.done`、`.error`、`.q….ro`)以 `writeFileSync` 直接寫:`.done`、`.error` 以存在與否為義;`.ro` 之讀取端以嚴格模式驗證封包並要求自有鍵(`readStored`),半截者視為未儲存。

**暫存檔之殘留**:行程被強制結束(無從執行清理)時留下上列 `.tmp`;本套件不自動清除(`opt.pathUploadTemp` 之 JSDoc 已寫明應用端可依修改時間清理)。

**既有限制(未改變)**:甲之合併完成並被應用端移走後,乙先前已傳之切片已被甲之合併刪除者,乙之合併以失敗終結,由乙重新上傳;合併之後才改名就位之切片留為孤兒。不同 `sizeSlice` 之兩個前端:正規前端於 `check-total-hash` 即以 `sizeSlice mismatch` 終止;繞過者以最後改名者為準,由合併後之雜湊核對(R18)把關,失敗而不交出錯檔。

**測試對照**:`unit-retryOnBusy`(擁有者本身)、`api-sliceParallel`、`api-downloadAtomic`、`unit-mergeBusy`、`unit-mergeUnreadable`、`unit-ruleSites` 之 R37(站點鎖)。

---

### R39 讀不到狀態不等於不存在:以檔案有無決定後續者,讀不到即失敗(2026-12-25)

**狀態:2026-12-25 新立並套用(需求出處:跨套件盤查〔檔案狀態之判定〕)。站點 27:已改 14、刻意不改 13(2026-12-29 `.error` 之內容由不改移入已改),逐處見下二表。尚依賴外部者二項**:
- **內層之取狀態**(wsemi 之函數於本套件取得狀態之後自行再取者):
    - 改名(`fsRenameFileSafe`)與取雜湊(`fsGetFileXxHash`)2 處在 `retryOnBusy` 之內。wsemi 1.9.127 以前對讀不到者只回文字而沒有錯誤碼,本套件無從分辨可否重試,該次即失敗;1.9.128 起帶錯誤碼,由既有之重試涵蓋。
    - 合併切片(`fsMergeFiles`)**不重試**:切片讀不到一次,該次合併即以 `merge slices failed` 結束。1.9.128 起於併入任何切片之前先核對全部切片,此時失敗者切片皆在,再次上傳不須重傳切片;1.9.127 以前沒有此核對。
    - 對應之二案依已安裝之 wsemi 版本自動啟用。
- **worker 產物**:「合併結果之雜湊」一處在 `src/mergeSlices.mjs`,重建 `src/mergeSlices.wk.umd.js` 之後才於伺服器生效;是否已重建由 `unit-workerBundles` 之第三層判定(R14)。
- **worker 交回之拒絕原因**(2026-12-26):`src/mergeSlices.mjs` 於 `fsMergeFiles` 與取雜湊之失敗,原因為帶錯誤碼之 Error 者以 `toPlain` 改為一般物件 `{ message, code }` 才拒絕;字串與沒有錯誤碼之 Error(缺片)原樣。why:原因以 `postMessage` 交回主執行緒,Error 之自有屬性 `code` 於其間遺失(實測只留訊息),診斷 `merge slices error` 即無 `errCode`。`fsMergeFiles` 之失敗自 wsemi 1.9.128 起才帶錯誤碼,其前為字串。產物重建後於伺服器生效;`unit-workerBundles` 之 fixture「合併目標為資料夾」比對原始碼與產物交回之錯誤碼,以 1.9.128 以上執行而產物未重建者為紅。

**規則**
1. **以「檔案在不在」決定刪除、覆寫、重新合併、再次呼叫應用端或回終結狀態者,須分辨「不存在」與「讀不到」**:wsemi 之 `fsIsFile`、`fsIsFolder` 對取不到狀態者(權限、占用、開檔數過多)亦回 `false`,不得用於此類判定。一律經 `managerMergeSlices` 之 `hasFile`(wsemi `fsGetEntryKind` + `chkFsResult`):種類為 `file` 才是有;不存在、資料夾、連結與其他種類為沒有(同改前);取不到狀態者拋出。**例外:檔名過長(`ENAMETOOLONG`)為沒有**——這樣的檔不可能存在,重送也不會改變,須得終結之回答而非可重送之失敗(隊列段由請求端給,各段皆合格者組成之結果檔名仍可逾檔案系統之單一檔名上限)。
2. **讀取內容時亦同**:`readStored` 讀 `.ro` 時,`ENOENT`(判定有無之後被他方刪除)為未儲存;其餘讀取失敗為讀不到,以同一訊息拋出;內容毀損仍視為未儲存(重新消費)。`qGet` 讀 `.error` 之內容時同此(2026-12-29):`ENOENT` 為沒有失敗標記而續行其後之判定,其餘為讀不到。`verifyMerged` 讀合併檔算雜湊時同此:途中被移走者為不存在(查詢得 `no merge task`,合併請求則重新合併),其餘為讀不到。
3. **拋出者為固定訊息** `can not read the state of the upload files`(不含路徑),系統錯誤碼於 `err.code`,由伺服器輸出於診斷之 `errCode`(R33),不入事件與封包。伺服器之 `internal` 據以發恰一則 `error` 事件(以該訊息結尾)並回 `<mode> failed`(R5、R17),前端依重試原則重送。
4. **既有檔案一個位元組都不動**:不刪 `.done`／`.error`、不改寫 `.ro`、不登記合併中、不呼叫應用端。讀得到之後由重送自然接續,不另加重試或等待。合併請求須於驗證與刪除標記**之前**一併取合併檔、`.error`、`.done` 三者之狀態,任一讀不到即拋出;三者皆讀得到而於刪除標記時才讀不到者,先依 R37 重試,用盡以同一訊息拋出(此時 `.done` 可能已刪;合併檔、切片與 `.ro` 仍不動)。
5. **判定之先後不變,且只取走到之檔**:`merge-slices-get` 於 S3(`.ro`)、S5(`.error`)、合併檔、`.done` 逐一取狀態,前者已足以回覆時不取其後者,故讀不到與本次判定無關之檔不影響結果。
6. **合併已開始者改為就地重試**:切片於合併時逐片刪除,其後之讀不到無法由前端重送接續,放棄即整檔須重傳。故合併結果取雜湊、改名前之取狀態皆依 R37 重試(7 次、約 3 秒);用盡者該次合併失敗(刪 `.merging`、寫 `.error`,前端得 `merge slices failed`),不另做「由 `.merging` 續作」。
7. **合併檔已完整就位者,只有「內容不符」才回終結狀態**:查詢途中之驗證,讀不到合併檔或 `.done` 寫不進去者皆拋出由前端重送,不回 `merge slices failed`。合併完成當下 `.done` 寫不進去者同此:先依 R37 重試(期間查詢回 merging;每次重試前重新核對合併檔,不符即終結,R18),用盡只記診斷 `can not write .done file`,不寫 `.error`、不刪合併檔,由下一次查詢或合併請求之驗證補寫。長期寫不進去或讀不到者,前端持續查詢而不以失敗結束(可給 `opt.signal`),伺服器每次查詢一則事件。

**why**:改前之後果逐站點實測如下(替身令指定檔之取狀態或讀取拋 `EPERM`、`EBUSY`、`EACCES`、`EMFILE`,四者相同)。

**盤點指令**
```bash
grep -nE "\bhasFile\(" src/managerMergeSlices.mjs | grep -vE ":\s*//"                          # 須為 10(push 3、get 4、改名前 1、刪除標記失敗後 1、驗證失敗後 1)
grep -nE "\b(fsRenameFileSafe|fsGetFileXxHash|fsMergeFiles|hashFile|fsGetEntryKind)\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"   # 須為 9: 改名 1、合併 1、取檔案雜湊 2(checkTotalHash 刻意不改、hashFile 之實作)、hashFile 之宣告 1 與使用 2(managerMergeSlices、mergeSlices)、取狀態 2(hasFile、hashFile 之實作)
grep -nE "\b(fsIsFile|fsIsFolder)\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"                # 須為 5: checkTotalHash 2、mergeSlices 1、WConverhpServer 2(皆刻意不改, 理由見下表)
grep -nE "\b(statSync|lstatSync|readFileSync|readdirSync|fsGetFilesInFolder)\(" src/*.mjs | grep -vE ":[0-9]+:\s*(//|\*)"   # 須為 8, 逐處見下二表
```

**已改(14)**

| 站點(除另註者外皆在 `src/managerMergeSlices.mjs`) | 讀不到時,改前 | 改後 | 狀態 |
|---|---|---|---|
| `qPush` 之 `.error` | 失敗態被略過:受理本次合併並回 `queueId`,其後查詢得 `merge slices failed` | 拋出,不受理 | **已改** |
| `qPush` 之合併檔 | 刪除 `.done` 並重新合併;切片已於前次合併後刪除,故合併失敗並寫 `.error` | 拋出,不刪、不合併 | **已改** |
| `qPush` 之 `.done` | 合併檔內容不符者,驗證已寫入 `.error` 之後才於刪除時失敗;失敗之訊息帶伺服器路徑(事件),不帶錯誤碼 | 於驗證與刪除之前拋出 | **已改** |
| `removeStateFile`(刪除 `.done`、`.error`) | 占用類重試後以帶路徑之訊息拋出,不帶錯誤碼;開檔數過多者不重試 | 皆重試;用盡而仍讀不到者拋固定訊息。讀得到而刪不掉者訊息照舊(附路徑與原因),另帶錯誤碼 | **已改** |
| `verifyMerged` 之合併檔(於 `qPush`) | 以帶路徑之訊息拋出,不帶錯誤碼 | 拋固定訊息 | **已改** |
| `verifyMerged` 之合併檔(於 `qGet`) | 回終結之 `merge slices failed`,前端上傳以失敗結束 | 拋固定訊息 | **已改** |
| `renameFile` 之 `.merging`(合併完成後之改名) | 視為不存在,不重試即失敗;切片已刪,前端須重傳整檔 | 每次嘗試前取狀態,讀不到即重試;用盡才失敗 | **已改** |
| `src/mergeSlices.mjs` 之合併結果取雜湊(worker) | 同上,不重試即失敗 | 重試;用盡才失敗 | **已改**(產物已於 2026-12-27 重建) |
| `qGet` 之 `.ro`(取狀態) | 視為未儲存:再次呼叫應用端並覆寫已儲存之結果 | 拋出 | **已改** |
| `readStored` 之讀取(`.ro` 內容) | 同上 | `ENOENT` 以外拋出 | **已改** |
| `qGet` 之 `.error` | 回 `no merge task`;與合併檔並存者略過失敗態而呼叫應用端 | 拋出 | **已改** |
| `qGet` 之 `.error` 內容 | 照回終結之失敗態而 `reason` 為空,前端上傳以失敗結束、伺服器 0 則事件(2026-12-29 前) | `ENOENT`(判定有無之後被移走)以外拋出,前端得再查;讀得到而內容為空者維持終結之失敗態 | **已改** |
| `qGet` 之合併檔 | 回終結之 `merged file already consumed` 或 `no merge task`,前端上傳以失敗結束 | 拋出 | **已改** |
| `qGet` 之 `.done` | 重新驗證並改寫 `.done` 後消費;合併檔已被應用端移走者回 `no merge task` | 拋出 | **已改** |

**刻意不改(13)**

| 站點 | 讀不到時 | 理由 |
|---|---|---|
| `src/checkTotalHash.mjs` 之 `bAllExist`(`fsIsFile`) | 視為無完整檔 → 前端重傳 | 本函數不寫入、不刪除;重傳之切片各以改名就位,合併由 `qPush` 把關(合併檔讀不到即拋出),既有資料不動 |
| 同檔之診斷細節(`fsIsFile`) | 診斷記為非檔案 | 只進診斷輸出 |
| 同檔之 `statSync` 二處(完整檔、各切片) | 視為大小不符 → 重傳 | 同第一列;另記診斷 |
| 同檔之 `fsGetFileXxHash`(完整檔) | 視為雜湊不符 → 重傳 | 同第一列;另記診斷 |
| 同檔之 `readdirSync` | 列不出即拋出 | 已為失敗(`check-total-hash failed`);所列只供續傳之候選 |
| `src/checkSlicesHash.mjs` 之 `readdirSync` | 拋出 | 已為失敗 |
| 同檔之 `readFileSync` | 該片不列入已有 → 只重傳該片 | 重傳者以改名覆蓋同一片之同一內容,占用時依 R37 重試或失敗 |
| `src/mergeSlices.mjs` 之 `fsIsFile`(各切片) | 視為缺片 → 合併失敗 | 失敗方向正確:此檢查於併入之前逐片做完,此時切片皆在,以 `.error` 終結後可重新合併 |
| 同檔之 `fsMergeFiles`(切片合併) | 該次合併失敗,不重試 | 切片逐片併入即刪以省磁碟空間,為既有取捨;第 2 片以後於併入途中才讀不到者,先前之切片已刪,前端須重傳(已傳之其餘切片可續用)。wsemi 1.9.128 起先核對全部切片,此時失敗者切片皆在 |
| `deleteFile` 刪除合併失敗後之 `.merging` | 依 R37 重試後只記診斷 | 不決定任何狀態;殘留者於下次合併時覆寫 |
| `src/WConverhpServer.mjs` 建構期之 `fsIsFolder` | 進入建立資料夾,建立失敗者發一則建構期事件 | 建立既存之資料夾不改動其內容 |
| 同檔 `/slc` 改名之 `canRetry`(`fsIsFolder`) | 視為占用而照常重試改名 | 改名至資料夾必失敗,只多等重試之時間,不刪除、不覆寫 |
| `src/WConverhpClient.mjs` 下載落點之 `lstatSync` | 略過「非一般檔案即拒絕」之預檢,照常下載 | 覆寫同名檔為下載之既定行為;落檔一律為改名,不寫入連結所指之處,目標為資料夾或目錄連結者改名失敗(舊內容不動) |

**應用端之拒絕值**:`merge-slices-get` 之失敗有應用端之拒絕值(原樣交回前端、0 則事件)與套件自身之失敗(一則事件、固定訊息)兩種來源,以 `wrapAppReject` 包裝之參照識別(R29),不看其形狀;包裝之登記在模組層,因同一隊列之併發查詢可來自指向同一暫存夾之另一實例。

**機械化保護**:`test/unit-mergeUnreadable.test.mjs`(各站點 × 四種錯誤碼:拋出固定訊息與系統碼、全部檔案逐位不變、應用端 0 次、恢復後得正確結果;合併完成後之改名、雜湊與寫 `.done` 之重試與用盡、刪除標記時才讀不到、驗證途中被移走、檔名過長;對照:真的不存在、內容毀損、為資料夾;刻意不改者之資料不變)、`test/api-mergeUnreadable.test.mjs`(封包、事件與診斷之錯誤碼、應用端之拒絕值原樣且 0 則事件、併發共用、真前端於合併檔／`.done`／已儲存之結果暫時讀不到時重送後取得正確結果且應用端只被呼叫 1 次、改名前讀不到 1 次、`.done` 寫不進去 1 次與至重試用盡時首次上傳即成功)、`test/unit-ruleSites.test.mjs` 之 R39(站點鎖)。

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
