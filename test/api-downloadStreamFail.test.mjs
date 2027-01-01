import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { fork } from 'child_process'
import { fileURLToPath } from 'url'
import w from 'wsemi'
import axes from './tools/api-axes.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts
let { downloadRoutes, downloadRouteKeys } = axes


/**
 * api: 應用端交出之串流開啟或關閉失敗時, 服務照常(規則帳本 R40)
 *
 *   取檔名(/dwgfn)與 HEAD: 回應與 error 事件同正常之串流
 *   回錯誤封包者(三條下載路由與 HEAD, 欄位無效、欄位讀取時拋錯): 回應與 error 事件同正常之串流
 *   下載本體(/dwgf 與 /dw): 其後之請求照常
 *   串流之 on、destroy 不可讀、不是函數、拋錯或回傳拒絕之 Promise 者: 回應同正常之串流, 串流仍由本套件關閉(檔案之串流自身關閉時亦取用 on, 其 on 不可讀者無從關閉, 不斷言)
 *   on 不可用或呼叫後沒有掛上者, 其監聽仍恰掛一個; 照常掛上者不重複掛; on 只讀一次
 *   pipe 不可讀者亦照常服務, 並由本套件關閉
 *   應用端交出之時點(監聽器內、計時器內、交出 Promise、再次交出)不影響上列各項
 *   再次交出或拒絕後才交出者, 其值不採用而其串流由本套件關閉; 與採用者為同一串流者不受影響
 *   streamRead 只讀一次, 讀得者沿用到底; 同一串流重複交出者, 其 error 監聽數不增加
 *
 * 伺服器以子行程起(見 tools/streamServer.mjs); 每案皆等串流關閉後, 確認其後之請求得正確回應
 * 子行程沿用本行程之 NODE_OPTIONS; 「對照」一節為未經本套件處置之同一種串流, 用以確認本檔有鑑別力
 */
describe('api-downloadStreamFail', function() {
    this.timeout(60000)

    let port = portOf('api-downloadStreamFail')
    let fd = './test/_tmp/api-downloadStreamFail'
    let kinds = ['missing', 'open-later', 'close']
    let sv = null

    //sites, 三條下載路由與 HEAD; body 為是否送出串流之內容, state 為是否檢核串流之狀態(已關閉者為錯誤封包)
    let sites = [
        ...downloadRouteKeys().map((k) => ({ name: k, k, body: downloadRoutes[k].body === 'stream', state: downloadRoutes[k].stages.includes('state') })),
        { name: 'dwgf HEAD', k: 'dwgf', method: 'HEAD', body: false, state: true },
    ]

    //start, 起伺服器子行程
    let start = async() => {
        let fp = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools', 'streamServer.mjs')
        let cp = fork(fp, [], { env: { ...process.env, W_PORT: String(port), W_FD: fd }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
        let s = { alive: true }
        s.closed = new Promise((resolve) => cp.once('close', (code) => {
            s.alive = false
            resolve(code)
        }))
        s.ask = (cmd) => new Promise((resolve, reject) => {
            cp.once('message', resolve)
            s.closed.then((code) => reject(new Error(`子行程已結束, 離開碼[${code}]`)))
            if (cmd) {
                cp.send(cmd, () => {})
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
        await sv.ask('reset')
    })

    after(async function() {
        if (sv !== null) {
            await sv.stop()
        }
        fs.rmSync(fd, { recursive: true, force: true })
    })

    //send, 送出請求, 取狀態碼、標頭(不計 date)與本體; 回應中斷者為 null
    let send = async(k, fileId, method) => {
        let { url, init } = downloadRoutes[k].requestOf(port, fileId)
        try {
            let r = await fetch(url, { ...init, method: method || init.method, signal: AbortSignal.timeout(10000) })
            let headers = Object.fromEntries(r.headers)
            delete headers.date
            return { status: r.status, headers, body: Buffer.from(await r.arrayBuffer()).toString('latin1') }
        }
        catch (err) {
            return null
        }
    }

    //cell, 送出一次請求並等應用端交出之 opt.n 個串流(預設 1)皆關閉(opt.bClose 為 false 者只等其交出), 再確認其後之請求得正確回應; 回傳該次之回應與 error 事件(事件所帶之 fileId 以 <id> 代之)
    let cell = async(k, fileId, method, { n = 1, bClose = true } = {}) => {
        await sv.ask('reset')
        let r = await send(k, fileId, method)
        let st = null
        for (let i = 0; i < 1000; i++) {
            st = (await sv.ask('stat')).stat
            if (st.nOpen === n && (st.nClose === n || !bClose)) {
                break
            }
            await w.delay(10)
        }
        assert.deepEqual([st.nOpen, bClose ? st.nClose : n], [n, n], '應用端交出之串流須關閉')
        let next = await send('dwgfn', 'ok/plain')
        assert.equal(next.status, 200)
        assert.deepEqual(w.u8arr2obj(new Uint8Array(Buffer.from(next.body, 'latin1'))), { success: { filename: 'f.bin' } })
        return { r, evs: st.evs.map((e) => e.split(fileId).join('<id>')) }
    }

    //same, 各種串流之回應與 error 事件須同正常之串流
    let same = (label, k, shape, method, chk) => {
        for (let [i, kind] of kinds.entries()) {
            it(`${label} #${i + 1}`, async function() {
                let ref = await cell(k, `ok/${shape}`, method)
                chk(ref)
                assert.deepEqual(await cell(k, `${kind}/${shape}`, method), ref)
            })
        }
    }

    describe('回應同正常之串流: 取檔名', function() {
        same('dwgfn', 'dwgfn', 'plain', undefined, (ref) => {
            assert.equal(ref.r.status, 200)
            assert.deepEqual(w.u8arr2obj(new Uint8Array(Buffer.from(ref.r.body, 'latin1'))), { success: { filename: 'f.bin' } })
            assert.deepEqual(ref.evs, [])
        })
    })

    describe('回應同正常之串流: HEAD', function() {
        same('dwgf', 'dwgf', 'plain', 'HEAD', (ref) => {
            assert.equal(ref.r.status, 200)
            assert.equal(ref.r.headers['content-length'], '10')
            assert.equal(ref.r.body, '')
            assert.deepEqual(ref.evs, [])
        })
    })

    describe('回應同正常之串流: 回錯誤封包者', function() {
        for (let shape of ['bad', 'trap']) {
            for (let k of downloadRouteKeys()) {
                same(`${k} ${shape}`, k, shape, undefined, (ref) => {
                    assert.equal(ref.r.status, downloadRoutes[k].errorStatus.output)
                    assert.equal(ref.evs.length, 1, JSON.stringify(ref.evs))
                })
            }
            same(`dwgf HEAD ${shape}`, 'dwgf', shape, 'HEAD', (ref) => {
                assert.equal(ref.r.status, downloadRoutes.dwgf.errorStatus.output)
                assert.equal(ref.evs.length, 1, JSON.stringify(ref.evs))
            })
        }
    })

    describe('下載本體: 其後之請求照常', function() {
        for (let k of downloadRouteKeys({ dwgfn: '只回檔名, 不送本體, 由上方之取檔名涵蓋' })) {
            for (let [i, kind] of kinds.entries()) {
                it(`${k} #${i + 1}`, async function() {
                    assert.equal((await cell(k, 'ok/plain')).r.body, '0123456789')
                    await cell(k, `${kind}/plain`)
                })
            }
        }
    })

    //檔案之串流關閉時自行使用其 on, on 不可讀者無從關閉, 故不斷言其關閉
    describe('串流之方法異常者: 回應同正常之串流, 仍由本套件關閉', function() {
        for (let s of sites.filter((v) => !v.body)) {
            for (let kind of ['file:on-trap', 'ok:on-trap', 'ok:on-nofn', 'ok:on-throw', 'ok:on-async', 'ok:on-tag', 'ok:on-late', 'ok:on-wrap', 'ok:destroy-async', 'ok:destroy-tag', 'ok:destroy-throw', 'ok:on-thenable', 'ok:destroy-thenable', 'ok:destroy-then-trap', 'ok:then-own']) {
                it(`${s.name} ${kind}`, async function() {
                    let ref = await cell(s.k, 'ok/plain', s.method)
                    assert.deepEqual(await cell(s.k, `${kind}/plain`, s.method, { bClose: kind !== 'file:on-trap' }), ref)
                })
            }
        }
        for (let s of sites.filter((v) => !v.body)) {
            it(`${s.name} ok:then-own: 串流自身之 then 不被呼叫`, async function() {
                await cell(s.k, 'ok:then-own/plain', s.method)
                await w.delay(20) //否定觀察窗, 非同步點: then 若被取用, 於微任務內即呼叫
                let st = (await sv.ask('stat')).stat
                assert.deepEqual([st.nThen, st.nListen], [0, 1])
            })
        }
        it('dwgf HEAD ok:pipe-trap', async function() {
            let ref = await cell('dwgf', 'ok/plain', 'HEAD')
            assert.deepEqual(await cell('dwgf', 'ok:pipe-trap/plain', 'HEAD'), ref)
        })
    })

    describe('串流之 pipe 不可讀而開啟失敗者: 不送本體者回應同正常之串流, 送本體者恰一則 error 事件', function() {
        for (let s of sites) {
            it(s.name, async function() {
                let c = await cell(s.k, 'missing:pipe-trap/plain', s.method)
                if (s.body) {
                    assert.equal(c.r.status, downloadRoutes[s.k].errorStatus.output)
                    assert.equal(c.evs.length, 1, JSON.stringify(c.evs))
                    return
                }
                assert.deepEqual(c, await cell(s.k, 'ok/plain', s.method))
            })
        }
    })

    describe('串流之 on 不可用而關閉或開啟失敗者: 其回應同 on 可用之同一種串流, 仍由本套件關閉', function() {
        let faults = ['on-trap', 'on-nofn', 'on-throw', 'on-async', 'on-late']
        for (let s of sites.filter((v) => !v.body)) {
            for (let fault of faults) {
                it(`${s.name} close:${fault}`, async function() {
                    let ref = await cell(s.k, 'ok/plain', s.method)
                    assert.deepEqual(await cell(s.k, `close:${fault}/plain`, s.method), ref)
                })
            }
        }

        //送出本體者由 stream.pipeline 取用 on, on 拋錯或不是函數者無從送出
        for (let s of sites.filter((v) => v.body)) {
            for (let fault of ['on-trap', 'on-nofn', 'on-throw']) {
                it(`${s.name} close:${fault}: 錯誤封包與恰一則 error 事件`, async function() {
                    let c = await cell(s.k, `close:${fault}/plain`, s.method)
                    assert.equal(c.r.status, downloadRoutes[s.k].errorStatus.output)
                    assert.equal(c.evs.length, 1, JSON.stringify(c.evs))
                })
            }
        }
        for (let s of sites) {
            for (let shape of ['bad', 'trap']) {
                it(`${s.name} close:on-trap ${shape}`, async function() {
                    let ref = await cell(s.k, `ok/${shape}`, s.method)
                    assert.equal(ref.evs.length, 1, JSON.stringify(ref.evs))
                    assert.deepEqual(await cell(s.k, `close:on-trap/${shape}`, s.method), ref)
                })
            }
            for (let fault of faults) {
                it(`${s.name} open-now:${fault} 於計時器內交出`, async function() {
                    let ref = await cell(s.k, `${s.state ? 'open-now' : 'ok'}/plain/later`, s.method)
                    assert.equal(ref.evs.length, s.state ? 1 : 0, JSON.stringify(ref.evs))
                    assert.deepEqual(await cell(s.k, `open-now:${fault}/plain/later`, s.method), ref)
                })
            }
        }
    })

    describe('error 監聽: 不論 on 可用與否皆恰掛一個, 照常掛上者不重複掛; on 只讀一次', function() {
        for (let s of sites.filter((v) => !v.body)) {
            for (let [kind, n] of [['ok', 1], ['ok:on-wrap', 1], ['ok:on-trap', 1], ['ok:on-nofn', 1], ['ok:on-throw', 1], ['ok:on-async', 1], ['ok:on-tag', 1], ['ok:on-own', 2]]) {
                it(`${s.name} ${kind}: ${n}`, async function() {
                    assert.equal((await send(s.k, `${kind}/plain`, s.method)).status, 200)
                    assert.equal((await sv.ask('stat')).stat.nListen, n)
                })
            }
            it(`${s.name} on 只讀一次`, async function() {
                assert.equal((await send(s.k, 'ok:on-count/plain', s.method)).status, 200)
                let st = (await sv.ask('stat')).stat
                assert.deepEqual([st.nOnRead, st.nListen], [1, 1])
            })
        }
        it('dwgfn 原型不可讀者仍經其 on 掛上', async function() {
            assert.equal((await send('dwgfn', 'ok:proto-trap/plain')).status, 200)
            assert.equal((await sv.ask('stat')).stat.nListen, 1)
        })
    })

    describe('串流之 pipe 不可讀而可開啟者: 由本套件關閉', function() {
        for (let s of sites) {
            it(`${s.name}: ${s.body ? '錯誤封包與恰一則 error 事件' : '回應同正常之串流'}`, async function() {
                let c = await cell(s.k, 'file:pipe-trap/plain', s.method)
                if (s.body) {
                    assert.equal(c.r.status, downloadRoutes[s.k].errorStatus.output)
                    assert.equal(c.evs.length, 1, JSON.stringify(c.evs))
                    return
                }
                assert.deepEqual(c, await cell(s.k, 'ok/plain', s.method))
            })
            for (let shape of ['bad', 'trap']) {
                it(`${s.name} ${shape}: 回應同正常之串流`, async function() {
                    let ref = await cell(s.k, `ok/${shape}`, s.method)
                    assert.equal(ref.evs.length, 1, JSON.stringify(ref.evs))
                    assert.deepEqual(await cell(s.k, `file:pipe-trap/${shape}`, s.method), ref)
                })
            }

            //原型亦不可讀者無從判定為串流, 不關閉
            it(`${s.name} 原型亦不可讀: ${s.state ? '錯誤封包與恰一則 error 事件' : '回應同正常之串流'}`, async function() {
                let c = await cell(s.k, 'ok:proto-trap/plain', s.method, { bClose: false })
                if (s.state) {
                    assert.equal(c.r.status, downloadRoutes[s.k].errorStatus.output)
                    assert.equal(c.evs.length, 1, JSON.stringify(c.evs))
                    return
                }
                assert.deepEqual(c, await cell(s.k, 'ok/plain', s.method))
            })
        }
    })

    describe('於計時器內交出而立即開啟失敗者: 取檔名者回應同正常之串流, 其餘(檢核串流之狀態者)為錯誤封包與恰一則 error 事件', function() {
        for (let s of sites) {
            for (let kind of ['open-now', 'aborted']) {
                it(`${s.name} ${kind}`, async function() {
                    let c = await cell(s.k, `${kind}/plain/later`, s.method)
                    if (s.state) {
                        assert.equal(c.r.status, downloadRoutes[s.k].errorStatus.output)
                        assert.equal(c.evs.length, 1, JSON.stringify(c.evs))
                        return
                    }
                    assert.deepEqual(c, await cell(s.k, 'ok/plain/later', s.method))
                })
            }
        }
    })

    describe('streamRead 只讀一次, 讀得者沿用到底', function() {
        //每次讀取皆得新串流: 讀兩次者, 交出之串流數即為 2 而不合 cell 之斷言
        for (let s of sites) {
            for (let hand of ['now', 'later', 'promise']) {
                it(`${s.name} ${hand}`, async function() {
                    let ref = await cell(s.k, 'ok/plain', s.method)
                    assert.equal(ref.r.status, 200)
                    assert.deepEqual(await cell(s.k, `ok/getter/${hand}`, s.method), ref)
                })
            }
        }
    })

    describe('再次交出者不作用, 其串流開啟失敗時服務照常', function() {
        for (let s of sites) {
            it(s.name, async function() {
                let ref = await cell(s.k, 'ok/plain', s.method)
                assert.deepEqual(await cell(s.k, 'open-now/plain/again', s.method, { n: 2 }), ref)
            })
        }
    })

    describe('再次交出者之值不採用, 其串流由本套件關閉', function() {
        for (let s of sites) {
            for (let id of ['file/plain/again', 'file/plain/again-sync', 'file/plain/again-promise', 'file:pipe-trap/plain/again', 'close/plain/again', 'close:on-trap/plain/again-sync']) {
                it(`${s.name} ${id}`, async function() {
                    let ref = await cell(s.k, 'ok/plain', s.method)
                    assert.equal(ref.r.status, 200)
                    assert.deepEqual(await cell(s.k, id, s.method, { n: 2 }), ref)
                })
            }

            it(`${s.name} 再次交出者不是串流: 不呼叫其 destroy`, async function() {
                let ref = await cell(s.k, 'ok/plain', s.method)
                assert.deepEqual(await cell(s.k, 'object/plain/again-sync', s.method), ref)
                await send(s.k, 'object/plain/again-sync', s.method)
                assert.equal((await sv.ask('stat')).stat.nBad, 0)
            })

            it(`${s.name} 再次交出拒絕之 Promise`, async function() {
                let ref = await cell(s.k, 'ok/plain', s.method)
                assert.deepEqual(await cell(s.k, 'ok/plain/again-reject', s.method), ref)
            })
        }
    })

    describe('再次交出者帶同一串流: 採用者不受影響', function() {
        for (let s of sites) {
            for (let hand of ['same', 'same-promise']) {
                it(`${s.name} ${hand}`, async function() {
                    let ref = await cell(s.k, 'ok/plain', s.method)
                    assert.equal(ref.r.status, 200)
                    assert.equal(ref.r.body === '0123456789', s.body)
                    assert.deepEqual(await cell(s.k, `ok/plain/${hand}`, s.method), ref)
                })
            }
        }
    })

    describe('拒絕後才交出者之值不採用, 其串流由本套件關閉', function() {
        for (let s of sites) {
            for (let id of ['file/plain/refused', 'file/plain/refused-promise', 'close/plain/refused']) {
                it(`${s.name} ${id}`, async function() {
                    let ref = await cell(s.k, 'ok/plain/refuse', s.method, { n: 0 })
                    assert.equal(ref.r.status, downloadRoutes[s.k].errorStatus.app)
                    assert.deepEqual(ref.evs, [])
                    assert.deepEqual(await cell(s.k, id, s.method), ref)
                })
            }
        }
    })

    //對照: 應用端自行關閉而未交給本套件之同一種串流, 其 on 不可用者即沒有監聽
    describe('對照: 未交給本套件處置之同一種串流', function() {
        for (let kind of ['close:on-trap', 'close:on-nofn', 'close:on-throw', 'ok:on-async', 'ok:on-tag', 'ok:destroy-tag']) {
            it(kind, async function() {
                await send('dwgfn', `${kind}/plain/own`)
                assert.notEqual(await sv.closed, 0)
            })
        }
        it('on 可用者: close', async function() {
            let ref = await cell('dwgfn', 'ok/plain')
            assert.deepEqual(await cell('dwgfn', 'close/plain/own', undefined, { n: 2 }), ref)
        })
    })

    describe('同一串流重複交出者, 其 error 監聽數不增加', function() {
        for (let s of sites) {
            it(s.name, async function() {
                await send(s.k, 'gone/plain', s.method)
                let a = (await sv.ask('stat')).stat
                for (let i = 0; i < 12; i++) {
                    await send(s.k, 'gone/plain', s.method)
                }
                let b = (await sv.ask('stat')).stat
                assert.deepEqual([b.nOpen - a.nOpen, b.nListen, b.nWarn], [12, a.nListen, 0])
            })
        }
    })

})
