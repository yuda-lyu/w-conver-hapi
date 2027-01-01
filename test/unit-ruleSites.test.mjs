import assert from 'assert'
import fs from 'fs'
import routeSpec from '../src/routeSpec.mjs'


/**
 * unit: 規則層站點清單(對應專案根目錄之 CLAUDE.md 之「規則帳本」一節)
 *
 * 為何需要這個檔:
 * 五輪審計中, #26/#34/#35 是同一條規則(codec 呼叫須取狀態)的三個站點, 卻被編成三個缺陷編號、分兩輪「發現」;
 * #29/#30/#32 則是修正範圍取自被投訴點名的站點, 而非規則所屬的類別。
 * 根因是「缺陷帳本以站點為單位, 規則不進帳本」—— 於是下一次仍然只修被點名的那一處。
 *
 * 本檔的職責不是判斷對錯, 而是**鎖住站點清單**:
 *   - 新增了一個站點卻沒登記 → 紅(這正是要擋的失誤)
 *   - 修好了一個站點 → 也會紅, 此時應更新 CLAUDE.md 之「規則帳本」一節與本檔之期望值, 並於回報附重掃輸出
 * 因此本檔之期望值**必須由量測產生**(node tmp/measure_sites.mjs), 不可憑記憶填寫。
 *
 * 盤點基準日: 2026-09-09(#32 修正後)
 */
describe('unit-ruleSites', function() {

    //readCode, 讀原始碼並去除**區塊註解(JSDoc)與整行註解**, 避免註解內之說明範例被計入站點
    //why 第十一輪加剝區塊註解: 原本只剝行註解, 而 JSDoc 內與盤點正規式同形之表達式會被當成真站點。
    //同一成因在本輪連中兩次 —— canonProtocolValue 之 JSDoc 使 R3 由 9 變 10、isValidFileSize 之 JSDoc 使 R1b 多一個 buf.length;
    //併檔時尤其明顯(原檔不在掃描清單內故從未被計入)。第一次以改措辭治標, 再犯即改為治本: 先剝 /* */ 再剝行註解
    let readCode = (fp) => {
        return fs.readFileSync(fp, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .split('\n')
            .filter((line) => !/^\s*\/\//.test(line))
            .join('\n')
    }

    //countAll, 計算正規式之全部命中數(同一行多個命中亦分別計算)
    let countAll = (s, re) => {
        let m = s.match(re)
        return m === null ? 0 : m.length
    }

    let src = {
        server: readCode('src/WConverhpServer.mjs'),
        client: readCode('src/WConverhpClient.mjs'),
        mmg: readCode('src/managerMergeSlices.mjs'),
        csh: readCode('src/checkSlicesHash.mjs'),
        cth: readCode('src/checkTotalHash.mjs'),
    }

    //sect, 取 server 內某函式之區段(自其定義起至下一個頂層 function 定義前)
    //why: 第十一輪把九個「只被 server 使用且無獨立單元測試」之模組併入 server(帳本 R20 之判準:
    //唯有重要且需獨立測試之函數、或多檔共用之函數才獨立成檔)。原本以「檔」為錨之各條, 改以「函式區段」為錨 ——
    //本檔各條規則約束的是**那一段邏輯**, 與它住在哪個檔無關; 錨點跟著搬即可, 不得因此放寬斷言
    let sect = (fnName) => {
        let i = src.server.indexOf(`function ${fnName}(`)
        if (i < 0) {
            return ''
        }
        let rest = src.server.slice(i)
        let j = rest.slice(1).search(/\nfunction \w+\(/)
        return j < 0 ? rest : rest.slice(0, j + 1)
    }

    //outside, 取 server 內扣除指定函式區段後之其餘部分(供「此邏輯不得出現於他處」之斷言)
    let outside = (fnName) => {
        let s = sect(fnName)
        return s === '' ? src.server : src.server.split(s).join('')
    }

    //hint, 站點數變動時之處置指引(直接寫在斷言訊息裡, 使下一個人不必回頭翻文件)
    let hint = '站點數與 CLAUDE.md 之「規則帳本」一節不符。處置: 先跑 node tmp/measure_sites.mjs 取得現況清單, 更新 CLAUDE.md 之「規則帳本」一節之該條站點表與狀態欄, 再更新本檔期望值; 回報時附該條之重掃輸出。'

    it('R1 應用端可控值之屬性讀取: handler 內不得再直接讀取應用端回傳物件之欄位', function() {
        //#32 之修正: 三個 download handler 之欄位擷取全部改走 readDownloadFields(其內以 attempt 逐欄收斂)
        //若此數不為 0, 代表有 handler 又開始直接讀 —— 那正是 #32 復發之形狀
        //第十一輪: encodeOut 併入 server 後其內之 get(r, 'state') / get(r, 'msg') 會命中本樣式, 但那個 r 是**編碼器之回傳值**而非應用端物件,
        //屬假陽性, 故扣除該函式區段; 本條要擋的是「路由層直接讀應用端交出之 r」
        let n = countAll(outside('encodeOut'), /get\(r, '/g)
        assert.strict.deepEqual(n, 0, `R1a ${hint}`)
    })

    it('R1 下載來源之觸碰(辨識/狀態/pipeline/具體化)須全部位於 buildDownloadSource 之區段內', function() {
        let re = /streamRead instanceof|streamRead\.readableObjectMode|streamRead\.destroyed|streamRead\.readableEnded|Buffer\.isBuffer\(streamRead\)|buf\.length|stream\.pipeline\(streamRead/g

        //buildDownloadSource 以外(路由與其餘函式)不得再有任何來源觸碰
        assert.strict.deepEqual(countAll(outside('buildDownloadSource'), re), 0, `R1b(buildDownloadSource 以外) ${hint}`)

        //buildDownloadSource 內共 9 個觸碰點
        assert.strict.deepEqual(countAll(sect('buildDownloadSource'), re), 9, `R1b(buildDownloadSource) ${hint}`)
    })

    it('R1 每個觸碰階段皆須包在 attempt 內: buildDownloadSource 三段 + readDownloadFields 一段 + takeStreamRead 一段', function() {
        //三段分別為 identify streamRead / setup pipeline / materialize streamRead
        assert.strict.deepEqual(countAll(sect('buildDownloadSource'), /attempt\(/g), 3, `R1c(buildDownloadSource) ${hint}`)
        assert.strict.deepEqual(countAll(sect('readDownloadFields'), /attempt\(/g), 1, `R1c(readDownloadFields) ${hint}`)
        assert.strict.deepEqual(countAll(sect('takeStreamRead'), /attempt\(/g), 1, `R1c(takeStreamRead) ${hint}`)

        //三個階段名稱須存在, 使 error 事件之訊息可辨識是哪一階段失敗
        for (let stage of ['identify streamRead', 'setup pipeline', 'materialize streamRead']) {
            assert.strict.deepEqual(sect('buildDownloadSource').includes(stage), true, `缺少階段名稱[${stage}]`)
        }
    })

    it('R1 已套之清理站點: callStreamRead(destroyStreamRead 所用者)、hasPipe、isStreamRead 與 countErrorListener 之讀取須在 try 或 pm2resolve 內', function() {
        //自第十一輪起併入其唯一呼叫者 WConverhpServer(帳本 R20);
        //本條鎖的是「屬性讀取在 try 內」這件事, 與它住在哪個檔無關, 故錨點改取各自之函式區段
        let d = sect('destroyStreamRead')
        assert.strict.deepEqual(d !== '', true, 'server 內找不到 destroyStreamRead')
        //2026-12-03(帳本 R36): pipe 之讀取改經 hasPipe(其內自有 try); 2026-12-25(帳本 R40): destroy 之讀取改經 callStreamRead(其內自有 try); 斷言之意不變: 屬性讀取須在 try 內
        assert.strict.deepEqual(/\bv\s*(\.|\?\.|\[)/.test(d), false, 'destroyStreamRead 不得自行讀取串流之屬性(第四輪 #31 之修正)')
        let c = sect('callStreamRead')
        //2027-01-01: callStreamRead 改以 wsemi 之 pm2resolve 攔同步拋錯與拒絕, 斷言之意不變: 屬性讀取須在其攔截範圍內
        assert.strict.deepEqual(c.indexOf('pm2resolve(async() => {') > 0 && c.indexOf('pm2resolve(async() => {') < c.indexOf('v[name]') && c.indexOf('v[name]') < c.indexOf('})()'), true, 'callStreamRead 之 pm2resolve 須包住屬性讀取')

        //2026-12-26: instanceof 讀取原型(代理物件可於此拋錯), 監聽數讀取物件自身之狀態, 皆須在 try 內
        for (let [fn, key] of [['isStreamRead', 'v instanceof stream.Readable'], ['countErrorListener', 'v instanceof EventEmitter']]) {
            let t = sect(fn)
            assert.strict.deepEqual(t.indexOf('try {') > 0 && t.indexOf('try {') < t.indexOf(key) && t.indexOf(key) < t.indexOf('catch (err)'), true, `${fn} 之 try 須包住原型之讀取`)
            assert.strict.deepEqual(countAll(t, /instanceof/g), 1, `${fn} 之原型讀取須恰一處`)
        }

        let h = sect('hasPipe')
        assert.strict.deepEqual(h !== '', true, 'server 內找不到 hasPipe')
        //2026-11-19(帳本 R32): hasPipe 之屬性讀取改為 `let p = v.pipe`(讀出後先經探針再 isfun(p)), 錨點由 isfun(v.pipe) 隨之改為 v.pipe; 斷言之意不變: 屬性讀取須在 try 內
        assert.strict.deepEqual(h.indexOf('v.pipe') > 0 && h.indexOf('try') < h.indexOf('v.pipe'), true, 'hasPipe 之 try 須包住屬性讀取')
        assert.strict.deepEqual(h.indexOf('chkReadable(p)') > h.indexOf('v.pipe') && h.indexOf('isfun(p)') > h.indexOf('chkReadable(p)'), true, 'hasPipe 須先探針再 isfun(R32)')
    })

    it('R2 寫入回應標頭之站點須為 15(路由 8 + 併入之 responseU8aStream / WithError 共 7)', function() {
        let re = /\.header\('|\.type\(/g
        assert.strict.deepEqual(countAll(src.server, re), 15, `R2 ${hint}`)

        //2027-01-01 14 → 15: 送出二進位本體之三處(responseU8aStream、/dwgf、/dw)皆須指明不壓縮, 否則型別為可壓縮者由 hapi 壓縮並移除 Content-Length, 前端之下載進度恆為 0
        assert.strict.deepEqual([countAll(src.server, /\.header\('Content-Encoding', 'identity'\)/g), countAll(src.server, /\.header\('Content-Length', /g)], [3, 3], `R2 帶 Content-Length 者須一併指明不壓縮 ${hint}`)
    })

    it('R2 Return-Msg 須經值域檢核: 訊息可回顯請求端可控字串, 不合法者須略過該標頭而非使回應失敗(#25)', function() {
        let s = sect('responseU8aStream')
        assert.strict.deepEqual(s.includes('isValidHeaderValue'), true, 'responseU8aStream 須以 isValidHeaderValue 檢核 Return-Msg')
        //檢核須與送出成對: 出現在同一個 if 條件內
        assert.strict.deepEqual(/isValidHeaderValue\('Return-Msg', returnMsg\)[\s\S]{0,80}Return-Msg/.test(s), true, '檢核須與 header 送出成對')
    })

    it('R3 codec 呼叫: 總 6 站點(+ encodeStrict 內 1), 嚴格 4(+ encodeStrict 內 1), 寬鬆 2 —— 且兩個寬鬆者皆為刻意不套(本條缺口為 0); 原三個序列化嚴格站點(encodeOut、consume、sendPkg)收斂為 encodeStrict 單一擁有者(R32)', function() {
        let re = /(obj2u8arr|u8arr2obj)\([^)]*\)/g
        let all = []
        for (let k of ['server', 'client', 'mmg']) { //第十一輪: encodeOut 與 responsePacket 已併入 server
            for (let h of (src[k].match(re) || [])) {
                all.push({ k, strict: h.includes('returnWithStateAndMsg') })
            }
        }
        //2026-11-19(帳本 R32): obj2u8arr 之嚴格站點(encodeOut、managerMergeSlices 之 consume、client 之 sendPkg)原為 3 處各自呼叫, 現收斂為 src/encodeStrict.mjs 單一擁有者
        //(其內 1 個嚴格 obj2u8arr + 先經探針); 三處改呼叫 encodeStrict。故此處原 9/7 變 6/4(u8arr2obj 嚴格 4 + 寬鬆 obj2u8arr 2), 嚴格序列化之站點總量不變(3 + 0 = 3 → 擁有者 1 + 呼叫端 3)
        assert.strict.deepEqual(all.length, 6, `R3 總站點數 ${hint}`)
        assert.strict.deepEqual(all.filter((v) => v.strict).length, 4, `R3 嚴格站點數 ${hint}`)

        //encodeStrict 單一擁有者: 其內恰一個嚴格 obj2u8arr, 且先於其呼叫探針; 三個呼叫端各恰一處呼叫、不得再自行呼叫 obj2u8arr 之嚴格模式
        let enc = readCode('src/encodeStrict.mjs')
        assert.strict.deepEqual(countAll(enc, /obj2u8arr\([^)]*returnWithStateAndMsg[^)]*\)/g), 1, `R3 encodeStrict 內嚴格序列化須恰 1 ${hint}`)
        assert.strict.deepEqual(enc.indexOf('chkReadable(data, optProbe)') > 0 && enc.indexOf('chkReadable(data, optProbe)') < enc.indexOf('obj2u8arr(data'), true, 'R32 encodeStrict 須先探針再序列化')
        //兩項上限皆放寬: maxElements 之行為面由 unit-encodeStrict 鎖; maxReads 之預設值為 5000 萬次, 行為案須走訪逾此數(數秒、數百 MB), 故只以此鎖住
        assert.strict.deepEqual(/let optProbe = \{\s+deep: true,\s+maxElements: Number\.MAX_SAFE_INTEGER,\s+maxReads: Number\.MAX_SAFE_INTEGER,\s+\}/.test(enc), true, 'R32 encodeStrict 之探針不得以預設上限拒絕大量資料')
        assert.strict.deepEqual(countAll(src.server, /encodeStrict\(/g), 1, 'R32 server 須恰一處呼叫 encodeStrict(encodeOut)')
        assert.strict.deepEqual(countAll(sect('encodeOut'), /encodeStrict\(o\)/g), 1, 'R32 encodeOut 須經 encodeStrict')
        assert.strict.deepEqual(countAll(src.client, /encodeStrict\(/g), 1, 'R32 client 須恰一處呼叫 encodeStrict(sendPkg)')
        assert.strict.deepEqual(countAll(src.mmg, /encodeStrict\(/g), 1, 'R32 managerMergeSlices 須恰一處呼叫 encodeStrict(consume)')

        //寬鬆之 2 個皆為刻意不套: /slc 之編碼(內容為套件自產字串)、responseU8aStreamWithError(最終退路, 其自身失敗無處可退; 第十一輪起併入 responseU8aStream 同檔)
        //#26 之 /main 請求解碼已於本輪改為嚴格
        let looseByFile = {}
        for (let v of all) {
            if (!v.strict) {
                looseByFile[v.k] = (looseByFile[v.k] || 0) + 1
            }
        }
        //第十一輪: responsePacket 併入 server, 故兩個寬鬆站點皆落在 server(/slc 之編碼、responseU8aStreamWithError 之最終退路)
        assert.strict.deepEqual(looseByFile, { server: 2 }, `R3 寬鬆站點之分佈 ${hint}`)
        assert.strict.deepEqual(countAll(sect('responseU8aStreamWithError'), /obj2u8arr\(out\)/g), 1, `R3 最終退路之寬鬆編碼須在 responseU8aStreamWithError 內 ${hint}`)
    })

    it('R4 數值述詞: 總 14 站點, 安全模式 7; 伺服端建構選項經 getOptReader, 請求所帶之切片序號與總數經 parseCount', function() {
        //第九輪 +1: checkTotalHash 之 fileSize 由 isnum 改為 isp0int 之安全模式(R4b 之未登記站點, 見帳本)
        //第十輪 +1: checkSlicesHash 以實存切片檔名建索引集合之 isp0int(s) —— 刻意寬鬆(對象為本套件自產之檔名段, 另以 String(cint(s)) === s 要求正規寫法)
        let re = /(isp0int|ispint)\([^)]*\)/g
        let n = 0
        let nSafe = 0
        for (let k of ['server', 'client', 'csh', 'cth']) { //第十一輪: isValidFileSize 與 validDownloadField 皆已併入 server
            let hits = src[k].match(re) || []
            n += hits.length
            nSafe += hits.filter((v) => v.includes('optSafe') || v.includes('useLimitSafe')).length
        }
        //2026-12-24 21 → 14、安全模式 11 → 7: server 之選項 port、sizeSlice、sizeMsg、delayForSlice 改經 wsemi 之 getOptReader(rd.int, 恆限安全整數; −4、−4),
        //chunkIndex、chunkTotal 三處改經 parseCount(十進位整數字面; −3、原為刻意寬鬆)
        //同日 14 → 16、7 → 9: maxSizeUpload 之建構檢核(R26 之鍵, 無效時收緊而非取預設, 故不經讀取器)與 check-total-hash 之 fileSize 與其比較前之檢核
        //同日 16 → 15、9 → 8: maxSizeUpload 改以 iseint 判定(與 rd.int 同一述詞, 十六、八、二進位字串視為無效)
        //同日 15 → 14、8 → 7: check-total-hash 之 fileSize 亦改以 iseint 判定(下限 0, 收空檔)
        assert.strict.deepEqual(n, 14, `R4 總站點數 ${hint}`)
        assert.strict.deepEqual(nSafe, 7, `R4 安全模式站點數 ${hint}(7 個刻意寬鬆者之理由見 sgud/rule/rulebook.md 之 R4)`)

        //伺服端執行參數類選項: 讀取器恰建立一次, 整數選項各恰一處 rd.int, 不得另以 get(opt, '<鍵>') 讀取(否則提示與採用值分家)
        assert.strict.deepEqual(countAll(src.server, /getOptReader\(/g), 1, `R4 server 之 getOptReader 須恰一處 ${hint}`)
        assert.strict.deepEqual((src.server.match(/rd\.int\('\w+'/g) || []).sort(), ['checkTimeoutMs', 'delayForSlice', 'maxNodes', 'port', 'sizeMsg', 'sizeSlice'].map((k) => `rd.int('${k}'`), `R4 server 之整數選項 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /get\(opt, '(port|apiName|tokenType|sizeSlice|sizeMsg|maxNodes|delayForSlice|checkTimeoutMs|debug)'/g), 0, 'R4 執行參數類選項不得繞過讀取器')

        assert.strict.deepEqual((src.server.match(/\biseint\([^)]*\)/g) || []), ['iseint(maxSizeUpload, { min: 1 })', 'iseint(fileSize, { min: 0 })'], `R4 maxSizeUpload 與 check-total-hash 之 fileSize 之判定須與 rd.int 相同 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /fileSize = iseint\(fileSize, \{ min: 0 \}\) \? cint\(fileSize\) : null/g), 1, `R4 check-total-hash 之 fileSize 須判定與轉換成對, 無效者為 null 而由 worker 回覆 ${hint}`)

        //請求所帶之切片序號與總數: 定義 1 + 呼叫 3(/slc 之標頭 ×2、merge-slices-push ×1)
        assert.strict.deepEqual(countAll(src.server, /parseCount\(/g), 4, `R4 parseCount 之站點數 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /chunk(Index|Total) = parseCount\(chunk(Index|Total)\)/g), 3, `R4 切片序號與總數須經 parseCount ${hint}`)
    })

    it('R4 fileSize 之檢核與正規化須成對: isValidFileSize 採 isp0int 故接受數字字串, 須以 cint 轉換 —— 下載欄位之判定只由 readOutput 呼叫 validDownloadField, 而 /dwgf 與 /dw 之 fields 皆含 fileSize', function() {
        //why: fileSize 會以 === 與實際位元組數比較(buf.length !== fileSize、計數串流之 n !== fileSize),
        //字串未經 cint 會使長度正確之下載反被判為 fileSize mismatch
        //第十輪: 判定與正規化收歸 validDownloadField(判定本身會觸碰應用端值而須在 attempt 內, 見帳本 R1), 兩路由不再各自手寫
        //第十一輪: 呼叫者收斂為 readOutput 一處(擁有者鎖), 「哪些路由會驗 fileSize」改由 src/routeSpec.mjs 之 fields 表達(與 test/api-axes.mjs 對照, 見 unit-routeSpec); 行為面由 api-sourceTraps / api-downloadShape 逐路由驗
        //第十一輪: validDownloadField 併入 server, 故全檔為「定義 1 + 呼叫 1」共 2; 呼叫者仍須恰為 readOutput 一處
        assert.strict.deepEqual(countAll(src.server, /validDownloadField\(/g), 2, `R4 validDownloadField 須為定義 1 + 呼叫 1 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /function validDownloadField\(/g), 1, `R4 validDownloadField 之定義須恰一處 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /vv = validDownloadField\(/g), 1, `R4 validDownloadField 之呼叫者須恰為 readOutput 一處 ${hint}`)
        assert.strict.deepEqual(countAll(readCode('src/routeSpec.mjs'), /\{ name: 'fileSize' \}/g), 2, `R4 /dwgf 與 /dw 之 fields 皆須含 fileSize ${hint}`)
        //第十一輪: isValidFileSize 併入 server, 全檔為「定義 1 + validDownloadField 內之呼叫 1」共 2;
        //本條要擋的是「路由層自行判定 fileSize」, 故扣除該兩個函式區段後須為 0(併入不得使本條放寬)
        assert.strict.deepEqual(countAll(src.server, /isValidFileSize\(/g), 2, `R4 isValidFileSize 須為定義 1 + 呼叫 1 ${hint}`)
        let restFs = src.server.split(sect('isValidFileSize')).join('').split(sect('validDownloadField')).join('')
        assert.strict.deepEqual(countAll(restFs, /isValidFileSize\(/g), 0, `R4 路由層不得自行判定 fileSize(須經 validDownloadField) ${hint}`)
        //第十一輪: isValidFileSize 與 validDownloadField 皆併入 server, 錨點改取函式區段; 定義與呼叫各鎖一次
        let v = sect('validDownloadField') + sect('isValidFileSize')
        assert.strict.deepEqual(countAll(v, /function isValidFileSize\(v\)/g), 1, `R4 validDownloadField 內須有 isValidFileSize 之唯一定義 ${hint}`)
        assert.strict.deepEqual(countAll(v, /!isValidFileSize\(v\)/g), 1, `R4 validDownloadField 須以 isValidFileSize 判定 ${hint}`)
        assert.strict.deepEqual(countAll(v, /isp0int\(v, \{ useLimitSafe: true \}\)/g), 1, `R4 isValidFileSize 須採 isp0int 之安全模式 ${hint}`)
        assert.strict.deepEqual(countAll(v, /value: cint\(v\)/g), 1, `R4 validDownloadField 須以 cint 正規化 ${hint}`)
    })

    //stripCode, 去除整行註解、JSDoc 與行尾註解(不動 http:// 之雙斜線), 供「禁用寫法」類之掃描使用
    //why: R10 之禁用樣式(err.message 等)正好會出現在「說明為何不用該寫法」的註解裡, 不去除即為假陽性
    //note: 須以 /\r?\n/ 分行 —— 本專案檔案為 CRLF, 只以 '\n' 分行會使每行尾端留 \r,
    //而 JS 之 . 不跨行終止符, 行尾註解之正規式因 $ 錨不到而整條失效(此處踩過一次)
    let stripCode = (fp) => {
        return fs.readFileSync(fp, 'utf8')
            .split(/\r?\n/)
            .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
            .map((line) => line.replace(/([^:])\/\/.*$/, '$1'))
            .join('\n')
    }

    it('R10 取因表達式一律經 getErrorMessage: 禁用寫法須為 0, 站點須為 28', function() {
        //why: err 為應用端 throw/reject 之任意值, 其 message 可為拋錯之 getter、toString 可拋錯。
        //以 err.message / get(err,'message',err) / String(err) 組訊息, 即於 catch 內再拋 —— 保護層自身失效。
        //實測後果: verifyConn 為此形狀 → 裸 HTTP 500 + 0 則事件; 監聽器為此形狀 → 請求永久懸置。
        //分辨力見 test/api-hostileErrorValues.test.mjs(修正前 5 failing)
        //第十一輪: attempt / buildDownloadSource / encodeOut / readDownloadFields / responsePacket 五者皆已併入 server(帳本 R20)
        let fps = [
            'src/WConverhpServer.mjs',
            'src/WConverhpClient.mjs',
            'src/managerMergeSlices.mjs',
        ]
        //第十一輪: 錨點加入 res —— client 之 send 原以 get(res, 'stack') 兜底把整段本機 stack 當成呼叫端可見之錯誤值, 變數叫 res 而躲過本正規式(A 卷 §①-1.4)
        let reBad = /get\((err|e|res), '(message|stack)'|\b(err|e|res)\.(message|stack)\b|String\((err|e|res)\)/g
        let nBad = 0
        let nGood = 0
        let bad = []
        for (let fp of fps) {
            let c = stripCode(fp)
            let hits = c.match(reBad) || []
            if (hits.length > 0) {
                bad.push(`${fp}: ${hits.join(' / ')}`)
            }
            nBad += hits.length
            nGood += countAll(c, /getErrorMessage\(/g)
        }
        assert.strict.deepEqual(nBad, 0, `R10 出現禁用之取因寫法[${bad.join(' ; ')}]。${hint}`)
        //第九輪 14 → 19: server 之 invalid fileSize 樣板 ×2(應用端值不可直接進樣板)、server 之 stop ×1、
        //client 之 cbProgressSafe ×1(axios 進度回呼)、client 之 sendDataSlice 進度回呼保護 ×1
        //第十輪 19 → 28: server 之請求端值進樣板 ×3(/main 解碼本體、func、mode)、建構期失敗 ×2(暫存資料夾、外部 serverHapi 之路由註冊)、
        ///ulctr 之 internal ×1; managerMergeSlices 之 removeStateFile ×1 與 invalid queueId 樣板 ×1; client 之 send 之 JSON 序列化 ×1
        //第十一輪 28 → 30: server 之 failPayload +1、readOutput 統一三路由之欄位失敗訊息(取代 /dwgf 與 /dw 之 fileSize 樣板, −1);
        //client 之 classifyFailure +1(取代 get(res,'stack'); attemptFailed 之事件值亦經之)、downloadBrowser 之 getToken 拋錯 +1; 本數為總量鎖(帳本維護提示), 禁用寫法為 0 那條才是擁有者鎖
        //2026-10-13(前端中止, 帳本 R27)30 → 29: client 之兩處 cbProgress 保護(send 之 cbProgressSafe、sendDataSlice 之包裝)收斂為呼叫層級之 ctx.wrapProgress 一處(−1)
        //2026-12-23(帳本 R38)29 → 28: server 之 failPayload 移除(−1); 控制類路由之無效封包改由 readControl 以固定詞彙之原因通報, 不取外來錯誤之訊息
        //2026-12-24 28 → 27: server 之 invalid mode 回覆不再帶請求值(−1; 帳本 R17)
        //同日 27 → 28: /slc 接收時未預期之例外(+1; 帳本 R5、R17)
        //2027-01-01 總數不變: client 之控制封包序列化改用 wsemi 之 o2j, 其原因為固定文字, 不取外來錯誤之訊息(−1); fdDownload 建立失敗之訊息還原使用端所給之路徑(+1, R43)
        assert.strict.deepEqual(nGood, 28, `R10 站點數 ${hint}`)
    })

    it('R10 之擴充: 請求端之任意 JSON 值不得直接進樣板', function() {
        //why: 不需 getter —— JSON.parse 產物之自有屬性 toString 為非函數值時, 樣板求值即拋 Cannot convert object to primitive value;
        //帳本 R10 原記「JSON.parse 產物結構上不可能帶拋錯 getter, 列刻意不套」為假(實測第十輪 D3: /ulctr 之 {"mode":{"toString":1}} → 裸 HTTP 500 + 0 則事件)
        //分辨力見 test/api-hostileRequestJson.test.mjs(其軸成員自原始碼掃出)
        let s = stripCode('src/WConverhpServer.mjs')
        for (let re of [/invalid mode\[/g, /\$\{get\(inp, 'func'/g, /\$\{get\(rdInp, 'msg'/g]) { //invalid mode 之回覆為固定文字, 不得再帶 mode(帳本 R17)
            assert.strict.deepEqual(countAll(s, re), 0, `R10 請求端值直接進樣板: ${re}`)
        }
        let m = stripCode('src/managerMergeSlices.mjs')
        assert.strict.deepEqual(countAll(m, /invalid id\[\$\{id\}\]/g), 0, 'R10 managerMergeSlices 之 queueId 直接進樣板')
    })

    it('R10 之結構層: 保護函數內「非做不可」之事須排在回報之前', function() {
        //why: 取值層(getErrorMessage 契約上不拋錯)是一道防線, 但保護函數內若還有其他會拋錯之步驟,
        //排在其後之 settle 仍會被跳過。故唯一「非做不可」之事須排在回報之前, 使失效在結構上不可能
        let c = readCode('src/WConverhpServer.mjs')

        //其一, 事件派發之 settle —— 該順序已由 wsemi 之 evEmit 擁有並明載「不得對調」, 本套件之責任是**把 funSettle 傳進去**
        //  wsemi 明載其不猜測 pm 之位置(本套件之 pm 為事件之最後一個參數), 不傳即等於沒有 settle, 監聽器出錯時該請求懸置
        assert.strict.deepEqual(c.includes('funSettle:'), true, 'R10 server 之 evEmit 須傳入 funSettle, 否則監聽器出錯時請求會懸置')
        assert.strict.deepEqual(c.includes('pm.reject(`listener of event['), true, 'R10 funSettle 內須 reject 該次請求之 pm')

        //其二, checkConn 之授權結果 —— 此順序仍由本套件擁有
        let iM = c.indexOf('m = false')
        let iEmitV = c.indexOf(`evEmit('error', \`verifyConn error for apiType[`)
        assert.strict.deepEqual(iM > 0 && iEmitV > 0, true, '找不到 checkConn 之兩個標記')
        assert.strict.deepEqual(iM < iEmitV, true, 'checkConn: m = false 須早於 error 事件之發送(否則組訊息拋錯即逸出成裸 500)')

        //其三, callApp 之「無人接聽」—— 第九輪新增之站點
        //  pm.reject 為此處唯一「非做不可」之事; funError 會走到應用端之 error 監聽器, 其若拋錯而排在前面, 該次請求就永遠不會被 settle
        //  —— 那正是 callApp 存在所要防止的懸置(本模組初版即犯此錯, 由外部複審指出)
        let ca = sect('callApp') //第十一輪: callApp 併入 server(帳本 R20), 錨點改取函式區段
        let iReject = ca.indexOf('pm.reject(msg)')
        let iFunErr = ca.indexOf('funError(msg)')
        assert.strict.deepEqual(iReject > 0 && iFunErr > 0, true, '找不到 callApp 之兩個標記')
        assert.strict.deepEqual(iReject < iFunErr, true, 'callApp: pm.reject 須早於 funError(否則 error 監聽器拋錯時該請求永久懸置)')

        //其四, sendDataSlice 之合併完成 —— 第九輪新增之站點
        //  原本 cbProgressMerge(呼叫應用端之 cbProgress)排在 pm.resolve 之前, 其拋錯被 checkMerging 之 .catch(() => {}) 吞掉,
        //  pm 遂永不 settle, upload() 永久懸置(實測 12000ms 未 settle、0 則事件)
        let cl = readCode('src/WConverhpClient.mjs')
        let iResolveMsg = cl.indexOf('pm.resolve(res.msg)')
        let iMerge = cl.indexOf(`cbProgressMerge({ prog: 100, m: 'download' }) //觸發上傳完畢後之下載回應`, iResolveMsg)
        assert.strict.deepEqual(iResolveMsg > 0 && iMerge > 0, true, '找不到 sendDataSlice 之兩個標記')
        assert.strict.deepEqual(iResolveMsg < iMerge, true, 'checkMerging: pm.resolve 須早於 cbProgressMerge(否則應用端進度回呼拋錯時 upload() 永久懸置)')
    })

    it('R11 派發一律交由 wsemi 之 evEmit / evEmitDelay', function() {
        //why: 其為「於呼叫端堆疊上直接 ev.emit 並以 try 攔截」之單一擁有者, 且把本套件所需之紀律
        //(settle 排在通報之前、通報自身包 try 並留痕、脫勾後仍於新堆疊內攔截、ms 夾至計時器上限)寫成明文契約。
        //自行手寫等於把同一條規則寫第二遍 —— 而規則寫兩遍正是本帳本各條重複出現之形狀
        assert.strict.deepEqual(countAll(src.server, /evEmitBase\(/g), 1, `R11 server 之派發擁有者須恰為 1 ${hint}`)
        assert.strict.deepEqual(countAll(src.client, /evEmitBase\(/g), 1, `R11 client 之派發擁有者須恰為 1 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /evEmitDelayBase\(/g), 1, `R11 server 之脫勾派發擁有者須恰為 1 ${hint}`)
    })

    it('R11 ev.emit 僅得出現於形狀轉接器內', function() {
        //why: wsemi 之通報形狀為 { fun, name, msg, args } 物件, 而本套件 error 事件之對外契約為字串訊息,
        //故須以 funEmit 轉換; 該轉換是 ev.emit 的**唯一**正當用途。其餘任何直接 ev.emit 皆為繞過派發擁有者
        assert.strict.deepEqual(src.server.includes('function funEmitOfPkg('), true, 'R11 找不到形狀轉接器 funEmitOfPkg')
        assert.strict.deepEqual(countAll(src.server, /ev\.emit\(/g), 2, `R11 server 之 ev.emit 須恰為 2(皆於 funEmitOfPkg 內) ${hint}`)
        assert.strict.deepEqual(countAll(src.client, /ev\.emit\(/g), 0, `R11 client 無形狀轉接需求, 不得直接 ev.emit ${hint}`)
    })

    it('R11 以 timer 脫勾派發僅限建構期: evEmitDelay 之 4 個呼叫站點皆須位於路由定義之外', function() {
        //why: 建構期之失敗事件須脫勾, 因應用端於 new 回傳後才有機會註冊監聽器(實測 tmp/probe_r8_defer.mjs);
        //其餘派發站點皆於請求進來後才觸發, 脫勾對其毫無作用而只帶來「堆疊被切斷」之代價
        //第十輪 1 → 3: 暫存資料夾建立失敗、外部 serverHapi 之路由註冊失敗(與啟動失敗同為建構期失敗)。
        //第十二輪 3 → 4: 曝露與存取控制選項有給而無效(帳本 R26)—— 訊息集中於 errsOpt, 以單一迴圈派發(一選項一則); 迴圈本身即一個建構期站點, 其位置同受下方斷言約束
        //刻意不以一個包裝函數把站點數維持為 1: 那會使本條鎖住的變成「包裝函數存在」, 而日後在請求路徑呼叫該包裝函數不會紅(第十輪兩份外部複審指出)
        //故直接斷言**每一個**站點之位置: 不得落在 apiMain 至 startServer 之間(六條路由之定義)
        assert.strict.deepEqual(countAll(src.server, /evEmitDelay\('/g), 4, `R11 evEmitDelay 之呼叫站點數 ${hint}`)
        let iA = src.server.indexOf('let apiMain = {')
        let iZ = src.server.indexOf('async function startServer')
        assert.strict.deepEqual(iA > 0 && iZ > iA, true, '找不到路由定義之起訖標記')
        let i = -1
        while ((i = src.server.indexOf(`evEmitDelay('`, i + 1)) >= 0) {
            assert.strict.deepEqual(i < iA || i > iZ, true, `R11 evEmitDelay 出現於路由定義內(位置 ${i}), 請求期之事件不得脫勾派發`)
        }
        assert.strict.deepEqual(countAll(src.client, /evEmitDelay\(/g), 0, `R11 client 無建構期事件, 不應有脫勾派發 ${hint}`)
    })

    it('R12 應用端呼叫須有接聽者: 判定之唯一擁有者為 noListenerOf; 上傳管線之閘門須排在副作用之前(位置鎖); 閘門之事件名與派發之事件字面一致', function() {
        //why 位置鎖而非計數鎖(第十二輪 A 卷 ③-3、B 卷 ③-2、C 卷 ③-5): 「恰 N 處」擋不住「閘門排錯行」——
        //把 /slc 之閘門移到 createWriteStream 之後計數不變, 卻成了先開檔(寫入模式即截斷既有切片)再拒絕
        //本檔之 readCode 保留每行之 \r(專案檔案為 CRLF), 跨行比對一律用 \r?\n(帳本經驗 E5)

        //擁有者: listenerCount 全檔恰一處且在 noListenerOf 內; callApp 經之
        assert.strict.deepEqual(countAll(src.server, /listenerCount\(/g), 1, `R12 listenerCount 之呼叫須恰為 1 ${hint}`)
        assert.strict.deepEqual(sect('noListenerOf').includes('listenerCount('), true, 'R12 listenerCount 須位於 noListenerOf 內')
        assert.strict.deepEqual(sect('callApp').includes('noListenerOf(ev, name)'), true, 'R12 callApp 須經 noListenerOf 判定')

        //requireListener: 經 noListenerOf 並以 spec.event 為事件名; 先組回覆再通報(帳本 R10 之結構層)
        let iDef = src.server.indexOf('let requireListener = (spec, reply) => {')
        assert.strict.deepEqual(iDef > 0, true, '找不到 requireListener 之定義')
        let rest = src.server.slice(iDef)
        let body = rest.slice(0, rest.search(/\r?\n {4}\}\r?\n/))
        assert.strict.deepEqual(body.includes('noListenerOf(ev, spec.event)'), true, 'R12 requireListener 須經 noListenerOf 且以 spec.event 為事件名')
        let iApp = body.indexOf('reply.app(msg)')
        let iEmit = body.indexOf(`evEmit('error', msg)`)
        assert.strict.deepEqual(iApp > 0 && iEmit > 0 && iApp < iEmit, true, 'R12 requireListener: reply.app 須早於 error 事件(非做不可之事排在回報之前)')

        //位置鎖: /slc 之閘門早於開啟寫入串流; /ulctr 之閘門位於「merge-slices-get 以外」之條件內且早於 procCore(worker 與合併)
        let routeOf = (a, b) => src.server.slice(src.server.indexOf(a), src.server.indexOf(b))
        let slc = routeOf('let apiUploadSlice = {', 'let apiDownloadGetFilename = {')
        let iGateSlc = slc.indexOf('requireListener(spec, reply)')
        let iOpen = slc.indexOf('fs.createWriteStream(')
        assert.strict.deepEqual(iGateSlc > 0 && iOpen > 0 && iGateSlc < iOpen, true, 'R12 /slc: 閘門須早於開啟寫入串流')
        let ulctr = routeOf('let apiUploadCheck = {', 'let apiUploadSlice = {')
        let iGateUl = ulctr.search(/if \(mode !== 'merge-slices-get'\) \{\r?\n\s+let refused = requireListener\(spec, reply\)/)
        let iCore = ulctr.indexOf('let procCore = async')
        assert.strict.deepEqual(iGateUl > 0 && iCore > 0 && iGateUl < iCore, true, 'R12 /ulctr: 閘門須位於 merge-slices-get 以外之條件內且早於 procCore')
        assert.strict.deepEqual(countAll(src.server, /requireListener\(spec, reply\)/g), 2, 'R12 閘門之呼叫站點須恰為 /slc 與 /ulctr 兩處')

        //一致性: 閘門之事件名(routeSpec.event)與派發之事件字面(procDeal / procUpload / procDownload 之 procApp 第一參數)為同一事實之兩份來源(第十二輪 B 卷 ③-D5)
        let lit = (fn) => {
            let m = src.server.match(new RegExp(`async function ${fn}\\([^)]*\\) \\{\\r?\\n\\s+return procApp\\('(\\w+)'`))
            return m ? m[1] : ''
        }
        assert.strict.deepEqual(lit('procDeal'), routeSpec.main.event, 'R12 /main 派發之事件須等於 routeSpec.main.event')
        assert.strict.deepEqual(lit('procUpload'), routeSpec.ulctr.event, 'R12 /ulctr 派發之事件須等於 routeSpec.ulctr.event')
        assert.strict.deepEqual(lit('procUpload'), routeSpec.slc.event, 'R12 /slc 之閘門事件須等於上傳管線派發之事件')
        for (let k of ['dwgfn', 'dwgf', 'dw']) {
            assert.strict.deepEqual(lit('procDownload'), routeSpec[k].event, `R12 /${k} 派發之事件須等於 routeSpec.${k}.event`)
        }
        assert.strict.deepEqual(routeOf('let apiMain = {', 'let apiUploadCheck = {').includes('procDeal('), true, 'R12 /main 須經 procDeal 派發')
        assert.strict.deepEqual(ulctr.includes('procUpload('), true, 'R12 /ulctr 須經 procUpload 派發')
    })

    it('R12 驗證函數之時限: verifyConn 只由 checkConn 呼叫一處, 其 Promise 一律經 pmTimeout 等候', function() {
        //why: 依跨套件規格, 非同步之驗證須有時限(2026-12-24 由呼叫端責任改判為套件責任); 行為面由 test/api-verifyTimeout.test.mjs 鎖
        assert.strict.deepEqual(countAll(src.server, /= verifyConn\(inp\)/g), 1, `R12 verifyConn 之呼叫須恰一處 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /pmTimeout\(/g), 2, `R12 等候之站點: checkConn、stop 之等候合併 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /const r = verifyConn\(inp\)[^;]*?\sm = typeof r === 'boolean' \? r : await pmTimeout\(\(async\(\) => r\)\(\), checkTimeoutMs\)/g), 1, `R12 checkConn: 不是布林者一律包成原生 Promise 並以 pmTimeout 等候 ${hint}`)
        let iConn = src.server.indexOf('async function checkConn(inp) {')
        let conn = src.server.slice(iConn, src.server.indexOf('return m === true', iConn))
        assert.strict.deepEqual([iConn > 0, countAll(conn, /\bawait\b/g), countAll(conn, /\bispm\(|instanceof|toString/g)], [true, 1, 0], 'R12 checkConn 不得無時限等候, 亦不得依型別標籤判定要不要等候')
        //2026-12-26: ispm 只得用於套件自建之 Promise(evEmit 之 pm、建構期之 pmStart ×2), 不得用於應用端之回傳值
        assert.strict.deepEqual((src.server.match(/\bispm\(\w+\)/g) || []).sort(), ['ispm(pm)', 'ispm(pmStart)', 'ispm(pmStart)'], `R12 ispm 之站點 ${hint}`)
        for (let k of ['client', 'mmg', 'csh', 'cth']) {
            assert.strict.deepEqual(countAll(src[k], /\bispm\(/g), 0, `R12 ${k} 不得以 ispm 判定 ${hint}`)
        }
        assert.strict.deepEqual(countAll(conn, /pm2resolve/g), 0, 'R12 不得改用 pm2resolve(其對 reason 為 cancelled 者之特例會改變事件文字)')
        assert.strict.deepEqual([countAll(src.server, /\bpm2resolve\(/g), countAll(sect('callStreamRead'), /\bpm2resolve\(/g)], [1, 1], `R12 pm2resolve 只得用於捨棄結果之處 ${hint}`)
    })

    it('R11 監聽器須為同步之契約須寫在建構函數之 JSDoc 內', function() {
        //why: 此為對外契約(不支援 async 監聽器), 未寫進 JSDoc 者等於沒有裁定
        for (let fp of ['src/WConverhpServer.mjs', 'src/WConverhpClient.mjs']) {
            let doc = fs.readFileSync(fp, 'utf8')
            assert.strict.deepEqual(doc.includes('監聽器須為同步函數'), true, `${fp} 之 JSDoc 缺少「監聽器須為同步」之契約`)
        }
    })

    it('R5 error 事件發送站點(總量, 帳本維護提示): server 28(即時 23 + 建構期脫勾 4 + 監聽器出錯之通報 1)、client 13(呼叫層級之 ctx.emit 12 + 入口之 evEmit 1)', function() {
        //其中建構期之 start server error 走 evEmitDelay(見 R11), 監聽器出錯之通報則於形狀轉接器 funEmitOfPkg 內發出
        //第九輪 23 → 26: procApp 之「無人接聽」通報 ×1(R12)、stop 之停止失敗通報 ×1(R11 之建構期同族)、
        ///dwgfn 之 filename 正規化失敗 ×1(R3: 協定鍵內之值亦會靜默消失)
        //第十輪 26 → 28: procApp 之輸出為 function/symbol ×1、/ulctr 之 internal ×1、/dwgf 之 filename 判定拋錯 ×1, 而 /dwgfn 之 filename 兩處判定併為一處 −1
        //第十一輪 28 → 19: 三路由之下載欄位失敗(9 處)收斂為 readOutput 之 2 處、三路由之「回應無法序列化」(3 處)收斂為 replyPacket 之 1 處, 另 failPayload +1
        //client 13 → 10: serverError 之 emit、callApiCore 三個解析失敗分支、send 之 catch 共 5 處收斂為 attemptFailed 1 處, 另 downloadBrowser 之 getToken 拋錯 +1
        //第十二輪 19 → 21: 上傳管線之接聽者閘門 requireListener ×1(R12 之延伸)、/main 於 admit 期間已中斷之補判 ×1(/slc 之同一補判走既有 onAbort 而不新增站點);
        //建構期脫勾 3 → 4: 曝露與存取控制選項有給而無效之 errsOpt 派發迴圈(R26)
        //2026-12-23(帳本 R38)21 → 21: failPayload −1、readControl +1(同為控制類路由之無效封包, 移至驗證之後)
        //2026-12-24 21 → 22: /slc 接收時未預期之例外 +1(原以原始例外回前端且 0 則事件)
        //2026-12-29 22 → 23: procApp 之「交出之值讀取 then 即拋錯」+1(原為引擎之訊息回前端且 0 則事件)
        //總量只能偵測「有人增刪了一處」, 偵測不到「同一次失敗發了兩則」或「某條路由漏了處置」—— 行為面由 test/api-errorEventOnce.test.mjs(失敗種類 × 六路由)與 api-clientAttemptEvents 鎖(B 卷 §③-3.6)
        assert.strict.deepEqual(countAll(src.server, /evEmit\('error'/g), 23, `R5 即時派發之站點數 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /evEmitDelay\('error'/g), 4, `R5 建構期脫勾派發之站點數 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /ev\.emit\('error'/g), 1, `R5 監聽器出錯之通報站點數 ${hint}`)
        //2026-10-13(前端中止, 帳本 R27): client 之 error 事件改由呼叫層級之 ctx.emit 發出(中止後不發), 只有入口之 `invalid opt.signal` 仍為 evEmit(其時尚無中止範圍);
        //站點 10 → 10: +1(invalid opt.signal)、−1(兩處 cbProgress 保護收斂為 ctx.wrapProgress 一處, 同 R10)。原規劃之 10 → 11 未計入該收斂
        //2026-10-14(帳本 R29, 主控裁示 N6): 10 → 11, upload 之雜湊計算失敗改為入口失敗(一則事件 + classifyFailure 之值), 原以原始錯誤物件拒絕且 0 則
        //2026-12-29 11 → 13: download 之 fileId 不合 +1、瀏覽器下載管理器路徑之網址組不出 +1(原為引擎之 URIError 逸出且 0 則事件)
        assert.strict.deepEqual(countAll(src.client, /(?:evEmit|ctx\.emit)\('error'/g), 13, `R5 client 之站點數 ${hint}`)
    })

    it('R28 測試建構伺服器一律給 pathUploadTemp(落 test/_tmp/<案名>/), 不得取預設值而於 repo 根建立 uploadTemp/', function() {
        //why: 伺服器之 pathUploadTemp 預設為 ./uploadTemp(cwd 為 repo 根), 建構即建立該資料夾; run02、run03 盤點有 9 檔取預設 ——
        //其一(api-uploadLargeFile)每跑一次留一個合併結果檔(.ro), 已累積 117 個; 其餘 8 檔不上傳, 只是每次重建 repo 根之空資料夾
        let files = [
            ...fs.readdirSync('test').filter((n) => n.endsWith('.mjs')).map((n) => `test/${n}`),
            ...fs.readdirSync('test/tools').filter((n) => n.endsWith('.mjs')).map((n) => `test/tools/${n}`),
        ]

        //enclosed, 自開括號(或開大括號)起以配對取出其內文(含跨行)
        let enclosed = (s, iOpen, open, close) => {
            let depth = 0
            for (let i = iOpen; i < s.length; i++) {
                if (s[i] === open) {
                    depth += 1
                }
                else if (s[i] === close) {
                    depth -= 1
                    if (depth === 0) {
                        return s.slice(iOpen + 1, i)
                    }
                }
            }
            return null
        }

        //objOf, 參數為識別字時(如 new WConverhpServer(opt)), 取同檔內在該呼叫之前最近一次 `let <識別字> = {` 之物件內文
        let objOf = (s, id, iBefore) => {
            let iLast = -1
            for (let m of s.matchAll(new RegExp(`let ${id} = \\{`, 'g'))) {
                if (m.index < iBefore) {
                    iLast = m.index + m[0].length - 1
                }
            }
            return iLast < 0 ? null : enclosed(s, iLast, '{', '}')
        }

        let n = 0
        let bad = []
        for (let fp of files) {
            let s = readCode(fp)
            for (let m of s.matchAll(/new WConverhpServer\(|(?<!function )startServer\(/g)) {
                //test/tools/e2e-setup.mjs 之 startServer 以 `...opt` 轉交, 由其呼叫端各自給(呼叫端皆在本掃描內)
                if (fp === 'test/tools/e2e-setup.mjs' && m[0].startsWith('new ')) {
                    continue
                }
                n += 1
                let a = enclosed(s, m.index + m[0].length - 1, '(', ')')
                let id = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(a || '')
                let body = id ? objOf(s, id[1], m.index) : a
                if (body === null || !/\bpathUploadTemp\b/.test(body)) {
                    bad.push(`${fp}:${s.slice(0, m.index).split('\n').length}`)
                }
            }
        }
        assert.strict.deepEqual(n >= 70, true, `R28 建構站點只掃到 ${n} 個(掃描失效?)`)
        assert.strict.deepEqual(bad, [], `R28 以下建構站點未給 pathUploadTemp(將於 repo 根建立 uploadTemp/): ${bad.join(', ')}`)
    })

    it('R27 一次公開呼叫對外之全部輸出經其 ctx 之出口; 公開 promise 與中止競速(前端中止之單一擁有者)', function() {
        //why: 前端原無「一次公開呼叫」之範圍概念, error 事件、cbProgress、console 訊息、getToken 散在各站點直接呼叫。
        //run01 之模擬 v1 逐等待點判中止, 獨立複審找出之四個缺口(中止後仍呼叫 cbProgress、仍發 error、於續行窗口以值 resolve、仍呼叫 getToken)全是「下一個沒寫到之站點」。
        //本條鎖住兩個擁有者: ①入口(openCall → ctx.run 之入口競速)②出口(ctx.emit / ctx.log / ctx.wrapProgress / ctx.callApp)。
        //日後新增之對外輸出若繞過 ctx(直接 evEmit('error'、console.log、呼叫 fetchToken、自行包裝 cbProgress), 本條即紅; 行為面由 test/api-clientAbort.test.mjs 與 test/e2e-abort.test.mjs 鎖
        let c = src.client
        let iCtx = c.indexOf('let genCallCtx = (scope) => {')
        let iOpen = c.indexOf('let openCall = (opt) => {')
        let iAfterOpen = c.indexOf('let noRetrySet = new WeakSet(', iOpen) //2026-10-14: openCall 之後之第一個定義由 symNoRetry 改為 noRetrySet(帳本 R29)
        assert.strict.deepEqual(iCtx > 0 && iOpen > iCtx && iAfterOpen > iOpen, true, 'R27 找不到 genCallCtx 與 openCall 之定義(或順序改變)')

        //ctx 只由入口建立: genCallCtx 定義 1 + openCall 內呼叫 1; 三個公開方法皆經 openCall, 皆以 ctx.run 執行本體(download 依環境兩分支)
        assert.strict.deepEqual(countAll(c, /genCallCtx\(/g), 1, 'R27 genCallCtx 只得於 openCall 內呼叫一次(ctx 由入口建立)')
        assert.strict.deepEqual(countAll(c, /openCall\(opt\)/g), 3, 'R27 execute、upload、download 皆須經 openCall')
        assert.strict.deepEqual(countAll(c, /ctx\.run\(/g), 3, 'R27 公開方法之本體須經 ctx.run(入口競速): execute、upload、download 各 1')
        for (let sig of ['let execute = async(func, input, cbProgress, opt = {}) => {', 'let upload = async(filename, input, cbProgress, opt = {}) => {', 'let download = async(fileId, cbProgress, opt = {}) => {']) {
            assert.strict.deepEqual(c.includes(sig), true, `R27 公開方法之簽章須含 opt: ${sig}`)
        }

        //error 事件: 直接 evEmit('error' 只得於 openCall 內一處(invalid opt.signal, 其時尚無範圍); 其餘一律 ctx.emit
        assert.strict.deepEqual(countAll(c, /evEmit\('error'/g), 1, 'R27 client 直接 evEmit(\'error\' 只得一處')
        let iE = c.indexOf(`evEmit('error'`)
        assert.strict.deepEqual(iE > iOpen && iE < iAfterOpen, true, 'R27 唯一之直接 evEmit(\'error\' 須位於 openCall 內')

        //console 訊息: 2026-11-24(帳本 R33)起 client 不直接呼叫 console, ctx.log 之實作內經診斷出口 diag(wsemi 之 getDiag)一處(中止後不輸出之守門仍在 ctx.log, 出口只此一處)
        assert.strict.deepEqual(countAll(c, /console\.\w+\(/g), 0, 'R27/R33 client 不得直接呼叫 console(診斷輸出一律經 ctx.log → diag)')
        assert.strict.deepEqual(countAll(c, /(^|[^.\w])diag\(label, safe, getDetail\)/g), 1, 'R27/R33 診斷出口 diag 只得於 ctx.log 之實作內一處')
        let iL = c.indexOf('diag(label, safe, getDetail)')
        assert.strict.deepEqual(iL > iCtx && iL < iOpen, true, 'R27 唯一之診斷出口須位於 genCallCtx 內')

        //getToken: fetchToken 之呼叫皆經 ctx.callApp(已中止即不呼叫)
        assert.strict.deepEqual(countAll(c, /fetchToken\(ctx\)/g), 2, 'R27 fetchToken 之呼叫點須為 2(callApiCore、downloadBrowser 管理器路徑)')
        assert.strict.deepEqual(countAll(c, /ctx\.callApp\(\(\) => fetchToken\(ctx\)\)/g), 2, 'R27 fetchToken 須經 ctx.callApp 呼叫')
        assert.strict.deepEqual(countAll(c, /\bgetToken\(\)/g), 1, 'R12 getToken 之呼叫須恰一處')
        assert.strict.deepEqual(countAll(c, /await Promise\.race\(\[getToken\(\), pmLate\]\)/g), 1, 'R12 getToken 之等候須有時限')

        //cbProgress: 保護只由 ctx.wrapProgress 擁有(send 與 sendDataSlice 各包一次), 不得再自行手寫保護
        assert.strict.deepEqual(countAll(c, /ctx\.wrapProgress\(/g), 2, 'R27 cbProgress 須經 ctx.wrapProgress(send、sendDataSlice 各一)')
        assert.strict.deepEqual(countAll(c, /isfun\(cbProgress\)|isCallbackFun\(cbProgress\)|cbProgressRaw|bCbProgressErr|bCbProgErr/g), 0, 'R27 不得於 ctx.wrapProgress 以外自行補預設或手寫進度保護')
        //其拋錯與所回傳之 Promise 之拒絕(R13)經同一個只報首次之出口, 回傳值不看型別標籤、不等候; 行為面由 test/api-callbackOptions.test.mjs 鎖
        let w = c.slice(c.indexOf('ctx.wrapProgress = (cb) => {'), c.indexOf('ctx.callApp = (fn) => {'))
        assert.strict.deepEqual(/let report = \(err\) => \{\s+if \(!bErr\) \{\s+bErr = true\s+ctx\.emit\('error', `cbProgress error: \$\{getErrorMessage\(err\)\}`\)\s+\}\s+\}/.test(w), true, 'R13 wrapProgress 之失敗須經 report, 只報首次一則')
        assert.strict.deepEqual(/try \{\s+Promise\.resolve\(cb\(msg\)\)\.catch\(report\)[^\n]*\s+\}\s+catch \(err\) \{\s+report\(err\)\s+\}/.test(w), true, 'R13 wrapProgress 須接住 cbProgress 之拋錯與回傳之拒絕, 且不等候')
        let iSds = c.indexOf('let sendDataSlice = async(ctx, ')
        let iWrap = c.indexOf('cbProgress = ctx.wrapProgress(cbProgress)', iSds)
        let iFirstCall = c.indexOf('cbProgress({', iSds)
        assert.strict.deepEqual(iSds > 0 && iWrap > iSds && iWrap < iFirstCall, true, 'R27 sendDataSlice 須於第一次呼叫 cbProgress 之前即經 ctx.wrapProgress')

        //ctx 明傳: attemptFailed 之兩呼叫點、各內部函式之第一參數
        assert.strict.deepEqual(countAll(c, /attemptFailed\(ctx, /g), 2, 'R27 attemptFailed 須以 ctx 明傳')
        for (let sig of ['let send = async(ctx, type, pkg, opt = {}) => {', 'let sendPkg = async(ctx, type, data, cbProgress) => {', 'let sendDataSlice = async(ctx, fileTotalName, bb, cbProgress) => {', 'let checkMerging = (ctx) => {', 'let downloadNodejs = async(ctx, ', 'let downloadBrowser = async(ctx, ']) {
            assert.strict.deepEqual(c.includes(sig), true, `R27 ctx 須明傳: ${sig}`)
        }

        //釋放資源之最佳化(非正確性之來源, 但須存在): 交 axios 之 signal、可中止之退避、合併輪詢之 onAbort
        assert.strict.deepEqual(countAll(c, /signal: ctx\.scope\.signal/g), 1, 'R27 axios 組態須帶本呼叫之 signal')
        assert.strict.deepEqual(countAll(c, /await ctx\.scope\.delay\(t\)/g), 1, 'R27 退避須可被中止')
        assert.strict.deepEqual(countAll(c, /[^.\w]delay\(/g), 0, 'R27 不得使用不可中止之 delay')
        assert.strict.deepEqual(countAll(c, /ctx\.scope\.onAbort\(/g), 2, 'R27 合併輪詢與 getToken 之時限計時器須於中止時停止')

        //nodejs 下載之落檔: 已中止者不建檔、建檔後之中止於 abort() 之同步期間即刪不完整檔(拒絕當下即無殘檔; 「取消後立刻重下載」時不截斷、不刪到新檔)
        assert.strict.deepEqual(c.includes(`saveStreamToFile(streamRecv, get(opt, 'fdDownload', ''), filename, ctx.scope, get(opt, 'fdGiven', ''))`), true, 'R27 nodejs 落檔須帶本呼叫之中止範圍')
        let iSave = c.indexOf('async function saveStreamToFile(')
        let iChk = c.indexOf('scope.isAborted()', iSave)
        let iCreate = c.indexOf(`fs.createWriteStream(fpTemp, { fd: fs.openSync(fpTemp, 'wx') })`, iSave)
        let iReg = c.indexOf('scope.onAbort(', iSave)
        assert.strict.deepEqual(iSave > 0 && iChk > iSave && iChk < iCreate && iReg > iCreate, true, 'R27 saveStreamToFile 須於建檔前判中止、建檔後註冊中止時之刪除')

        //舊檔不得先毀(2026-12-22): 只寫暫存名, 正式名只由改名產生; 刪除只針對暫存名; fs 只由變數字串動態匯入(client 不得匯入 wsemi 之 fs* 函數, 否則瀏覽器打包即壞)
        assert.strict.deepEqual(countAll(c, /fs\.createWriteStream\(|fs\.openSync\(/g), 2, 'R27 client 之建檔站點須恰為暫存檔一處')
        assert.strict.deepEqual(countAll(c, /fs\.renameSync\(fpTemp, fp\)/g), 1, 'R27 正式名須只由暫存檔改名產生')
        assert.strict.deepEqual(countAll(c, /fs\.unlinkSync\(/g), 1, 'R27 client 之刪檔站點須恰一處')
        assert.strict.deepEqual(countAll(c, /fs\.unlinkSync\(fpTemp\)/g), 1, 'R27 client 只得刪除自己之暫存檔')
        assert.strict.deepEqual(countAll(c, /from 'wsemi\/src\/_?fs[A-Z]|from '(node:)?(fs|path|stream)'/g), 0, 'R27 client 不得靜態匯入 fs 系模組')

        //下載管理器: 交給瀏覽器(a.click())不可撤銷, 須於取得 token 之後、交出之前判中止(入口競速只決定 promise 之結局, 擋不住已觸發之下載)
        let iDb = c.indexOf('let downloadBrowser = async(ctx, ')
        let iTok = c.indexOf('ctx.callApp(() => fetchToken(ctx))', iDb)
        let iClick = c.indexOf('a.click()', iDb)
        let iPre = c.lastIndexOf('if (ctx.scope.isAborted())', iClick)
        assert.strict.deepEqual(iDb > 0 && iTok > iDb && iPre > iTok && iPre < iClick, true, 'R27 downloadBrowser 須於取 token 之後、a.click() 之前判中止')

        //中止範圍之單一擁有者為 src/genAbortScope.mjs(帳本 R20 之 B: 有獨立單元測試); opt.signal 之型別判定為 wsemi 之 isAbortSignal
        assert.strict.deepEqual(c.includes(`import genAbortScope from './genAbortScope.mjs'`), true, 'R27 client 須自 src/genAbortScope.mjs 取得中止範圍')
        assert.strict.deepEqual(c.includes(`import isAbortSignal from 'wsemi/src/isAbortSignal.mjs'`), true, 'R27 opt.signal 之型別須以 wsemi 之 isAbortSignal 判定')
        assert.strict.deepEqual(countAll(c, /new AbortController\(|addEventListener\('abort'/g), 0, 'R27 client 不得自行建立 AbortController 或掛 abort 監聽(由 genAbortScope 擁有)')
    })

    it('R5 擁有者鎖(有分辨力者): 六路由之 verifyConn 與 handler 事件只由 admit 發; client「一次嘗試失敗」之事件只由 attemptFailed 發, 呼叫點恰為 callApi 迴圈與 checkMerging', function() {
        //why 擁有者鎖而非總量鎖: 數字若是「擁有者的個數」就鎖, 若是「站點的總量」就降級為帳本維護提示(B 卷 §③-3.6, 帳本維護規則第 6 條)
        assert.strict.deepEqual(countAll(src.server, /checkConn\(/g), 2, 'R5 checkConn 須只有定義與 admit 內之唯一呼叫, 路由不得直接呼叫')
        assert.strict.deepEqual(countAll(src.server, /evEmit\('handler'/g), 1, 'R5 handler 事件須只由 admit 發(權限未通過即不發)')
        assert.strict.deepEqual(countAll(src.server, /admit\(req, ctx, spec, reply\)/g), 6, 'R5 六路由皆須經 admit')
        assert.strict.deepEqual(countAll(src.server, /ctxOf\(req, spec\)/g), 6, 'R5 六路由之請求脈絡皆須經 ctxOf')
        assert.strict.deepEqual(countAll(src.server, /replyOf\(res, spec\)/g), 6, 'R5 六路由之錯誤回覆器皆須經 replyOf')
        assert.strict.deepEqual(countAll(src.server, /readOutput\(/g), 3, 'R5 三條下載路由之欄位處置皆須經 readOutput(擁有者)')
        assert.strict.deepEqual(countAll(src.server, /replyPacket\(/g), 3, 'R5 控制封包之收尾須經 replyPacket(/main、/ulctr、/dwgfn)')
        assert.strict.deepEqual(src.client.includes('let attemptFailed = ('), true, 'R5 client 找不到 attemptFailed 之定義')
        assert.strict.deepEqual(countAll(src.client, /attemptFailed\(/g), 2, 'R5 client 之 attemptFailed 呼叫點: callApi 之重試迴圈、checkMerging 之 state:error 各 1')
        assert.strict.deepEqual(src.client.includes('serverError'), false, 'R5 client 之 serverError 已由 wrapNoRetry(包裝)與 attemptFailed(事件)取代, 不得再出現(否則同一事實兩個擁有者)')
    })

    it('R17 回前端之錯誤訊息不得含伺服器路徑與底層細節: /ulctr 之內部呼叫一律經 internal', function() {
        //why: 內部例外(worker、合併佇列)之訊息常含伺服器絕對路徑; 原本原樣進入錯誤封包 —— 暫存資料夾不在時前端收到
        //`Error: fd[<伺服器絕對路徑>] is not a folder` 且伺服器 0 則事件(實測第十輪 A11/N5)。internal 使細節只進 error 事件
        assert.strict.deepEqual(countAll(src.server, /(?<!\.)internal\('/g), 4, `R17 internal 之站點數(check total hash、check slices hash、push merge task、get merge task; 不計 reply.internal) ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /await (checkTotalHash|checkSlicesHash|mmg\.(push|get))\(/g), 0, `R17 不得繞過 internal 直接 await 內部呼叫 ${hint}`)
    })

    it('R17 回前端之錯誤訊息為固定文字: reply.* 與各 reject 之引數除下列各處外皆為字串字面', function() {
        //以程式列出全部引數, 非字面者須逐一登記其為何不含請求值、例外文字與路徑; 樣板之 ${x} 於此寫為 <x>
        let known = {
            'pm.reject(msg)': 1, //callApp: 無人接聽之固定訊息(noListenerOf, 只含事件名)
            'pm.reject(`listener of event[<name>] error`)': 1, //只含事件名
            'pm.reject(err)': 1, //procApp: 應用端之拒絕值, 為應用端對前端之回覆
            'pm.reject(`receive payload error: <getErrorMessage(err)>`)': 1, //readBody: 連線已中斷; 向外拋出後由 hapi 回通用之 500, 文字只進其伺服端紀錄
            'reply.permission()': 1,
            'reply.app(msg)': 1, //requireListener: 同 noListenerOf
            'reply.output(`invalid <f.name>`)': 1, //欄位名取自 routeSpec
            'reply.output(bs.error)': 2, //buildDownloadSource 之兩種固定訊息, 原因另置於 reason 只進事件
            'Promise.reject(`<mode> failed`)': 1, //mode 已檢核為四個字面之一
            'Promise.reject(we)': 2, //workerError: 模式名加 worker 之固定訊息
            'Promise.reject(err.value)': 1, //internal: 以 wrapAppReject 包裝之應用端拒絕值, 為應用端對前端之回覆(同 procApp 之 pm.reject(err))
        }
        let got = {}
        let nLiteral = 0
        for (let m of stripCode('src/WConverhpServer.mjs').matchAll(/\b(?:reply\.\w+|pmm?\.reject|Promise\.reject)\(([^\n]*)\)/g)) {
            if (/^'[^']*'$/.test(m[1])) {
                nLiteral += 1
                continue
            }
            let k = m[0].replace(/\$\{([^}]*)\}/g, '<$1>')
            got[k] = (got[k] || 0) + 1
        }
        assert.strict.deepEqual(got, known, `R17 回前端訊息之非字面站點 ${hint}`)
        assert.strict.deepEqual(nLiteral, 27, `R17 回前端訊息之字面站點數 ${hint}`)
        //以 out.error 回覆者: replyPacket 與三條下載路由為應用端之拒絕值或經 internal 之固定訊息; /slc 只放行 receive 之兩種固定訊息, 其餘換為固定訊息
        assert.strict.deepEqual(countAll(src.server, /out\.error = /g), 5, `R17 out.error 之站點數(replyPacket、/slc、三條下載路由) ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /if \(err !== 'write chunk error' && err !== 'receive chunk error'\) \{/g), 1, `R17 /slc 之回覆須只放行固定訊息 ${hint}`)
        assert.strict.deepEqual([...new Set(src.server.match(/return \{ error: '[^']*', reason/g))].sort(), ['return { error: \'fileSize mismatch\', reason', 'return { error: \'invalid streamRead\', reason'], 'R17 buildDownloadSource 之 error 須為固定文字')
    })

    it('e2e 之中介夾由每個 e2e 檔各自登記收尾(--parallel 下同一工作行程依序執行多個檔, 於模組載入時登記者只屬第一個)', function() {
        let fns = fs.readdirSync('test').filter((v) => /^e2e-.*\.test\.mjs$/.test(v))
        assert.strict.deepEqual(fns.length > 0, true)
        for (let fn of fns) {
            assert.strict.deepEqual(countAll(readCode(`test/${fn}`).replace(/\r/g, ''), /^registerCleanup\(\)$/gm), 1, `${fn} 須於檔案頂層呼叫 registerCleanup 一次`)
        }
        let setup = readCode('test/tools/e2e-setup.mjs')
        assert.strict.deepEqual(countAll(setup, /globalThis\.after\(/g), 1, 'e2e-setup 只得於 registerCleanup 內登記')
        assert.strict.deepEqual(/function registerCleanup\(\) \{\s*globalThis\.after\(/.test(setup), true, 'e2e-setup 只得於 registerCleanup 內登記')
    })

    it('R18 完成標記須證明其所指之內容: .done 之寫入者只在 managerMergeSlices, 正式名只由 rename 產生, 新一代合併前舊標記失效', function() {
        //why: 原本 worker 合併完即寫 .done(不核對雜湊), 且新一代合併不清除舊 .done ——
        //上一代 .done 殘留 + 本代合併中行程中止, 重啟後殘檔以 success 交出(實測 134217728 bytes 之檔交出 3342336 bytes, 第十輪 D1)
        //行為面之保護見 test/unit-mergeGeneration.test.mjs 與 test/api-uploadMergeIntegrity.test.mjs; 本條鎖住結構
        let ms = readCode('src/mergeSlices.mjs')
        assert.strict.deepEqual(countAll(ms, /writeFileSync/g), 0, `R18 worker 不得寫任何狀態標記 ${hint}`)
        assert.strict.deepEqual(countAll(ms, /retryOnBusy\(\(\) => fsGetFileXxHash\(fpOut\)\)/g), 1, `R18、R37 worker 須回傳合併檔之雜湊供核對, 且遇占用時重試 ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /writeFileSync\(ps\.fpd/g), 2, `R18 .done 之寫入者須恰為 2(合併後核對相符、verifyAndMark 核對相符) ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /await retryOnBusy\(\(n\) => \(n === 1 \? fs\.writeFileSync\(ps\.fpd, '', 'utf8'\) : verifyAndMark\(fileHash, ps\)\)\)/g), 1, `R18、R37 合併完成後之 .done 須遇占用時重試, 且重試者須重新核對合併檔 ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /\bverifyAndMark\(/g), 2, `R18 核對後隨即寫 .done 之唯一實作 verifyAndMark 之使用處(verifyMerged、合併完成後之重試) ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /h = await fsGetFileXxHash\(ps\.fp\)\r?\n\s+if \(h === fileHash\) \{\r?\n\s+fs\.writeFileSync\(ps\.fpd, '', 'utf8'\)\r?\n/g), 1, `R18 verifyAndMark 於雜湊相符之次行即寫 .done, 兩者之間不得有其他敘述 ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /await renameFile\(ps\.fpm, ps\.fp\)/g), 1, `R18 合併檔之正式名須只由 rename 產生 ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /renameFile\(/g), 1, `R18 改名站點須恰一處(合併檔之發布) ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /await removeStateFile\(ps\.fpd\)/g), 1, `R18 新一代合併前須使舊 .done 失效 ${hint}`)
        let iHash = src.mmg.indexOf('if (h !== fileHash)')
        let iRename = src.mmg.indexOf('await renameFile(ps.fpm, ps.fp)')
        let iDone = src.mmg.indexOf(`fs.writeFileSync(ps.fpd, '', 'utf8')`, iRename)
        assert.strict.deepEqual(iHash > 0 && iHash < iRename && iRename < iDone, true, 'R18 順序須為: 核對雜湊 → rename → 寫 .done')
    })

    it('R37 檔案之改名與刪除經占用重試之單一擁有者 retryOnBusy; Safe 系以 retries: 0 使用且檢查回傳值; 切片之正式名只由改名產生', function() {
        //why: 同一資料夾有他方(他人之上傳、合併之 worker、防毒、索引)同時存取時, 直接寫正式名會截斷、刪掉他方之成果, 單次改名或刪除會因短暫占用而誤判失敗;
        //wsemi Safe 系內建之重試為同步阻塞(預設實測約 325ms), 於伺服器主執行緒須以 retries: 0 使用而由計時器等待。行為面見 api-sliceParallel、api-downloadAtomic、unit-mergeBusy、unit-retryOnBusy
        assert.strict.deepEqual({ client: countAll(src.client, /retryOnBusy\(/g), server: countAll(src.server, /retryOnBusy\(/g), mmg: countAll(src.mmg, /retryOnBusy\(/g) }, { client: 2, server: 2, mmg: 3 }, `R37 改名與刪除各一處, mmg 另有合併完成後之寫 .done ${hint}`)
        for (let k of ['client', 'server', 'mmg']) {
            assert.strict.deepEqual(src[k].includes(`import retryOnBusy from './retryOnBusy.mjs'`), true, `R37 ${k} 須自 src/retryOnBusy.mjs 取得`)
            assert.strict.deepEqual(countAll(src[k], /background: true/g), k === 'mmg' ? 0 : 1, `R37 ${k} 之背景重試只用於無人等待其結果之刪除 ${hint}`)
            assert.strict.deepEqual(countAll(src[k], /fsDeleteFile\(|['"`](EPERM|EBUSY|EACCES|EMFILE|ENFILE)['"`]/g), 0, `R37 ${k} 不得使用不檢回傳之 fsDeleteFile, 亦不得自行判定占用類與開檔數過多之錯誤碼`)
        }

        //mmg: Safe 系各一處, 皆 retries: 0 且經 mustOk 檢查回傳值
        assert.strict.deepEqual(countAll(src.mmg, /fs(Delete|Rename)FileSafe\(/g), 2, `R37 mmg 之 Safe 系呼叫須各一處 ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /mustOk\(fsDeleteFileSafe\(fp, \{ retries: 0 \}\)\)|mustOk\(fsRenameFileSafe\(fpOld, fpNew, \{ overwrite: true, retries: 0 \}\)\)/g), 2, 'R37 mmg 之 Safe 系須以 retries: 0 使用並檢查回傳值')

        //server: 切片只寫暫存名(排他建立), 正式名只作為改名之目標
        assert.strict.deepEqual(countAll(src.server, /fs\.createWriteStream\(/g), 1, `R37 server 之建檔站點須恰一處 ${hint}`)
        assert.strict.deepEqual(src.server.includes(`fs.createWriteStream(pathFileTemp, { flags: 'wx' })`), true, 'R37 切片須寫入本請求專用之暫存名')
        assert.strict.deepEqual(countAll(src.server, /fs\.promises\.rename\(pathFileTemp, pathFileChunk\)/g), 1, 'R37 切片之正式名須只由暫存名改名產生')
        assert.strict.deepEqual(countAll(src.server, /unlink(Sync)?\(/g), 1, `R37 server 之刪檔站點須恰一處 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /retryOnBusy\(\(\) => fs\.promises\.unlink\(pathFileTemp\), \{ background: true \}\)/g), 1, 'R37 切片路由只得刪除本請求之暫存檔, 且於背景重試')
        assert.strict.deepEqual(countAll(src.client, /retryOnBusy\(\(\) => fs\.unlinkSync\(fpTemp\), \{ background: true \}\)/g), 1, 'R37 下載端刪除本次之暫存檔, 且於背景重試')
    })

    it('R19、R20、R33 wsemi 已有之函數不於本庫另存一份: pickDiagOpt、encodeRfc5987 自 wsemi 匯入; 檔名淨化、回呼與中止訊號之判定、檔案雜湊亦同', function() {
        //why: 同一規則兩份實作即各自演進(本庫原三份皆於 wsemi 另有較完整者, 如裝置名 COM0、CONIN$、NUL .txt)
        let fds = fs.readdirSync('src')
        let own = ['diagOpt', 'encodeRfc5987', 'sanitizeFilename', 'isCallbackFun', 'hashFile']
        assert.strict.deepEqual(fds.filter((v) => own.includes(v.split('.')[0])), [], `src 不得另存 ${own.join('、')}`)
        for (let k of ['client', 'server']) {
            assert.strict.deepEqual(src[k].includes(`import pickDiagOpt from 'wsemi/src/pickDiagOpt.mjs'`), true, `R33 ${k} 之 pickDiagOpt 須自 wsemi 匯入`)
        }
        assert.strict.deepEqual(src.server.includes(`import encodeRfc5987 from 'wsemi/src/encodeRfc5987.mjs'`), true, 'R19 server 之 encodeRfc5987 須自 wsemi 匯入')

        //檔名淨化之站點: 前端落地前(無可用檔名者為 unknown)、伺服端之 filenameSafe(無可用檔名者為空字串, 不得代為發明檔名)
        let used = fds.filter((v) => v.endsWith('.mjs')).filter((v) => /sanitizeFileName\(|sanitizeFileName\.mjs/.test(readCode(`src/${v}`)))
        assert.strict.deepEqual(used, ['WConverhpClient.mjs', 'WConverhpServer.mjs'], 'R19 檔名淨化之站點')
        assert.strict.deepEqual([countAll(src.client, /\bsanitizeFileName\(/g), countAll(src.client, /return sanitizeFileName\(b642str\(fn\)\)/g)], [1, 1], 'R19 前端之檔名淨化須恰一處')
        assert.strict.deepEqual([countAll(src.server, /\bsanitizeFileName\(/g), countAll(src.server, /let filenameSafe = sanitizeFileName\(filename, \{ def: '' \}\)/g)], [1, 1], 'R19 伺服端之檔名淨化須恰一處, 且預設為空字串')
    })

    it('R29 一次嘗試之結局不得以外來值之形狀判定; 不需重試以自建包裝之參照識別; 成功須以肯定式證明(2026-10-14)', function() {
        //why: 審計 run01 —— 嘗試結果交給 wsemi 之 pmConvertResolve 分類, 其取消第三態把 reason 為 'cancelled' 之外來值改成空字串(0 則、不重試);
        //isNoRetry 對任意失敗值讀 response.status 而把應用端之 { response: { status: 413 } } 判為不需重試; 下載以「沒有錯誤標頭」判成功;
        //宿主之 axios.defaults.validateStatus 左右本套件之成敗(帳本 R29 之 why)。本條鎖住修正後之結構, 行為面由 test/api-clientOutcomeShapes.test.mjs 鎖
        let c = src.client
        let iCore = c.indexOf('let callApiCore = async() => {')
        let iCallApi = c.indexOf('let callApi = async() => {')
        assert.strict.deepEqual(iCore > 0 && iCallApi > iCore, true, 'R29 找不到 callApiCore 與 callApi 之定義(或順序改變)')

        //1. 嘗試結果由本套件自己的 try/catch 分類: 不得 import 或使用 wsemi 之 pmConvertResolve / pm2resolve
        assert.strict.deepEqual(countAll(c, /pmConvertResolve|pm2resolve/g), 0, 'R29 client 不得以 pmConvertResolve / pm2resolve 分類嘗試結果')
        let iAttempt = c.indexOf('let attempt = async() => {', iCallApi)
        let iLoop = c.indexOf(`while (r.state === 'error')`, iCallApi)
        assert.strict.deepEqual(iAttempt > iCallApi && iAttempt < iLoop, true, 'R29 callApi 須以自身之 attempt(try/catch)取 { state, msg }')

        //2. 413 只在 axios 之錯誤上判定: response.status 全檔只讀一處, 位於 callApiCore 之 axios 失敗處, 且同一行經 axios.isAxiosError
        assert.strict.deepEqual(countAll(c, /response\.status'/g), 1, 'R29 response.status 只得讀一處')
        let i413 = c.indexOf(`get(err, 'response.status') === 413`)
        assert.strict.deepEqual(i413 > iCore && i413 < iCallApi, true, 'R29 413 之判定須位於 callApiCore 內(axios 之失敗處)')
        let line413 = c.slice(c.lastIndexOf('\n', i413), c.indexOf('\n', i413))
        assert.strict.deepEqual(line413.includes('axios.isAxiosError(err)'), true, 'R29 413 之判定須經 axios.isAxiosError')

        //3. 不需重試以自建包裝之參照識別: isNoRetry / unwrapNoRetry 只以 noRetrySet.has 判定, 不讀失敗值之任何屬性
        assert.strict.deepEqual(c.includes('let noRetrySet = new WeakSet()'), true, 'R29 須以 WeakSet 識別自建之包裝')
        let bodyOf = (name) => {
            let i = c.indexOf(`let ${name} = (`)
            let j = c.indexOf('\n    }', i)
            return (i < 0 || j < 0) ? '' : c.slice(i, j)
        }
        for (let name of ['isNoRetry', 'unwrapNoRetry']) {
            let b = bodyOf(name)
            assert.strict.deepEqual(b.includes('noRetrySet.has(msg)'), true, `R29 ${name} 須以 noRetrySet.has 判定`)
            assert.strict.deepEqual(/isobj\(|get\(|\[sym/.test(b), false, `R29 ${name} 不得讀失敗值之屬性`)
        }
        assert.strict.deepEqual(/symNoRetry/.test(c), false, 'R29 不得再以 Symbol 鍵之形狀識別包裝')

        //4. classifyFailure 之讀取包 try: instanceof 與 response.statusText 皆在 try 內(讀不出者視為非 Error 而原樣交出, 惡意值原樣)
        let iCf = c.indexOf('function classifyFailure(res) {')
        let cf = c.slice(iCf, c.indexOf('\n}', iCf))
        assert.strict.deepEqual(/try\s*\{\s*bErr = res instanceof Error/.test(cf), true, 'R29 classifyFailure 之 instanceof 須在 try 內')
        assert.strict.deepEqual(/try\s*\{\s*statusText = get\(res, 'response\.statusText'\)/.test(cf), true, 'R29 classifyFailure 之 statusText 讀取須在 try 內')

        //5. 下載成功之肯定式判定: downloadStream 先證明有本套件之下載標頭(Content-Disposition), 才解檔名
        let iDs = c.indexOf('let downloadStream = async(res) => {')
        let iCd = c.indexOf(`headers['content-disposition']`, iDs)
        let iInv = c.indexOf('invalid download response from server', iDs)
        let iDec = c.indexOf('decodeFilenameFromHeader(', iDs)
        assert.strict.deepEqual(iDs > 0 && iCd > iDs && iInv > iCd && iDec > iInv, true, 'R29 downloadStream 須於解檔名前驗本套件之下載標頭')

        //6. validateStatus 明給於請求組態(不取宿主之 axios.defaults)
        let iS = c.indexOf('let s = {')
        let iVs = c.indexOf('validateStatus:')
        assert.strict.deepEqual(countAll(c, /validateStatus:/g), 1, 'R29 validateStatus 須明給且只一處')
        assert.strict.deepEqual(iVs > iS && iVs < iCore, true, 'R29 validateStatus 須位於 send 之請求組態 s')

        //7. fetchToken 一律 await, 不以 wsemi 之 ispm 判斷(thenable 亦經 undefined/null 之正規化)
        assert.strict.deepEqual(countAll(c, /ispm\(/g), 0, 'R29 client 不得以 ispm 判斷 getToken 之回傳值')

        //8. 伺服端 canonProtocolValue 以 typeof 判 function/symbol, 不以 wsemi 之 isfun 檢視應用端值(同 procApp)
        let cp = stripCode('src/canonProtocolValue.mjs')
        assert.strict.deepEqual(!/isfun|\.mjs'[\s\S]*\.mjs'/.test(cp) && /typeof v/.test(cp) && /typeof f !== 'function'/.test(cp), true, 'R29 canonProtocolValue 須以 typeof 判定, 不得用 isfun')
        //R6: 協定鍵之值之正規化只此一份, 呼叫端為 procApp、encodeOut 之呼叫者與合併結果之儲存
        assert.strict.deepEqual([countAll(src.server, /\bcanonProtocolValue\(/g), countAll(src.mmg, /\bcanonProtocolValue\(/g)], [2, 1], `R6 canonProtocolValue 之站點 ${hint}`)
    })

    it('R33 診斷輸出(console)經單一出口 diag(wsemi 之 getDiag): 不直接呼叫 console、預設只輸出固定詞彙與安全摘要(不傳原始值)、worker 不寫 console', function() {
        //why: 規格〈診斷輸出與遮罩〉D1(單一實作)、D2(預設不輸出資料值)。原本共 23 行 console 呼叫(client 之 ctx.log 1〔4 個呼叫點〕、server 12、managerMergeSlices 5、checkTotalHash 之 worker 5)直接 console.log(label, 原始值):
        //回應物件、錯誤物件(含訊息原文、堆疊、伺服器路徑)、請求值(queueId、packageId、檔名)原樣入日誌, 且使用端無法關閉。
        //本條鎖住: ①src 內(扣除註解)全無 console 呼叫 ②每個診斷呼叫之第一引數為固定詞彙, 第二引數只能是安全摘要(diag.brief/getDiagShape 之結果或 undefined), 原始值只能放第三引數(惰性細節, 經 getDiag 遮罩, 僅 logDetail/funLog)
        //③worker(checkTotalHash)不寫 console, 改以 r.diag 記錄回傳並由 server 之 internal 取出、不回前端 ④ opt.logDetail/opt.funLog 經 pickDiagOpt 單一來源讀入並併入 wsemi evEmit 之 opt。行為面由 test/api-consoleNoValues.test.mjs 與 test/e2e-consoleNoValues.test.mjs 鎖
        let fds = fs.readdirSync('src').filter((v) => v.endsWith('.mjs'))
        for (let fn of fds) {
            let code = readCode(`src/${fn}`)
            assert.strict.deepEqual(countAll(code, /console\.\w+\(/g), 0, `R33 src/${fn} 不得直接呼叫 console(診斷輸出一律經 diag)`)
        }

        //診斷呼叫之引數形狀: 第一引數為字面標籤(模板字串或字串; 唯一例外為 drainWorkerDiag 取自 worker 記錄之 label),
        //第二引數為 undefined、diag.brief(變數)、{ ...diag.brief(err), chunkNo, chunkTotal }、{ msgShape: getDiagShape(變數) } 或省略, 其後(第三引數)才可為惰性細節
        let reLabel = '(`[^`]*`|\'[^\']*\'|get\\(rec, \'label\', \'\'\\))'
        let reSafe = '(undefined|e === null \\? undefined : diag\\.brief\\(e\\)|(diag|dg)\\.brief\\(\\w+\\)|\\{ \\.\\.\\.diag\\.brief\\(err\\), chunkNo: chunkIndex \\+ 1, chunkTotal \\}|\\{ msgShape: getDiagShape\\(\\w+\\) \\}|\\{ fn: \'w-conver-hapi\', reason: \'\\w+\' \\})' //末項為固定字面之提示(未設定驗證)
        let reCall = new RegExp(`^(diag|dg|ctx\\.log)\\(${reLabel}(\\)|, ${reSafe}(\\)|, undefined, 'warn'\\)|, \\(\\) => ))`)
        let callsOf = (code) => {
            let r = []
            for (let line of code.split('\n')) {
                let m = line.match(/(^|[^.\w])(diag|dg|ctx\.log)\(/)
                if (m !== null && !/^\s*(let|ctx\.log =)/.test(line) && !line.includes('diag(label, safe, getDetail)')) {
                    r.push(line.slice(m.index + m[1].length).trim())
                }
            }
            return r
        }
        let expectCalls = { client: 4, server: 16, mmg: 7 } //client: ctx.log ×4(wait、retry、兩個回應形狀); server: diag ×15 + dg ×1(responseU8aStreamWithError); mmg: dg ×7; 2026-12-22 各加 1: 暫存檔刪不掉只記錄(切片之暫存檔、合併之 .merging); 2026-12-24 server 加 2: 未設定驗證之提示、切片接收時未預期之例外; 2026-12-25 server 加 1: 上傳控制請求之內部失敗, mmg 加 1: 合併完成後 .done 寫不進去
        for (let [k, n] of Object.entries(expectCalls)) {
            let calls = callsOf(src[k])
            assert.strict.deepEqual(calls.length, n, `R33 ${k} 診斷呼叫站點數 ${calls.length} 與期望 ${n} 不符 ${hint}\n${calls.join('\n')}`)
            for (let c of calls) {
                assert.strict.deepEqual(reCall.test(c), true, `R33 ${k} 診斷呼叫之引數形狀不合(第一引數須為固定詞彙, 第二引數只可為安全摘要, 原始值須放第三引數之惰性細節): ${c}`)
            }
        }

        //出口之建立: 每個擁有者只呼叫 getDiag 一次(server 另有模組層預設一次, managerMergeSlices 之預設一次)
        assert.strict.deepEqual(countAll(src.client, /getDiag\(/g), 1, 'R33 client 之 getDiag 只得一處')
        assert.strict.deepEqual(countAll(src.server, /getDiag\(/g), 2, 'R33 server 之 getDiag: 模組層預設 1 + 實例 1')
        assert.strict.deepEqual(countAll(src.mmg, /getDiag\(/g), 1, 'R33 managerMergeSlices 之 getDiag 只得一處(預設出口)')

        //設定之單一來源與併入 wsemi evEmit 之 opt
        assert.strict.deepEqual(countAll(src.client, /pickDiagOpt\(opt\)/g), 1, 'R33 client 須經 pickDiagOpt 讀 logDetail/funLog')
        assert.strict.deepEqual(countAll(src.server, /pickDiagOpt\(opt\)/g), 1, 'R33 server 須經 pickDiagOpt 讀 logDetail/funLog')
        assert.strict.deepEqual(countAll(src.client, /\.\.\.optDiag/g), 1, 'R33 client 之 evEmit 須併入 optDiag')
        assert.strict.deepEqual(countAll(src.server, /\.\.\.optDiag/g), 1, 'R33 server 之 optEv 須併入 optDiag')
        assert.strict.deepEqual(countAll(src.server, /getDiag\(optDiag, /g), 1, 'R33 server 之實例出口須以 pickDiagOpt 之結果建立')
        assert.strict.deepEqual(countAll(src.client, /getDiag\(optDiag, /g), 1, 'R33 client 之出口須以 pickDiagOpt 之結果建立')

        //出口之傳遞: server 之 mmg.push/mmg.get 與 responseU8aStreamWithError 皆帶實例之 diag
        assert.strict.deepEqual(countAll(src.server, /mmg\.push\(fileHash, chunkTotal, pathUploadTemp, \{ diag, isStopping: \(\) => bStop, onMerge \}\)/g), 1, 'R33 mmg.push 須帶實例之 diag')
        assert.strict.deepEqual(countAll(src.server, /mmg\.get\(queueId, pathUploadTemp, \{[\s\S]*?\bdiag,/g), 1, 'R33 mmg.get 須帶實例之 diag')
        assert.strict.deepEqual(countAll(src.server, /responseU8aStreamWithError\(res, msg, \{ \.\.\.opt, diag \}\)/g), 1, 'R33 responseU8aStreamWithError 須帶實例之 diag')

        //worker: 診斷以記錄回傳(不寫 console), 於 internal 取出並自結果移除(不回前端)
        assert.strict.deepEqual(countAll(src.cth, /diags\.push\(genDiagRec\(/g), 4, 'R33 checkTotalHash 之診斷記錄站點須為 4(statSync×2、雜湊、略過之檔)')
        assert.strict.deepEqual(countAll(src.cth, /r\.diag = diags/g), 1, 'R33 checkTotalHash 須以 r.diag 回傳記錄')
        assert.strict.deepEqual(countAll(src.server, /let drainWorkerDiag = /g), 1, 'R33 server 須有 worker 診斷記錄之取出函數(drainWorkerDiag)')
        assert.strict.deepEqual(countAll(src.server, /drainWorkerDiag\(/g), 1, 'R33 server 須於 internal 取出 worker 之診斷記錄(使用 1)')
        assert.strict.deepEqual(countAll(src.server, /delete out\.diag/g), 1, 'R33 取出之診斷記錄須自結果移除(不回前端)')
        let sInternal = src.server.slice(src.server.indexOf('let internal = async(stage, fn) => {'))
        assert.strict.deepEqual(sInternal.slice(0, 200).includes('drainWorkerDiag(await fn())'), true, 'R33 internal 須對 fn 之結果取出診斷記錄')
    })

    it('R35 路徑是否位於資料夾內一律以 wsemi 之 isPathInside 判定: 本庫不自寫路徑內判定, client 靜態匯入並交 nodejs 分支匯入之 path', function() {
        //why: 路徑內判定之單一擁有者為 wsemi isPathInside(嚴格版: 基準夾本身為外)。以字串前綴判定者, startsWith(base + sep) 於磁碟根目錄誤判, startsWith('..') 把 ..foo 誤判為在外。
        //client 亦打包給瀏覽器: wsemi 1.9.88 起該模組不於頂層匯入 Node 內建模組, 故靜態匯入(相依下限不得低於該版; 表頭見 unit-toolgBuild)。
        //未給 opt.path 時 wsemi 於呼叫時以 process.getBuiltinModule 取 path, 取不到(Node 20.16、22.3 以前)回 false, 故 client 須交 opt.path。
        //行為面由 test/api-pathTraversal.test.mjs(落點判定)與 test/unit-toolgBuild.test.mjs(產物)鎖
        let reOwn = /\.relative\(|startsWith\(\s*['"`]\.\.|startsWith\([^\n]*\bsep\b/g
        //盲點自測: 掃描式須抓得到下列自寫寫法
        let d = '$' //模板字串之佔位寫法, 拼入樣本字串
        for (let s of ['path.relative(a, b)', 'rel.startsWith(\'..\')', `rel.startsWith(\`..${d}{path.sep}\`)`, 'fp.startsWith(base + path.sep)', `fp.startsWith(\`${d}{base}${d}{sep}\`)`]) {
            assert.strict.deepEqual(countAll(s, reOwn) > 0, true, `R35 掃描式抓不到自寫寫法: ${s}`)
        }
        let fds = fs.readdirSync('src').filter((v) => v.endsWith('.mjs'))
        assert.strict.deepEqual(fds.includes('isPathInside.mjs'), false, 'R35 本地之 src/isPathInside.mjs 已刪除, 不得復立')
        for (let fn of fds) {
            assert.strict.deepEqual(countAll(readCode(`src/${fn}`), reOwn), 0, `R35 src/${fn} 不得自寫路徑內判定, 一律用 wsemi isPathInside`)
        }
        let c = src.client
        assert.strict.deepEqual(countAll(c, /^import isPathInside from 'wsemi\/src\/isPathInside\.mjs'\r?$/mg), 1, 'R35 client 靜態匯入 wsemi isPathInside 恰一處')
        assert.strict.deepEqual(countAll(c, /cImIsPathInside|import\([^\n]*isPathInside/g), 0, 'R35 client 不得另以動態匯入引用 isPathInside')
        assert.strict.deepEqual(countAll(c, /isPathInside\(fdReal, fp, \{ path \}\)/g), 1, 'R35 落點判定以實際路徑 fdReal 為基準呼叫一次, 並交 nodejs 分支匯入之 path')
        //伺服端之站點: 含 includeSelf、byFile 者另須取得 fs; 未交者 wsemi 以 process.getBuiltinModule 取得, 沒有該函數之執行環境即拋錯, 而拋錯者一律視為在暫存夾內 —— 全部靜態檔皆得 404
        let gi = readCode('src/genIsInUploadTemp.mjs')
        let calls = {}
        for (let fn of fds) {
            let k = countAll(stripCode(`src/${fn}`), /\bisPathInside\(/g)
            if (k > 0) {
                calls[fn] = k
            }
        }
        assert.strict.deepEqual(calls, { 'WConverhpClient.mjs': 2, 'genIsInUploadTemp.mjs': 4 }, 'R35 isPathInside 之站點') //client 之二處(正式名與暫存名)只以字串判定(不帶 byFile), 不需 fs
        assert.strict.deepEqual([countAll(gi, /let inject = \{ path, fs \}/g), countAll(gi, /let o = \{ includeSelf: true, byFile: true, \.\.\.inject \}/g), countAll(gi, /isPathInside\([ab], [ab], o\)/g), countAll(gi, /isPathInside\([^\n]*, \.\.\.inject \}\)/g)], [1, 1, 2, 2], 'R35 伺服端各站點皆須交 path 與 fs')
        let ver = JSON.parse(fs.readFileSync('package.json', 'utf8')).dependencies.wsemi
        let m = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(ver)
        let n = m === null ? 0 : Number(m[1]) * 1000000 + Number(m[2]) * 1000 + Number(m[3])
        assert.strict.deepEqual(n >= 1009088, true, `R35 package.json 之 wsemi 下限須 ≥ ^1.9.88(該版起 isPathInside 不於頂層匯入 path), 實得 ${ver}`)
    })

    it('R36 使用端交來之函數型值: 回呼型選項經 isCallbackFun, 下載串流之清理經 hasPipe 與可讀之 destroy; isfun 之站點以各檔數釘住', function() {
        //why: wsemi 1.9.96 起 isfun 以 typeof 判定, 不可讀之函數與 async generator 由 false 變 true ——
        //直接以 isfun 判使用端之回呼即重現缺口(讀 Symbol.toStringTag 即拋之 verifyConn 由全拒變為放行)。行為面由 test/api-callbackOptions.test.mjs 與 test/unit-isCallbackFun.test.mjs 鎖
        assert.strict.deepEqual(countAll(src.client, /isCallbackFun\((getToken|cb|onTrace)\)/g), 3, 'R36 client 之 getToken、wrapProgress 之 cb 與 onTrace 須經 isCallbackFun')
        assert.strict.deepEqual(countAll(src.client, /getTrace\(opt\)/g), 0, 'R36 onTrace 不得以整份 opt 直交 getTrace(其以 typeof 判定, 略過可用性判定)')
        assert.strict.deepEqual(countAll(src.server, /isCallbackFun\(verifyConn\)/g), 1, 'R36 server 之 verifyConn 須經 isCallbackFun')
        //isfun 之允許站點(判使用端值者只有 hasPipe 與 callStreamRead; 其餘為套件內部或 axios 之值), 新增即須歸類
        let allow = {
            'WConverhpClient.mjs': 1, //drainResponse(axios 回應之 resume)
            'WConverhpServer.mjs': 4, //hasPipe、callStreamRead、responseU8aStreamWithError 之 opt.diag(套件自傳)、procApp 之 funThen(套件自傳)
            'managerMergeSlices.mjs': 5, //diagOf、funLog、funConsume、isStopping、onMerge(皆由伺服器傳入)
            'retryOnBusy.mjs': 1, //平台計時器之 unref
        }
        let fds = fs.readdirSync('src').filter((v) => v.endsWith('.mjs'))
        for (let fn of fds) {
            assert.strict.deepEqual(countAll(readCode(`src/${fn}`), /\bisfun\(/g), allow[fn] || 0, `R36 src/${fn} 之 isfun 站點數不符`)
        }
        let d = sect('destroyStreamRead')
        assert.strict.deepEqual(d.includes('(isStream || isStreamRead(v))'), true, 'R36 destroyStreamRead 須經 isStreamRead 認定串流')
        assert.strict.deepEqual(/let b = hasPipe\(v\)\s+if \(b !== null\) \{\s+return b\s+\}\s+try \{\s+return v instanceof stream\.Readable\s+\}\s+catch \(err\) \{\s+return false\s+\}/.test(sect('isStreamRead')), true, 'R36 isStreamRead 須以 hasPipe 之確定判定為準, 只有不可讀而無從判定者才改以 Node 之 Readable 判定')
        assert.strict.deepEqual(d.includes('callStreamRead(v, \'destroy\', [])'), true, 'R36 destroyStreamRead 之 destroy 須經 callStreamRead')
        assert.strict.deepEqual(sect('holdStreamRead').includes('callStreamRead(v, \'on\', [\'error\', fun])'), true, 'R36 holdStreamRead 之 on 須經 callStreamRead')
        assert.strict.deepEqual(countAll(src.server, /\bcallStreamRead\(/g), 3, `R36 callStreamRead: 定義、holdStreamRead、destroyStreamRead ${hint}`)
        assert.strict.deepEqual(/pm2resolve\(async\(\) => \{\s+let f = v\[name\]\s+if \(chkReadable\(f\) === '' && isfun\(f\)\) \{\s+let r = Reflect\.apply\(f, v, args\)[^\n]*\s+if \(r !== v\) \{\s+await r\s+\}\s+\}\s+\}\)\(\)/.test(sect('callStreamRead')), true, 'R36 callStreamRead 之方法只讀一次且先判可讀, 呼叫判定過之值, 拋錯與拒絕者略過')
    })

    it('R38 驗證通過前不得讀入、解壓、解析請求本體, 不得發事件: 本體一律以未讀取之串流交給 handler, 收取與解析只在 admit 之後', function() {
        //why: 控制類三路由原為 hapi 之 parse:true, 本體於 handler(即 verifyConn)之前就被讀入、解壓與解析; 行為面由 test/api-verifyBeforeBody.test.mjs 鎖
        //hapi 之本體設定: 五條 POST 路由皆 parse:false + output:'stream'; 不得以 failAction 函數於驗證前自行處置
        assert.strict.deepEqual(countAll(src.server, /parse: true/g), 0, `R38 不得由 hapi 解析本體 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /parse: false/g), 1, `R38 parse:false 須恰 1 處(payloadOf) ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /output: 'stream'/g), 1, `R38 output:'stream' 須與 parse:false 同處 ${hint}`)
        assert.strict.deepEqual(src.server.match(/\bpayload: .*?[)}]/g).map((v) => v.replace('payload: ', '')).sort(), ['payloadOf(\'application/json\')', 'payloadOf(\'application/json\')', 'payloadOf(\'application/json\')', 'payloadOf(\'application/octet-stream\')', 'payloadOf(\'application/octet-stream\')'], `R38 五條 POST 路由之本體設定皆須經 payloadOf ${hint}`)

        //hapi 於驗證之前即收下本體而拒絕之情形須全數排除: Content-Type 之解讀與篩選(override、allow)、宣告值逾 hapi 所收上限者(extOver); 五條 POST 路由皆套
        assert.strict.deepEqual([countAll(src.server, /override: mime,/g), countAll(src.server, /allow: mime,/g)], [1, 1], `R38 payloadOf 須明給 override 與 allow ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /ext: extOver,\s+payload: payloadOf\(/g), 5, `R38 五條 POST 路由皆須掛 extOver ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /isOver\(req, max(BytesOff|Bytes)\)/g), 2, `R38 Content-Length 之判定須經 isOver: extOver、refuseOver ${hint}`)

        //server.ext 為伺服器層, 註冊於外部伺服器即套到宿主之其他路由: extMiss 只得位於只供自建伺服器使用之 startServer 內; 外部伺服器只得註冊只看空路徑之 extNoPath
        let iStart = src.server.indexOf('async function startServer')
        let iMiss = src.server.indexOf('server.ext(\'onRequest\', extMiss)')
        assert.strict.deepEqual((src.server.match(/server\.ext\(.*/g) || []).map((v) => v.trim()), ['server.ext(\'onRequest\', extMiss)', 'server.ext(\'onRequest\', extNoPath)'], `R38 server.ext 只得用於 extMiss 與 extNoPath ${hint}`)
        assert.strict.deepEqual(iStart > 0 && iMiss > iStart && iMiss < src.server.indexOf('await server.start()'), true, 'R38 extMiss 之註冊須位於 startServer 內')
        assert.strict.deepEqual(countAll(src.server, /let extNoPath = \(req, res\) => \{\s+return isestr\(req\.path\) \? res\.continue : refuseMiss\(res, 400, 'Bad Request'\)\s+\}/g), 1, 'R38 extNoPath 只得處置空路徑, 其餘一律放行')
        assert.strict.deepEqual([countAll(src.server, /startServer\(\)/g), countAll(src.server, /else \{\s+pmStart = startServer\(\)/g)], [2, 1], 'R38 startServer: 定義 1、呼叫 1, 只於非外部 serverHapi 之分支呼叫')
        assert.strict.deepEqual(countAll(src.server, /method: '\*'/g), 0, 'R38 未命中請求不得以 method 為 * 之收尾路由處置(先於 hapi 內建之跨域預檢路由命中, 預檢即失效)')

        //上限一律由本套件於 admit 之後判定: hapi 之 maxBytes 一律為其所收之最大值(以選項值設定者會使超限本體於 verifyConn 之前就被收下)
        assert.strict.deepEqual(src.server.match(/maxBytes: .*?[,}]/g), ['maxBytes: maxBytesOff,'], `R38 hapi 之 maxBytes 不得為選項值 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /let maxBytesOff = Number\.MAX_SAFE_INTEGER/g), 1, 'R38 maxBytesOff 之定義')
        assert.strict.deepEqual(countAll(src.server, /await refuseOver\(/g), 2, `R38 refuseOver 之呼叫點: readBody 與 /slc ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /[^t] drainPayload\(req\.payload, msDrain\)\s+\.catch\(\(\) => \{\}\)/g), 2, `R38 計數超限後收完失敗者不得成為未處理之 rejection: readBody、/slc 之 receive ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /drainPayload\(req\.payload, msDrain\)/g), 5, `R38 本體之丟棄須經 drainPayload: 超限者 refuseOver、readBody、/slc 之 receive; 收取時拋出未預期之例外者 readBody、/slc ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /await drainPayload\(req\.payload, msDrain\)\.catch\(\(\) => \{\}\)/g), 2, `R38 收取時拋出未預期之例外者須先收完再回應, 收完亦失敗者不得掩蓋原例外 ${hint}`)
        assert.strict.deepEqual([countAll(src.server, /if \(bOver \|\| bAbort\) \{/g), countAll(src.server, /if \(bAbort\) \{/g)], [1, 1], `R38 例外之後不得再計數: /slc 之 data 監聽、readBody 之 write ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /\.code\(413\)/g), 1, `R38 413 之回應只由 replyOver 產生 ${hint}`)
        assert.strict.deepEqual(src.server.includes('await admit(req, ctx, spec, reply) || await refuseOver(req, res, sizeSlice) || refuseUpload(reply)'), true, 'R38 /slc 之大小判定須緊接 admit, 先於其餘判定與開啟寫入串流')
        assert.strict.deepEqual(src.server.match(/failAction: .*/g).map((v) => v.trim()), ['failAction: \'error\','], `R38 failAction 只得為 hapi 之預設 ${hint}`)

        //擁有者: 收至記憶體者只有 readBody, 解析 JSON 者只有 parseControlPacket
        assert.strict.deepEqual(countAll(src.server, /await readBody\(/g), 2, `R38 readBody 之呼叫點: /main 與 readControl ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /await readControl\(/g), 3, `R38 readControl 之呼叫點: 控制類三路由 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /parseControlPacket\(/g), 2, `R38 parseControlPacket: 定義與 readControl 內之唯一呼叫 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /JSON\.parse\(/g), 1, `R38 JSON.parse ${hint}`)
        assert.strict.deepEqual(sect('parseControlPacket').includes('JSON.parse('), true, 'R38 JSON.parse 須位於 parseControlPacket 內')

        //位置鎖: 各路由之 handler 內, admit 之前不得觸碰 req.payload、不得發事件; 收取一律在 admit 之後
        let names = ['apiMain', 'apiUploadCheck', 'apiUploadSlice', 'apiDownloadGetFilename', 'apiDownloadGetFile', 'apiDownload']
        let takes = { apiMain: 'await readBody(', apiUploadCheck: 'await readControl(', apiUploadSlice: 'req.payload.pipe(', apiDownloadGetFilename: 'await readControl(', apiDownload: 'await readControl(' }
        for (let i = 0; i < names.length; i++) {
            let a = src.server.indexOf(`let ${names[i]} = {`)
            let b = i + 1 < names.length ? src.server.indexOf(`let ${names[i + 1]} = {`) : src.server.length
            assert.strict.deepEqual(a > 0 && b > a, true, `R38 找不到 ${names[i]} 之區段`)
            let body = src.server.slice(a, b)
            let iHandler = body.indexOf('handler: async function')
            let iAdmit = body.indexOf('await admit(req, ctx, spec, reply)')
            assert.strict.deepEqual(iHandler > 0 && iAdmit > iHandler, true, `R38 ${names[i]} 須經 admit`)
            let head = body.slice(iHandler, iAdmit)
            assert.strict.deepEqual(/req\.payload|evEmit\(|read(Body|Control)\(/.test(head), false, `R38 ${names[i]}: admit 之前不得觸碰本體或發事件`)
            if (takes[names[i]]) {
                assert.strict.deepEqual(body.indexOf(takes[names[i]]) > iAdmit, true, `R38 ${names[i]}: 收取本體須在 admit 之後`)
            }
            else {
                assert.strict.deepEqual(body.includes('req.payload'), false, `R38 ${names[i]} 為 GET, 不得觸碰本體`)
            }
        }
    })

    it('R39 讀不到狀態不等於不存在: 上傳管線以狀態檔有無決定後續者一律經 hasFile, 讀不到即以固定訊息拋出; fsIsFile、fsIsFolder 之站點以各檔數釘住', function() {
        //why: fsIsFile 對取不到狀態者(EPERM、EBUSY、EMFILE)亦回 false, 據以判為「沒有」即重新合併、刪除標記、覆寫已儲存之結果或再次呼叫應用端。行為面由 test/unit-mergeUnreadable.test.mjs 與 test/api-mergeUnreadable.test.mjs 逐站點鎖住
        assert.strict.deepEqual(countAll(src.mmg, /\bhasFile\(/g), 9, `R39 hasFile 之站點數(push 之 .error、合併檔、.done; get 之 .ro、.error、合併檔、.done; 刪除標記失敗後; 驗證失敗後) ${hint}`)
        assert.strict.deepEqual(countAll(src.mmg, /\bfsGetEntryKind\(/g), 1, 'R39 取狀態之唯一擁有者為 hasFile')
        assert.strict.deepEqual(countAll(src.mmg, /\bchkFsResult\([^\n]*, msgUnreadable\)/g), 3, 'R39 讀不到者(取狀態、讀取儲存之結果、讀取失敗標記)須以同一固定訊息拋出')
        assert.strict.deepEqual(countAll(src.mmg, /\b(existsSync|statSync|lstatSync|accessSync)\(/g), 0, 'R39 managerMergeSlices 不得另以他法判定有無')
        let iUnlock = src.mmg.indexOf('await removeStateFile(')
        let sPushHead = src.mmg.slice(src.mmg.indexOf('let qPush = '), src.mmg.indexOf('await verifyMerged('))
        assert.strict.deepEqual([countAll(sPushHead, /\bhasFile\(ps\.(fpe|fp|fpd)\)/g), iUnlock > src.mmg.indexOf('await verifyMerged(')], [3, true], 'R39 push 須於驗證與刪除標記之前取三者之狀態')

        //檔案雜湊一律以 wsemi 之 fsGetFileXxHash 取得(失敗帶錯誤碼); 其中 worker 之 checkTotalHash 只決定要不要重傳
        let gotHash = {}
        for (let fn of fs.readdirSync('src').filter((v) => v.endsWith('.mjs'))) {
            let n = countAll(stripCode(`src/${fn}`), /\bfsGetFileXxHash\(/g)
            if (n > 0) {
                gotHash[fn] = n
            }
        }
        assert.strict.deepEqual(gotHash, {
            'checkTotalHash.mjs': 1,
            'managerMergeSlices.mjs': 1, //既有合併檔之驗證
            'mergeSlices.mjs': 1, //合併結果之核對
        }, `R39 取檔案雜湊之站點 ${hint}`)

        //以各檔數釘住: 新增一處即須於帳本登記「已改」或「刻意不改」及其理由
        let got = {}
        for (let fn of fs.readdirSync('src').filter((v) => v.endsWith('.mjs'))) {
            let n = countAll(stripCode(`src/${fn}`), /\b(fsIsFile|fsIsFolder)\(/g)
            if (n > 0) {
                got[fn] = n
            }
        }
        assert.strict.deepEqual(got, {
            'WConverhpServer.mjs': 2, //建構期建立暫存夾、/slc 改名之 canRetry
            'checkTotalHash.mjs': 2, //完整檔有無(只決定要不要重傳)、診斷細節
            'mergeSlices.mjs': 1, //切片有無(false 即合併失敗, 不動切片)
        }, `R39 fsIsFile、fsIsFolder 之站點 ${hint}`)

        //應用端之拒絕值須先於發事件判定, 否則應用端之正常拒絕會多一則事件且原值被換成固定訊息
        let sInternal = src.server.slice(src.server.indexOf('let internal = async(stage, fn) => {'))
        let iReject = sInternal.indexOf('if (appRejectSet.has(err)) {')
        let iEmit = sInternal.indexOf('evEmit(\'error\'')
        assert.strict.deepEqual(iReject > 0 && iReject < iEmit, true, 'R39 internal 須先辨識應用端之拒絕值')
    })

    it('R40 應用端交出之串流於交出之當下即掛 error 監聽, 只由本套件關閉或經 stream.pipeline, 不直接交給 hapi', function() {
        //行為面由 test/api-downloadStreamFail.test.mjs 鎖
        //交出點: streamRead 只於 takeStreamRead 讀取並掛監聽; 於原 resolve 之前呼叫; 其後各處用同一個讀得之值
        assert.strict.deepEqual(countAll(src.server, /\btakeStreamRead\b/g), 2, `R40 takeStreamRead: 定義、交予 procApp 1 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /get\([^()]*, 'streamRead'\)/g), 2, `R40 streamRead 之讀取: takeStreamRead、readOutput 之 rf.fields(套件自產) ${hint}`)
        assert.strict.deepEqual(/get\(output, 'streamRead'\)\s+\}\)\s+if \(a\.ok && a\.value && hasPipe\(a\.value\) !== false\) \{\s+holdStreamRead\(a\.value\)\s+\}\s+return a\s/.test(sect('takeStreamRead')), true, 'R40 takeStreamRead 讀得之值除確定不像串流者外皆須掛監聽')
        assert.strict.deepEqual(/if \(!taken\.has\(output\)\) \{\s+taken\.set\(output, funTake\(output\)\)\s+\}\s+return taken\.get\(output\)/.test(src.server), true, 'R40 procApp 對每個交出之值只取用一次')
        assert.strict.deepEqual(/pmm\.resolve = \(output\) => \{\s+if \(funTake\) \{\s+take\(output\)\s+\}\s+if \(bSettle\) \{[^\n]*\s+if \(funTake\) \{\s+drop\(output\)\s+\}\s+return\s+\}\s+bSettle = true\s/.test(src.server), true, 'R40 procApp 須於原 resolve 之前取用, 再次交出者只處置其串流而不讀取其 then(三事件皆然)')
        assert.strict.deepEqual(/pmm\.reject = \(err\) => \{\s+bSettle = true\s+reject\(err\)\s+\}/.test(src.server), true, 'R40 procApp 之拒絕亦為落定, 其後才交出者不採用')
        assert.strict.deepEqual(/if \(!rt\.ok\) \{\s+unreadable\.cause = rt\.cause\s+if \(funTake\) \{\s+funDrop\(take\(output\), null\)[^\n]*\s+\}\s+output = unreadable\s+\}\s+resolve\(output\)\s+\}/.test(src.server), true, 'R40 讀取 then 即拋錯而不採用者, 其串流由本套件關閉')
        assert.strict.deepEqual(/let drop = async\(output\) => \{\s+let used = await pmm\.then\(take, \(\) => null\)\s+let o = output\s+try \{\s+o = await output\s+\}\s+catch \(err\) \{\}[^\n]*\s+funDrop\(take\(o\), used\)\s+\}/.test(src.server), true, 'R40 未採用者與採用者皆須落定後才判定是否為同一串流')
        assert.strict.deepEqual(/return procApp\('download', \[input\], \(output, take\) => \{\s+return \{ output, streamRead: take\(output\) \}\s+\}, takeStreamRead, dropStreamRead\)/.test(src.server), true, 'R40 procDownload 須於交出之當下即取 streamRead, 並沿用該值')
        assert.strict.deepEqual(/let a = r\.streamRead\s*if \(k !== 'streamRead'\) \{\s*a = attempt\(/.test(sect('readDownloadFields')), true, 'R40 readDownloadFields 不得重讀 streamRead')

        //掛監聽之擁有者: 同一物件只掛一次
        assert.strict.deepEqual(countAll(src.server, /\bholdStreamRead\(/g), 3, `R40 holdStreamRead: 定義、takeStreamRead、destroyStreamRead ${hint}`)
        assert.strict.deepEqual(/if \(!streamReadHeld\.has\(v\)\) \{\s+streamReadHeld\.add\(v\)[^\n]*\s+let fun = \(\) => \{\}\s+let n = countErrorListener\(v\)\s+callStreamRead\(v, 'on', \['error', fun\]\)\s+if \(n >= 0 && countErrorListener\(v\) <= n\) \{\s+EventEmitter\.prototype\.on\.call\(v, 'error', fun\)\s+\}\s+\}/.test(sect('holdStreamRead')), true, 'R40 holdStreamRead 對同一物件只掛一次, 且以前後之監聽數確認已掛上')
        assert.strict.deepEqual([countAll(src.server, /\bcountErrorListener\(/g), countAll(src.server, /EventEmitter\.prototype\.on\b/g)], [3, 1], `R40 countErrorListener: 定義、holdStreamRead 2; 直接以 EventEmitter 掛監聽只得於 holdStreamRead ${hint}`)
        assert.strict.deepEqual(countAll(sect('countErrorListener'), /EventEmitter\.prototype\.listenerCount\.call\(v, 'error'\)/g), 1, 'R40 監聽數不經應用端物件自身之方法取得')

        //未採用者: 與採用者不是同一串流才關閉
        assert.strict.deepEqual(/if \(a\.value !== get\(used, 'value'\)\) \{\s+destroyStreamRead\(a\.value\)\s+\}/.test(sect('dropStreamRead')), true, 'R40 dropStreamRead 只得關閉與採用者不同之串流')
        assert.strict.deepEqual([countAll(src.server, /\bdropStreamRead\b/g), countAll(src.server, /\bisStreamRead\(/g)], [2, 2], `R40 dropStreamRead: 定義、交予 procApp; isStreamRead: 定義、destroyStreamRead ${hint}`)

        //關閉: 銷毀之前先經 holdStreamRead; HEAD 由本套件關閉來源
        assert.strict.deepEqual(/if \(v && \(isStream \|\| isStreamRead\(v\)\)\) \{\s+holdStreamRead\(v\)\s+callStreamRead\(v, 'destroy', \[\]\)\s+\}/.test(sect('destroyStreamRead')), true, 'R40 destroyStreamRead 須於取 destroy 之前先經 holdStreamRead')
        assert.strict.deepEqual(/if \(forHead\) \{\s+destroyStreamRead\(streamRead, true\)\s+return \{ source: '' \}\s+\}/.test(sect('buildDownloadSource')), true, 'R40 forHead 須由本套件關閉來源')
        assert.strict.deepEqual(countAll(src.server, /source: streamRead\b/g), 0, `R40 應用端之串流不得直接交給 hapi ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /\bdestroyStreamRead\(/g), 8, `R40 destroyStreamRead: 定義 1、使用 7 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /stream\.pipeline\(streamRead, counter, /g), 1, `R40 其餘下載本體經 stream.pipeline ${hint}`)
    })

    it('R41 靜態檔路由不提供上傳暫存夾: 恰一條靜態路由且掛前置處理, 以兩者之實際位置判定, 無從判定者視為在內', function() {
        //行為面由 test/api-staticUploadTemp.test.mjs 鎖
        assert.strict.deepEqual([countAll(src.server, /\bdirectory: \{/g), countAll(src.server, /path: '\/\{file\*\}',\s+options: \{\s+pre: \[preStatic\],\s+\},\s+handler: \{\s+directory: \{/g)], [1, 1], `R41 靜態路由須掛 preStatic ${hint}`)
        assert.strict.deepEqual(/names\.some\(\(v\) => isInUploadTemp\(path\.join\(fdStatic, v\)\)\) \? refuseMiss\(res, 404, 'Not Found'\) : null/.test(src.server), true, 'R41 在內者之回應須同檔案不存在')

        //判定之唯一擁有者為 src/genIsInUploadTemp.mjs(行為面由 test/unit-genIsInUploadTemp.test.mjs 鎖); 伺服器交出使用端所給之原值, 預設與有效性由該函數統一
        assert.strict.deepEqual([countAll(src.server, /\bgenIsInUploadTemp\(/g), countAll(src.server, /let isInUploadTemp = useInert && !bServerHapi \? genIsInUploadTemp\(pathUploadTempGiven, fdStatic\) : \(\) => false/g)], [1, 1], `R41 判定函數須恰產生一次 ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /\b(fsRealPath|isPathInside|lstatSync)\(/g), 0, `R41 伺服器不得自行判定位置 ${hint}`)
        let g = readCode('src/genIsInUploadTemp.mjs')
        let i = g.indexOf('return (fp) => {')
        let b = g.slice(i)
        assert.strict.deepEqual([i > 0, countAll(b, /fsRealPath\(/g), countAll(b, /isPathInside\([^\n]*includeSelf: true/g), /catch \(err\) \{\s+return true\s+\}/.test(b)], [true, 2, 2, true], 'R41 須以兩者之實際位置判定(含該夾本身), 拋錯者視為在內')
        assert.strict.deepEqual([countAll(b, /if \(bApart && isPlain\(\)\) \{\s+return false\s+\}/g), countAll(b, /return false/g)], [1, 1], 'R41 不取實際位置而判為在外者, 只限兩夾互不包含且途中沒有連結')
        assert.strict.deepEqual(countAll(g, /if \(err !== ''\) \{\s+return \(\) => false\s+\}/g), 1, 'R41 暫存夾路徑無效者沒有暫存夾, 恆為在外')
    })

    it('R42 停止: 等待中之切片回應、合併之啟動與等候各只有一處, 皆由 stop 收尾', function() {
        //行為面由 test/api-serverStop.test.mjs 鎖
        assert.strict.deepEqual([countAll(src.server, /delayForSlice\)/g), countAll(src.server, /setTimeout\(release, delayForSlice\)/g)], [1, 1], `R42 delayForSlice 之計時器只得於 delayReply ${hint}`)
        assert.strict.deepEqual(countAll(src.server, /server\.stop\(/g), 1, 'R42 停止伺服器須恰一處')
        assert.strict.deepEqual(countAll(src.server, /evEmit\('error', `stop server error: \$\{getErrorMessage\(err\)\}`, maskDiagErr\(err\)\)/g), 1, 'R42 停止失敗之事件須附遮罩後之原錯誤')
        //已送出之回應與已結束之合併須自集合移除: 不移除者行為相同, 但每片切片、每次合併各留一個物件至伺服器結束
        assert.strict.deepEqual(/let release = \(\) => \{\s+clearTimeout\(timer\)\s+delays\.delete\(release\)\s+fun\(\)\s+\}/.test(src.server), true, 'R42 切片回應送出時須自 delays 移除')
        assert.strict.deepEqual(/merges\.add\(pm\)\s+pm\.then\(\(\) => \{\s+merges\.delete\(pm\)\s+\}\)/.test(src.server), true, 'R42 合併結束時須自 merges 移除')
        assert.strict.deepEqual(/bStop = true\s+for \(let release of \[\.\.\.delays\]\) \{\s+release\(\)\s+\}[\s\S]*?await server\.stop\(\{ timeout: msStop \}\)[\s\S]*?pmTimeout\(Promise\.all\(merges\), msLeft\)/.test(src.server), true, 'R42 stop 之順序: 設停止狀態 → 送出等待中之回應 → 停止伺服器 → 等候合併')
        assert.strict.deepEqual(/if \(isfun\(get\(opt, 'isStopping'\)\) && opt\.isStopping\(\)\) \{\s+throw new Error\('server is stopping'\)\s+\}[\s\S]*?merging\.add\(ps\.fp\)/.test(src.mmg), true, 'R42 停止中者須於登記合併之前拒絕')
        let a = src.mmg.indexOf('opt.isStopping()')
        assert.strict.deepEqual(/\bawait\b/.test(src.mmg.slice(a, src.mmg.indexOf('merging.add(ps.fp)', a))), false, 'R42 判定停止與登記合併須在同一同步段內')
    })

    it('R43 使用端所給之相對路徑於呼叫當下定案: 先檢核再轉絕對路徑, 其後只用絕對路徑; 訊息維持原字串', function() {
        //行為面由 test/api-pathFixedAtCall.test.mjs 鎖(於子行程內切換工作目錄)
        //pathUploadTemp 之預設、檢核與定案只在 src/readPathUploadTemp.mjs
        let r = readCode('src/readPathUploadTemp.mjs')
        assert.strict.deepEqual([r.indexOf('chkPath(given') > 0, r.indexOf('chkPath(given') < r.indexOf('path.resolve(given)'), /fd: err === '' \? path\.resolve\(given\) : ''/.test(r)], [true, true, true], 'R43 readPathUploadTemp 須先檢核再轉, 無效者不轉')
        for (let fn of fs.readdirSync('src').filter((v) => v.endsWith('.mjs') && v !== 'readPathUploadTemp.mjs')) {
            let s = stripCode(`src/${fn}`)
            assert.strict.deepEqual(countAll(s, /\.\/uploadTemp/g), 0, `R43 src/${fn} 不得另寫 pathUploadTemp 之預設 ${hint}`)
            assert.strict.deepEqual(countAll(s, /get\(opt, 'pathUploadTemp'/g), fn === 'WConverhpServer.mjs' ? 1 : 0, `R43 src/${fn} 讀取 opt.pathUploadTemp 之處 ${hint}`)
        }
        assert.strict.deepEqual(countAll(src.server, /readPathUploadTemp\(get\(opt, 'pathUploadTemp'\)\)/g), 1, 'R43 伺服器須經 readPathUploadTemp 讀取')
        assert.strict.deepEqual(countAll(src.server, /\bpathUploadTempGiven\b/g), 3, `R43 原字串只供訊息與 genIsInUploadTemp 使用: 定義、建立失敗之訊息、genIsInUploadTemp ${hint}`)

        //靜態夾: inert 於每次請求才解析相對路徑, 故須交絕對路徑
        assert.strict.deepEqual([countAll(src.server, /let fdStatic = path\.resolve\(pathStaticFiles\)/g), countAll(src.server, /path: `\$\{fdStatic\}\/`/g), countAll(src.server, /path: `\$\{pathStaticFiles\}/g)], [1, 1, 0], 'R43 交給 inert 之靜態夾須為絕對路徑')

        //fdDownload: 先檢核再同步轉換, 於送出請求之前
        let i = src.client.indexOf('let downloadNodejs = ')
        let d = src.client.slice(i, src.client.indexOf('return resMg', i))
        let iChk = d.indexOf(`chkPath(fdDownload, 'fdDownload', { nonBlank: true })`)
        let iRes = d.indexOf(`fdDownload = globalThis.process.getBuiltinModule('path').resolve(fdDownload)`)
        let iSend = d.indexOf(`await send(ctx, 'download', msg, { ...opt, fdDownload, fdGiven,`)
        assert.strict.deepEqual([i > 0, iChk > 0, iChk < iRes, iRes < iSend, /\bawait\b/.test(d.slice(0, iRes))], [true, true, true, true, false], 'R43 fdDownload 須於第一個 await 之前定案, 並交予其後全部步驟')
    })

    it('續傳時已有切片之查找: 逐片以 Set 判定, 不以陣列之 indexOf、includes 查找(片數達數十萬時, 陣列之查找次數隨片數之平方增加)', function() {
        assert.strict.deepEqual([countAll(src.client, /new Set\(resUpCkt\.slks\)/g), countAll(src.client, /slks\.has\(i\)/g)], [1, 1], '已有切片之判定須經 Set')
        assert.strict.deepEqual(countAll(src.client, /slks\.(indexOf|includes|find|some|findIndex)\(/g), 0, '已有切片之判定不得逐片走訪陣列')
    })

    it('sgud/rule/rulebook.md 須存在且涵蓋本檔之全部規則', function() {
        //帳本自 2026-09-10 起獨立為 CLAUDE_rulebook.md(原位於 CLAUDE.md 之「規則帳本」一節), 2026-10-22 起依全域設定之 sgud 配置移至 sgud/rule/rulebook.md(納入 git 版控);
        //CLAUDE.md 只留工作規則與指向附檔之說明, 執行經驗另於 sgud/exp/experience.md
        //第十輪: 原清單只列 R1–R7, R8 以後之規則(本檔亦有其斷言)缺頁不會紅 —— 清單範圍比本檔所鎖之規則窄(帳本 R4b 之教訓同型)
        //2026-12-26 起帳本依類型分冊(sgud/rule/rulebook_<類型>.md): 讀全部 rulebook*.md 依檔名排序合併後比對, 主檔 rulebook.md 仍須存在
        let files = fs.readdirSync('sgud/rule').filter((f) => /^rulebook.*\.md$/.test(f)).sort()
        assert.strict.deepEqual(files.includes('rulebook.md'), true, 'sgud/rule/rulebook.md 不存在')
        let doc = files.map((f) => fs.readFileSync(`sgud/rule/${f}`, 'utf8')).join('\n')
        assert.strict.deepEqual(doc.includes('# 規則帳本'), true, 'sgud/rule/rulebook.md 缺少標題')
        //第十二輪: 補 R19–R26(原清單只到 R18, R19–R25 缺頁不會紅 —— 與上述第十輪之教訓同型, B 卷 ③-6)
        //2026-10-13: 補 R27(前端中止之單一擁有者); 2026-10-29: 補 R30(計時器相關測試之同步點); 2026-11-19: 補 R31(原清單漏列)與 R32(不可讀值之探針); 2026-11-24: 補 R33(診斷輸出經單一出口、不印資料值)
        for (let r of ['### R1 ', '### R2 ', '### R3 ', '### R4 ', '### R4b ', '### R4c ', '### R5 ', '### R6 ', '### R7 ', '### R8 ', '### R9 ', '### R10 ', '### R11 ', '### R12 ', '### R13 ', '### R14 ', '### R15 ', '### R16 ', '### R17 ', '### R18 ', '### R19 ', '### R20 ', '### R21 ', '### R22 ', '### R23 ', '### R24 ', '### R25 ', '### R26 ', '### R27 ', '### R28 ', '### R29 ', '### R30 ', '### R31 ', '### R32 ', '### R33 ', '### R35 ', '### R36 ', '### R37 ', '### R38 ', '### R39 ', '### R40 ', '### R41 ', '### R42 ', '### R43 ']) {
            assert.strict.deepEqual(doc.includes(r), true, `sgud/rule/ 之 rulebook*.md 缺少 ${r.trim()}`)
        }
        assert.strict.deepEqual(doc.split('**盤點指令**').length - 1 >= 4, true, 'sgud/rule/ 之 rulebook*.md 之盤點指令數不足')
    })

    it('CLAUDE.md 須指向 sgud/rule/rulebook.md 與 sgud/exp/experience.md', function() {
        //why: 工作規則 / 規則帳本 / 執行經驗三者分工, 只有 CLAUDE.md 會被自動載入,
        //指標斷了等於另兩檔不存在 —— 而那正是「承諾由別處兌現卻無訊號」之同型(見 sgud/exp/experience.md 之 E15)
        let doc = fs.readFileSync('CLAUDE.md', 'utf8')
        assert.strict.deepEqual(doc.includes('sgud/rule/rulebook.md'), true, 'CLAUDE.md 未指向 sgud/rule/rulebook.md')
        assert.strict.deepEqual(doc.includes('sgud/exp/experience.md'), true, 'CLAUDE.md 未指向 sgud/exp/experience.md')
    })

})
