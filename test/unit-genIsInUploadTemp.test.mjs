import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import genIsInUploadTemp from '../src/genIsInUploadTemp.mjs'


/**
 * unit: 靜態夾內之某項目是否為上傳暫存夾本身或位於其內(對應 src/genIsInUploadTemp.mjs, 帳本 R41、R43)
 *
 * 契約:
 *   - 以兩者之實際位置比較: 大小寫、連結、「..」、尾端分隔字元等不同寫法指到同一項目者結果相同
 *   - 未給暫存夾(undefined、null)時取與伺服器相同之預設 './uploadTemp'; 有給而無效者沒有暫存夾, 恆為否
 *   - 靜態夾須為有效字串, 否則拋固定訊息
 *   - 相對之項目路徑以靜態夾為準; 相對之暫存夾與靜態夾以產生當下之工作目錄定案
 *   - 尚不存在之項目依其上層判定, 目標不存在之連結依其目標判定
 *   - 無從判定者(實際位置取不到而途中有連結或某層狀態讀不到、項目不是字串)視為在內, 不拋錯
 *
 * 靜態檔路由之接線由 test/api-staticUploadTemp.test.mjs 鎖
 */
describe('unit-genIsInUploadTemp', function() {
    this.timeout(30000)

    let bWin = process.platform === 'win32'
    let fdRoot = path.resolve('./test/_tmp/unit-genIsInUploadTemp')
    let web = path.join(fdRoot, 'web')
    let up = path.join(web, 'UpTemp')
    let apart = path.join(fdRoot, 'apart')
    let links = {
        toUp: path.join(web, 'lkUp'), //指向暫存夾
        toUpSub: path.join(web, 'lkUpSub'), //指向暫存夾之下層
        toSub: path.join(web, 'lkSub'), //指向靜態夾內之一般夾
        toApart: path.join(web, 'lkApart'), //指向另一暫存夾(與靜態夾互不包含)
        gone: path.join(web, 'lkGone'), //目標不存在, 其位置在暫存夾之外
        goneIn: path.join(web, 'lkGoneIn'), //目標不存在, 其位置在暫存夾之內
        loop1: path.join(web, 'lkLoop1'), //互相指向之連結
        loop2: path.join(web, 'lkLoop2'),
        webAlias: path.join(fdRoot, 'webAlias'), //靜態夾之另一寫法
        upAlias: path.join(fdRoot, 'upAlias'), //暫存夾之另一寫法
        parent: path.join(fdRoot, 'lkParent'), //暫存夾之上層為連結
    }

    //clean, 先拆連結才遞迴刪除
    let clean = () => {
        for (let lk of Object.values(links)) {
            try {
                fs.rmdirSync(lk)
            }
            catch (err) {}
            try {
                fs.unlinkSync(lk) //非 Windows 之連結
            }
            catch (err) {}
        }
        fs.rmSync(fdRoot, { recursive: true, force: true })
    }

    before(function() {
        clean()
        fs.mkdirSync(path.join(up, 'sub'), { recursive: true })
        fs.mkdirSync(path.join(web, 'UpTemp2'))
        fs.mkdirSync(path.join(web, 'sub'))
        fs.mkdirSync(apart)
        fs.mkdirSync(path.join(fdRoot, 'gone'))
        fs.mkdirSync(path.join(up, 'gone'))
        fs.writeFileSync(path.join(web, 'a.txt'), 'a')
        fs.writeFileSync(path.join(web, 'sub', 'b.txt'), 'b')
        fs.writeFileSync(path.join(web, 'UpTemp2', 'c.txt'), 'c')
        fs.writeFileSync(path.join(up, 'x'), 'x')
        fs.writeFileSync(path.join(up, 'sub', 'y'), 'y')
        fs.writeFileSync(path.join(apart, 'z'), 'z')
        for (let [target, lk] of [[up, links.toUp], [path.join(up, 'sub'), links.toUpSub], [path.join(web, 'sub'), links.toSub], [apart, links.toApart], [path.join(fdRoot, 'gone'), links.gone], [path.join(up, 'gone'), links.goneIn], [links.loop2, links.loop1], [links.loop1, links.loop2], [web, links.webAlias], [up, links.upAlias], [web, links.parent]]) {
            fs.symlinkSync(target, lk, 'junction')
        }
        fs.rmdirSync(path.join(fdRoot, 'gone'))
        fs.rmdirSync(path.join(up, 'gone'))
    })

    after(function() {
        clean()
    })

    //items, 靜態夾內之項目 -> 是否在暫存夾內; 項目以相對於靜態夾之寫法給入, 絕對寫法由迴圈另驗
    let items = [
        ['暫存夾本身', 'UpTemp', true],
        ['暫存夾本身, 尾端有分隔字元', 'UpTemp/', true],
        ['其內之檔案', 'UpTemp/x', true],
        ['其下層之檔案', 'UpTemp/sub/y', true],
        ['其內不存在之檔案', 'UpTemp/nofile', true],
        ['其內不存在之下層', 'UpTemp/no/file', true],
        ['以 .. 繞行而指到其內', 'sub/../UpTemp/x', true],
        ['以 .. 離開暫存夾', 'UpTemp/../a.txt', false],
        ['以 .. 離開後再進入', 'UpTemp/../UpTemp/x', true],
        ['經指向暫存夾之連結', 'lkUp/x', true],
        ['指向暫存夾之連結本身', 'lkUp', true],
        ['經指向其下層之連結', 'lkUpSub/y', true],
        ['經指向其下層之連結, 檔案不存在', 'lkUpSub/nofile', true],
        ['經指向一般夾之連結', 'lkSub/b.txt', false],
        ['目標不存在之連結, 目標在暫存夾之外', 'lkGone', false],
        ['目標不存在之連結之下, 目標在暫存夾之外', 'lkGone/x', false],
        ['目標不存在之連結, 目標在暫存夾之內', 'lkGoneIn', true],
        ['目標不存在之連結之下, 目標在暫存夾之內', 'lkGoneIn/x', true],
        ['循環之連結: 無從判定', 'lkLoop1', true],
        ['循環之連結之下: 無從判定', 'lkLoop1/x', true],
        ['靜態夾本身', '', false],
        ['一般檔案', 'a.txt', false],
        ['下層之一般檔案', 'sub/b.txt', false],
        ['不存在之一般檔案', 'nofile', false],
        ['名稱相近之另一夾', 'UpTemp2/c.txt', false],
        ...(bWin
            ? [
                ['大小寫不同', 'uptemp/X', true],
                ['反斜線', 'UpTemp\\sub\\y', true],
            ]
            : []),
    ]

    //同一組兩夾之不同寫法皆須得相同結果
    let pairs = [
        ['絕對路徑', () => [up, web]],
        ['尾端有分隔字元', () => [`${up}${path.sep}`, `${web}${path.sep}`]],
        ['含 ..', () => [path.join(web, 'sub') + `${path.sep}..${path.sep}UpTemp`, path.join(fdRoot, 'apart') + `${path.sep}..${path.sep}web`]],
        ['相對路徑', () => [path.relative(process.cwd(), up), path.relative(process.cwd(), web)]],
        ['靜態夾以連結給入', () => [up, links.webAlias]],
        ['暫存夾以連結給入', () => [links.upAlias, web]],
        ['暫存夾之上層為連結', () => [path.join(links.parent, 'UpTemp'), web]],
        ...(bWin ? [['大小寫不同', () => [up.toUpperCase(), web.toUpperCase()]]] : []),
    ]

    for (let [namePair, mk] of pairs) {
        it(`暫存夾在靜態夾之內(${namePair}): 各項目之判定`, function() {
            let [pathUploadTemp, pathStaticFiles] = mk()
            let isInUploadTemp = genIsInUploadTemp(pathUploadTemp, pathStaticFiles)
            for (let [name, rel, want] of items) {
                let abs = `${path.resolve(pathStaticFiles)}${path.sep}${rel}`
                assert.deepEqual([isInUploadTemp(rel), isInUploadTemp(abs)], [want, want], `${name}: ${rel}`)
            }
        })
    }

    it('暫存夾與靜態夾互不包含: 一般項目為否; 只有經靜態夾內之連結指到暫存夾者為是', function() {
        let isInUploadTemp = genIsInUploadTemp(apart, web)
        for (let [rel, want] of [['a.txt', false], ['', false], ['nofile', false], ['UpTemp/x', false], ['lkSub/b.txt', false], ['lkApart', true], ['lkApart/z', true], ['lkApart/nofile', true], ['lkGone', false], ['lkLoop1', true]]) {
            assert.deepEqual(isInUploadTemp(rel), want, rel)
        }
    })

    it('暫存夾等於靜態夾, 或包含靜態夾: 全部項目為是', function() {
        for (let [up1, web1] of [[web, web], [fdRoot, web]]) {
            let isInUploadTemp = genIsInUploadTemp(up1, web1)
            for (let rel of ['', 'a.txt', 'sub/b.txt', 'nofile']) {
                assert.deepEqual(isInUploadTemp(rel), true, rel)
            }
        }
    })

    it('產生時暫存夾尚不存在者: 照常判定, 其後建立者亦然', function() {
        let fd = path.join(web, 'later')
        let isInUploadTemp = genIsInUploadTemp(fd, web)
        assert.deepEqual([isInUploadTemp('later/x'), isInUploadTemp('a.txt')], [true, false])
        fs.mkdirSync(fd)
        try {
            assert.deepEqual([isInUploadTemp('later/x'), isInUploadTemp('later'), isInUploadTemp('a.txt')], [true, true, false])
        }
        finally {
            fs.rmdirSync(fd)
        }
    })

    it('未給暫存夾(undefined、null): 取與伺服器相同之預設 ./uploadTemp; 該夾不存在者亦照常判定', function() {
        for (let v of [undefined, null]) {
            let isInUploadTemp = genIsInUploadTemp(v, '.')
            assert.deepEqual(['uploadTemp', 'uploadTemp/abc_0', './uploadTemp/x', 'uploadTemp2/x', 'package.json', path.resolve('uploadTemp', 'x')].map((fp) => isInUploadTemp(fp)), [true, true, true, false, false, true])
        }
    })

    it('暫存夾有給而無效: 伺服器不建立亦不寫入任何資料夾, 沒有暫存夾可言, 恆為否', function() {
        for (let v of ['', '  ', '\u3000', 'a\0b', 0, 123, true, false, {}, [], [up], () => up, Symbol('x')]) {
            let isInUploadTemp = genIsInUploadTemp(v, web)
            assert.deepEqual([isInUploadTemp('UpTemp/x'), isInUploadTemp('a.txt'), isInUploadTemp('lkGone')], [false, false, false])
        }
    })

    it('靜態夾未給或無效: 產生當下拋固定訊息, 不含所給之值', function() {
        for (let v of [undefined, null, '', 0, 123, true, {}, [web], () => web, Symbol('x')]) {
            assert.throws(() => genIsInUploadTemp(up, v), { message: 'invalid pathStaticFiles: must be a non-empty string' })
        }
    })

    it('項目不是字串、含 NUL 字元者: 無從判定, 視為在內而不拋錯', function() {
        let revoked = Proxy.revocable({}, {})
        revoked.revoke()
        for (let up1 of [up, apart]) {
            let isInUploadTemp = genIsInUploadTemp(up1, web)
            for (let v of [undefined, null, 0, 123, {}, [], Symbol('x'), revoked.proxy, 'a\0b']) {
                assert.deepEqual(isInUploadTemp(v), true)
            }
        }
    })

    it('路徑途中某層之狀態讀不到而實際位置亦取不到者: 視為在內', function() {
        let _lstatSync = fs.lstatSync
        let native = fs.realpathSync.native
        let boom = () => {
            throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
        }
        let isInUploadTemp = genIsInUploadTemp(up, web)
        fs.realpathSync.native = (p, ...args) => (path.basename(String(p)) === 'b.txt' ? boom() : native(p, ...args))
        try {
            assert.deepEqual(isInUploadTemp('sub/b.txt'), false) //對照: 各層狀態皆讀得到者以路徑判定
            fs.lstatSync = function(p, ...args) {
                return String(p) === path.join(web, 'sub') ? boom() : _lstatSync.call(this, p, ...args)
            }
            assert.deepEqual(isInUploadTemp('sub/b.txt'), true)
        }
        finally {
            fs.lstatSync = _lstatSync
            fs.realpathSync.native = native
        }
        assert.deepEqual(isInUploadTemp('sub/b.txt'), false)
    })

    //非 Windows 之根只有一種寫法, 往上必遇到靜態夾或短於它, 沒有此情形
    if (bWin) {
        it('靜態夾為磁碟根而項目之磁碟代號大小寫不同, 且實際位置取不到者: 往上走到磁碟根即停, 視為在內', function() {
            let { root } = path.parse(web)
            let fp = `${root.toUpperCase()}${web.slice(root.length)}${path.sep}a.txt`
            let depth = fp.split(path.sep).length
            let isInUploadTemp = genIsInUploadTemp(apart, root.toLowerCase())
            let isInUploadTempSame = genIsInUploadTemp(apart, root.toUpperCase())
            let _lstatSync = fs.lstatSync
            let n = 0
            fs.lstatSync = function(...args) {
                n++
                if (n > 1000) {
                    throw new Error('endless') //不停下者由此結束, 否則整個測試行程卡住
                }
                return _lstatSync.apply(this, args)
            }
            try {
                withRealPath(['a.txt'], () => {
                    assert.deepEqual(isInUploadTempSame(fp), false) //對照: 寫法相同者以路徑判定
                    n = 0
                    assert.deepEqual([isInUploadTemp(fp), n <= depth], [true, true], `n=${n}`)
                })
            }
            finally {
                fs.lstatSync = _lstatSync
            }
        })
    }

    //withRealPath, 於 fun 執行期間計數取實際位置之次數; names 內之檔名者取不到(占用)
    let withRealPath = (names, fun) => {
        let native = fs.realpathSync.native
        let n = 0
        fs.realpathSync.native = (p, ...args) => {
            n++
            if (names.includes(path.basename(String(p)))) {
                throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
            }
            return native(p, ...args)
        }
        try {
            return fun(() => n)
        }
        finally {
            fs.realpathSync.native = native
        }
    }

    //withoutBuiltin, 於 fun 執行期間沒有 process.getBuiltinModule
    let withoutBuiltin = (fun) => {
        let desc = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule')
        Object.defineProperty(process, 'getBuiltinModule', { value: undefined, configurable: true, writable: true, enumerable: true })
        try {
            assert.deepEqual(typeof process.getBuiltinModule, 'undefined')
            return fun()
        }
        finally {
            Object.defineProperty(process, 'getBuiltinModule', desc)
        }
    }

    //checkNoReal, 實際位置取不到而途中沒有連結者: 以路徑與檔案識別判定; 暫存夾以連結給入者字串不同, 只有檔案識別判得出
    let checkNoReal = () => {
        for (let up1 of [up, links.upAlias]) {
            let isInUploadTemp = genIsInUploadTemp(up1, web)
            withRealPath(['x', 'b.txt', 'UpTemp'], () => {
                assert.deepEqual([isInUploadTemp('UpTemp/x'), isInUploadTemp('UpTemp'), isInUploadTemp('sub/b.txt')], [true, true, false], up1)
            })
        }
    }

    //checkCount, 兩夾互不包含而途中沒有連結者: 不取實際位置(每次請求皆取者明顯變慢); 途中有連結者照取
    let checkCount = () => {
        let isInUploadTemp = genIsInUploadTemp(apart, web)
        withRealPath([], (getCount) => {
            assert.deepEqual([isInUploadTemp('a.txt'), isInUploadTemp('sub/b.txt'), getCount()], [false, false, 0])
            assert.deepEqual([isInUploadTemp('lkApart/z'), getCount() > 0], [true, true]) //對照: 計數有效
        })
    }

    it('實際位置取不到而途中沒有連結者: 以路徑與檔案識別判定, 暫存夾以連結給入者亦判得出', function() {
        checkNoReal()
    })

    it('兩夾互不包含而途中沒有連結者: 判定不取實際位置', function() {
        checkCount()
    })

    it('沒有 process.getBuiltinModule 之執行環境(Node 20.16、22.3 以前): 判定與取實際位置之次數皆相同', function() {
        withoutBuiltin(() => {
            for (let up1 of [up, apart]) {
                let isInUploadTemp = genIsInUploadTemp(up1, web)
                assert.deepEqual([isInUploadTemp('a.txt'), isInUploadTemp('sub/b.txt'), isInUploadTemp('nofile'), isInUploadTemp('UpTemp/x')], [false, false, false, up1 === up])
            }
            checkNoReal()
            checkCount()
        })
    })

})
