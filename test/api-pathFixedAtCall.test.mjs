import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { spawn } from 'child_process'
import { pathToFileURL } from 'url'
import wPorts from './tools/ports.mjs'


let { portOf } = wPorts


/**
 * api: 使用端所給之相對路徑於呼叫當下定案(帳本 R43)
 *
 * 契約: opt.pathUploadTemp、opt.pathStaticFiles(建構伺服器時)與 opt.fdDownload(呼叫 download 時)之相對路徑以呼叫當下之工作目錄定案,
 * 其後使用端切換工作目錄(process.chdir)者不受影響: 結果在原夾(下稱甲夾), 切換後之夾(下稱乙夾)內之同名項目逐位不變。
 *
 * 各案於子行程執行: 工作目錄為整個行程共用, 於測試行程內切換會影響同一行程之其他測試。
 * 乙夾先放好與甲夾同名而內容不同之項目; 子行程於呼叫後立即(同一同步段內)切換至乙夾。
 */
describe('api-pathFixedAtCall', function() {
    this.timeout(60000)

    let port = portOf('api-pathFixedAtCall')
    let fdRoot = path.resolve('./test/_tmp/api-pathFixedAtCall')
    let urls = {
        W_SERVER: pathToFileURL(path.resolve('./src/WConverhpServer.mjs')).href,
        W_CLIENT: pathToFileURL(path.resolve('./src/WConverhpClient.mjs')).href,
        W_JUDGE: pathToFileURL(path.resolve('./src/genIsInUploadTemp.mjs')).href,
        W_HASH: pathToFileURL(path.resolve('./node_modules/wsemi/src/fsGetFileXxHash.mjs')).href,
    }

    //child, 子行程: 引數由 W_ARGS 給入, 結果以 RESULT: 起首之一行輸出; 工作目錄由父行程設為甲夾
    let child = `
import fs from 'fs'
import path from 'path'
import http from 'http'
import stream from 'stream'
let { kase, port, fdB, opt, fdDownload } = JSON.parse(process.env.W_ARGS)
let { default: WConverhpServer } = await import(process.env.W_SERVER)
let { default: WConverhpClient } = await import(process.env.W_CLIENT)
let get = (p) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, agent: false }, (res) => {
        let s = ''
        res.on('data', (c) => {
            s += c
        })
        res.on('end', () => resolve([res.statusCode, s]))
    }).on('error', reject)
})
let out = { errs: [], uploads: [] }
let ws = new WConverhpServer({ port, verifyConn: () => true, delayForSlice: 0, sizeSlice: 65536, funLog: () => {}, ...opt, pathUploadTemp: opt.pathUploadTemp })
if (kase === 'server') {
    process.chdir(fdB)
}
ws.on('error', (e) => out.errs.push(e))
ws.on('upload', (input, pm) => {
    out.uploads.push({ from: input.from, path: input.path, text: fs.readFileSync(input.path, 'utf8').slice(0, 20) })
    pm.resolve('saved')
})
ws.on('download', (input, pm) => pm.resolve({ streamRead: stream.Readable.from([Buffer.from('from server')], { objectMode: false }), filename: 'same.txt', fileSize: 11, fileType: 'text/plain' }))
out.ready = await ws.ready
let wo = new WConverhpClient({ url: 'http://127.0.0.1:' + port, sizeSlice: 65536, retryMain: 0, retryUpload: 0, retryDownload: 0, funLog: () => {} })
wo.on('error', (e) => out.errs.push(e))
if (kase === 'server') {
    out.upload = await wo.upload('u.bin', Buffer.from(process.env.W_TEXT)).catch((e) => ({ err: e }))
    out.page = await get('/a.txt')
    out.temp = await get('/' + (opt.pathUploadTemp === undefined ? 'uploadTemp' : 'up') + '/keep.txt')
}
if (kase === 'download') {
    let pm = wo.download('id', () => {}, { fdDownload })
    process.chdir(fdB)
    out.download = await pm.catch((e) => ({ err: e }))
}
if (kase === 'downloadAfter') {
    process.chdir(fdB)
    out.download = await wo.download('id', () => {}, { fdDownload }).catch((e) => ({ err: e }))
}
out.stop = await ws.stop()
process.stdout.write('RESULT:' + JSON.stringify(out) + '\\n')
`

    //childJudge, 只產生判定函數後切換工作目錄
    let childJudge = `
import path from 'path'
let { fdB } = JSON.parse(process.env.W_ARGS)
let { default: genIsInUploadTemp } = await import(process.env.W_JUDGE)
let fds = [genIsInUploadTemp('./web/up', './web'), genIsInUploadTemp(undefined, '.')]
let fpUp = path.resolve('web/up/keep.txt')
let fpDef = path.resolve('uploadTemp/keep.txt')
process.chdir(fdB)
let out = [fds[0]('up/keep.txt'), fds[0](fpUp), fds[0]('a.txt'), fds[1]('uploadTemp/keep.txt'), fds[1](fpDef), fds[1]('web/a.txt')]
process.stdout.write('RESULT:' + JSON.stringify(out) + '\\n')
`

    let run = (code, args, env = {}) => new Promise((resolve, reject) => {
        let fp = path.join(fdRoot, 'child.mjs')
        fs.writeFileSync(fp, code)
        let cp = spawn(process.execPath, [fp], { cwd: args.cwd, env: { ...process.env, ...urls, ...env, W_ARGS: JSON.stringify(args) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
        let so = ''
        let se = ''
        cp.stdout.on('data', (d) => {
            so += d
        })
        cp.stderr.on('data', (d) => {
            se += d
        })
        cp.on('error', reject)
        cp.on('close', (code) => {
            let m = /^RESULT:(.*)$/m.exec(so)
            if (m === null) {
                return reject(new Error(`子行程無結果, 離開碼 ${code}: ${se}`))
            }
            resolve(JSON.parse(m[1]))
        })
    })

    //snap, 夾內全部項目: 相對路徑 -> 內容(資料夾為 null)
    let snap = (fd) => {
        let r = {}
        let walk = (rel) => {
            for (let v of fs.readdirSync(path.join(fd, rel), { withFileTypes: true })) {
                let k = path.posix.join(rel, v.name)
                if (v.isDirectory()) {
                    r[k] = null
                    walk(k)
                }
                else {
                    r[k] = fs.readFileSync(path.join(fd, k), 'utf8')
                }
            }
        }
        walk('')
        return r
    }

    //rm, 曾作子行程工作目錄之夾, 子行程剛結束時可尚未可刪
    let rm = () => fs.rmSync(fdRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })

    let text = `content ${crypto.randomUUID()}`
    let fdA = path.join(fdRoot, 'a')
    let fdB = path.join(fdRoot, 'b')
    let hash = ''

    beforeEach(async function() {
        rm()
        fs.mkdirSync(fdRoot, { recursive: true })

        //hash, 上傳內容之雜湊, 即暫存夾內之檔名
        let fp = path.join(fdRoot, 'text')
        fs.writeFileSync(fp, text)
        let { default: fsGetFileXxHash } = await import(urls.W_HASH)
        hash = await fsGetFileXxHash(fp)

        for (let [fd, mark] of [[fdA, 'A'], [fdB, 'B']]) {
            for (let sub of ['web', 'dist', 'dl', 'up', 'uploadTemp', 'web/up']) {
                fs.mkdirSync(path.join(fd, sub), { recursive: true })
            }
            fs.writeFileSync(path.join(fd, 'web', 'a.txt'), `page ${mark}`)
            fs.writeFileSync(path.join(fd, 'dist', 'a.txt'), `dist ${mark}`)
            fs.writeFileSync(path.join(fd, 'dl', 'same.txt'), `old ${mark}`)
            for (let up of ['up', 'uploadTemp', 'web/up']) {
                fs.writeFileSync(path.join(fd, up, 'keep.txt'), `keep ${mark}`)
            }
        }

        //乙夾另放與本次上傳同名之切片與合併檔(內容不符): 用到乙夾者即會改寫或刪除它們
        for (let up of ['up', 'uploadTemp', 'web/up']) {
            fs.writeFileSync(path.join(fdB, up, hash), 'other')
            fs.writeFileSync(path.join(fdB, up, `${hash}_0`), 'other slice')
        }
    })

    after(function() {
        rm()
    })

    for (let [name, opt, up, page] of [
        ['以 ./ 起首', { pathUploadTemp: './up', pathStaticFiles: './web' }, 'up', 'page A'],
        ['只有名稱', { pathUploadTemp: 'up', pathStaticFiles: 'web' }, 'up', 'page A'],
        ['含 ..', { pathUploadTemp: 'web/../up', pathStaticFiles: '../a/web' }, 'up', 'page A'],
        ['未給者之預設', {}, 'uploadTemp', 'dist A'],
    ]) {
        it(`建構伺服器後立即切換工作目錄(${name}): 上傳寫入甲夾之暫存夾, 靜態檔取自甲夾, 乙夾逐位不變`, async function() {
            let b0 = snap(fdB)
            let r = await run(child, { kase: 'server', cwd: fdA, port, fdB, opt }, { W_TEXT: text })
            assert.deepEqual([r.ready, r.errs, r.upload], [true, [], 'saved'])
            assert.deepEqual(r.uploads, [{ from: 'merge-slices-get', path: path.join(fdA, up, hash), text: text.slice(0, 20) }])
            assert.deepEqual(r.page, [200, page])
            assert.deepEqual(snap(fdB), b0)
            let a1 = snap(path.join(fdA, up))
            assert.deepEqual([a1[hash], a1[`${hash}.done`], a1['keep.txt']], [text, '', 'keep A'])
        })
    }

    it('暫存夾在靜態夾之內, 建構後切換工作目錄: 暫存夾仍不經靜態路由提供, 其餘靜態檔照常', async function() {
        let b0 = snap(fdB)
        let r = await run(child, { kase: 'server', cwd: fdA, port, fdB, opt: { pathUploadTemp: './web/up', pathStaticFiles: './web' } }, { W_TEXT: text })
        assert.deepEqual([r.errs, r.upload, r.page, r.temp[0]], [[], 'saved', [200, 'page A'], 404])
        assert.deepEqual(snap(fdB), b0)
    })

    it('絕對路徑: 上傳與靜態檔皆在所給之處, 與切換工作目錄無關', async function() {
        let b0 = snap(fdB)
        let r = await run(child, { kase: 'server', cwd: fdA, port, fdB, opt: { pathUploadTemp: path.join(fdA, 'up'), pathStaticFiles: path.join(fdA, 'web') } }, { W_TEXT: text })
        assert.deepEqual([r.errs, r.upload, r.uploads, r.page], [[], 'saved', [{ from: 'merge-slices-get', path: path.join(fdA, 'up', hash), text: text.slice(0, 20) }], [200, 'page A']])
        assert.deepEqual(snap(fdB), b0)
    })

    for (let [name, fdDownload] of [['以 ./ 起首', './dl'], ['只有名稱', 'dl'], ['含 ..', 'web/../dl']]) {
        it(`呼叫 download 後立即切換工作目錄(${name}): 檔案落於甲夾, 乙夾逐位不變`, async function() {
            let b0 = snap(fdB)
            let r = await run(child, { kase: 'download', cwd: fdA, port, fdB, opt: { pathUploadTemp: path.join(fdA, 'up'), useInert: false }, fdDownload })
            assert.deepEqual([r.errs, r.download], [[], path.join(fs.realpathSync(fdA), 'dl', 'same.txt')])
            assert.deepEqual(snap(fdB), b0)
            assert.deepEqual(snap(path.join(fdA, 'dl')), { 'same.txt': 'from server' })
        })
    }

    it('fdDownload 為既有之檔案而建立失敗: 錯誤訊息內之路徑為使用端所給之字串(Windows 之 nodejs 恆寫絕對路徑), 甲夾與乙夾逐位不變', async function() {
        let given = './dl/same.txt'
        let a0 = snap(fdA)
        let b0 = snap(fdB)
        let r = await run(child, { kase: 'download', cwd: fdA, port, fdB, opt: { pathUploadTemp: path.join(fdA, 'up'), useInert: false }, fdDownload: given })
        let msg = `EEXIST: file already exists, mkdir '${process.platform === 'win32' ? path.join(fdA, given) : given}'`
        assert.deepEqual([r.download, r.errs], [{ err: msg }, [msg]])
        assert.deepEqual([snap(fdA), snap(fdB)], [a0, b0])
    })

    it('相對之 fdDownload 以呼叫 download 當下之工作目錄為準, 不是建構前端時', async function() {
        let a0 = snap(path.join(fdA, 'dl'))
        let r = await run(child, { kase: 'downloadAfter', cwd: fdA, port, fdB, opt: { pathUploadTemp: path.join(fdA, 'up'), useInert: false }, fdDownload: './dl' })
        assert.deepEqual([r.errs, r.download], [[], path.join(fs.realpathSync(fdB), 'dl', 'same.txt')])
        assert.deepEqual(snap(path.join(fdA, 'dl')), a0)
        assert.deepEqual(snap(path.join(fdB, 'dl')), { 'same.txt': 'from server' })
    })

    it('絕對之 fdDownload: 檔案落於所給之處, 與切換工作目錄無關', async function() {
        let b0 = snap(fdB)
        let r = await run(child, { kase: 'download', cwd: fdA, port, fdB, opt: { pathUploadTemp: path.join(fdA, 'up'), useInert: false }, fdDownload: path.join(fdA, 'dl') })
        assert.deepEqual([r.errs, r.download], [[], path.join(fs.realpathSync(fdA), 'dl', 'same.txt')])
        assert.deepEqual(snap(fdB), b0)
    })

    it('genIsInUploadTemp 產生後切換工作目錄: 仍以產生當下之兩夾判定', async function() {
        assert.deepEqual(await run(childJudge, { cwd: fdA, fdB }), [true, true, false, true, true, false])
    })

})
