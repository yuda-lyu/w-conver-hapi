import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { fork } from 'child_process'
import { fileURLToPath } from 'url'
import Hapi from '@hapi/hapi'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import obj2u8arr from 'wsemi/src/obj2u8arr.mjs'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'


/**
 * api: 等候 verifyConn 所回 Promise 之時限(opt.checkTimeoutMs; 規則帳本 R12)
 *
 *   逾時視為不通過: permission denied + 恰一則 error 事件, 不觸發任何應用端事件; 其後才得到之結果不採用
 *   同步函數不受影響(執行中無法中斷); 於時限內落定者之結果與事件文字不變
 *   回傳值不是布林者一律等候, 不看其型別標籤(Promise、其子類別、帶自訂標籤者與 thenable 皆同); 等得恰為 true 才放行; 回傳布林者不等候
 *
 * 修正前無時限: verifyConn 回永不落定之 Promise 時, 請求永久懸置且 0 則事件
 */
describe('api-verifyTimeout', function() {
    this.timeout(60000)

    let fd = './test/_tmp/api-verifyTimeout'
    let setTimeoutOrig = globalThis.setTimeout //防懸置之上限用之, 不受末案之暫時替換影響

    after(function() {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    //reqs, 六條路由之最小合法請求; 成員由伺服器之路由表核對(見下方第一案)
    let octet = { 'content-type': 'application/octet-stream' }
    let json = { 'content-type': 'application/json' }
    let id = 'abcdef0123456789'
    let reqs = {
        '/api/main': { apiType: 'main', method: 'POST', headers: octet, payload: Buffer.from(obj2u8arr({ func: 'f', input: {} })) },
        '/api/ulctr': { apiType: 'upload-controller', method: 'POST', headers: json, payload: JSON.stringify({ mode: 'check-total-hash', fileHash: id, filename: 'a', fileSize: 1 }) },
        '/api/slc': { apiType: 'upload-slice', method: 'POST', headers: { ...octet, 'chunk-index': '0', 'chunk-total': '1', 'package-id': id }, payload: Buffer.from('a') },
        '/api/dwgfn': { apiType: 'download-get-filename', method: 'POST', headers: json, payload: JSON.stringify({ fileId: 'a' }) },
        '/api/dw': { apiType: 'download', method: 'POST', headers: json, payload: JSON.stringify({ fileId: 'a' }) },
        '/api/dwgf': { apiType: 'download-get-file', method: 'GET', query: '?fileId=a&token=t', denied: 403 },
    }

    let mk = async(o) => {
        let hs = Hapi.server()
        let st = { hs, evs: [], apps: [] }
        let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: fd, delayForSlice: 0, funLog: () => {}, ...o })
        wsv.on('error', (e) => st.evs.push(e))
        wsv.on('handler', (d) => st.apps.push(d.api))
        wsv.on('execute', (func, input, pm) => {
            st.apps.push('execute')
            pm.resolve({ ok: 1 })
        })
        wsv.on('upload', (input, pm) => {
            st.apps.push('upload')
            pm.resolve({ ok: 1 })
        })
        wsv.on('download', (input, pm) => {
            st.apps.push('download')
            pm.resolve({ streamRead: Buffer.from('abc'), filename: 'a.txt', fileSize: 3, fileType: 'text/plain' })
        })
        await wsv.ready
        st.send = async(url) => {
            let q = reqs[url]
            let timer = null
            try {
                let r = await Promise.race([
                    hs.inject({ method: q.method, url: `${url}${q.query || ''}`, headers: { authorization: 'Bearer t', ...q.headers }, payload: q.payload }),
                    new Promise((resolve) => {
                        timer = setTimeoutOrig(() => resolve(null), 10000) //防懸置之上限(修正前永不回應)
                    }),
                ])
                return r === null ? 'no response' : { status: r.statusCode, out: u8arr2obj(new Uint8Array(r.rawPayload)) }
            }
            finally {
                clearTimeout(timer)
            }
        }
        return st
    }
    let deniedOf = (url) => ({ status: reqs[url].denied || 200, out: { error: 'permission denied' } })

    //settle, 讓已落定之 Promise 與隨後之 unhandledRejection 皆有機會發生
    let settle = async() => {
        for (let i = 0; i < 5; i++) {
            await new Promise((resolve) => setImmediate(resolve))
        }
    }

    it('案例涵蓋伺服器之全部路由', async function() {
        let { hs } = await mk({ verifyConn: () => true })
        assert.deepEqual(hs.table().map((r) => r.path).sort(), Object.keys(reqs).sort())
    })

    for (let url of Object.keys(reqs)) {
        it(`${url}: verifyConn 回永不落定之 Promise 者, 逾時即 permission denied, 恰一則事件, 不觸發應用端`, async function() {
            let st = await mk({ checkTimeoutMs: 20, verifyConn: () => new Promise(() => {}) })
            assert.deepEqual(await st.send(url), deniedOf(url))
            assert.deepEqual(st.evs, [`verifyConn error for apiType[${reqs[url].apiType}]: timeout[20ms]`])
            assert.deepEqual(st.apps, [])
        })
    }

    it('逾時後才落定者(true 或 reject): 不放行、無額外事件、無未處理之 rejection', async function() {
        let unhandled = []
        let onUnhandled = (reason) => unhandled.push(reason)
        process.on('unhandledRejection', onUnhandled)
        try {
            for (let late of [(g) => g.resolve(true), (g) => g.reject(new Error('late'))]) {
                let g = null
                let st = await mk({
                    checkTimeoutMs: 20,
                    verifyConn: () => new Promise((resolve, reject) => {
                        g = { resolve, reject }
                    })
                })
                assert.deepEqual(await st.send('/api/main'), deniedOf('/api/main'))
                late(g)
                await settle()
                assert.deepEqual(st.evs, ['verifyConn error for apiType[main]: timeout[20ms]'])
                assert.deepEqual(st.apps, [])
            }
            assert.deepEqual(unhandled, [])
        }
        finally {
            process.off('unhandledRejection', onUnhandled)
        }
    })

    it('同步函數不受時限影響: 執行時間超過時限仍依其回傳值判定', async function() {
        let busy = () => {
            let t = Date.now()
            while (Date.now() - t < 30) {
                t += 0 //同步占用, 時限(1ms)無從中斷
            }
        }
        for (let [v, pass] of [[true, true], [false, false], ['true', false]]) {
            let st = await mk({
                checkTimeoutMs: 1,
                verifyConn: () => {
                    busy()
                    return v
                }
            })
            let r = await st.send('/api/main')
            assert.deepEqual(pass ? r.out.success.output : r.out, pass ? { ok: 1 } : { error: 'permission denied' })
            assert.deepEqual(st.evs, [])
        }
    })

    it('於時限內落定者: 只認 true, reject 者之事件文字不變(含 reason 為 cancelled 者)', async function() {
        for (let [v, pass] of [[true, true], [false, false], [1, false], [undefined, false]]) {
            let st = await mk({ verifyConn: async() => v })
            let r = await st.send('/api/main')
            assert.deepEqual(pass ? r.out.success.output : r.out, pass ? { ok: 1 } : { error: 'permission denied' })
            assert.deepEqual(st.evs, [])
        }
        for (let reason of [new Error('boom'), 'cancelled', { reason: 'cancelled' }, { message: 'm', reason: 'cancelled' }]) {
            let st = await mk({ verifyConn: () => Promise.reject(reason) })
            assert.deepEqual(await st.send('/api/main'), deniedOf('/api/main'))
            assert.deepEqual(st.evs, [`verifyConn error for apiType[main]: ${getErrorMessage(reason)}`])
        }
    })

    //以子行程起伺服器(見 tools/verifyServer.mjs): 未處理之拒絕會使行程結束, 須於獨立之行程驗其仍在執行
    describe('回傳值之各種形式', function() {
        let ms = 200
        let sv = null
        let t = `timeout[${ms}ms]`

        let start = async() => {
            let fp = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools', 'verifyServer.mjs')
            let cp = fork(fp, [], { env: { ...process.env, W_FD: fd, W_MS: String(ms) }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced', windowsHide: true })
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
            sv = s
            assert.deepEqual(await s.ask(), { ready: true })
        }

        beforeEach(async function() {
            if (sv === null || !sv.alive) {
                await start()
            }
        })

        after(async function() {
            if (sv !== null) {
                await sv.stop()
            }
        })

        let ask = (kind, url = '/api/main') => {
            let q = reqs[url]
            return sv.ask({ kind, req: { method: q.method, url: `${url}${q.query || ''}`, headers: { authorization: 'Bearer t', ...q.headers }, payload: q.payload } })
        }

        //denied, 不通過者: 錯誤封包, 不觸發應用端; reason 為 null 者 0 則 error 事件, 其餘恰一則; 其後之請求照常(行程未結束)
        let denied = async(kind, reason, url = '/api/main') => {
            assert.deepEqual(await ask(kind, url), { ...deniedOf(url), evs: reason === null ? [] : [`verifyConn error for apiType[${reqs[url].apiType}]: ${reason}`], apps: [] })
            assert.deepEqual((await ask('sync-true')).out.success.output, { ok: 1 })
            assert.equal(sv.alive, true)
        }

        for (let kind of ['sync-true', 'native-true', 'tag-true', 'tag-later', 'sub-true', 'subtag-true', 'then-true', 'then-later']) {
            it(`${kind}: 放行, 0 則事件`, async function() {
                let r = await ask(kind)
                assert.deepEqual([r.status, r.out.success && r.out.success.output, r.evs, r.apps], [200, { ok: 1 }, [], ['apiMain']])
            })
        }

        for (let kind of ['tag-false', 'tag-one', 'sub-false', 'subtag-false', 'then-false', 'then-one', 'sync-false', 'sync-one', 'sync-string', 'sync-object', 'sync-undefined', 'sync-null', 'sync-function', 'sync-then-value']) {
            it(`${kind}: 不通過, 0 則事件`, async function() {
                await denied(kind, null)
            })
        }

        for (let kind of ['native-reject', 'tag-reject', 'sub-reject', 'subtag-reject', 'then-reject', 'then-throw', 'then-trap']) {
            it(`${kind}: 不通過, 恰一則事件, 其後之請求照常`, async function() {
                await denied(kind, 'canary')
            })
        }

        for (let kind of ['tag-never', 'then-never']) {
            it(`${kind}: 逾時即不通過, 恰一則事件`, async function() {
                await denied(kind, t)
            })
        }

        it('revoked: 不通過, 恰一則事件, 其後之請求照常', async function() {
            let r = await ask('revoked')
            assert.deepEqual([r.out, r.evs.length, r.apps], [{ error: 'permission denied' }, 1, []])
            assert.equal(r.evs[0].startsWith('verifyConn error for apiType[main]: '), true, r.evs[0])
            assert.deepEqual((await ask('sync-true')).out.success.output, { ok: 1 })
        })

        for (let url of Object.keys(reqs)) {
            it(`${url}: 帶自訂標籤者與 thenable 皆照其結果處置`, async function() {
                for (let kind of ['tag-true', 'then-true']) {
                    let r = await ask(kind, url)
                    assert.deepEqual([r.status, r.out.error === 'permission denied', r.evs, r.apps.length], [200, false, [], 1], kind)
                }
                await denied('tag-reject', 'canary', url)
                await denied('then-reject', 'canary', url)
            })
        }

        it('對照: 應用端自行產生而未交給本套件之拒絕, 其子行程不再回應', async function() {
            await assert.rejects(ask('own'))
            assert.notEqual(await sv.closed, 0)
        })
    })

    it('回傳布林者不等候: 不起時限之計時器; 其餘者皆起', async function() {
        for (let [v, exp] of [[true, 0], [false, 0], [1, 1], [Promise.resolve(true), 1]]) {
            let st = await mk({ checkTimeoutMs: 4321, verifyConn: () => v })
            let n = 0
            globalThis.setTimeout = (f, ms, ...a) => {
                n += ms === 4321 ? 1 : 0
                return setTimeoutOrig(f, ms, ...a)
            }
            try {
                await st.send('/api/main')
            }
            finally {
                globalThis.setTimeout = setTimeoutOrig
            }
            assert.equal(n, exp, String(v))
        }
    })

    it('採用之時限: 給定值(含數字字串)照用, 未給或無效者為 10000', async function() {
        for (let [v, exp] of [[250, 250], ['250', 250], [1, 1], [2147483647, 2147483647], [undefined, 10000], [null, 10000], [0, 10000], [-1, 10000], [1.5, 10000], ['x', 10000], ['0x10', 10000], [2147483648, 10000], [Infinity, 10000], [true, 10000]]) {
            let st = await mk({ checkTimeoutMs: v, verifyConn: () => new Promise(() => {}) })
            let ds = []
            globalThis.setTimeout = (f, ms, ...a) => {
                ds.push(ms)
                return setTimeoutOrig(f, ms === exp ? 0 : ms, ...a) //不實際等待
            }
            try {
                assert.deepEqual(await st.send('/api/main'), deniedOf('/api/main'), String(v))
            }
            finally {
                globalThis.setTimeout = setTimeoutOrig
            }
            assert.deepEqual(st.evs, [`verifyConn error for apiType[main]: timeout[${exp}ms]`], String(v))
            assert.equal(ds.includes(exp), true, `${v}: ${JSON.stringify(ds)}`)
        }
    })

})
