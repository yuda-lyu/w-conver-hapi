import assert from 'assert'
import fs from 'fs'
import path from 'path'
import http from 'http'
import { pathToFileURL } from 'url'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * 前端可控字串參與路徑組裝之防護(S1–S5、Q)
 *   S1 /slc header package-id            S2 merge-slices-push fileHash
 *   S3 check-total-hash fileHash + 回應含伺服器絕對路徑
 *   S4 check-slices-hash v.i + 缺片時 ENOENT 訊息外洩路徑
 *   S5 merge-slices-get 失敗訊息外洩路徑    Q  node client 信任伺服器 header 檔名
 * 沙箱: test/_tmp/pt/{uploadTemp,dl}, 逸出目標為其上一層 test/_tmp/pt; 落點判定之鏡像 src 於 test/_tmp/pt-mirror
 */
describe('api-pathTraversal', function() {

    let port = portOf('api-pathTraversal')
    let base = `http://127.0.0.1:${port}/api`
    let fdSand = path.resolve('./test/_tmp/pt')
    let pathUploadTemp = path.resolve(fdSand, 'uploadTemp')
    let sizeSlice = 64 * 1024
    let wsv = null

    //errs, 伺服器 error 事件
    let errs = []

    //parse
    let parse = async(r) => {
        let bb = Buffer.from(await r.arrayBuffer())
        return w.u8arr2obj(new Uint8Array(bb))
    }

    //slc
    let slc = async(pkg, i, total, buf) => {
        let r = await fetch(`${base}/slc`, {
            method: 'POST',
            headers: { 'Authorization': 'Bearer t', 'Content-Type': 'application/octet-stream', 'chunk-index': String(i), 'chunk-total': String(total), 'package-id': pkg },
            body: buf,
        })
        return await parse(r)
    }

    //ulctr
    let ulctr = async(payload) => {
        let r = await fetch(`${base}/ulctr`, {
            method: 'POST',
            headers: { 'Authorization': 'Bearer t', 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        })
        return await parse(r)
    }

    //lsEscaped, 沙箱內 uploadTemp/dl 之外的項目 = 逸出證據
    let lsEscaped = () => {
        return fs.readdirSync(fdSand).filter((v) => v !== 'uploadTemp' && v !== 'dl')
    }

    //hasAbsPath, 字串是否含伺服器絕對路徑(Windows 磁碟機或本沙箱路徑片段)
    let hasAbsPath = (s) => {
        s = String(s)
        return /[A-Za-z]:[\\/]/.test(s) || s.indexOf('uploadTemp') >= 0 || s.indexOf(fdSand) >= 0
    }

    before(async function() {
        fs.rmSync(fdSand, { recursive: true, force: true })
        fs.mkdirSync(pathUploadTemp, { recursive: true })

        wsv = new WConverhpServer({
            port,
            apiName: 'api',
            pathStaticFiles: '.',
            pathUploadTemp,
            sizeSlice,
            verifyConn: async() => true, //已通過授權之使用者
        })
        wsv.on('upload', (input, pm) => pm.resolve({ ok: true }))
        wsv.on('error', (e) => errs.push(String(e)))

        await wsv.ready //待伺服器就緒(ready)
    })

    after(function() {
        wsv.stop()
        fs.rmSync(fdSand, { recursive: true, force: true })
    })

    it('S1: /slc 之 package-id 含 ../ 須被拒絕, 且不得在 uploadTemp 之外建檔', async function() {
        let r = await slc('../escapedA', 0, 1, Buffer.from('ESCAPED'))
        assert.strict.deepEqual(r, { error: 'invalid packageId in headers', retryable: false }) //參數檢核類為可證明不需重試, 封包須標示 retryable:false
        assert.strict.deepEqual(fs.existsSync(path.resolve(fdSand, 'escapedA_0')), false)
        assert.strict.deepEqual(lsEscaped(), [])
    })

    it('S2: merge-slices-push 之 fileHash 含 ../ 須被拒絕, 且不得在 uploadTemp 之外產生合併檔或 .done', async function() {
        let r = await ulctr({ mode: 'merge-slices-push', fileHash: '../escapedC', chunkTotal: 1 })
        assert.strict.deepEqual(r, { error: 'invalid fileHash in payload', retryable: false })
        await w.delay(300)
        assert.strict.deepEqual(fs.existsSync(path.resolve(fdSand, 'escapedC')), false)
        assert.strict.deepEqual(fs.existsSync(path.resolve(fdSand, 'escapedC.done')), false)
        assert.strict.deepEqual(lsEscaped(), [])
    })

    it('S3: check-total-hash 之 fileHash 含 ../ 須被拒絕, 不得探測 uploadTemp 之外的檔案', async function() {
        fs.writeFileSync(path.resolve(fdSand, 'secretB'), 'SECRET', 'utf8')
        let r = await ulctr({ mode: 'check-total-hash', fileHash: '../secretB', filename: 'x', fileSize: 6 })
        assert.strict.deepEqual(r, { error: 'invalid fileHash in payload', retryable: false })
        fs.rmSync(path.resolve(fdSand, 'secretB'))
    })

    it('S3: check-total-hash 正常回應不得含伺服器絕對路徑', async function() {
        let r = await ulctr({ mode: 'check-total-hash', fileHash: 'a1b2c3d4e5f60718', filename: 'x', fileSize: 10 })
        assert.strict.deepEqual(w.iseobj(r.success), true, JSON.stringify(r))
        assert.strict.deepEqual(Object.keys(r.success).indexOf('path') < 0, true, JSON.stringify(r))
        assert.strict.deepEqual(hasAbsPath(JSON.stringify(r)), false, JSON.stringify(r))
    })

    it('S4: check-slices-hash 對不存在或非法索引之切片須視為未確認, 不得回 ENOENT 或伺服器路徑', async function() {
        let r = await ulctr({ mode: 'check-slices-hash', fileHash: 'a1b2c3d4e5f60718', fileSliceHashs: [{ i: 999, h: 'x' }, { i: '../x', h: 'x' }, { i: -1, h: 'x' }] })
        assert.strict.deepEqual(r, { success: { slks: [] } })
    })

    it('S4: check-slices-hash 之 fileHash 含 ../ 須被拒絕', async function() {
        let r = await ulctr({ mode: 'check-slices-hash', fileHash: '../x', fileSliceHashs: [{ i: 0, h: 'x' }] })
        assert.strict.deepEqual(r, { error: 'invalid fileHash in payload', retryable: false })
    })

    it('S5: merge-slices-get 以偽造 queueId 夾帶 ../ 時須回 error 且不含路徑', async function() {
        let r = await ulctr({ mode: 'merge-slices-get', fileHash: 'a1b2c3d4e5f60718', filename: 'x', queueId: '20260907|abcdef|../escapedZ' })
        assert.strict.deepEqual(w.iseobj(r.success), true, JSON.stringify(r))
        assert.strict.deepEqual(r.success.state, 'error')
        assert.strict.deepEqual(r.success.msg, 'invalid queueId')
        assert.strict.deepEqual(Object.keys(r.success).indexOf('path') < 0 && Object.keys(r.success).indexOf('reason') < 0, true, JSON.stringify(r))
        assert.strict.deepEqual(hasAbsPath(JSON.stringify(r)), false, JSON.stringify(r))
    })

    it('S5: 真實合併失敗時, 前端只收固定訊息, 含路徑之細節僅以伺服器 error 事件通知', async function() {
        this.timeout(20000)
        let hash = 'c3d4e5f607182930'
        await slc(hash, 0, 3, Buffer.alloc(sizeSlice, 1)) //宣稱 3 片只送 1 片
        let rp = await ulctr({ mode: 'merge-slices-push', fileHash: hash, chunkTotal: 3 })
        let queueId = rp.success.queueId

        errs = []
        let r = null
        for (let k = 0; k < 20; k++) {
            r = await ulctr({ mode: 'merge-slices-get', fileHash: hash, filename: 'x', queueId })
            if (r.success.state !== 'merging') {
                break
            }
            await w.delay(500)
        }
        await w.delay(200) //evEmit 為同步派發(error 事件於 merge-slices-get 回應前即已發出), 此為輪詢結束後之 settle

        //前端: 固定訊息, 無路徑, 無 reason/path 欄位
        assert.strict.deepEqual(r.success.state, 'error', JSON.stringify(r))
        assert.strict.deepEqual(r.success.msg, 'merge slices failed')
        assert.strict.deepEqual(hasAbsPath(JSON.stringify(r)), false, JSON.stringify(r))

        //伺服器端: error 事件須含 fileHash 與底層原因(此處才允許出現路徑)
        let hit = errs.filter((v) => v.indexOf(`merge slices failed for fileHash[${hash}]`) === 0)
        assert.strict.deepEqual(hit.length >= 1, true, JSON.stringify(errs))
        assert.strict.deepEqual(hit[0].indexOf('is not a file') >= 0, true, hit[0])
    })

    //---------------------------------------------------------------
    //Q: node client 對伺服器給的檔名之防護
    //stub 伺服器, /dw 依 body.fileId 回 Content-Disposition 檔名(base64)為該字串之串流
    describe('Q: node client 信任伺服器檔名', function() {

        let port2 = portOf('api-pathTraversal', 1) //檔名穿越之對照組伺服器
        let srv = null
        let fdDownload = path.resolve(fdSand, 'dl')
        let wo = null

        before(async function() {
            srv = http.createServer((req, res) => {
                let bs = []
                req.on('data', (c) => bs.push(c))
                req.on('end', () => {
                    let fileId = ''
                    try {
                        fileId = JSON.parse(Buffer.concat(bs).toString('utf8')).fileId
                    }
                    catch (err) {}
                    let body = Buffer.from('CONTENT-FROM-SERVER')
                    res.writeHead(200, {
                        'Content-Type': 'application/octet-stream',
                        'Content-Length': body.length,
                        'Content-Disposition': `attachment; filename="${w.str2b64(fileId)}"`,
                    })
                    res.end(body)
                })
            })
            await new Promise((resolve) => srv.listen(port2, resolve)) //待 stub 開始監聽(listen 回呼), 不以固定毫秒等待
            fs.mkdirSync(fdDownload, { recursive: true })
            wo = new WConverhpClient({ url: `http://127.0.0.1:${port2}`, apiName: 'api', getToken: () => 't', retryDownload: 0 })
            wo.on('error', () => {})
        })

        after(function() {
            srv.close()
        })

        //dl, 以伺服器回傳之檔名(即 fileId)下載, 回傳落地路徑
        let dl = async(name) => {
            return await wo.download(name, () => {}, { fdDownload })
        }

        let cases = [
            //[伺服器給的檔名, 期望落地檔名, 說明]
            ['../escaped-by-server.bin', 'escaped-by-server.bin', '../ 只取最末段'],
            ['..\\..\\evil-bs.bin', 'evil-bs.bin', '反斜線路徑只取最末段'],
            ['C:evil-drive.bin', 'C_evil-drive.bin', 'Windows 磁碟機相對路徑(node-tar CVE-2026-31802 手法)冒號被替換'],
            ['CON', '_CON', '保留裝置名前置底線, 不寫入裝置'],
            ['..', 'unknown', '純 .. 落回預設檔名'],
            ['中文 檔名.7z', '中文 檔名.7z', '中文與空白原樣'],
        ]

        for (let [given, expect, note] of cases) {
            it(`${note}: ${JSON.stringify(given)} 須落於 fdDownload/${expect}`, async function() {
                let fp = await dl(given)
                assert.strict.deepEqual(fp, path.resolve(fdDownload, expect))
                assert.strict.deepEqual(fs.readFileSync(fp, 'utf8'), 'CONTENT-FROM-SERVER')
                assert.strict.deepEqual(lsEscaped(), []) //沙箱上一層不得出現任何逸出檔
            })
        }

        it('目標已被預先植入為指向資料夾外之符號連結時, 須拒絕而非穿過連結寫入', async function() {
            //預先植入: fdDownload/planted.bin -> 沙箱上一層之 target-outside.bin
            let fpOutside = path.resolve(fdSand, 'target-outside.bin')
            fs.writeFileSync(fpOutside, 'ORIGINAL', 'utf8')
            let fpLink = path.resolve(fdDownload, 'planted.bin')
            let fdOutside = path.resolve(fdSand, 'target-outside-dir')

            //建立指向資料夾外之符號連結: Windows 建立檔案符號連結需特權或開發人員模式, 失敗時改用 junction(目錄型 reparse point, 不需特權);
            //Node 之 lstat 對 junction 亦回報 isSymbolicLink=true, 與檔案符號連結走 client 同一條拒絕判斷
            let bJunction = false
            try {
                fs.symlinkSync(fpOutside, fpLink, 'file')
            }
            catch (err) {
                fs.mkdirSync(fdOutside, { recursive: true })
                fs.symlinkSync(fdOutside, fpLink, 'junction')
                bJunction = true
            }
            assert.strict.deepEqual(fs.lstatSync(fpLink).isSymbolicLink(), true)

            let msg = null
            try {
                await dl('planted.bin')
            }
            catch (err) {
                msg = err
            }

            //須以 client 之判斷拒絕(而非 EISDIR 等其他錯誤), 且資料夾外之目標不得被改寫或寫入
            assert.strict.deepEqual(msg, 'invalid filename from server')
            assert.strict.deepEqual(fs.readFileSync(fpOutside, 'utf8'), 'ORIGINAL')
            if (bJunction) {
                assert.strict.deepEqual(fs.readdirSync(fdOutside), [])
            }

            //清理: junction 須以 rmdir 移除(只移除連結本身, 不動目標)
            if (bJunction) {
                fs.rmdirSync(fpLink)
                fs.rmSync(fdOutside, { recursive: true, force: true })
            }
            else {
                fs.rmSync(fpLink, { force: true })
            }
            fs.rmSync(fpOutside, { force: true })
        })

        //落點判定(第二道防線): 檔名淨化是第一道, 公開 API 到不了第二道; 本組鏡像一份 src, 僅前端匯入檔名淨化函數之該行改為原樣回傳之函數,
        //使伺服器給的檔名原樣進到落點判定, 其餘程式與 src 逐位元組相同。判定須為嚴格版(fdDownload 本身為外), 由 wsemi 之 isPathInside 擔任(帳本 R35)
        describe('落點判定(第二道防線): 淨化被繞過時', function() {

            let fdMirror = path.resolve('./test/_tmp/pt-mirror')
            let woRaw = null

            before(async function() {
                fs.rmSync(fdMirror, { recursive: true, force: true })
                let fdSrcMirror = path.resolve(fdMirror, 'src')
                fs.mkdirSync(fdSrcMirror, { recursive: true })
                for (let n of fs.readdirSync(path.resolve('./src'))) {
                    if (n.endsWith('.mjs')) {
                        fs.copyFileSync(path.resolve('./src', n), path.resolve(fdSrcMirror, n))
                    }
                }
                let fpClient = path.resolve(fdSrcMirror, 'WConverhpClient.mjs')
                let parts = fs.readFileSync(fpClient, 'utf8').split(`import sanitizeFileName from 'wsemi/src/sanitizeFileName.mjs'`)
                assert.strict.deepEqual(parts.length, 2, '前端匯入檔名淨化函數之行須恰一處')
                fs.writeFileSync(fpClient, parts.join('let sanitizeFileName = (v) => v'), 'utf8')
                let WConverhpClientRaw = (await import(pathToFileURL(path.resolve(fdSrcMirror, 'WConverhpClient.mjs')).href)).default
                woRaw = new WConverhpClientRaw({ url: `http://127.0.0.1:${port2}`, apiName: 'api', getToken: () => 't', retryDownload: 0 })
                woRaw.on('error', () => {})
            })

            after(function() {
                fs.rmSync(fdMirror, { recursive: true, force: true })
            })

            //dlRaw, 以原樣檔名下載, 回傳 { fp }(落地路徑) 或 { err }(拒絕值)
            let dlRaw = async(name, fdDl = fdDownload) => {
                try {
                    return { fp: await woRaw.download(name, () => {}, { fdDownload: fdDl }) }
                }
                catch (err) {
                    return { err }
                }
            }

            for (let [given, note] of [
                ['a.bin', '直接子項'],
                ['..foo', '名稱以 .. 起首之子項(非路徑段)'],
            ]) {
                it(`${note}: ${JSON.stringify(given)} 為內, 須落於 fdDownload`, async function() {
                    let fpExp = path.resolve(fs.realpathSync(fdDownload), given)
                    assert.strict.deepEqual(await dlRaw(given), { fp: fpExp })
                    assert.strict.deepEqual(fs.readFileSync(fpExp, 'utf8'), 'CONTENT-FROM-SERVER')
                    assert.strict.deepEqual(lsEscaped(), [])
                })
            }

            let casesOut = [
                //[伺服器給的檔名, 說明]
                ['..', 'fdDownload 之上層'],
                ['../x.bin', '以 ../ 指向上層之檔'],
                ['.', 'fdDownload 本身(嚴格版: 基準夾本身為外)'],
                ['../dl-other/a.bin', '同前綴之兄弟資料夾'],
                [path.resolve(fdSand, 'abs-outside.bin'), '絕對路徑在 fdDownload 之外'],
                [`a${String.fromCharCode(0)}b.bin`, '含 NUL 字元(不可能為檔名)'],
            ]

            for (let [given, note] of casesOut) {
                it(`${note} 為外, 須拒絕且不得寫檔: ${JSON.stringify(path.basename(given) === given ? given : given.slice(-24))}`, async function() {
                    assert.strict.deepEqual(await dlRaw(given), { err: 'invalid filename from server' })
                    assert.strict.deepEqual(fs.existsSync(path.resolve(fdSand, 'x.bin')), false)
                    assert.strict.deepEqual(fs.existsSync(path.resolve(fdSand, 'abs-outside.bin')), false)
                    assert.strict.deepEqual(lsEscaped(), [])
                })
            }

            it('絕對路徑指向 fdDownload 內但大小寫不同(Windows 之路徑不分大小寫): 為內', async function() {
                if (process.platform !== 'win32') {
                    this.skip()
                }
                let fpUp = path.resolve(fs.realpathSync(fdDownload).toUpperCase(), 'case.bin')
                assert.strict.deepEqual(await dlRaw(fpUp), { fp: fpUp })
                assert.strict.deepEqual(fs.readFileSync(path.resolve(fdDownload, 'case.bin'), 'utf8'), 'CONTENT-FROM-SERVER')
                assert.strict.deepEqual(lsEscaped(), [])
            })

            it('另一磁碟機之絕對路徑(Windows): 為外, 須拒絕', async function() {
                if (process.platform !== 'win32') {
                    this.skip()
                }
                //取一個不存在之磁碟機代號, 使判定失靈時也寫不出任何檔
                let letter = [...'QWXYZVUTSR'].find((c) => !fs.existsSync(`${c}:\\`))
                assert.strict.deepEqual(typeof letter, 'string', '找不到未使用之磁碟機代號')
                assert.strict.deepEqual(await dlRaw(`${letter}:\\x.bin`), { err: 'invalid filename from server' })
                assert.strict.deepEqual(lsEscaped(), [])
            })

            it('執行環境沒有 process.getBuiltinModule(Node 20.16、22.3 以前)時: 內者照常下載, 外者照樣拒絕', async function() {
                //帳本 R35: wsemi isPathInside 未給 opt.path 時以它取 path, 取不到回 false; client 須把 nodejs 分支匯入之 path 交給它
                let desc = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule')
                let rIn = null
                let rOut = null
                let tSeen = ''
                try {
                    Object.defineProperty(process, 'getBuiltinModule', { configurable: true, enumerable: true, writable: true, value: undefined })
                    tSeen = typeof process.getBuiltinModule
                    rIn = await dlRaw('old-node.bin')
                    rOut = await dlRaw('..')
                }
                finally {
                    if (desc === undefined) {
                        delete process.getBuiltinModule
                    }
                    else {
                        Object.defineProperty(process, 'getBuiltinModule', desc)
                    }
                }
                assert.strict.deepEqual(tSeen, 'undefined') //前提: 替換確實生效
                assert.strict.deepEqual(rIn, { fp: path.resolve(fs.realpathSync(fdDownload), 'old-node.bin') })
                assert.strict.deepEqual(rOut, { err: 'invalid filename from server' })
                assert.strict.deepEqual(lsEscaped(), [])
            })

            it('fdDownload 為指向實體資料夾之目錄連結時, 以其實際路徑為基準判定, 照常下載', async function() {
                let fdReal = path.resolve(fdMirror, 'dl-real')
                let fdLink = path.resolve(fdMirror, 'dl-link')
                fs.mkdirSync(fdReal, { recursive: true })
                fs.symlinkSync(fdReal, fdLink, 'junction')
                try {
                    let fpExp = path.resolve(fs.realpathSync(fdReal), 'j.bin')
                    assert.strict.deepEqual(await dlRaw('j.bin', fdLink), { fp: fpExp })
                    assert.strict.deepEqual(fs.readFileSync(fpExp, 'utf8'), 'CONTENT-FROM-SERVER')
                }
                finally {
                    //只移除連結本身(Windows 之 junction 以 rmdir)
                    if (process.platform === 'win32') {
                        fs.rmdirSync(fdLink)
                    }
                    else {
                        fs.unlinkSync(fdLink)
                    }
                }
            })

        })

    })

})
