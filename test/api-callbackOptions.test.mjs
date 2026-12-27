import assert from 'assert'
import { fork } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import axes from './tools/api-axes.mjs'
import funShapes from './tools/funShapes.mjs'
import wPorts from './tools/ports.mjs'

let { portOf, reserved } = wPorts

let { downloadErrorStatus, fetchDownload } = axes

let { usable, unusable, counted } = funShapes


/**
 * api: 回呼型選項與下載串流方法之函數型值, 逐站點之處置(帳本 R36; wsemi 1.9.96 起 isfun 以 typeof 判定)
 *
 * 站點(本套件原以 wsemi 之 isfun 判定使用端之值者):
 *   S1 前端 getToken      —— 可用者以其回傳值為 token; 其餘取預設(Authorization 與未給 getToken 時相同), 且不呼叫之
 *   S2 前端 cbProgress    —— 可用者收到進度; 其餘視為未給, 照常成功、0 則事件、不呼叫之
 *      其拋錯與所回傳之 Promise(含 thenable)遭拒絕者只報首次一則 error 事件, 不等候、不影響結果(帳本 R13)
 *   S3 伺服端 verifyConn  —— 可用者其回傳 true 即放行; 其餘依「有給但無效」拒絕全部 API + 一則建構期事件(帳本 R26), 不呼叫之
 *   S4 伺服端 destroyStreamRead(下載串流之清理) —— 只對「pipe 確定可呼叫」且 destroy 為可讀之函數者呼叫; destroy 只讀一次, 呼叫判定過之值
 *      (pipe 之辨識由 hasPipe 以 typeof 判定: async generator 之 pipe 亦屬可呼叫, 走串流之不支援分支; 帳本 R32 A5)
 *   S5 前端 onTrace      —— 交 wsemi getTrace 之前先判可用性, 不可用者不呼叫
 * 可用 = 可讀之函數且非 async generator(src/isCallbackFun.mjs)。形狀軸見 test/tools/funShapes.mjs。
 */
describe('api-callbackOptions', function() {
    this.timeout(60000)

    let fd = './test/_tmp/api-callbackOptions'
    let port = portOf('api-callbackOptions')
    let url = `http://127.0.0.1:${port}`
    let wsv = null
    let lastAuth = null
    let errs = []
    let st = { dw: null }

    let goodOut = () => ({ streamRead: Buffer.from('hello'), filename: 'a.txt', fileSize: 5, fileType: 'text/plain' })

    before(async function() {
        fs.rmSync(fd, { recursive: true, force: true })
        wsv = new WConverhpServer({
            port,
            apiName: 'api',
            useInert: false,
            pathUploadTemp: `${fd}/main`,
            verifyConn: ({ authorization }) => {
                lastAuth = authorization
                return true
            },
        })
        wsv.on('execute', (func, input, pm) => pm.resolve({ ok: 1 }))
        wsv.on('upload', (input, pm) => pm.resolve({ up: 1 }))
        wsv.on('download', (input, pm) => st.dw(input, pm))
        wsv.on('error', (e) => errs.push(String(e)))
        wsv.on('handler', () => {})
        assert.strict.deepEqual(await wsv.ready, true)
    })

    after(async function() {
        await wsv.stop()
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        errs = []
        lastAuth = null
        st.dw = (input, pm) => pm.resolve(goodOut())
    })

    let mkClient = (opt = {}) => {
        let evs = []
        let wo = new WConverhpClient({ url, apiName: 'api', retryMain: 0, retryUpload: 0, retryDownload: 0, ...opt })
        wo.on('error', (e) => evs.push(String(e)))
        return { wo, evs }
    }

    describe('S1 前端 getToken', function() {

        //authDefault, 未給 getToken 時伺服器所見之 authorization(同源之 oracle, 不手寫字面)
        let authDefault = null

        before(async function() {
            lastAuth = null
            let { wo } = mkClient()
            await wo.execute('fn', { a: 1 })
            authDefault = lastAuth
            assert.strict.deepEqual(authDefault, 'Bearer') //JSDoc: getToken 預設()=>'' → 標頭為 'Bearer '(尾端空白由傳輸層修剪)
        })

        for (let [name, make] of Object.entries(usable)) {
            it(`可用: ${name} → 以其回傳值為 token`, async function() {
                let s = make('tk')
                let { wo, evs } = mkClient({ getToken: s.v })
                assert.strict.deepEqual(await wo.execute('fn', { a: 1 }), { ok: 1 })
                assert.strict.deepEqual(lastAuth, 'Bearer tk')
                assert.strict.deepEqual(evs, [])
                assert.ok(s.n() >= 1, `${name}: getToken 須被呼叫`)
            })
        }

        for (let [name, make] of Object.entries(unusable)) {
            it(`不可用: ${name} → 取預設(與未給相同)且不呼叫之, execute 照常成功`, async function() {
                let s = make('tk')
                let { wo, evs } = mkClient({ getToken: s.v })
                let r = await wo.execute('fn', { a: 1 }).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) }))
                assert.strict.deepEqual(r, { ok: true, v: { ok: 1 } })
                assert.strict.deepEqual(lastAuth, authDefault, `${name}: authorization 須與未給 getToken 相同`)
                assert.strict.deepEqual(evs, [])
                assert.strict.deepEqual(s.n(), 0, `${name}: 不得呼叫之`)
            })
        }

    })

    describe('S2 前端 cbProgress(execute、upload 與 download)', function() {

        let methods = {
            execute: async(wo, cb) => {
                assert.strict.deepEqual(await wo.execute('fn', { a: 1 }, cb), { ok: 1 })
            },
            upload: async(wo, cb) => {
                assert.strict.deepEqual(await wo.upload('x.bin', Buffer.from('0123456789'), cb), { up: 1 })
            },
            download: async(wo, cb) => {
                let fp = await wo.download('f1', cb, { fdDownload: `${fd}/dl` })
                assert.strict.deepEqual(fs.readFileSync(fp, 'utf8'), 'hello')
            },
        }

        for (let [m, call] of Object.entries(methods)) {

            for (let [name, make] of Object.entries(usable)) {
                it(`${m} / 可用: ${name} → 收到進度`, async function() {
                    let s = make(undefined)
                    let { wo, evs } = mkClient()
                    await call(wo, s.v)
                    assert.strict.deepEqual(evs, [])
                    assert.ok(s.n() >= 1, `${m} / ${name}: cbProgress 須被呼叫`)
                })
            }

            for (let [name, make] of Object.entries(unusable)) {
                it(`${m} / 不可用: ${name} → 視為未給, 照常成功且 0 則事件`, async function() {
                    let s = make(undefined)
                    let { wo, evs } = mkClient()
                    await call(wo, s.v)
                    assert.strict.deepEqual(evs, [])
                    assert.strict.deepEqual(s.n(), 0, `${m} / ${name}: 不得呼叫之`)
                })
            }

        }

    })

    //以子行程呼叫(見 tools/progressClient.mjs): 未處理之拒絕會使行程結束, 須於獨立之行程驗其仍在執行
    describe('S2 前端 cbProgress 之拋錯與回傳值', function() {
        let cl = null
        let results = { execute: { ok: 1 }, upload: { up: 1 }, download: 'hello' }

        let start = async() => {
            let fp = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools', 'progressClient.mjs')
            let cp = fork(fp, [], { env: { ...process.env, W_URL: url, W_FD: `${fd}/dlc` }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced', windowsHide: true })
            let s = { alive: true }
            s.closed = new Promise((resolve) => cp.once('close', (code) => {
                s.alive = false
                resolve(code)
            }))
            s.ask = (m) => new Promise((resolve, reject) => {
                cp.once('message', resolve)
                s.closed.then((code) => reject(new Error(`子行程已結束, 離開碼[${code}]`)))
                if (m) {
                    cp.send(m, () => {})
                }
            })
            s.stop = async() => {
                cp.kill()
                await s.closed
            }
            cl = s
            assert.strict.deepEqual(await s.ask(), { ready: true })
        }

        beforeEach(async function() {
            if (cl === null || !cl.alive) {
                await start()
            }
        })

        after(async function() {
            if (cl !== null) {
                await cl.stop()
            }
        })

        //check, 呼叫之結果與 error 事件; 各案至少呼叫兩次 cbProgress(否則「只報首次」無從驗起); 其後之呼叫照常(行程未結束)
        let check = async(method, kind, evs) => {
            let r = await cl.ask({ kind, method })
            assert.strict.deepEqual({ r: r.r, evs: r.evs }, { r: results[method], evs })
            assert.ok(r.n >= 2, `cbProgress 只被呼叫 ${r.n} 次`)
            assert.strict.deepEqual((await cl.ask({ kind: 'sync-ok', method: 'execute' })).r, results.execute)
        }

        //upload 每案須等合併之輪詢(約 2 秒), 三方法之進度又出自同一個擁有者, 故只取代表者
        let pick = (method, kinds) => kinds.filter((kind) => method !== 'upload' || ['async-ok', 'never', 'sync-throw', 'async-reject', 'tag-reject', 'then-reject', 'throw-then-reject'].includes(kind))

        for (let method of Object.keys(results)) {

            for (let kind of pick(method, ['sync-ok', 'async-ok', 'async-slow', 'never', 'then-ok', 'then-value'])) {
                it(`${method} / ${kind}: 照常成功, 0 則事件`, async function() {
                    await check(method, kind, [])
                })
            }

            for (let kind of pick(method, ['sync-throw', 'async-reject', 'async-later', 'tag-reject', 'subtag-reject', 'then-reject', 'then-throw', 'then-trap', 'throw-then-reject', 'reject-then-throw'])) {
                it(`${method} / ${kind}: 照常成功, 只報首次一則事件`, async function() {
                    await check(method, kind, ['cbProgress error: canary'])
                })
            }

            for (let kind of ['abort-reject', 'reject-after-abort']) {
                it(`${method} / ${kind}: 中止之後才拒絕者 0 則事件, 以 reason 拒絕`, async function() {
                    let r = await cl.ask({ kind, method })
                    assert.strict.deepEqual({ r: r.r, evs: r.evs }, { r: { err: 'stop' }, evs: [] })
                    assert.strict.deepEqual((await cl.ask({ kind: 'sync-ok', method: 'execute' })).r, results.execute)
                })
            }

        }

        it('拒絕之值為 undefined 者亦只報一則', async function() {
            let r = await cl.ask({ kind: 'reject-undefined', method: 'execute' })
            assert.strict.deepEqual([r.r, r.evs.length, r.evs[0].startsWith('cbProgress error: ')], [results.execute, 1, true])
        })

        it('對照: 應用端自行產生而未交給本套件之拒絕, 其子行程不再回應', async function() {
            await assert.rejects(cl.ask({ kind: 'own', method: 'execute' }))
            assert.notEqual(await cl.closed, 0)
        })

    })

    describe('S5 前端 onTrace(重試退避之觀察回調; 經 wsemi getTrace 前先判可用性)', function() {

        //run, 連到無人監聽之埠、重試一次, 使 retry-wait 與 retry 事件必發
        let run = async(onTrace) => {
            let evs = []
            let wo = new WConverhpClient({ url: `http://127.0.0.1:${reserved.closed}`, apiName: 'api', retryMain: 1, onTrace })
            wo.on('error', (e) => evs.push(String(e)))
            let r = await wo.execute('fn', { a: 1 }).then(() => 'ok', () => 'rejected')
            assert.strict.deepEqual(r, 'rejected')
            return evs
        }

        for (let [name, make] of Object.entries(usable)) {
            it(`可用: ${name} → 收到事件`, async function() {
                let s = make(undefined)
                await run(s.v)
                assert.ok(s.n() >= 1, `${name}: onTrace 須被呼叫`)
            })
        }

        for (let [name, make] of Object.entries(unusable)) {
            it(`不可用: ${name} → 不呼叫之, 請求結局照舊(兩次嘗試各一則事件)`, async function() {
                let s = make(undefined)
                let evs = await run(s.v)
                assert.strict.deepEqual(evs.length, 2, JSON.stringify(evs))
                assert.strict.deepEqual(s.n(), 0, `${name}: 不得呼叫之`)
            })
        }

    })

    describe('S3 伺服端 verifyConn(以未啟動之外部 serverHapi 與 inject, 不佔 port)', function() {

        let run = async(verifyConn) => {
            let hs = Hapi.server()
            let evs = []
            let wsvT = new WConverhpServer({ serverHapi: hs, pathUploadTemp: `${fd}/inject`, verifyConn })
            wsvT.on('error', (e) => evs.push(String(e)))
            wsvT.on('execute', (func, input, pm) => pm.resolve({ ok: 1 }))
            await wsvT.ready //外部 serverHapi 模式之 ready 於建構期事件派發後 resolve
            let nCtor = evs.length //建構期事件數(任何請求之前)
            let res = await hs.inject({ method: 'POST', url: '/api/main', headers: { 'authorization': 'Bearer t', 'content-type': 'application/octet-stream' }, payload: Buffer.from(w.obj2u8arr({ func: 'f', input: {} })) })
            return { evs, nCtor, returnType: res.headers['return-type'], body: u8arr2obj(new Uint8Array(res.rawPayload)) }
        }

        for (let [name, make] of Object.entries(usable)) {
            it(`可用: ${name} → 回傳 true 即放行, 無事件`, async function() {
                let s = make(true)
                let r = await run(s.v)
                assert.strict.deepEqual(r.returnType, 'success', JSON.stringify(r.body))
                assert.strict.deepEqual(r.evs, [])
                assert.ok(s.n() >= 1, `${name}: verifyConn 須被呼叫`)
            })
        }

        for (let [name, make] of Object.entries(unusable)) {
            it(`不可用: ${name} → 全部拒絕 + 恰一則建構期事件, 不呼叫之`, async function() {
                let s = make(true)
                let r = await run(s.v)
                assert.strict.deepEqual(r.returnType, 'error', `${name}: ${JSON.stringify(r.body)}`)
                assert.strict.deepEqual(r.body.error, 'permission denied', name)
                assert.strict.deepEqual(r.nCtor, 1, `${name}: 事件須於建構期(請求之前)發出, 實得 ${JSON.stringify(r.evs)}`)
                assert.strict.deepEqual(r.evs.length, 1, `${name}: 請求不得另發事件, 實得 ${JSON.stringify(r.evs)}`)
                assert.strict.deepEqual(r.evs[0].includes('invalid verifyConn'), true, r.evs[0])
                assert.strict.deepEqual(s.n(), 0, `${name}: 不得呼叫之`)
            })
        }

    })

    describe('S4 下載串流之 pipe 與 destroy(應用端以非 Readable 之物件交出 streamRead)', function() {

        //run, 打 /dw, 應用端交出 streamRead = { pipe, destroy }; 清理發生於回應前(同步), 故回應到達時次數已定
        let run = async(pipe, destroy) => {
            st.dw = (input, pm) => pm.resolve({ ...goodOut(), streamRead: { pipe, destroy } })
            let r = await fetchDownload(port, 'dw', 'f1', { timeoutMs: 4000, settleMs: 80 })
            return r
        }

        let check = (r) => {
            assert.strict.deepEqual(r.hang, undefined, JSON.stringify(r))
            assert.strict.deepEqual(r.status, downloadErrorStatus('dw', 'output'))
            assert.strict.deepEqual(r.error, 'invalid streamRead')
            assert.strict.deepEqual(errs.length, 1, JSON.stringify(errs))
        }

        it('對照組: pipe 與 destroy 皆為一般函數 → destroy 呼叫一次', async function() {
            let n = 0
            check(await run(() => {}, () => {
                n += 1
            }))
            assert.strict.deepEqual(n, 1)
        })

        for (let name of ['已撤銷之函數 Proxy', '已撤銷之 async generator 函數 Proxy', '讀 Symbol.toStringTag 即拋之函數', 'get 陷阱拋錯之函數 Proxy']) {
            it(`pipe 為 ${name}(不可讀) → 判定失敗, 不當成串流, 不呼叫 destroy`, async function() {
                let n = 0
                check(await run(unusable[name]().v, () => {
                    n += 1
                }))
                assert.strict.deepEqual(n, 0, `${name}: 不可讀者不銷毀`)
            })
        }

        for (let [name, make] of [['async generator 函數', unusable['async generator 函數']], ['只壞 has 陷阱之函數 Proxy', usable['只壞 has 陷阱之函數 Proxy(帳本 R32: has 不讀, 視為可讀)']]]) {
            it(`pipe 為 ${name}(可呼叫) → 像串流, 走不支援分支並呼叫 destroy`, async function() {
                let n = 0
                check(await run(make().v, () => {
                    n += 1
                }))
                assert.strict.deepEqual(errs[0].includes('streamRead must be a readable stream'), true, errs[0])
                assert.strict.deepEqual(n, 1)
            })
        }

        it('destroy 為不可讀之函數(讀 Symbol.toStringTag 即拋) → 不呼叫之', async function() {
            let s = unusable['讀 Symbol.toStringTag 即拋之函數']()
            check(await run(() => {}, s.v))
            assert.strict.deepEqual(s.n(), 0)
        })

        it('destroy 只讀一次、只呼叫判定過之值, 並以串流物件為接收者(accessor 每次可回不同值; dspec K4)', async function() {
            let nRead = 0
            let selves = []
            let nSecond = 0
            let first = counted(function() {
                selves.push(this)
            })
            let second = () => {
                nSecond += 1
            }
            let streamRead = {
                pipe: () => {},
                get destroy() {
                    nRead += 1
                    return nRead === 1 ? first.v : second
                },
            }
            st.dw = (input, pm) => pm.resolve({ ...goodOut(), streamRead })
            check(await fetchDownload(port, 'dw', 'f1', { timeoutMs: 4000, settleMs: 80 }))
            assert.strict.deepEqual(nRead, 1, 'destroy 須只讀一次')
            assert.strict.deepEqual(first.n(), 1, '判定過之值須呼叫一次')
            assert.strict.deepEqual(nSecond, 0)
            assert.ok(selves.length === 1 && selves[0] === streamRead, 'destroy 須以串流物件為接收者')
        })

    })

})
