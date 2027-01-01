import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import axios from 'axios'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'


let { portOf, reserved } = wPorts


/**
 * api: 前端之連線目標、token 之等候時限、進入網址之值(帳本 R26、R12、R5)
 *
 * 契約:
 *   - opt.url: 未給(undefined、null)用預設; 有給而無效者於建構時同步拋出固定訊息(不含所給之值), 不改連預設位址; 含帳號或密碼者同此, 訊息另計
 *   - opt.apiName: 使組成之網址指向另一個主機者, 於建構時同步拋出固定訊息
 *   - opt.tokenTimeoutMs: 預設 10000, 1～2147483647 之整數(含數字字串), 無效者取預設; 逾時視為該次嘗試失敗(重試、每次恰一則事件), 計時器於落定或中止之當下清除
 *   - token 為字串者只能含可放入 HTTP 標頭之字元(定位、0x20～0x7E、0x80～0xFF), 否則視為該次嘗試失敗, 不送出請求; 可用者伺服器端收到相同之值
 *   - fileId 為字串者須不含孤立代理對, 其餘不能放入網址者亦於送出前拒絕: 固定訊息、恰一則事件, 不原樣拋出引擎之例外
 *
 * 瀏覽器之下載管理器路徑於 Node 內模擬(window、document 之替身), 請求一律由 axios 之替身傳輸層收下而不連線; 真瀏覽器之行為見 e2e-download。
 */
describe('api-clientInput', function() {
    this.timeout(30000)

    let base = `http://127.0.0.1:${portOf('api-clientInput')}`
    let fdRoot = path.resolve('./test/_tmp/api-clientInput')
    let msgUrl = 'invalid opt.url: must be an http: or https: URL string without a query or fragment'
    let msgUser = 'invalid opt.url: must not contain a username or password'
    let msgApi = 'invalid opt.apiName: must not change the host of opt.url'
    let msgId = 'invalid fileId: must be a well-formed string'
    let msgToken = 'invalid token from opt.getToken: must contain only characters allowed in an HTTP header'
    let msgEnc = 'invalid fileId or token: can not be encoded in a URL'

    //stub, 換上替身傳輸層: 一律以 reply 為成功之回應; reqs, 其收下之請求
    let adapter = axios.defaults.adapter
    let reqs = []
    let stub = (reply) => {
        axios.defaults.adapter = async(config) => {
            reqs.push(config)
            let u8a = w.obj2u8arr({ success: reply })
            return { data: globalThis.window ? new Blob([u8a]) : Buffer.from(u8a), status: 200, statusText: 'OK', headers: {}, config, request: {} }
        }
    }

    //asBrowser, 於 fun 期間備妥瀏覽器環境之替身; clicks, 交給下載管理器之網址
    let clicks = []
    let asBrowser = async(fun, document = {}) => {
        document.createElement = () => {
            let a = { click: () => clicks.push(a.href) }
            return a
        }
        globalThis.window = { document }
        globalThis.document = document
        try {
            return await fun()
        }
        finally {
            delete globalThis.window
            delete globalThis.document
        }
    }

    let mkClient = (opt = {}) => {
        let evs = []
        let wo = new WConverhpClient({ url: base, retryMain: 0, retryUpload: 0, retryDownload: 0, funLog: () => {}, ...opt })
        wo.on('error', (e) => evs.push(e))
        return { wo, evs }
    }
    let settle = (pm) => pm.then((v) => ({ ok: v }), (e) => ({ err: e }))

    //timers, 期間內所建之計時器與是否已清除
    let _setTimeout = globalThis.setTimeout
    let _clearTimeout = globalThis.clearTimeout
    let recTimers = () => {
        let ts = []
        globalThis.setTimeout = (f, ms, ...args) => {
            let t = { ms, cleared: false }
            t.id = _setTimeout(f, ms, ...args)
            ts.push(t)
            return t.id
        }
        globalThis.clearTimeout = (id) => {
            for (let t of ts) {
                if (t.id === id) {
                    t.cleared = true
                }
            }
            _clearTimeout(id)
        }
        return ts
    }

    beforeEach(function() {
        reqs = []
        clicks = []
    })

    afterEach(function() {
        axios.defaults.adapter = adapter
        globalThis.setTimeout = _setTimeout
        globalThis.clearTimeout = _clearTimeout
    })

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    describe('opt.url', function() {

        let revoked = () => {
            let r = Proxy.revocable({}, {})
            r.revoke()
            return r.proxy
        }
        let bad = {
            '空字串': '',
            '只含空白': '  ',
            '數字': reserved.packageDefault,
            '布林': true,
            '物件': {},
            '陣列': ['http://127.0.0.1:1'],
            'URL 物件': new URL('http://127.0.0.1:1'),
            '函數': () => 'http://127.0.0.1:1',
            'Symbol': Symbol('x'),
            '字串包裝物件': new String('http://127.0.0.1:1'), // eslint-disable-line no-new-wrappers
            '已撤銷之 Proxy': revoked(),
            '拋錯之型別標籤': {
                get [Symbol.toStringTag]() {
                    throw new Error('tag boom')
                }
            },
            '不是網址之文字': 'abc-secret',
            '未帶協定': '127.0.0.1:1',
            '相對網址(非瀏覽器)': '/base',
            'ws': 'ws://127.0.0.1:1',
            'ftp': 'ftp://127.0.0.1:1',
            'file': 'file:///a',
            'javascript': 'javascript:alert(1)',
            '只有協定': 'http://',
            '協定後沒有斜線': 'http:127.0.0.1:1',
            '協定後一個斜線': 'http:/127.0.0.1:1',
            '協定後三個斜線': 'http:///127.0.0.1:1',
            '協定後為反斜線': 'http:\\\\127.0.0.1:1',
            '協定後為斜線與反斜線': 'http:/\\127.0.0.1:1',
            '協定後沒有斜線(https)': 'https:example.com',
            '中間含 U+0085': 'http://127.0.0.1:1/a\u0085b',
            '含查詢': 'http://user:secret@127.0.0.1:1/?x=1',
            '含片段': 'http://127.0.0.1:1/#x',
            '中間含空白': 'http://127.0.0.1:1/a b',
            '中間含換行': 'http://127.0.0.1:1/a\nb',
            '中間含 NUL': 'http://127.0.0.1:1/a\0b',
        }
        for (let [name, url] of Object.entries(bad)) {
            it(`無效 / ${name}: 建構時同步拋出固定訊息(不含所給之值), 0 個請求`, function() {
                stub(1)
                assert.throws(() => new WConverhpClient({ url }), (err) => {
                    assert.deepEqual([err instanceof Error, err.message], [true, msgUrl])
                    return true
                })
                assert.deepEqual(reqs.length, 0)
            })
        }

        it('讀取 opt.url 即拋錯者: 同為無效, 固定訊息', function() {
            assert.throws(() => new WConverhpClient({
                get url() {
                    throw new Error('secret')
                }
            }), { message: msgUrl })
        })

        it('未給(undefined、null、整份 opt 未給): 用預設位址', async function() {
            stub({ output: 'r' })
            for (let opt of [undefined, null, {}, { url: undefined }, { url: null }]) {
                reqs = []
                let wo = new WConverhpClient(opt)
                assert.deepEqual(await wo.execute('f', 1), await wo.execute('f', 1))
                let us = reqs.map((r) => new URL(r.url)).map((u) => [u.protocol, u.hostname, u.port, u.pathname])
                let def = ['http:', 'localhost', String(reserved.packageDefault), '/api/main'] //請求由替身傳輸層收下, 不連線
                assert.deepEqual(us, [def, def])
            }
        })

        it('有效: 完整之 http 或 https 網址, 頭尾空白不計, 路徑、中文主機名與 IPv6 照常; 請求送往該處', async function() {
            stub({ output: 'r' })
            for (let [url, want] of [
                ['http://127.0.0.1:1', 'http://127.0.0.1:1/api/main'],
                ['HTTPS://Example.com', 'HTTPS://Example.com/api/main'],
                ['  http://127.0.0.1:1\n', 'http://127.0.0.1:1/api/main'],
                ['https://example.com/base', 'https://example.com/base/api/main'],
                ['http://@127.0.0.1:1', 'http://@127.0.0.1:1/api/main'], //帳號與密碼皆為空者等同未帶
                ['http://:@127.0.0.1:1', 'http://:@127.0.0.1:1/api/main'],
                ['http://127.0.0.1:1/@a:b', 'http://127.0.0.1:1/@a:b/api/main'], //路徑內之 @ 與 : 不是帳密
                ['http://例子.測試', 'http://例子.測試/api/main'],
                ['http://[::1]:1', 'http://[::1]:1/api/main'],
            ]) {
                reqs = []
                await mkClient({ url }).wo.execute('f', 1)
                assert.deepEqual(reqs.map((r) => r.url), [want])
            }
        })

        for (let [name, url] of Object.entries({
            '帳號': 'http://secret@127.0.0.1:1',
            '密碼': 'http://:secret@127.0.0.1:1',
            '帳號與密碼': ' https://secret:secret@example.com/base ',
        })) {
            it(`含帳密 / ${name}: 建構時同步拋出固定訊息(不含所給之值), 0 個請求`, function() {
                stub(1)
                assert.throws(() => new WConverhpClient({ url }), (err) => {
                    assert.deepEqual([err instanceof Error, err.message], [true, msgUser])
                    return true
                })
                assert.deepEqual(reqs.length, 0)
            })
        }

        it('瀏覽器: 相對網址含帳密者同樣拒絕; 頁面網址自帶帳密而 opt.url 未帶者照常', async function() {
            stub({ output: 'r' })
            let page = 'https://example.com/app/index.html'
            for (let [baseURI, url, want] of [
                [page, '//secret@example.org', null],
                [page, '//:secret@example.org/base', null],
                [page, '//@example.org', '//@example.org/api/main'],
                [page, '/a@b', '/a@b/api/main'],
                ['https://u:p@example.com/app/index.html', '/base', '/base/api/main'],
                ['https://u:p@example.com/app/index.html', 'https://example.com', 'https://example.com/api/main'],
            ]) {
                reqs = []
                await asBrowser(async() => {
                    if (want === null) {
                        assert.throws(() => mkClient({ url }), { message: msgUser }, url)
                        return
                    }
                    await mkClient({ url }).wo.execute('f', 1)
                    assert.deepEqual(reqs.map((r) => r.url), [want])
                }, { baseURI })
            }
        })

        it('瀏覽器: 相對網址以頁面網址為基底; 頁面不是 http 或 https 者為無效', async function() {
            stub({ output: 'r' })
            for (let [doc, url, want] of [
                [{ baseURI: 'https://example.com/app/index.html' }, '/base', '/base/api/main'],
                [{ baseURI: 'https://example.com/app/index.html' }, '//example.org', '//example.org/api/main'],
                [{ baseURI: 'https://example.com/app/index.html' }, '.', './api/main'],
                [{ baseURI: 'file:///C:/a/index.html' }, '/base', null],
                [{ baseURI: 'file:///C:/a/index.html' }, 'http://127.0.0.1:1', 'http://127.0.0.1:1/api/main'],
                [{ baseURI: 'https://example.com/' }, 'ftp://example.com', null],

                //協定之後或開頭不是恰兩個斜線者: 依有無基底、基底之協定而解為不同之主機, 使用端寫的主機可變成頁面所在主機之路徑
                [{ baseURI: 'http://page.test/x/y' }, 'http:a.com', null],
                [{ baseURI: 'https://page.test/x/y' }, 'http:a.com', null],
                [{ baseURI: 'http://page.test/x/y' }, 'http:/a.com', null],
                [{ baseURI: 'http://page.test/x/y' }, 'http:///a.com', null],
                [{ baseURI: 'http://page.test/x/y' }, 'http:', null],
                [{ baseURI: 'http://page.test/x/y' }, '///a.com', null],
                [{ baseURI: 'http://page.test/x/y' }, '/\\a.com', null],
                [{ baseURI: 'http://page.test/x/y' }, '\\\\a.com', null],
                [{ baseURI: 'http://page.test/x/y' }, 'http://a.com', 'http://a.com/api/main'],
                [{ baseURI: 'http://page.test/x/y' }, 'a.com', 'a.com/api/main'], //沒有協定與斜線者即相對路徑
            ]) {
                reqs = []
                await asBrowser(async() => {
                    if (want === null) {
                        assert.throws(() => mkClient({ url }), { message: msgUrl }, JSON.stringify([doc, url]))
                        return
                    }
                    await mkClient({ url }).wo.execute('f', 1)
                    assert.deepEqual(reqs.map((r) => r.url), [want])
                }, doc)
            }
        })

        it('Web Worker(有 location 而無 document): 相對網址以 location.href 為基底', async function() {
            stub({ output: 'r' })
            for (let [href, want] of [
                ['https://example.com/w/worker.js', ['/base/api/main']],
                ['file:///C:/w/worker.js', null],
            ]) {
                reqs = []
                globalThis.location = { href }
                try {
                    if (want === null) {
                        assert.throws(() => mkClient({ url: '/base' }), { message: msgUrl })
                        continue
                    }
                    await mkClient({ url: '/base' }).wo.execute('f', 1)
                    assert.deepEqual(reqs.map((r) => r.url), want)
                }
                finally {
                    delete globalThis.location
                }
            }
        })

    })

    describe('opt.apiName', function() {

        it('瀏覽器之相對網址: 使組成之網址指向另一個主機、帶入帳密或無法剖析者, 建構時同步拋出固定訊息, 0 個請求; 其餘照常', async function() {
            stub({ output: 'r' })
            for (let [url, apiName, want] of [
                ['/', '/example.org', null],
                ['/', '\\example.org', null],
                ['/', '\t/example.org', null], //剖析時定位與換行會移除
                ['/', '/u@example.com', null], //主機相同而帶入帳號
                ['/', '/:p@example.com', null],
                ['/', '//', null],
                ['/', '/[', null],
                ['/', '/example.com', '//example.com/main'], //同一主機
                ['/', 'api', '/api/main'],
                ['/', 'a//b@c', '/a//b@c/main'],
                ['/base', '/example.org', '/base//example.org/main'],
                ['https://example.org/', '/example.net', 'https://example.org//example.net/main'],
            ]) {
                reqs = []
                await asBrowser(async() => {
                    if (want === null) {
                        assert.throws(() => mkClient({ url, apiName }), { message: msgApi }, JSON.stringify([url, apiName]))
                        assert.deepEqual(reqs.length, 0)
                        return
                    }
                    await mkClient({ url, apiName }).wo.execute('f', 1)
                    assert.deepEqual(reqs.map((r) => r.url), [want])
                }, { baseURI: 'https://example.com/app/index.html' })
            }
        })

        it('完整網址: 任何 apiName 皆不改變主機', async function() {
            stub({ output: 'r' })
            for (let url of [undefined, 'http://127.0.0.1:1', 'http://127.0.0.1:1/']) {
                for (let apiName of ['/example.org', '//u:p@example.org', '\\example.org', '@example.org', ':2@example.org', 'http://example.org']) {
                    reqs = []
                    await mkClient({ url, apiName }).wo.execute('f', 1)
                    let u = new URL(reqs[0].url)
                    assert.deepEqual([reqs.length, u.hostname, u.port, u.username, u.password], url ? [1, '127.0.0.1', '1', '', ''] : [1, 'localhost', String(reserved.packageDefault), '', ''], apiName)
                }
            }
        })

        it('頁面網址無法作為基底而 opt.url 未給者: 照常建構', async function() {
            stub({ output: 'r' })
            await asBrowser(async() => {
                await mkClient({ url: undefined }).wo.execute('f', 1)
            }, { baseURI: 'not a url' })
            assert.deepEqual(reqs.length, 1)
        })

    })

    describe('opt.tokenTimeoutMs', function() {

        it('範圍與預設: 1～2147483647 之整數與數字字串採用, 其餘取 10000; 落定後計時器已清除', async function() {
            stub({ output: 'r' })
            let cases = [
                [undefined, 10000], [null, 10000], ['', 10000], ['abc', 10000], [0, 10000], ['0', 10000], [-1, 10000], [1.5, 10000], [NaN, 10000], [Infinity, 10000], [2147483648, 10000], [{}, 10000], [[5], 10000], [true, 10000], [false, 10000],
                [1, 1], ['1', 1], [250, 250], ['250', 250], [2147483647, 2147483647], ['2147483647', 2147483647],
            ]
            for (let [v, want] of cases) {
                let { wo, evs } = mkClient({ tokenTimeoutMs: v, getToken: () => 't' })
                let ts = recTimers()
                let r = await settle(wo.execute('f', 1))
                globalThis.setTimeout = _setTimeout
                globalThis.clearTimeout = _clearTimeout
                assert.deepEqual([r, evs], [{ ok: 'r' }, []])
                assert.deepEqual(ts.map((t) => [t.ms, t.cleared]), [[want, true]], String(v))
            }
        })

        it('getToken 不落定: 每次嘗試逾時各恰一則事件, 依 retryMain 重試後以固定訊息拒絕, 不送出請求', async function() {
            stub({ output: 'r' })
            let n = 0
            let { wo, evs } = mkClient({
                tokenTimeoutMs: 30,
                retryMain: 1,
                getToken: () => {
                    n += 1
                    return new Promise(() => {})
                }
            })
            assert.deepEqual(await settle(wo.execute('f', 1)), { err: 'getToken timeout' })
            assert.deepEqual([n, evs, reqs.length], [2, ['getToken timeout', 'getToken timeout'], 0])
        })

        it('首次逾時而重試取得者照常成功, 送出者為重試所得之 token; 逾時後才落定(含拒絕)者不採用且不成為未處理之拒絕', async function() {
            for (let late of ['resolve', 'reject']) {
                stub({ output: 'r' })
                reqs = []
                let un = []
                let onUn = (e) => un.push(e)
                process.on('unhandledRejection', onUn)
                try {
                    let n = 0
                    let first = null
                    let { wo, evs } = mkClient({
                        tokenTimeoutMs: 30,
                        retryMain: 1,
                        getToken: () => {
                            n += 1
                            if (n === 1) {
                                return new Promise((resolve, reject) => {
                                    first = { resolve, reject }
                                })
                            }
                            first[late]('late')
                            return 'fresh'
                        }
                    })
                    assert.deepEqual(await settle(wo.execute('f', 1)), { ok: 'r' })
                    assert.deepEqual([evs, reqs.map((r) => r.headers.Authorization)], [['getToken timeout'], ['Bearer fresh']])
                    await w.delay(20) //否定觀察窗(未處理之拒絕於微工作之後通報), 非同步點
                    assert.deepEqual(un, [])
                }
                finally {
                    process.removeListener('unhandledRejection', onUn)
                }
            }
        })

        it('等候 getToken 時中止: 以 reason 拒絕、0 則事件, 計時器於中止之當下清除', async function() {
            stub({ output: 'r' })
            let onIn = null
            let pmIn = new Promise((resolve) => {
                onIn = resolve
            })
            let { wo, evs } = mkClient({
                tokenTimeoutMs: 20000,
                getToken: () => {
                    onIn()
                    return new Promise(() => {})
                }
            })
            let ac = new AbortController()
            let ts = recTimers()
            let pm = settle(wo.execute('f', 1, null, { signal: ac.signal }))
            await pmIn
            await new Promise((resolve) => setImmediate(resolve))
            assert.deepEqual(ts.map((t) => [t.ms, t.cleared]), [[20000, false]])
            ac.abort('bye')
            assert.deepEqual(ts.map((t) => t.cleared), [true])
            assert.deepEqual([await pm, evs, reqs.length], [{ err: 'bye' }, [], 0])
        })

        it('瀏覽器之下載管理器路徑: 導覽前之 getToken 逾時者以固定訊息拒絕, 恰一則事件, 不交給下載管理器', async function() {
            stub({ filename: 'a.txt' })
            let n = 0
            await asBrowser(async() => {
                let { wo, evs } = mkClient({
                    tokenTimeoutMs: 30,
                    getToken: () => {
                        n += 1
                        return n === 1 ? 't' : new Promise(() => {})
                    }
                })
                assert.deepEqual(await settle(wo.download('id')), { err: 'getToken error: getToken timeout' })
                assert.deepEqual([evs, clicks, reqs.length], [['getToken error: getToken timeout'], [], 1])
            })
        })

    })

    describe('fileId 與 token', function() {

        //lone, 含孤立代理對之字串
        let lone = { '高位在末': 'a\ud800', '低位在首': '\udc00a', '次序相反': '\udc00\ud800' }

        //bads, 不能放入 HTTP 標頭之 token
        let bads = { ...lone, 'NUL': 'a\0b', '換行': 'a\nb', '結尾換行': 'ab\n', '歸位': 'a\rb', '0x08': 'a\x08b', '0x0B': 'a\x0bb', '0x1F': 'a\x1fb', 'DEL': 'a\x7fb', '0x100': 'a\u0100b', '中文': '中', '表情符號': '😀' }

        for (let [name, s] of Object.entries(lone)) {
            it(`fileId / ${name}: 各環境皆於送出前以固定訊息拒絕, 恰一則事件`, async function() {
                stub({ filename: 'a.txt' })
                let c = mkClient()
                assert.deepEqual(await settle(c.wo.download(s, null, { fdDownload: fdRoot })), { err: msgId })
                assert.deepEqual(c.evs, [msgId])
                await asBrowser(async() => {
                    for (let opt of [{}, { downloadByManager: false }]) {
                        let c = mkClient()
                        assert.deepEqual(await settle(c.wo.download(s, null, opt)), { err: msgId })
                        assert.deepEqual(c.evs, [msgId])
                    }
                })
                assert.deepEqual([reqs.length, clicks], [0, []])
            })
        }

        it('fileId / 含 NUL 而無孤立代理對: 為良構字串, 各環境皆照常送出(由應用端判定該檔是否存在)', async function() {
            stub({ filename: 'a.txt' })
            let c = mkClient()
            await settle(c.wo.download('a\0b', null, { fdDownload: fdRoot }))
            assert.deepEqual([reqs.length, c.evs.includes(msgId)], [1, false])
            await asBrowser(async() => {
                let c = mkClient()
                await settle(c.wo.download('a\0b', null, { downloadByManager: false }))
                assert.deepEqual([reqs.length, c.evs.includes(msgId)], [2, false])
                c = mkClient()
                assert.deepEqual([await settle(c.wo.download('a\0b')), c.evs], [{ ok: 'a.txt' }, []])
                assert.deepEqual(clicks.length, 1)
                assert.ok(clicks[0].includes('a%00b'), clicks[0])
            })
        })

        for (let [name, s] of Object.entries(bads)) {
            it(`token / ${name}: 視為該次嘗試失敗, 依重試次數重試, 每次恰一則事件, 不送出請求; 重試所得可用者照常成功`, async function() {
                stub({ output: 'r' })
                let c = mkClient({ getToken: () => s, retryMain: 1 })
                assert.deepEqual(await settle(c.wo.execute('f', 1)), { err: msgToken })
                assert.deepEqual([c.evs, reqs.length], [[msgToken, msgToken], 0])
                let n = 0
                c = mkClient({
                    getToken: () => {
                        n += 1
                        return n === 1 ? s : 'ok'
                    },
                    retryMain: 1
                })
                assert.deepEqual([await settle(c.wo.execute('f', 1)), c.evs], [{ ok: 'r' }, [msgToken]])
            })
        }

        it('瀏覽器之下載管理器路徑: 導覽前所取之 token 含不能放入標頭之字元者以固定訊息拒絕, 恰一則事件, 不交給下載管理器', async function() {
            stub({ filename: 'a.txt' })
            await asBrowser(async() => {
                for (let s of Object.values(bads)) {
                    let n = 0
                    let { wo, evs } = mkClient({
                        getToken: () => {
                            n += 1
                            return n === 1 ? 't' : s
                        }
                    })
                    assert.deepEqual(await settle(wo.download('id')), { err: `getToken error: ${msgToken}` })
                    assert.deepEqual([evs, clicks], [[`getToken error: ${msgToken}`], []])
                }
            })
        })

        it('token 可用之字元(定位、0x20～0x7E、0x80～0xFF, 含空字串): 逐字元送出, 伺服器端收到相同之值, 0 則事件', async function() {
            let got = []
            let ws = new WConverhpServer({
                port: portOf('api-clientInput'),
                useInert: false,
                pathUploadTemp: path.join(fdRoot, 'upt'),
                verifyConn: ({ authorization }) => {
                    got.push(authorization)
                    return true
                },
                funLog: () => {}
            })
            let errs = []
            ws.on('error', (e) => errs.push(e))
            ws.on('execute', (func, input, pm) => pm.resolve(1))
            await ws.ready
            try {
                let cs = [0x09]
                for (let i = 0x20; i <= 0xff; i++) {
                    if (i !== 0x7f) {
                        cs.push(i)
                    }
                }
                let tokens = [...cs.map((c) => `a${String.fromCharCode(c)}b`), cs.map((c) => String.fromCharCode(c)).join('') + 'z']
                let token = ''
                let { wo, evs } = mkClient({ getToken: () => token })
                for (token of tokens) {
                    assert.deepEqual(await settle(wo.execute('f', 1)), { ok: 1 }, JSON.stringify(token))
                }
                assert.deepEqual([tokens.length, evs, errs], [225, [], []])
                assert.deepEqual(got, tokens.map((t) => `Bearer ${t}`))
                got = []
                token = ''
                assert.deepEqual([await settle(wo.execute('f', 1)), evs, got.map((s) => s.trim())], [{ ok: 1 }, [], ['Bearer']])
            }
            finally {
                await ws.stop()
            }
        })

        it('瀏覽器之下載管理器路徑: 非字串而轉為網址即拋錯之 fileId 或 token, 以固定訊息拒絕, 恰一則事件', async function() {
            stub({ filename: 'a.txt' })
            await asBrowser(async() => {
                for (let [id, token] of [
                    [['\ud800'], 't'],
                    [{ toString: 1, valueOf: 1 }, 't'],
                    ['id', ['\ud800']],
                    ['id', Symbol('x')],
                ]) {
                    let n = 0
                    let { wo, evs } = mkClient({
                        getToken: () => {
                            n += 1
                            return n === 1 ? 't' : token
                        }
                    })
                    assert.deepEqual(await settle(wo.download(id)), { err: msgEnc })
                    assert.deepEqual([evs, clicks], [[msgEnc], []])
                }
            })
        })

        it('瀏覽器之下載管理器路徑: 可用之 fileId 與 token 原值編碼後交給下載管理器(fileId 含成對之代理對、中文、保留字元、數字)', async function() {
            stub({ filename: 'a.txt' })
            await asBrowser(async() => {
                for (let [id, token] of [['x中😀&#+ %', 't&#+ %\u00e9'], [12, 't'], ['', '']]) {
                    clicks = []
                    let { wo, evs } = mkClient({ getToken: () => token })
                    assert.deepEqual([await settle(wo.download(id)), evs], [{ ok: 'a.txt' }, []])
                    let u = new URL(clicks[0])
                    assert.deepEqual([clicks.length, u.pathname, u.searchParams.get('fileId'), u.searchParams.get('token')], [1, '/api/dwgf', String(id), token])
                }
            })
        })

        it('瀏覽器不經下載管理器: opt 與 cbProgress 照轉, 得檔名與內容, 不交給下載管理器', async function() {
            let bb = new Blob(['abc'])
            axios.defaults.adapter = async(config) => {
                reqs.push(config)
                config.onDownloadProgress({ loaded: 3, total: 3 })
                return { data: bb, status: 200, statusText: 'OK', headers: { 'content-disposition': `attachment; filename="${w.str2b64('a.txt')}"` }, config, request: {} }
            }
            await asBrowser(async() => {
                let ps = []
                let { wo, evs } = mkClient()
                let r = await settle(wo.download('id', (m) => ps.push(m), { downloadByManager: false }))
                assert.deepEqual([Object.keys(r), r.ok.filename, r.ok.bb === bb], [['ok'], 'a.txt', true])
                assert.deepEqual([ps, evs, clicks, reqs.length], [[{ prog: 100, p: 3, m: 'download' }], [], [], 1])
            })
        })

        it('其他進入請求之字串: upload 之檔名含孤立代理對者照常上傳, 應用端得原值與可作為檔名之淨化值', async function() {
            let ws = new WConverhpServer({ port: portOf('api-clientInput'), useInert: false, pathUploadTemp: path.join(fdRoot, 'up'), delayForSlice: 0, verifyConn: () => true, funLog: () => {} })
            let errs = []
            let got = []
            ws.on('error', (e) => errs.push(e))
            ws.on('upload', (input, pm) => {
                got.push([input.filename, input.filenameSafe])
                pm.resolve(1)
            })
            await ws.ready
            try {
                let { wo, evs } = mkClient()
                assert.deepEqual(await settle(wo.upload('a\ud800.txt', Buffer.from('abc'))), { ok: 1 })
                assert.deepEqual([evs, errs, got.length, got[0][0]], [[], [], 1, 'a\ud800.txt'])
                assert.deepEqual(got[0][1].isWellFormed(), true, JSON.stringify(got[0][1]))
            }
            finally {
                await ws.stop()
            }
        })

    })

})
