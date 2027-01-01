# 規則帳本:模組、匯出與執行之產物

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

### R14 盤點與修正須涵蓋實際執行之產物,不得只掃 `src/*.mjs`

**狀態:第九輪新立(2026-09-10)。本條為本帳本自身之盲區,重建步驟已登記,缺口 0**

**規則**:凡以 grep 盤點站點者,其掃描範圍須涵蓋**實際被 import 執行的那一份**;修正亦同。

**why**:伺服器實際 import 的不是 `.mjs`:

```
src/WConverhpServer.mjs:41   import checkTotalHash  from './checkTotalHash.wk.umd.js'
src/WConverhpServer.mjs:43   import checkSlicesHash from './checkSlicesHash.wk.umd.js'
src/managerMergeSlices.mjs:20 import mergeSlices    from './mergeSlices.wk.umd.js'
```

(對應之 `.mjs` import 皆被註解掉,見各行上一行。)

而 `.wk.umd.js` 為**壓縮過且把 worker 原始碼以 base64 內嵌**的 UMD 產物 —— 實測 `checkTotalHash.wk.umd.js` 含一段 48380 字元之 base64,解碼後才看得到 `can not parse index`、`indexOf` 等字串,識別字則已被壓縮改名(`isnum(fileSize)` 於解碼後亦不可見)。

**後果**:①**本帳本 R1–R11 全部盤點指令皆掃 `src/*.mjs`,對實際執行的程式碼完全無效**;②只改 `.mjs` 而不重建,行為零變更且 287 測試全綠 —— 修了等於沒修,且**沒有任何訊號**。

**受影響之待修站點**:第九輪之 P2(`checkTotalHash` 之 `isnum` + `===`)、P5(`throw` 逸出)、P6(`indexOf` vs `startsWith`)三者皆在 `checkTotalHash` 內,故各為「`.mjs` 一處 + 內嵌產物一處」。

**重建方式**(依 dspec〈自有套件之發布與建置腳本〉規則 5 之 1,2026-11-02 起;原由 `gDistRollup.mjs` 一支兼做):依 `script.txt` 列序,先 `node toolg/gDistRollupWorkerFuncs.mjs`(以 `w-package-tools` 之 `rollupWorkerCore` 由三個 `src/*.mjs` 產 `src/*.wk.umd.js`),再 `node toolg/gDistRollup.mjs`(以 `rollupFile` 產 `dist/*.umd.js`);**順序不可對調**(`WConverhpServer` 會 import `checkTotalHash.wk.umd.js` 等,故得先編譯,`gDistRollupWorkerFuncs.mjs` 之註解已寫明)。發布流程見 `script.txt`(**該檔為使用者所有,不得修改**)。`package.json` 之 scripts 內無此指令,故此重建步驟只存在於 `script.txt` 與本節。

**盲區之嚴重程度(實測)**:三個 `.mjs` 被**零個**模組 import —— 全專案唯一的 import 皆指向 `.wk.umd.js`,對應之 `.mjs` import 在 `WConverhpServer.mjs:40,42` 與 `managerMergeSlices.mjs:19` 皆為註解;`test/` 亦無任何檔案 import 之。

亦即 `checkTotalHash.mjs`、`checkSlicesHash.mjs`、`mergeSlices.mjs` 是**純建置輸入**,不是執行碼。改了它們而不跑 `node toolg/gDistRollupWorkerFuncs.mjs`:

- 行為零變更
- 288 個測試全綠
- eslint 全過
- git diff 看得到改動

**四項訊號全部顯示「已修正」,而實際執行的仍是舊碼。** 這是本套件目前最沒有訊號的一種失敗。

**修正本條所涉站點之驗收程序**(P2/P5/P6 適用):①改 `.mjs` ②依序跑 `node toolg/gDistRollupWorkerFuncs.mjs`、`node toolg/gDistRollup.mjs` ③確認 `git status` 顯示對應之 `.wk.umd.js` 與 `dist/*` 亦有變動 —— **若無變動即代表重建未生效** ④再跑測試。

**盤點指令**
```bash
grep -n "\.wk\.umd\.js'" src/*.mjs                    # 實際執行之產物清單
node -e "let c=require('fs').readFileSync('src/checkTotalHash.wk.umd.js','utf8');let m=c.match(/[A-Za-z0-9+\/=]{500,}/g);console.log(Buffer.from(m[0],'base64').toString('utf8').includes('can not parse chunk index'))"   # 須為 true
node -e "let c=require('fs').readFileSync('src/mergeSlices.wk.umd.js','utf8');let d=c.match(/[A-Za-z0-9+\/=]{500,}/g).map((s)=>Buffer.from(s,'base64').toString('utf8')).join('');console.log(/[\x22\x27]ENFILE[\x22\x27]/.test(d), d.includes('50,100,200,400,800,1600'))"   # 須皆為 true(retryOnBusy 之錯誤碼清單與等待序列); 不可只找 ENFILE 字樣: wsemi 內嵌之錯誤碼清單亦含之, 未重建者照樣命中
npx mocha --no-config test/unit-workerBundles.test.mjs                     # 權威判定(見下)
node test/tools/checkMergeHandles.mjs 300                                  # mergeSlices 之產物重建後執行: 殘留與未成功皆須為 0(約 1 分鐘; 離開碼 0 為合格)
```
`checkMergeHandles` 驗的是產物內嵌之 wsemi,上列三層皆不涵蓋:重建前須先確認所裝之 wsemi 版本為 1.9.128 以上(較舊者重建後合併完仍殘留檔案代碼)。其列舉與計數由 `test/unit-checkMergeHandles.test.mjs` 驗。

> **第十輪更正**:第二條指令之判定字串原為 `can not parse index`,而第九輪已把該訊息改為 `can not parse chunk index` —— 對**正確之產物**亦恆印 false,不知情者會誤判「產物未重建」。盤點指令內寫死之字面,在字面被改時一起過期。

**機械化保護(第十輪已建;2026-12-25 加第三層)**:`test/unit-workerBundles.test.mjs`,三層:
1. **字面值子集**:`.mjs` 剝註解後之樣板靜態段與單引號字串,須全數出現於 `.wk.umd.js` 之 base64 解碼內容。便宜,但**只抓得到新增或改動字面值者**。
2. **差分行為**:同一組 fixture 各以 `.mjs` 與 `.wk.umd.js` 執行(各自一個全新暫存夾),比對回傳值(路徑正規化)與執行後之磁碟內容。fixture 須涵蓋各 worker 之每一條回傳分支。
3. **重試之設定**:`mergeSlices` 之產物內嵌之可重試錯誤碼清單與等待序列,須與 `src/retryOnBusy.mjs` 相同(以整個陣列比對)。只改占用時之處置而未重建者前兩層皆綠:第一層只看 worker 之進入檔而不看其匯入者,第二層之 fixture 沒有占用。

**分辨力(實測,第十輪修正時未重建之狀態)**:`mergeSlices.mjs` 依 F1 刪去寫 `.done` 之敘述、改回傳雜湊 —— **第一層綠(漏抓)、第二層紅**;`checkSlicesHash.mjs` 新增 `invalid fileSliceHashs` —— 兩層皆紅;`checkTotalHash.mjs` 未改 —— 兩層皆綠。兩份外部複審原以字面值演算法實測分辨力為 2/8,第二層即為此而加。
另:B 卷實測以 `rollupWorker` 相同參數重建之產物與既有產物**逐位元組相同**(兩次建置亦相同),建置可重現(2026-11-02 改以 `rollupWorkerCore`:內嵌 worker 本體〔base64 段〕逐位元組相同,外層少一層 UMD 包裝,故 `.wk.umd.js` 與 `dist/w-converhp-server.umd.js` 位元組改變而行為不變);測試驗建置不複製 toolg 之參數,依 dspec 規則 4 以副本並指定 cwd 執行 toolg 腳本(`test/unit-toolgBuild.test.mjs`:產物存在、UMD 依賴清單〔external〕、可載入執行、失敗離開碼)。

---

### R20 模組須有獨立成檔之理由;只被一處引用且無理由者併回其唯一呼叫者

**狀態:第十一輪新立並於同輪整併(2026-09-12),缺口 0**

**規則(使用者裁示,2026-09-12)**:

> 「**重要的、需獨立測試的函數**才須成為單檔,例如 `managerMergeSlices.mjs`;而**多檔會共用**的函數才能再抽提出單檔。」

`src/` 下每個檔皆須滿足下列之一才得獨立成檔;皆不滿足者一律**併回其唯一呼叫者**,不留單檔。

| # | 得獨立之理由 | 判準(可機械化) |
|---|---|---|
| A | **多檔共用** | `grep -l "from './<name>.mjs'" src/*.mjs` ≥ 2 |
| B | **重要且有獨立單元測試直接 import** | `grep -l "from '\.\./src/<name>.mjs'" test/*.mjs` ≥ 1 |
| C | **是建置輸入** | `toolg/gDistRollupWorkerFuncs.mjs` 之 `fpSrc`(三個 worker,R14) |

> **⚠ 已撤銷之理由 D「是某條規則之單一擁有者」**:第十一輪一度以此保留六個檔(`callApp`、`buildDownloadSource`、`readDownloadFields`、`validDownloadField`、`destroyStreamRead`、`encodeOut`)。使用者指出後確認**該理由是循環論證** —— 帳本之盤點指令以檔名為錨,只是因為它當初就是獨立檔;併入後把錨點改成「函式區段」即可(`hasPipe` 正是如此處理,`unit-ruleSites` 之 `sect()` 為其通用作法)。**保護自己寫的 grep,不是保留一個檔案的理由。**
> 另注意 A 之判準是「多**檔**共用」而非「多處呼叫」:`destroyStreamRead` 於 server 內被呼叫 5 次,但呼叫者只有一個檔,仍不合格。

**why**:模組化的理由是「給一條規則一個擁有者」或「讓核心邏輯可被單獨測試」(見專案 `CLAUDE.md` 之重構原則),不是「函式多了就拆檔」。而本套件十一輪累積下來,出現了一批**只為一個述詞而存在、只被一個檔引用、也沒有任何測試或規則以它為錨**的單檔 —— `hasPipe` 42 行只為一句 `isfun(v.pipe)`,`canonProtocolValue` 34 行只為三個 `=== undefined`。它們讓 `src/` 從 26 個檔看起來像一個大系統,實際上只是把一個模組的內部細節攤成了目錄。**沒有理由的檔案,下一個讀的人也判斷不出能不能動它** —— 本條存在就是為了讓那個判斷變成查表。

**盤點指令**
```bash
# 逐檔列出「被幾個 src 模組引用 / 被幾個 test 真 import」, 凡 src 為 1 且 test 為 0 者, 須能指出其 C 或 D 之理由
for f in src/*.mjs; do n=$(basename "$f" .mjs); \
  echo "$n src=$(grep -l "from './$n.mjs'" src/*.mjs 2>/dev/null | wc -l) test=$(grep -l "from '\.\./src/$n.mjs'" test/*.mjs 2>/dev/null | wc -l)"; done
ls src/*.mjs | wc -l   # 須為 15
```

**站點數:15 檔(A 5 / B 5 / C 3 / 入口 2)** —— 2027-01-01 刪 `sanitizeFilename`、`isCallbackFun`、`hashFile`(改用 wsemi 之 `sanitizeFileName`、`isCallbackFun`、`fsGetFileXxHash`),增 `readPathUploadTemp`(R43)、`genIsInUploadTemp`(R41),`abortScope` 改名 `genAbortScope`(R22);此前為 16 檔: 2026-11-30 刪 `isPathInside`(改用 wsemi 之同名函數,R35);2026-12-03 增 `isCallbackFun`(R36);2026-12-22 刪 `diagOpt`、`encodeRfc5987`(改用 wsemi 之 `pickDiagOpt`、`encodeRfc5987`),增 `retryOnBusy`(R37);2026-12-25 增 `hashFile`(R39);2026-12-29 刪 `probeReadable`(改用 wsemi 之 `chkReadable`,R32),增 `canonProtocolValue`(R6)

| 理由 | 檔 |
|---|---|
| **A 多檔共用** | `isSafeId`(server、checkSlicesHash、managerMergeSlices 三檔)、`readPathUploadTemp`(server、genIsInUploadTemp;2027-01-01,R43)、`encodeStrict`(server、client、managerMergeSlices)、`canonProtocolValue`(server、managerMergeSlices;2026-12-29,R6)、`retryOnBusy`(server、client、managerMergeSlices、mergeSlices;亦有 `unit-retryOnBusy`;2026-12-22,R37) |
| **B 重要且有獨立單元測試** | `managerMergeSlices`(`unit-mergeGeneration`)、`routeSpec`(`unit-routeSpec`)、`retryDelay`(`unit-retryDelay`)、`genIsInUploadTemp`(`unit-genIsInUploadTemp`;亦供給予 `serverHapi` 之使用端匯入,R41)、`genAbortScope`(`unit-abortScope`;主控裁示「中止範圍移至獨立模組並以單元測試涵蓋」,只被 client 引用,故理由為 B 而非 A) |
| **C 建置輸入** | `mergeSlices`、`checkSlicesHash`、`checkTotalHash`(三者另有 `unit-workerBundles` 之差分測試) |
| 入口 | `WConverhpServer`、`WConverhpClient` |

**第十一輪之整併(26 → 21)**:下列五者四項理由皆不滿足,已併回其唯一呼叫者,行為零變更。

| 原檔 | 行 | 併入 | 原本為何不該獨立 |
|---|---|---|---|
| `hasPipe.mjs` | 42 | `buildDownloadSource.mjs` | 只被 buildDownloadSource 引用;R1 那一列鎖的是「屬性讀取在 try 內」,與住哪個檔無關(測試錨點已改取函式區段) |
| `canonProtocolValue.mjs`(2026-12-29 因 `managerMergeSlices` 亦須使用而再獨立成檔) | 34 | `encodeOut.mjs` | 當時只被 encodeOut 引用;R3/R6 提到它是以**函式名**為錨,不是檔名 |
| `isValidFileSize.mjs` | 37 | `validDownloadField.mjs` | 只被 validDownloadField 引用;R4 之述詞計數改掃 validDownloadField |
| `normalizeUploadInput.mjs` | 51 | `WConverhpClient.mjs` | 只被 client 引用,且 client 已有三個同層級之模組層函式(`decodeFilenameFromHeader`/`saveStreamToFile`/`classifyFailure`) |
| `responseU8aStreamWithError.mjs` | 55 | `responsePacket.mjs`(具名匯出) | 只被 server 引用,且它本身即 `responseU8aStream` 之薄包裝 —— 兩者是同一協定層的兩個出口 |

**機械化保護**:`test/unit-ruleSites.test.mjs` 之 R1/R2/R3/R4 諸條錨點已改為「函式區段」或「併入後之檔」,故**併檔會使它們紅**(須同步更新);`ls src/*.mjs | wc -l` 現為 15(2027-01-01)。行為零變更之證據:`npm test` 與 e2e 於整併前後之數字相同(見 `tmp/r11-驗收.md` 第五節)。

---

### R21 各 `.mjs` 一律以單一 `export default` 匯出;要給多個成員就合併為一個物件

**狀態:第十一輪新立並於同輪套用(2026-09-12),缺口 0**

**前提:先過 R23**(未被模組外使用者不得匯出)。本條只管「**怎麼**匯出」,不回答「**要不要**匯出」—— 順序顛倒就會像第十一輪一樣,為一個本就不該存在的匯出面去設計形式與檔名。

**規則**:`src/` 與 `test/` 之每個 `.mjs`,其匯出**恰為一行 `export default`**。需對外提供多個成員者,於檔尾合併為單一物件再 `export default`;**不得**使用 `export { a, b }`、`export let x`、或 `export default` 與具名匯出並用。呼叫端以預設匯入後解構取用(`import w from './x.mjs'` → `let { a, b } = w`)。

**why(使用者裁示,2026-09-12)**:本套件對外只提供 `WConverhpServer` 與 `WConverhpClient` 兩個入口,`src/` 各模組於 `node toolg/gDistRollup.mjs` 時**整包併入**該兩個 UMD 產物 —— 具名匯出所換得之按需打包(tree-shaking)在此**沒有任何效果**。留著它只是讓「如何匯出」這件事有兩種寫法,而「同一規則兩種寫法」正是本帳本各條反覆記錄的形狀(R3、R4b、R5、R13…)。

**盤點指令**
```bash
grep -c "^export" src/*.mjs test/*.mjs | grep -vE ":[01]$"            # 須為空: 有匯出者恰一行(0 為測試檔本就無匯出, 不可用 grep -v ":1$" —— 那會把 58 個無匯出之測試檔全部誤報)
grep -n "^export" src/*.mjs test/*.mjs | grep -v "export default"     # 須為空: 該行須為 export default
```

**站點數:23(src 15 + test/tools 8;2027-01-01 重測)** —— 2026-12-25 為 24; 第十一輪改正 4 檔;其後依 R20 再併入 9 檔,故總數由 23 降為 14;2026-10-13 新增 `src/abortScope.mjs`(單一物件 `{ isAbortSignal, genAbortScope }`;client 於全部 import 之後解構)→ 15

| 檔 | 原形式 | 現形式 |
|---|---|---|
| `src/responsePacket.mjs`(其後依 R20 併入 server) | `export default responseU8aStream` + `export { responseU8aStreamWithError }` | 單一物件(回應之兩個出口);併入後兩者成為 server 之內部函式,已無匯出 |
| `src/retryDelay.mjs` | `export default retryDelay` + `export { maxDelay, nToPeak, baseDelay }` | **單一函式**(三個校準常數改為不匯出,見 R22 之後記) |
| `test/tools/api-axes.mjs` | 9 個 `export let` | 單一物件(11 個測試檔改以解構取用) |
| `test/tools/e2e-setup.mjs` | `export { ... }` 七個成員 | 單一物件(3 個 e2e 檔改以解構取用) |

`src/managerMergeSlices.mjs` 之 `{ push, get }` 早已是本條之範例形式。

> **實作陷阱(本輪踩過三個,皆為「盤點與替換之工具形狀」所致)**:
> 1. 以整檔替換把 `export let ` 換成 `let` 時**少了尾隨空格**,9 個宣告靜默變成 `letdownloadRoutes` —— 該檔只被測試 import,`eslint src/` 不掃、當時也還沒跑到測試,一度看不出來。批次替換涉及識別字邊界時,替換後須立即以 `grep -nE "^let "` 逐條回驗。
> 2. 盤點「哪些檔用具名 import」時用的是**單行**正規式(`import .*\{.*\}.*from`),於是 `test/unit-axisCoverage.test.mjs` 的**多行** `import {\n a,\n b\n} from` 整個沒被抓到 —— 改完全測才以 `SyntaxError: does not provide an export named` 炸出來(該檔 5 條測試整檔未執行,總數 354 → 349)。掃 import 須另加 `grep -n "^import {$"` 一條。
> 3. 解構行插在**其他 import 之前**會違反 `import/first`(6 條 eslint 錯誤)。`let { ... } = w` 一律放在該檔**所有** import 之後。

---

### R22 檔名須反映其全部匯出成員;匯出多個成員者取集合概念,不得取其中任一成員名

**狀態:第十一輪新立並於同輪改正(2026-09-12),缺口 0**

**前提:先過 R23 與 R21**。檔名是「匯出面」之名字,匯出面未定之前不要取名。

**規則**:模組之檔名須讓人一眼判斷「這個檔提供什麼」。單一匯出者,檔名即該識別字;**匯出多個成員者,檔名取涵蓋全部成員之集合概念**,不得等於其中任一成員名。

**why(使用者指出)**:`retryDelay.mjs` 實際提供 4 個成員(`retryDelay` 函式與 `baseDelay`/`nToPeak`/`maxDelay` 三個校準常數),檔名卻只取了其中一個 —— **開發者看到檔名會以為裡面只有那一個函式**,另外三個常數形同隱藏。`responseU8aStream.mjs` 同型(2 個成員)。這不只是可讀性:R21 要求多成員以單一物件匯出,若檔名又等於某成員名,`import responseU8aStream from './responseU8aStream.mjs'` 取回的其實是**物件而非函式**,呼叫端極易誤用。兩者同時發生時,命名等於沒有經過規劃。

**盤點指令**
```bash
# 列出物件匯出者之成員, 並檢查檔名(去副檔名)是否等於任一成員名; 須無 VIOLATION
for f in src/*.mjs test/*.mjs; do n=$(basename "$f" .mjs); \
  ms=$(sed -n '/^let r = {/,/^}/p' "$f" | sed '1d;$d' | sed 's/[ ,:].*//' | tr -d ' '); \
  for m in $ms; do [ "$m" = "$n" ] && echo "VIOLATION $f 之檔名與成員 $m 同名"; done; done
```

**站點數:17(多成員 4〔`managerMergeSlices`、`routeSpec`、`test/tools/api-axes`、`test/tools/e2e-setup`〕/ 單一匯出 13;2027-01-01 重測)** —— `abortScope` 之 `isAbortSignal` 改用 wsemi 之同名函數後只餘一個成員,檔名改為該識別字 `genAbortScope`;以下為先前之紀錄: 第十一輪依 R20 併入 9 檔後之現況;2026-10-13 新增 `abortScope`(多成員);2026-12-25 新增 `hashFile`(單一匯出,檔名即其識別字)

| 類別 | 檔 | 判定 |
|---|---|---|
| 多成員,檔名為集合概念 | `managerMergeSlices`(push/get)、`routeSpec`(六路由之表)、`test/api-axes`(9 個軸成員)、`test/tools/e2e-setup`(8 個設定與工具)、`abortScope`(isAbortSignal / genAbortScope,皆屬「一次呼叫之中止範圍」;2026-10-13) | 合規 |
| 多成員,**原檔名取自成員** | `responseU8aStream.mjs` → **`responsePacket.mjs`**(responseU8aStream / responseU8aStreamWithError) | **第十一輪改正** |

**後記(同輪,使用者再指出)**:`retryDelay.mjs` 一度依本條改名為 `retryBackoff.mjs`,因它匯出 4 個成員。但使用者接著問「明明只用 `retryDelay`,為何還要提供另外三個」—— **問題的根源不是檔名,是匯出面**。查證:生產程式碼只用 `retryDelay`,三個常數僅出現在註解;唯一取用它們的是單元測試,而其用法為 `retryDelay(1) === baseDelay`,是拿實作比實作,改了常數測試照樣綠。遂改為以規格字面值斷言、三個常數不再匯出,匯出面縮為單一函式,檔名依本條回到 `retryDelay.mjs`。

> **本條之正確用法順序**:先問「這些成員**該不該**匯出」,再問「檔名怎麼取」。順序顛倒就會像本輪一樣,為一個本就不該存在的匯出面去設計檔名。與 R20 同源 —— R20 問「這個檔該不該存在」,本條問「這些匯出該不該存在」。
| 單一匯出,檔名 = 識別字 | 其餘 17 個(`attempt`、`callApp`、`encodeOut`、`validDownloadField`…) | 合規 |

**與 R21 之關係**:R21 管「怎麼匯出」(一律單一 `export default`),R22 管「檔名怎麼取」。兩條成對 —— 只守 R21 會產生「檔名是函式名、匯出的卻是物件」這種最容易誤用的形狀,而那正是本輪被指出的問題。

---

### R23 匯出面須最小化:未被模組外使用者不得匯出;且每個匯出成員須說明其用途

**狀態:第十一輪新立並於同輪改正(2026-09-12),缺口 0**

**規則**:模組之每個匯出成員,須有**該模組以外**的實際使用者;只被自身使用者一律**不匯出**(降為模組內部變數或函式)。多成員之模組,其匯出處須逐一說明各成員之用途與適用時機。

**三條規則之順序(不可顛倒)**:

| 順序 | 規則 | 問題 |
|---|---|---|
| 1 | **R23** | 這些成員**該不該**匯出? |
| 2 | [R21](#r21-各-mjs-一律以單一-export-default-匯出要給多個成員就合併為一個物件) | 決定要匯出者,**怎麼**匯出? |
| 3 | [R22](#r22-檔名須反映其全部匯出成員匯出多個成員者取集合概念不得取其中任一成員名) | 匯出面定了,檔名**怎麼取**? |

**why(使用者連續指出,第十一輪)**:本輪先做了 R21 之形式統一、再做 R22 之檔名重整,**唯獨沒有人問過「這些成員該不該匯出」**。於是:

| 實例 | 現況 | 處置 |
|---|---|---|
| `retryDelay.mjs` 之 `maxDelay` / `nToPeak` / `baseDelay` | 生產程式碼只用 `retryDelay`,三者於 client 內**只出現在註解**;唯一取用者是單元測試 | **不匯出**,降為模組內部常數;匯出面縮為單一函式,檔名依 R22 回到 `retryDelay.mjs` |
| `test/tools/e2e-setup.mjs` 之 `cleanup` | **零個外部使用者** —— 只由該檔內之 `registerCleanup` 使用(2026-12-24 起;原於模組載入時即以 `globalThis.after` 註冊) | **不匯出** |

而為了那個不該存在的匯出面,還連帶做了兩件多餘的事:把函式包成物件、把檔名改為集合概念。**兩件事都是在遷就一個錯誤的前提。**

**測試不是擴大匯出面的理由**:單元測試驗的是**功能是否符合規格**,不是「實作與自己一致」。原本 `unit-retryDelay` 之 `retryDelay(1) === baseDelay` 從實作 import 常數再拿去比對實作 —— 把 `baseDelay` 改成 5000、`maxDelay` 改成 999999,測試照樣全綠。改為以規格字面值(1 秒 / 第 10 次 / 3 分鐘,取自 R4c 與模組 JSDoc)斷言後,測試才有分辨力,而模組也不必為它匯出任何常數。**覆蓋率同理:覆蓋率是量測結果,不是放寬封裝的理由。**

**盤點指令**
```bash
# 逐一列出各匯出成員之外部使用者; 出現「無人使用」即為違規
for f in src/*.mjs test/tools/api-axes.mjs test/tools/e2e-setup.mjs; do \
  ms=$(sed -n '/^let r = {/,/^}/p' "$f" | sed '1d;$d' | sed 's/[ ,:].*//' | tr -d ' '); \
  for m in $ms; do u=$(grep -l "\b$m\b" src/*.mjs test/*.mjs 2>/dev/null | grep -v "^$f$" | wc -l); \
    [ "$u" -eq 0 ] && echo "VIOLATION $f 之 $m 無外部使用者"; done; done
# 多成員模組之匯出處須有逐成員之說明
grep -B12 "^let r = {" src/managerMergeSlices.mjs src/routeSpec.mjs test/tools/api-axes.mjs test/tools/e2e-setup.mjs | grep -c "^\S*-//"
```

**站點數:5 個多成員模組(全部成員皆有外部使用者)** —— 2026-10-13 新增 `abortScope`(2 成員),2027-01-01 因只餘一個成員而移出

| 模組 | 匯出成員 | 外部使用者 |
|---|---|---|
| `src/managerMergeSlices.mjs` | push、get | server 之 `/ulctr` |
| `src/routeSpec.mjs` | 單一資料表 | server 六路由查表 |
| `test/tools/api-axes.mjs` | 9 個軸與工具 | 11 個測試檔 |
| `test/tools/e2e-setup.mjs` | 8 個(`HOST`、`projRoot`、`launchBrowser`、`buildClientBundle`、`writePage`、`startServer`、`collectConsole`,與 2026-12-24 新增之 `registerCleanup`;`cleanup` 不匯出) | 5 個 e2e 檔 |
| `src/genAbortScope.mjs`(單一匯出;2027-01-01 前為 `abortScope.mjs` 之 2 成員) | `genAbortScope` | client 之 `openCall`(建立每次呼叫之範圍;opt.signal 之型別檢核用 wsemi 之 `isAbortSignal`);內部之 `abortReasonOf` 只被 `genAbortScope` 使用,**不匯出**(其補值以 `genAbortScope` 之 `reason()` 於 `unit-abortScope` 測試) |
| `test/tools/funShapes.mjs`(2026-12-03) | `usable`、`unusable`、`counted` | `api-callbackOptions`(三者)、`unit-isCallbackFun`(`usable`、`unusable`);回呼型值之函數形狀軸(R36) |

`responsePacket` 原亦在此列,其後依 R20 併入 server(只被一個檔使用、無獨立單元測試),兩個成員成為 server 之內部函式。

其餘 17 個單一匯出模組,其匯出即該模組存在之理由(R20 之 A–D 四類),不另列。

**與 R20 同源**:R20 問「這個**檔**該不該存在」,本條問「這些**匯出**該不該存在」。兩條都是在問「有沒有人真的需要它」,而不是「它寫得好不好」。

---

### R34 wsemi 列舉函數須以設定物件明寫層數意圖(2026-11-26)

**規則**
1. wsemi 1.9.80 起,`fsTreeFolder`、`fsTreeFolderWithHash`、`fsGetFilesInFolder`、`fsGetFilesWithHashInFolder`、`fsGetFoldersInFolder`(及各 `*Core`)之第 2 參數為設定物件 `opt = {}`:`opt.levelLimit` 為有效正整數才限層,**未給即窮舉全部層級**(舊版第 2 參數為層數、預設 1 層);第 2 參數給了而非物件(舊寫法之數字)拋 `invalid opt: must be an object`,第 3 個引數有給拋 `invalid arguments: must be fd and opt only`。
2. 本套件呼叫這類函數時,第 2 參數一律為物件且**明寫層數意圖**:要第 1 層者寫 `{ levelLimit: 1 }`;本意窮舉者可省略第 2 參數,但須在呼叫處註明為刻意窮舉。不寫舊式數字,不依賴省略即第 1 層。
3. `checkTotalHash` 之切片檔皆平放於 `pathUploadTemp` 下(`${fileHash}_${n}`),只需第 1 層。2026-12-29 起改用 `fs.readdirSync(pathUploadTemp)`(只列第 1 層),**先以檔名前綴篩出本檔之切片才取狀態**:原以 `fsGetFilesInFolder(pathUploadTemp, { levelLimit: 1 })` 列舉,對夾內每一個項目各取一次狀態,夾內無關之檔愈多愈慢(20,000 個無關檔時每次 411～584 毫秒,改後 12～16 毫秒;產物 443～579 毫秒,改後 36～42 毫秒)。不得改為窮舉(子資料夾內同前綴之檔不是本檔之切片,窮舉會把它計入 `slks`,進而使前端就不存在之切片索引逐片確認)。對外簽章與回傳形狀不變。
4. **受 R14 約束**:伺服器實際執行者為 `src/checkTotalHash.wk.umd.js`,其 base64 內嵌段**內含打包當時之 wsemi 列舉函數程式**。故升 wsemi 後,只改 `.mjs` 而不重建產物,產物仍為舊版 wsemi 之層數語意(舊預設 1 層),測試照綠;改了 `.mjs` 之層數寫法而不重建,則實際行為不變。**每次改 `checkTotalHash.mjs` 或升 wsemi,皆須依 `script.txt` 列序跑 `node toolg/gDistRollupWorkerFuncs.mjs`**(只產 `src/*.wk.umd.js`;`dist/*` 由 `toolg/gDistRollup.mjs` 於發布流程產製)。

**why**:省略第 2 參數之舊寫法於新版**靜默**由第 1 層變窮舉(無從以錯誤攔截);`pathUploadTemp` 下若有子資料夾(備份夾、他程序暫存),其內之同前綴檔會被當成切片。

**站點全集**(盤點指令:`git grep -nE "\b(fsTreeFolder|fsTreeFolderWithHash|fsGetFilesInFolder|fsGetFilesWithHashInFolder|fsGetFoldersInFolder)(Core)?\s*\(" -- . ':!dist' ':!docs' ':!*.wk.umd.js'`)
- 2026-12-29 起 `src/` 內無此類呼叫。暫存夾之列舉 2 處(`git grep -n "readdirSync(" -- "src/*.mjs"`):`src/checkTotalHash.mjs`、`src/checkSlicesHash.mjs`,皆先比檔名才取狀態或讀取內容;以下二列為其前之紀錄
- `src/checkTotalHash.mjs:107` `fsGetFilesInFolder(pathUploadTemp, { levelLimit: 1 })`:已套(第 1 層),`.mjs` 為建置輸入
- 產物 `src/checkTotalHash.wk.umd.js`:內嵌 wsemi 1.9.80 之列舉程式與呼叫端 `{levelLimit:1}`(驗證:`node -e "let c=require('fs').readFileSync('src/checkTotalHash.wk.umd.js','utf8');let m=c.match(/[A-Za-z0-9+\/=]{500,}/g);let d=Buffer.from(m.join(''),'base64').toString('utf8');console.log(d.includes('levelLimit:1'),d.includes('invalid opt: must be an object'))"`,須印 `true true`;前者證明呼叫端為第 1 層,後者證明內嵌者為 1.9.80 之列舉程式)
- `src/checkSlicesHash.mjs`、`mergeSlices.mjs`、`WConverhpServer.mjs`、`WConverhpClient.mjs`、`managerMergeSlices.mjs`:無此類呼叫;另兩個產物於升 wsemi 後重建,位元組不變
- 2026-12-29 前共 1 站(+ 1 產物);根目錄範例 `scla.mjs`、`sclb.mjs`、`sclc.mjs`、`scld.mjs`、`srv.mjs`、README、JSDoc 無此類呼叫

**判準**:盤點指令之每一處第 2 參數皆為物件;`test/unit-checkTotalHashLevel.test.mjs` 全綠(`.mjs` 與 `.wk.umd.js` 兩個實作各一案);植入「改回舊式數字／省略／`levelLimit: 2`／`null`／`0`／空物件」並**重建產物**後皆須使兩案轉紅(變異證據見 `sgud/exp/experience.md`)。

**測試對照**:`test/unit-checkTotalHashLevel.test.mjs`——`pathUploadTemp` 下放第 1 層之 `bb22_0`(1024 位元組)、`bb22_2`(500),另放 `sub/bb22_5`(800)、`sub/deeper/bb22_9`(700)(大小皆合法,被列入即計入 `slks`),斷言 `slks` 排序後恰為 `[0, 2]`、`bSls` 為 true;對 `.mjs` 與 `.wk.umd.js` 各一案(產物未重建時前者先紅:實測修前 `.mjs` 窮舉多計 5、9,而未重建之產物因內嵌舊 wsemi 仍綠,故兩者皆須測)。既有 `unit-workerBundles` 之 fixture 皆平放,分不出第 1 層與窮舉。

---
