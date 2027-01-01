# 規則帳本:完成標記、暫存名與改名

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈目錄〉 之下.

本檔於 2026-12-30 續拆為 `rulebook_file.md`(本檔)、`rulebook_stream.md`、`rulebook_path.md`(只搬移,標題與內容不變);各條所在之檔見 `rulebook.md` 之索引,或以條號 Grep 本資料夾.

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
grep -A2 "h = await fsGetFileXxHash(ps.fp)" src/managerMergeSlices.mjs  # 其後二行須依序為 if (h === fileHash) { 與寫入 ps.fpd(雜湊相符之次行即寫 .done, 兩者之間不得有其他敘述)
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
| mmg `renameFile` | `.merging` → 合併檔(R18);原檔之狀態讀不到者,wsemi `fsRenameFileSafe` 所回之錯誤帶錯誤碼,亦重試(R39) | 寫 `.error`(終結,前端須重傳整檔) | `unit-mergeBusy`、`unit-mergeUnreadable` |
| `src/mergeSlices.mjs`(worker) | 合併結果取雜湊(wsemi `fsGetFileXxHash`,只讀;R18、R39) | 該次合併失敗,由 mmg 寫 `.error`(同上);錯誤碼隨原因交回(R39) | `unit-mergeUnreadable`(同執行緒) |
| mmg `qPush` 之合併完成後 | 寫 `.done`(R18);第 2 次起先重新核對合併檔,不符即以合併失敗終結;等待期間 `merging` 仍登記,查詢回 merging | 只記診斷,不寫 `.error`;合併檔保留,由其後之查詢或合併請求驗證後補寫(R39 第 7 點) | `unit-mergeUnreadable`、`api-mergeUnreadable` |
| mmg `deleteFile` | 刪舊 `.done`／`.error`(R18)、失敗後之 `.merging` | 前者不合併並拋出;後者只記診斷 | `unit-mergeBusy` |

**刻意不套**(暫存名):狀態標記檔(`.done`、`.error`、`.q….ro`)以 `writeFileSync` 直接寫:`.done`、`.error` 以存在與否為義;`.ro` 之讀取端以嚴格模式驗證封包並要求自有鍵(`readStored`),半截者視為未儲存。

**暫存檔之殘留**:行程被強制結束(無從執行清理)時留下上列 `.tmp`;本套件不自動清除(`opt.pathUploadTemp` 之 JSDoc 已寫明應用端可依修改時間清理)。

**既有限制(未改變)**:甲之合併完成並被應用端移走後,乙先前已傳之切片已被甲之合併刪除者,乙之合併以失敗終結,由乙重新上傳;合併之後才改名就位之切片留為孤兒。不同 `sizeSlice` 之兩個前端:正規前端於 `check-total-hash` 即以 `sizeSlice mismatch` 終止;繞過者以最後改名者為準,由合併後之雜湊核對(R18)把關,失敗而不交出錯檔。

**測試對照**:`unit-retryOnBusy`(擁有者本身)、`api-sliceParallel`、`api-downloadAtomic`、`unit-mergeBusy`、`unit-mergeUnreadable`、`unit-ruleSites` 之 R37(站點鎖)。

---
