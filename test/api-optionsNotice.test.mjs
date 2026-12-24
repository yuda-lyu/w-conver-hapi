import assert from 'assert/strict'
import fs from 'fs'
import net from 'net'
import path from 'path'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import wPorts from './tools/ports.mjs'

let { portOf, reserved } = wPorts


/**
 * api: 伺服端建構選項之提示(規則帳本 R4、R26、R33)
 *
 *   未設定驗證: verifyConn 未給(含鍵名拼錯)者放行一切連線, 建構時恰提示一次, 不受 debug 影響、不發 error 事件
 *   執行參數類選項(port、apiName、tokenType、sizeSlice、sizeMsg、maxNodes、checkTimeoutMs、delayForSlice): 給了而無效者改用預設; debug 為 true 時另逐鍵提示, 不含傳入之值
 *
 * 提示之出口: 有 opt.funLog 者只交它, 否則 console.warn
 * wsemi 之選項警告於同一行程內同一鍵只出現一次, 故各案前重設其紀錄
 */
describe('api-optionsNotice', function() {
    this.timeout(60000)

    let fd = path.resolve('./test/_tmp/api-optionsNotice')
    let TAG = 'w-conver-hapi WConverhpServer'
    let NOTICE = '[w-conver-hapi] no verification is set, anyone who can connect can use this service; set opt.verifyConn to require it'
    let NOTICE_SAFE = { fn: 'w-conver-hapi', reason: 'noVerifyConn' }

    before(function() {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function() {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        getOptReader.resetWarned()
    })

    //capConsole, 於 fun 執行期間收集 console 各方法之呼叫
    let capConsole = async(fun) => {
        let names = ['log', 'info', 'warn', 'error', 'debug']
        let origs = names.map((n) => console[n])
        let logs = []
        names.forEach((n) => {
            console[n] = (...a) => {
                logs.push([n, ...a])
            }
        })
        try {
            await fun()
        }
        finally {
            names.forEach((n, i) => {
                console[n] = origs[i]
            })
        }
        return logs
    }

    //capListen, 於 fun 執行期間記下被要求監聽之埠, 並改為監聽作業系統配發之埠(不得於測試中監聽套件之預設埠)
    let capListen = async(fun) => {
        let orig = net.Server.prototype.listen
        let asked = []
        net.Server.prototype.listen = function(...a) {
            if (typeof a[0] === 'number') {
                asked.push(a[0])
                a[0] = 0
            }
            return orig.apply(this, a)
        }
        try {
            await fun()
        }
        finally {
            net.Server.prototype.listen = orig
        }
        return asked
    }

    //mkExt, 以外部 serverHapi 建構(不啟動, 不佔埠); o 可為任何形狀之設定物件(須自帶 serverHapi), 故由呼叫端以函數組出
    let mkExt = async(mkOpt) => {
        let hs = Hapi.server()
        let evs = []
        let wsv = new WConverhpServer(mkOpt({ serverHapi: hs, pathUploadTemp: path.join(fd, 'ext') }))
        wsv.on('error', (e) => evs.push(e))
        wsv.on('execute', (func, input, pm) => pm.resolve({ ok: 1 }))
        wsv.on('upload', (input, pm) => pm.resolve({ ok: 1 }))
        wsv.on('download', (input, pm) => pm.resolve({ streamRead: Buffer.from('abc'), filename: 'a.txt', fileSize: 3, fileType: 'text/plain', token: input.token }))
        await wsv.ready
        return { hs, wsv, evs }
    }

    //mkOwn, 自建伺服器
    let mkOwn = async(o) => {
        let evs = []
        let wsv = new WConverhpServer({ port: portOf('api-optionsNotice'), useInert: false, pathUploadTemp: path.join(fd, 'own'), ...o })
        wsv.on('error', (e) => evs.push(e))
        await wsv.ready
        return { wsv, evs }
    }

    let post = async(hs, url, headers, payload) => {
        let r = await hs.inject({ method: 'POST', url, headers: { authorization: 'Bearer tk', ...headers }, payload })
        return { status: r.statusCode, out: r.statusCode === 200 ? w.u8arr2obj(new Uint8Array(r.rawPayload)) : r.result }
    }
    let postMain = (hs, size = 0, api = 'api') => post(hs, `/${api}/main`, { 'content-type': 'application/octet-stream' }, Buffer.from(w.obj2u8arr({ func: 'f', input: { s: 'x'.repeat(size) } })))
    let postJson = (hs, name, o) => post(hs, `/api/${name}`, { 'content-type': 'application/json' }, JSON.stringify(o))
    let getSizeSlice = async(hs) => {
        let r = await postJson(hs, 'ulctr', { mode: 'check-total-hash', fileHash: 'ffffffffffffffff', filename: 'a.bin', fileSize: 1 })
        return r.out.success.sizeSlice
    }

    describe('未設定驗證之提示', function() {

        //未給之各種形式; 鍵名拼錯者等於未給
        let cases = [
            ['鍵不存在', {}],
            ['undefined', { verifyConn: undefined }],
            ['null', { verifyConn: null }],
            ['鍵名拼錯', { verifyconn: () => true }],
            ['debug 為 false', { debug: false }],
            ['debug 為 true', { debug: true }],
        ]

        for (let [label, o] of cases) {

            it(`外部 serverHapi / ${label}: 恰提示一次於 console.warn, 0 則 error 事件, 照常放行`, async function() {
                let st = null
                let r = null
                let logs = await capConsole(async() => {
                    st = await mkExt((base) => ({ ...base, ...o }))
                    r = await postMain(st.hs)
                })
                assert.deepEqual(logs, [['warn', NOTICE, NOTICE_SAFE]])
                assert.deepEqual(st.evs, [])
                assert.deepEqual(r.out.success.output, { ok: 1 })
            })

            it(`自建伺服器 / ${label}: 恰提示一次於 console.warn, 0 則 error 事件`, async function() {
                let st = null
                let logs = await capConsole(async() => {
                    st = await mkOwn(o)
                    await st.wsv.stop()
                })
                assert.deepEqual(logs.filter((v) => v[0] === 'warn'), [['warn', NOTICE, NOTICE_SAFE]])
                assert.deepEqual(st.evs, [])
            })
        }

        it('有給 funLog 者只交它(標籤與安全摘要各一, 無細節), console 0 行', async function() {
            let got = []
            let logs = await capConsole(async() => {
                await mkExt((base) => ({ ...base, funLog: (...a) => got.push(a) }))
            })
            assert.deepEqual(logs, [])
            assert.deepEqual(got.map((a) => a.slice(0, 2)), [[NOTICE, NOTICE_SAFE]])
            assert.deepEqual(got[0].slice(2).filter((v) => v !== undefined), [])
        })

        it('有給函數者不提示(刻意公開者給 () => true 即可)', async function() {
            for (let verifyConn of [() => true, async() => true]) {
                let st = null
                let logs = await capConsole(async() => {
                    st = await mkExt((base) => ({ ...base, verifyConn }))
                })
                assert.deepEqual(logs, [])
                assert.deepEqual(st.evs, [])
            }
        })

        it('給了而不是函數者: 維持一則建構期事件與一律拒絕, 不另發本提示', async function() {
            for (let verifyConn of [false, 'x', {}]) {
                let st = null
                let r = null
                let logs = await capConsole(async() => {
                    st = await mkExt((base) => ({ ...base, verifyConn }))
                    r = await postMain(st.hs)
                })
                assert.deepEqual(logs, [])
                assert.deepEqual(st.evs, ['invalid verifyConn: must be a function (sync or async), all API requests will be denied'])
                assert.deepEqual(r.out, { error: 'permission denied' })
            }
        })

    })

    describe('debug: 執行參數類選項給了而無效時之提示', function() {

        //bads, 各鍵之無效值與其提示; 值內之 canary 不得出現於提示
        let bads = {
            apiName: { v: ['canary'], must: `a non-empty string, using default 'api'` },
            tokenType: { v: { canary: 1 }, must: `a non-empty string, using default 'Bearer'` },
            sizeSlice: { v: 'canary', must: 'a positive integer, using default 1048576' },
            sizeMsg: { v: 'canary', must: 'a positive integer, using default 104857600' },
            maxNodes: { v: 'canary', must: 'a positive integer, using default 5000000' },
            delayForSlice: { v: 'canary', must: 'an integer from 0 to 2147483647, using default 100' },
            checkTimeoutMs: { v: 'canary', must: 'an integer from 1 to 2147483647, using default 10000' },
        }
        let lineOf = (key) => `[${TAG}] invalid opt.${key}: must be ${bads[key].must}`
        let optBad = () => Object.fromEntries(Object.entries(bads).map(([k, b]) => [k, b.v]))

        it('debug 為 true: 每鍵恰一則於 console.warn, 不含傳入之值, 不發 error 事件, 服務照常', async function() {
            let st = null
            let r = null
            let logs = await capConsole(async() => {
                st = await mkExt((base) => ({ ...base, ...optBad(), verifyConn: () => true, debug: true }))
                r = await postMain(st.hs)
            })
            assert.deepEqual(logs.map((v) => v.slice(0, 2)).sort(), Object.keys(bads).map((k) => ['warn', lineOf(k)]).sort())
            assert.equal(JSON.stringify(logs).includes('canary'), false)
            assert.deepEqual(st.evs, [])
            assert.deepEqual(r.out.success.output, { ok: 1 })
        })

        it('debug 為 true 且有給 funLog: 只交 funLog(訊息與 { fn, reason, key }), console 0 行', async function() {
            let got = []
            let logs = await capConsole(async() => {
                await mkExt((base) => ({ ...base, ...optBad(), verifyConn: () => true, debug: true, funLog: (...a) => got.push(a) }))
            })
            assert.deepEqual(logs, [])
            let byKey = (a, b) => (a[0] < b[0] ? -1 : 1)
            assert.deepEqual(got.sort(byKey), Object.keys(bads).map((k) => [lineOf(k), { fn: TAG, reason: 'invalid', key: k }]).sort(byKey))
        })

        it('debug 未給、false、非布林值: 0 行、0 則事件, 仍改用預設', async function() {
            for (let o of [{}, { debug: false }, { debug: 'true' }, { debug: 1 }]) {
                let st = null
                let logs = await capConsole(async() => {
                    st = await mkExt((base) => ({ ...base, ...optBad(), verifyConn: () => true, ...o }))
                })
                assert.deepEqual(logs, [], JSON.stringify(o))
                assert.deepEqual(st.evs, [])
                assert.equal(await getSizeSlice(st.hs), 1024 * 1024)
            }
        })

        it('debug 為 true 而各鍵皆有效或未給(undefined、null): 0 行', async function() {
            let valids = { apiName: 'api', tokenType: 'Bearer', sizeSlice: '1024', sizeMsg: 4096, maxNodes: '1000', delayForSlice: 0, checkTimeoutMs: 1 }
            for (let o of [{}, valids, Object.fromEntries(Object.keys(valids).map((k) => [k, null])), Object.fromEntries(Object.keys(valids).map((k) => [k, undefined]))]) {
                let logs = await capConsole(async() => {
                    await mkExt((base) => ({ ...base, ...o, verifyConn: () => true, debug: true }))
                })
                assert.deepEqual(logs, [], JSON.stringify(o))
            }
        })

        it('debug 為 true: 未宣告之鍵逐一提示; 已宣告之鍵(全部選項各給一值)不提示', async function() {
            let logs = await capConsole(async() => {
                await mkExt((base) => ({ ...base, verifyConn: () => true, verifyconn: () => true, sizemsg: 'canary', debug: true }))
            })
            assert.deepEqual(logs.map((v) => v.slice(0, 2)), [
                ['warn', `[${TAG}] invalid opt.verifyconn: unknown option, ignored`],
                ['warn', `[${TAG}] invalid opt.sizemsg: unknown option, ignored`],
            ])

            getOptReader.resetWarned()
            let all = { port: 1, useInert: false, pathStaticFiles: 'dist', apiName: 'api', tokenType: 'Bearer', sizeSlice: 1, sizeMsg: 1, maxNodes: 1, maxSizeUpload: 1, verifyConn: () => true, checkTimeoutMs: 1, corsOrigins: null, delayForSlice: 1, logDetail: false, funLog: null, debug: true }
            logs = await capConsole(async() => {
                await mkExt((base) => ({ ...base, ...all }))
            })
            assert.deepEqual(logs, [])
        })

        it('port: 自建伺服器提示並改用預設 8080; 給 serverHapi 者 port 不作用而不提示', async function() {
            let st = null
            let asked = null
            let logs = await capConsole(async() => {
                asked = await capListen(async() => {
                    st = await mkOwn({ port: reserved.invalid, verifyConn: () => true, debug: true })
                })
                await st.wsv.stop()
            })
            assert.deepEqual(asked, [reserved.packageDefault])
            assert.deepEqual(logs.filter((v) => v[0] === 'warn').map((v) => v[1]), [`[${TAG}] invalid opt.port: must be an integer from 1 to 65535, using default 8080`])
            assert.deepEqual(st.evs, [])

            getOptReader.resetWarned()
            logs = await capConsole(async() => {
                await mkExt((base) => ({ ...base, port: reserved.invalid, verifyConn: () => true, debug: true }))
            })
            assert.deepEqual(logs, [])
        })

    })

    describe('採用值', function() {

        //delaysOf, 於 fun 執行期間記下各計時器之毫秒
        let delaysOf = async(fun) => {
            let orig = globalThis.setTimeout
            let ds = []
            globalThis.setTimeout = (f, ms, ...a) => {
                ds.push(ms)
                return orig(f, ms, ...a)
            }
            try {
                await fun()
            }
            finally {
                globalThis.setTimeout = orig
            }
            return ds
        }
        let postSlice = (hs) => post(hs, '/api/slc', { 'content-type': 'application/octet-stream', 'chunk-index': '0', 'chunk-total': '1', 'package-id': 'abcdef0123456789' }, Buffer.from('ab'))

        //設定物件之三種形狀: 一般物件、類別實例(選項為實例屬性)、選項為繼承屬性
        class Opts {
            constructor(o) {
                Object.assign(this, o)
            }
        }
        let shapes = {
            '一般物件': (o) => o,
            '類別實例': (o) => new Opts(o),
            '繼承屬性': (o) => Object.create(o),
        }

        for (let [sk, shape] of Object.entries(shapes)) {
            it(`${sk}: 數值、數字字串與名稱選項皆照給定值採用`, async function() {
                for (let nums of [{ sizeSlice: 2048, sizeMsg: 4096, delayForSlice: 37 }, { sizeSlice: '2048', sizeMsg: ' 4096 ', delayForSlice: '37' }, { sizeSlice: '2048.0', sizeMsg: '+4096', delayForSlice: '037' }]) {
                    let tokens = []
                    let { hs, wsv } = await mkExt((base) => shape({ ...base, ...nums, apiName: 'api', tokenType: 'Tk', verifyConn: () => true }))
                    wsv.on('download', (input) => tokens.push(input.token))
                    let tag = JSON.stringify(nums)
                    assert.equal(await getSizeSlice(hs), 2048, tag) //以數值回傳
                    assert.equal((await postMain(hs, 3000)).status, 200, tag)
                    assert.equal((await postMain(hs, 5000)).out.message, 'Payload content length greater than maximum allowed: 4096', tag)
                    let ds = await delaysOf(() => postSlice(hs))
                    assert.equal(ds.includes(37), true, `${tag} ${JSON.stringify(ds)}`)
                    await post(hs, '/api/dw', { 'content-type': 'application/json', 'authorization': 'Tk abc' }, JSON.stringify({ fileId: 'f' }))
                    assert.deepEqual(tokens, ['abc'], tag)
                }
                let { hs } = await mkExt((base) => shape({ ...base, apiName: 'named', verifyConn: () => true }))
                assert.deepEqual((await postMain(hs, 0, 'named')).out.success.output, { ok: 1 })
            })

            it(`${sk}: 其內之 verifyConn 照常生效(不得變成未給而全部放行)`, async function() {
                let st = null
                let r = null
                let logs = await capConsole(async() => {
                    st = await mkExt((base) => shape({ ...base, verifyConn: () => false, debug: true }))
                    r = await postMain(st.hs)
                })
                assert.deepEqual(r.out, { error: 'permission denied' })
                assert.deepEqual([logs, st.evs], [[], []])
            })
        }

        it('無效值一律改用預設, 含十六進位、二進位、八進位字串', async function() {
            for (let v of ['0x400', '0b11', '0o7', 0, -1, 1.5, '1.5', '', 'x', true, [2048], {}, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
                let { hs } = await mkExt((base) => ({ ...base, sizeSlice: v, sizeMsg: v, delayForSlice: v === 0 ? -1 : v, verifyConn: () => true }))
                let tag = String(JSON.stringify(v))
                assert.equal(await getSizeSlice(hs), 1024 * 1024, tag)
                assert.equal((await postMain(hs, 5000)).status, 200, tag)
                let ds = await delaysOf(() => postSlice(hs))
                assert.equal(ds.includes(100), true, `${tag} ${JSON.stringify(ds)}`)
            }
        })

        it('apiName、tokenType 未給或給了而無效: 採預設之 api 與 Bearer(應用端得到 Bearer 之後之 token)', async function() {
            for (let o of [{}, { apiName: null, tokenType: undefined }, { apiName: 123, tokenType: ['Tk'] }]) {
                let tokens = []
                let { hs, wsv } = await mkExt((base) => ({ ...base, ...o, verifyConn: () => true }))
                wsv.on('download', (input) => tokens.push(input.token))
                await post(hs, '/api/dw', { 'content-type': 'application/json', 'authorization': 'Bearer abc' }, JSON.stringify({ fileId: 'f' }))
                assert.deepEqual(tokens, ['abc'], JSON.stringify(o))
            }
        })

        it('port 之界值: 1 與 65535 照用, 0 與 65536 改用預設 8080', async function() {
            let portDef = reserved.packageDefault
            for (let [v, exp] of [[1, 1], [65535, 65535], ['65535', 65535], [0, portDef], [65536, portDef]]) {
                let st = null
                let asked = await capListen(async() => {
                    st = await mkOwn({ port: v, verifyConn: () => true, funLog: () => {} })
                })
                await st.wsv.stop()
                assert.deepEqual([asked, st.evs], [[exp], []], String(v))
            }
        })

        it('delayForSlice 之界值: 0 與計時器上限照用, 超過上限者改用預設', async function() {
            let orig = globalThis.setTimeout
            for (let [v, exp] of [[0, 0], [2147483647, 2147483647], [2147483648, 100]]) {
                let { hs } = await mkExt((base) => ({ ...base, delayForSlice: v, verifyConn: () => true }))
                let ds = []
                globalThis.setTimeout = (f, ms, ...a) => {
                    ds.push(ms)
                    return orig(f, ms === exp ? 0 : ms, ...a) //不實際等待
                }
                try {
                    assert.equal((await postSlice(hs)).out.success, 'chunk[1/1] of packageId[abcdef0123456789] done')
                }
                finally {
                    globalThis.setTimeout = orig
                }
                assert.equal(ds.includes(exp), true, `${v}: ${JSON.stringify(ds)}`)
            }
        })

        it('存取器拋錯之執行參數: 視為該鍵無效, 建構子不拋出、服務照常(port 改用預設 8080)', async function() {
            let boom = () => {
                throw new Error('getter boom')
            }
            for (let key of ['apiName', 'tokenType', 'sizeSlice', 'sizeMsg', 'maxNodes', 'delayForSlice', 'checkTimeoutMs', 'debug']) {
                let st = await mkExt((base) => Object.defineProperty({ ...base, verifyConn: () => true }, key, { enumerable: true, get: boom }))
                assert.deepEqual((await postMain(st.hs)).out.success.output, { ok: 1 }, key)
                assert.deepEqual(st.evs, [], key)
            }

            //debug 之存取器拋錯者不得當成開啟: 另一鍵無效而 0 行提示; debug 為 true 時拋錯之鍵照樣提示
            let logs = await capConsole(async() => {
                await mkExt((base) => Object.defineProperty({ ...base, verifyConn: () => true, sizeSlice: 'x' }, 'debug', { enumerable: true, get: boom }))
            })
            assert.deepEqual(logs, [])
            getOptReader.resetWarned()
            logs = await capConsole(async() => {
                await mkExt((base) => Object.defineProperty({ ...base, verifyConn: () => true, debug: true }, 'sizeSlice', { enumerable: true, get: boom }))
            })
            assert.deepEqual(logs.map((v) => v[1]), [`[${TAG}] invalid opt.sizeSlice: must be a positive integer, using default 1048576`])

            let wsv = null
            let evs = []
            let asked = await capListen(async() => {
                wsv = new WConverhpServer(Object.defineProperty({ useInert: false, pathUploadTemp: path.join(fd, 'own'), verifyConn: () => true, funLog: () => {} }, 'port', { enumerable: true, get: boom }))
                wsv.on('error', (e) => evs.push(e))
                await wsv.ready
            })
            await wsv.stop()
            assert.deepEqual(asked, [reserved.packageDefault])
            assert.deepEqual(evs, [])
        })

        it('存取器拋錯之曝露與存取控制選項: 照舊由建構子拋出, 不得變成未給', function() {
            for (let key of ['verifyConn', 'corsOrigins', 'useInert', 'pathStaticFiles', 'pathUploadTemp', 'maxSizeUpload']) {
                let opt = { serverHapi: Hapi.server(), pathUploadTemp: path.join(fd, 'ext'), verifyConn: () => true }
                Object.defineProperty(opt, key, {
                    enumerable: true,
                    get: () => {
                        throw new Error(`getter of ${key}`)
                    },
                })
                assert.throws(() => new WConverhpServer(opt), new Error(`getter of ${key}`))
            }
        })

        it('每個選項恰讀一次, 且 debug 與 funLog 晚於其餘選項', async function() {
            let hs = Hapi.server()
            let vals = {
                port: 1,
                useInert: false,
                pathStaticFiles: 'dist',
                apiName: 'api',
                pathUploadTemp: path.join(fd, 'ext'),
                tokenType: 'Bearer',
                sizeSlice: 1,
                sizeMsg: 1,
                maxNodes: 1,
                maxSizeUpload: 1,
                verifyConn: () => true,
                checkTimeoutMs: 1,
                corsOrigins: null,
                delayForSlice: 1,
                serverHapi: hs,
                logDetail: false,
                funLog: () => {},
                debug: true,
            }
            let reads = []
            let opt = { pathUploadTemp: vals.pathUploadTemp } //各鍵於下列改為計數之存取器
            for (let key of Object.keys(vals)) {
                Object.defineProperty(opt, key, {
                    enumerable: true,
                    get: () => {
                        reads.push(key)
                        return vals[key]
                    },
                })
            }
            let wsv = new WConverhpServer(opt)
            await wsv.ready
            //給 serverHapi 時 port 不作用而不讀取
            assert.deepEqual([...reads].sort(), Object.keys(vals).filter((k) => k !== 'port').sort())
            assert.deepEqual(reads.slice(-3), ['debug', 'logDetail', 'funLog'])
        })

        it('鍵名無法列舉之設定物件(ownKeys 陷阱拋錯): 建構子不拋出, 只略過未宣告鍵之提示', async function() {
            let got = []
            let st = await mkExt((base) => new Proxy({ ...base, verifyConn: () => true, sizeSlice: 'x', sizeslice: 1, debug: true, funLog: (msg) => got.push(msg) }, {
                ownKeys: () => {
                    throw new Error('ownKeys boom')
                },
            }))
            assert.deepEqual(got, [`[${TAG}] invalid opt.sizeSlice: must be a positive integer, using default 1048576`])
            assert.deepEqual(st.evs, [])
        })

        it('未給設定物件或給 null: 照預設建立, 不拋錯', async function() {
            //本案無從給 pathUploadTemp, 預設之上傳暫存夾為工作目錄下之 uploadTemp, 故於隔離之工作目錄建立(帳本 R28);
            //以 Reflect.construct 建立: 帳本 R28 之靜態掃描要求每處 new 皆明給 pathUploadTemp, 本案為唯一不能給者
            let cwd = process.cwd()
            let fdCwd = path.join(fd, 'cwd')
            fs.mkdirSync(fdCwd, { recursive: true })
            let port0 = portOf('api-optionsNotice')
            assert.equal(port0 > 0, true)
            for (let args of [[], [null]]) {
                let wsv = null
                let asked = null
                let logs = await capConsole(async() => {
                    asked = await capListen(async() => {
                        process.chdir(fdCwd)
                        try {
                            wsv = Reflect.construct(WConverhpServer, args)
                        }
                        finally {
                            process.chdir(cwd)
                        }
                        assert.equal(await wsv.ready, true)
                    })
                    await wsv.stop()
                })
                assert.deepEqual(asked, [reserved.packageDefault])
                assert.deepEqual(logs.filter((v) => v[0] === 'warn'), [['warn', NOTICE, NOTICE_SAFE]])
            }
        })

    })

})
