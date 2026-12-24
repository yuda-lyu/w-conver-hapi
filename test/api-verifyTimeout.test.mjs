import assert from 'assert/strict'
import fs from 'fs'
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

    it('Promise 以外之 thenable 照舊視為其他值而不通過, 0 則事件', async function() {
        let st = await mk({ verifyConn: () => ({ then: (resolve) => resolve(true) }) })
        assert.deepEqual(await st.send('/api/main'), deniedOf('/api/main'))
        assert.deepEqual(st.evs, [])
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
