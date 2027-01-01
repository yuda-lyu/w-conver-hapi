import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import http from 'http'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'


let { portOf } = wPorts


/**
 * api: 靜態檔路由與上傳暫存夾(帳本 R41); 暫存夾為目錄連結時之處置(帳本 R26)
 *
 * 契約:
 *   - 上傳暫存夾不經靜態路由提供: 該夾本身與其內任何項目, 不論網址之寫法, 皆回與檔案不存在者相同之回應(狀態碼、本體、標頭)
 *   - 靜態夾包含或等於暫存夾時照常建構, 其餘檔案照常提供; 名稱相近之其他夾不受影響
 *   - 暫存夾為指向既有資料夾之目錄連結者可用; 目標不存在之連結仍為建立失敗
 */
describe('api-staticUploadTemp', function() {
    this.timeout(30000)

    let bWin = process.platform === 'win32'
    let fdRoot = path.resolve('./test/_tmp/api-staticUploadTemp')
    let web = path.join(fdRoot, 'web')
    let up = path.join(web, 'Up Temp')
    let apart = path.join(fdRoot, 'apart')
    let lks = [path.join(web, 'lk'), path.join(web, 'lkidx'), path.join(web, 'lksub'), path.join(web, 'lkApart'), path.join(web, 'sub', 'lkApartSub'), path.join(fdRoot, 'lkup'), path.join(fdRoot, 'dangling')]
    let ports = { inside: portOf('api-staticUploadTemp', 0), same: portOf('api-staticUploadTemp', 1), apart: portOf('api-staticUploadTemp', 2), link: portOf('api-staticUploadTemp', 3), dangling: portOf('api-staticUploadTemp', 4), noTemp: portOf('api-staticUploadTemp', 5), index: portOf('api-staticUploadTemp', 6), below: portOf('api-staticUploadTemp', 7), alias: portOf('api-staticUploadTemp', 8) }
    let ws = {}
    let errs = {}

    //get, 以原文送出請求目標(不經網址正規化), 回 { code, body, headers }; 標頭去除隨時間而異者
    let get = (key, p, method = 'GET') => new Promise((resolve, reject) => {
        let r = http.request({ host: '127.0.0.1', port: ports[key], path: p, method, agent: false }, (res) => {
            let bs = []
            res.on('data', (b) => bs.push(b))
            res.on('end', () => {
                let headers = { ...res.headers }
                delete headers.date
                resolve({ code: res.statusCode, body: Buffer.concat(bs).toString(), headers })
            })
        })
        r.on('error', reject)
        r.end()
    })

    let mk = async(key, pathUploadTemp, opt) => {
        errs[key] = []
        let s = new WConverhpServer({ port: ports[key], pathUploadTemp, useInert: true, delayForSlice: 0, verifyConn: () => true, funLog: () => {}, ...opt })
        s.on('error', (e) => errs[key].push(e))
        s.on('upload', (input, pm) => pm.resolve({ size: fs.statSync(input.path).size }))
        ws[key] = s
        assert.deepEqual(await s.ready, true)
    }

    //clean, 先拆連結才遞迴刪除
    let clean = () => {
        for (let lk of lks) {
            try {
                fs.rmdirSync(lk)
            }
            catch (err) {}
        }
        fs.rmSync(fdRoot, { recursive: true, force: true })
    }

    before(async function() {
        clean()
        fs.mkdirSync(path.join(up, 'sub'), { recursive: true })
        fs.mkdirSync(path.join(web, 'Up Temp2'), { recursive: true })
        fs.mkdirSync(path.join(web, 'sub'), { recursive: true })
        fs.mkdirSync(path.join(fdRoot, 'apart'), { recursive: true })
        fs.mkdirSync(path.join(fdRoot, 'real'), { recursive: true })
        fs.writeFileSync(path.join(web, 'index.html'), 'index')
        fs.writeFileSync(path.join(web, 'sub', 'a b.txt'), 'plain')
        fs.writeFileSync(path.join(web, 'Up Temp2', 'b.txt'), 'other')
        fs.writeFileSync(path.join(up, 'abc'), 'content')
        fs.writeFileSync(path.join(up, 'index.html'), 'content-index')
        fs.writeFileSync(path.join(up, 'sub', 'x.txt'), 'content-sub')
        fs.mkdirSync(path.join(apart, 'sub2'))
        fs.writeFileSync(path.join(apart, 'sub2', 'y.txt'), 'content-apart')
        fs.symlinkSync(up, path.join(web, 'lk'), 'junction')
        fs.symlinkSync(path.join(up, 'sub'), path.join(web, 'lksub'), 'junction')
        fs.symlinkSync(apart, path.join(web, 'lkApart'), 'junction')
        fs.symlinkSync(path.join(apart, 'sub2'), path.join(web, 'sub', 'lkApartSub'), 'junction')
        fs.symlinkSync(path.join(fdRoot, 'real'), path.join(fdRoot, 'lkup'), 'junction')
        fs.mkdirSync(path.join(fdRoot, 'gone'))
        fs.symlinkSync(path.join(fdRoot, 'gone'), path.join(fdRoot, 'dangling'), 'junction')
        fs.rmdirSync(path.join(fdRoot, 'gone'))
        await mk('inside', up, { pathStaticFiles: web })
        await mk('same', up, { pathStaticFiles: up })
        await mk('apart', path.join(fdRoot, 'apart'), { pathStaticFiles: web })
        await mk('link', path.join(fdRoot, 'lkup'), { useInert: false })
        await mk('dangling', path.join(fdRoot, 'dangling'), { useInert: false })
        await mk('noTemp', '', { pathStaticFiles: web })
        await mk('index', path.join(web, 'idx2', 'index.html'), { pathStaticFiles: web })
        await mk('below', up, { pathStaticFiles: path.join(up, 'sub') })
    })

    after(async function() {
        for (let key of Object.keys(ws)) {
            await ws[key].stop()
        }
        clean()
    })

    let targets = [
        ['檔案', '/Up%20Temp/abc'],
        ['下層檔案', '/Up%20Temp/sub/x.txt'],
        ['該夾本身', '/Up%20Temp'],
        ['該夾本身(帶結尾斜線)', '/Up%20Temp/'],
        ['夾內不存在者', '/Up%20Temp/nofile'],
        ['同一檔案之其他網址寫法之一', '/%55p%20Temp/%61bc'],
        ['同一檔案之其他網址寫法之二', '/sub/../Up%20Temp/abc'],
        ['連結之下', '/lk/abc'],
        ['指向下層之連結之下', '/lksub/x.txt'],
        ['連結本身', '/lk'],
        ['連結本身(帶結尾斜線)', '/lk/'],
        ...(bWin
            ? [
                ['同一檔案之其他網址寫法之三', '/up%20temp/ABC'],
                ['同一檔案之其他網址寫法之四', '/Up%20Temp::$INDEX_ALLOCATION/abc'],
                ['同一檔案之其他網址寫法之五', '/Up%20Temp/abc::$DATA'],
                ['同一檔案之其他網址寫法之六', '/Up%20Temp./abc'],
            ]
            : []),
    ]
    for (let [name, p] of targets) {
        it(`暫存夾在靜態夾之內 / ${name}: 回應與不存在之檔案相同(狀態碼、本體、標頭)`, async function() {
            let miss = await get('inside', '/nofile')
            assert.deepEqual(miss.code, 404)
            assert.deepEqual(await get('inside', p), miss)
            let missHead = await get('inside', '/nofile', 'HEAD')
            assert.deepEqual(await get('inside', p, 'HEAD'), missHead)
        })
    }

    it('同一檔案之另一檔名(磁碟有提供者): 同一處置', async function() {
        if (!bWin || !fs.existsSync(path.join(web, 'UPTEMP~1'))) {
            this.skip() //磁碟未提供另一檔名
        }
        assert.deepEqual(await get('inside', '/UPTEMP~1/abc'), await get('inside', '/nofile'))
    })

    it('暫存夾等於靜態夾: 照常建構, 根網址與各檔皆同不存在', async function() {
        assert.deepEqual(errs.same, [])
        let miss = await get('same', '/nofile')
        assert.deepEqual(miss.code, 404)
        for (let p of ['/', '/abc', '/index.html', '/sub/x.txt', '/sub/']) {
            assert.deepEqual(await get('same', p), miss, p)
        }
    })

    it('靜態夾在暫存夾之內: 照常建構, 各檔皆同不存在', async function() {
        assert.deepEqual(errs.below, [])
        let miss = await get('below', '/nofile')
        assert.deepEqual(miss.code, 404)
        for (let p of ['/', '/x.txt']) {
            assert.deepEqual(await get('below', p), miss, p)
        }
    })

    //alias, 建構時暫存夾之實際位置取得另一種寫法(如替代之磁碟機代號): 以連結之路徑代表, 於建構期間原樣交回
    let lk = path.join(web, 'lk')
    for (let [name, fdTemp, fdStatic, p, pOther] of [
        ['同一資料夾', lk, up, '/abc', null],
        ['靜態夾在暫存夾之內', lk, path.join(up, 'sub'), '/x.txt', null],
        ['暫存夾在靜態夾之內', path.join(lk, 'sub'), up, '/sub/x.txt', '/abc'],
    ]) {
        it(`建構時兩夾之實際位置寫法不同者 / ${name}: 仍以同一資料夾判定, 暫存夾內之檔同不存在`, async function() {
            let native = fs.realpathSync.native
            let n = 0
            fs.realpathSync.native = (v, ...a) => {
                if (path.resolve(String(v)) === fdTemp) {
                    n += 1
                    return fdTemp
                }
                return native(v, ...a)
            }
            try {
                await mk('alias', fdTemp, { pathStaticFiles: fdStatic })
            }
            finally {
                fs.realpathSync.native = native
            }
            try {
                assert.deepEqual([n > 0, errs.alias], [true, []])
                let miss = await get('alias', '/nofile')
                assert.deepEqual(miss.code, 404)
                assert.deepEqual(await get('alias', p), miss)
                if (pOther !== null) {
                    assert.deepEqual((await get('alias', pOther)).body, 'content') //對照: 暫存夾之外者照常提供
                }
            }
            finally {
                let s = ws.alias
                delete ws.alias
                await s.stop()
            }
        })
    }

    it('夾之索引頁經連結位於暫存夾之內者亦不提供; 同夾之其他檔不受影響', async function() {
        fs.mkdirSync(path.join(web, 'idx'), { recursive: true })
        fs.writeFileSync(path.join(web, 'idx', 'c.txt'), 'c')
        try {
            fs.symlinkSync(path.join(up, 'index.html'), path.join(web, 'idx', 'index.html'), 'file')
        }
        catch (err) {
            this.skip() //無建立檔案連結之權限
        }
        let miss = await get('inside', '/nofile')
        assert.deepEqual(await get('inside', '/idx/index.html'), miss)
        assert.deepEqual(await get('inside', '/idx/'), miss)
        assert.deepEqual((await get('inside', '/idx/c.txt')).body, 'c')
    })

    it('暫存夾之名稱恰為索引頁者: 其上層夾之網址亦同不存在; 上層夾之其他檔不受影響', async function() {
        fs.writeFileSync(path.join(web, 'idx2', 'c.txt'), 'c2')
        let miss = await get('index', '/nofile')
        assert.deepEqual(miss.code, 404)
        for (let p of ['/idx2/', '/idx2/index.html', '/idx2/index.html/']) {
            assert.deepEqual(await get('index', p), miss, p)
        }
        assert.deepEqual((await get('index', '/idx2/c.txt')).body, 'c2')
    })

    for (let key of ['inside', 'apart', 'noTemp']) {
        it(`其餘檔案照常提供(${key}): 索引頁、含空白之檔名、名稱相近之夾、資料夾之轉址、含 NUL 者`, async function() {
            for (let [p, body] of [['/', 'index'], ['/index.html', 'index'], ['/sub/a%20b.txt', 'plain'], ['/Up%20Temp2/b.txt', 'other']]) {
                let r = await get(key, p)
                assert.deepEqual([r.code, r.body], [200, body], p)
            }
            let r = await get(key, '/sub')
            assert.deepEqual([r.code, r.headers.location], [302, '/sub/'])
            assert.deepEqual((await get(key, '/sub/')).code, 403)
            assert.deepEqual((await get(key, '/a%00b')).code, (await get('apart', '/a%00b')).code)
        })
    }

    it('暫存夾與靜態夾不相干、或未提供暫存夾者: 其他夾之內容照常提供(含經連結者)', async function() {
        for (let key of ['apart', 'noTemp']) {
            for (let p of ['/Up%20Temp/abc', '/lk/abc']) {
                let r = await get(key, p)
                assert.deepEqual([r.code, r.body], [200, 'content'], `${key} ${p}`)
            }
        }
        assert.deepEqual(errs.apart, [])
        assert.deepEqual(errs.noTemp.length, 1) //pathUploadTemp 無效之告知
    })

    it('暫存夾與靜態夾互不包含, 而靜態夾內有連結指向暫存夾或其下層: 連結本身與其下之項目皆同不存在', async function() {
        let miss = await get('apart', '/nofile')
        assert.deepEqual(miss.code, 404)
        for (let p of ['/lkApart', '/lkApart/', '/lkApart/sub2/y.txt', '/sub/lkApartSub', '/sub/lkApartSub/', '/sub/lkApartSub/y.txt']) {
            assert.deepEqual(await get('apart', p), miss, p)
        }
        assert.deepEqual((await get('noTemp', '/sub/lkApartSub/y.txt')).body, 'content-apart') //對照: 未提供暫存夾者, 同一網址取得到內容
    })

    it('暫存夾與靜態夾互不包含且途中沒有連結者: 不取實際位置(耗時不變)', async function() {
        let native = fs.realpathSync.native
        let n = 0
        fs.realpathSync.native = (...a) => {
            n += 1
            return native(...a)
        }
        let ns = []
        try {
            for (let [key, p] of [['apart', '/sub/a%20b.txt'], ['apart', '/'], ['apart', '/lkApart/sub2/y.txt'], ['inside', '/sub/a%20b.txt']]) {
                n = 0
                await get(key, p)
                ns.push(n > 0)
            }
        }
        finally {
            fs.realpathSync.native = native
        }
        assert.deepEqual(ns, [false, false, true, true]) //後二者為對照: 計數器攔得到
    })

    it('途中某一層之狀態讀不到(占用)者: 不視為途中沒有連結, 暫存夾內之檔仍同不存在', async function() {
        let miss = await get('apart', '/nofile')
        let lstat = fs.lstatSync
        let n = 0
        fs.lstatSync = (p, ...a) => {
            if (path.resolve(String(p)) === path.join(web, 'lkApart')) {
                n += 1
                throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
            }
            return lstat(p, ...a)
        }
        let r = null
        try {
            r = await get('apart', '/lkApart/sub2/y.txt')
        }
        finally {
            fs.lstatSync = lstat
        }
        assert.deepEqual([n > 0, r], [true, miss])
    })

    it('該檔之實際位置取不到(占用)者: 改以路徑與檔案識別判定, 暫存夾內之檔仍同不存在, 其餘檔案照常提供', async function() {
        let miss = await get('inside', '/nofile')
        let native = fs.realpathSync.native
        let n = 0
        fs.realpathSync.native = (p, ...a) => {
            if (['abc', 'a b.txt'].includes(path.basename(String(p)))) {
                n += 1
                throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
            }
            return native(p, ...a)
        }
        let rs = []
        try {
            for (let p of ['/Up%20Temp/abc', '/lk/abc', '/sub/a%20b.txt']) {
                rs.push(await get('inside', p))
            }
        }
        finally {
            fs.realpathSync.native = native
        }
        assert.deepEqual([n >= 3, rs[0], rs[1], rs[2].body], [true, miss, miss, 'plain'])
    })

    it('實際位置取不到(占用)而途中有連結者: 無從判定, 不論連結指到暫存夾之下層或他處皆同不存在; 恢復後指到他處者照常提供', async function() {
        let miss = await get('inside', '/nofile')
        let native = fs.realpathSync.native
        for (let busy of [['x.txt', 'y.txt'], [path.basename(up)]]) { //該檔取不到, 或暫存夾取不到
            let n = 0
            fs.realpathSync.native = (p, ...a) => {
                if (busy.includes(path.basename(String(p)))) {
                    n += 1
                    throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
                }
                return native(p, ...a)
            }
            let rs = []
            try {
                for (let p of ['/lksub/x.txt', '/lkApart/sub2/y.txt']) {
                    rs.push(await get('inside', p))
                }
                assert.deepEqual((await get('inside', '/sub/a%20b.txt')).body, 'plain', busy[0]) //途中沒有連結者照常
            }
            finally {
                fs.realpathSync.native = native
            }
            assert.deepEqual([n >= 2, ...rs], [true, miss, miss], busy[0])
        }
        assert.deepEqual((await get('inside', '/lkApart/sub2/y.txt')).body, 'content-apart')
        assert.deepEqual(await get('inside', '/lksub/x.txt'), miss)
    })

    it('判定時拋錯而無從判定者: 視為在暫存夾內, 回應同不存在; 恢復後照常提供', async function() {
        let miss = await get('inside', '/nofile')
        let native = fs.realpathSync.native
        let stat = fs.statSync
        let n = 0
        fs.realpathSync.native = () => {
            n += 1
            throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
        }
        fs.statSync = null //路徑判定所需之 fs 方法不可用者, 判定函數拋錯
        let r = null
        try {
            r = await get('inside', '/sub/a%20b.txt')
        }
        finally {
            fs.statSync = stat
            fs.realpathSync.native = native
        }
        assert.deepEqual([n > 0, r], [true, miss])
        assert.deepEqual((await get('inside', '/sub/a%20b.txt')).body, 'plain')
    })

    it('暫存夾與靜態夾互不包含, 而途中某一層位於另一磁碟區者: 仍取實際位置判定', async function() {
        let native = fs.realpathSync.native
        let lstat = fs.lstatSync
        let n = 0
        fs.realpathSync.native = (...a) => {
            n += 1
            return native(...a)
        }
        fs.lstatSync = (p, ...a) => {
            let st = lstat(p, ...a)
            if (path.basename(String(p)) === 'a b.txt') {
                st.dev += 1 //掛載點之下者, 其磁碟區與上層不同
            }
            return st
        }
        let r = null
        try {
            r = await get('apart', '/sub/a%20b.txt')
        }
        finally {
            fs.realpathSync.native = native
            fs.lstatSync = lstat
        }
        assert.deepEqual([r.code, r.body, n > 0], [200, 'plain', true])
    })

    it('暫存夾為指向既有資料夾之目錄連結: 建構期 0 則事件, 上傳成功, 檔案落於連結之目標', async function() {
        assert.deepEqual(errs.link, [])
        let wo = new WConverhpClient({ url: `http://127.0.0.1:${ports.link}`, retryUpload: 0, funLog: () => {} })
        let ev = []
        wo.on('error', (e) => ev.push(e))
        let r = await wo.upload('a.bin', Buffer.from('via link'))
        assert.deepEqual(r, { size: 8 })
        assert.deepEqual(ev, [])
        assert.deepEqual(errs.link, [])
        assert.deepEqual(fs.readdirSync(path.join(fdRoot, 'real')).filter((n) => n.endsWith('.done')).length, 1)
    })

    for (let [name, bExist] of [['已存在', true], ['尚不存在', false]]) {
        it(`暫存夾之上層為指向既有資料夾之目錄連結(暫存夾${name}): 建構期 0 則事件, 上傳成功, 檔案落於連結之目標`, async function() {
            let sub = `under${bExist ? 1 : 2}`
            if (bExist) {
                fs.mkdirSync(path.join(fdRoot, 'real', sub))
            }
            await ws.link.stop()
            await mk('link', path.join(fdRoot, 'lkup', sub, 'up'), { useInert: false })
            let wo = new WConverhpClient({ url: `http://127.0.0.1:${ports.link}`, retryUpload: 0, funLog: () => {} })
            let ev = []
            wo.on('error', (e) => ev.push(e))
            assert.deepEqual(await wo.upload('a.bin', Buffer.from(`via parent link ${sub}`)), { size: 22 })
            assert.deepEqual([ev, errs.link], [[], []])
            assert.deepEqual(fs.readdirSync(path.join(fdRoot, 'real', sub, 'up')).filter((n) => n.endsWith('.done')).length, 1)
        })
    }

    it('沒有 process.getBuiltinModule 之執行環境(Node 20.16、22.3 以前): 靜態檔照常提供, 暫存夾內之檔仍同不存在', async function() {
        let miss = await get('inside', '/nofile')
        let desc = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule')
        let rs = []
        Object.defineProperty(process, 'getBuiltinModule', { value: undefined, configurable: true, writable: true, enumerable: true })
        try {
            for (let [key, p] of [['inside', '/sub/a%20b.txt'], ['inside', '/Up%20Temp/abc'], ['apart', '/sub/a%20b.txt'], ['apart', '/lkApart/sub2/y.txt']]) {
                rs.push(await get(key, p))
            }
        }
        finally {
            Object.defineProperty(process, 'getBuiltinModule', desc)
        }
        assert.deepEqual([rs[0].body, rs[1], rs[2].body, rs[3]], ['plain', miss, 'plain', miss])
    })

    it('暫存夾為目標不存在之連結: 仍為建立失敗, 建構期恰一則事件, 不於目標處建立資料夾', async function() {
        assert.deepEqual(errs.dangling.length, 1)
        assert.deepEqual(errs.dangling[0].startsWith('create pathUploadTemp['), true, errs.dangling[0])
        assert.deepEqual(fs.existsSync(path.join(fdRoot, 'gone')), false)
    })

    it('暫存夾為既有之檔案: 建構期恰一則事件, 訊息為使用端所給之原字串(相對路徑者不改為絕對路徑)與原因, 該檔不變', async function() {
        let fp = path.join(web, 'sub', 'a b.txt')
        let given = `./${path.relative(process.cwd(), fp)}`
        let s0 = fs.readFileSync(fp, 'utf8')
        await ws.dangling.stop()
        await mk('dangling', given, { useInert: false })
        assert.deepEqual(errs.dangling, [`create pathUploadTemp[${given}] error: invalid fd: must be a folder or not exist`])
        assert.deepEqual(fs.readFileSync(fp, 'utf8'), s0)
    })

})
