import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { Readable } from 'stream'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import mmg from '../src/managerMergeSlices.mjs'
import wPorts from './tools/ports.mjs'


let { portOf } = wPorts


/**
 * api: 應用端結果於序列化後會消失者、讀取即拋錯者之處置(帳本 R6、R5); 型別陣列之傳送
 *
 * 契約:
 *   - 協定欄位一律存在: 值帶 toJSON 而其回傳 undefined、函數或 Symbol 者, 同應用端回傳 undefined, 對端收到 null; execute、upload(合併完成與整檔已存在兩路)、拒絕值、儲存之結果一致, 0 則事件
 *   - toJSON 於一次呼叫內之執行次數為 1; toJSON 拋錯者為[不能序列化](一則事件)
 *   - 以 pm.resolve 直接交出「讀取 then 即拋錯」之值者為[不能序列化]: 固定訊息、伺服器恰一則事件; 應用端以 Promise 拒絕者照舊原樣交出而 0 則事件
 *   - 各種型別陣列、ArrayBuffer、DataView、Buffer 原樣傳送
 */
describe('api-vanishingOutput', function() {
    this.timeout(60000)

    let port = portOf('api-vanishingOutput')
    let fdRoot = path.resolve('./test/_tmp/api-vanishingOutput')
    let fdUp = path.join(fdRoot, 'up')
    let ws = null
    let wo = null
    let evS = []
    let evC = []
    let act = null //act, 應用端之處置: (kind, input, pm)=>{}
    let n = 0

    let settle = (p) => p.then((v) => ({ ok: v }), (e) => ({ err: e }))
    let ulctr = async(body) => {
        let r = await fetch(`http://127.0.0.1:${port}/api/ulctr`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        return w.u8arr2obj(new Uint8Array(await r.arrayBuffer()))
    }

    //genBuf, 每案各用不同內容, 使上傳不去重
    let genBuf = () => {
        n += 1
        return Buffer.from(`content-${n}-${'x'.repeat(n)}`)
    }

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        ws = new WConverhpServer({ port, useInert: false, pathUploadTemp: fdUp, delayForSlice: 0, verifyConn: () => true, funLog: () => {} })
        ws.on('error', (e) => evS.push(e))
        ws.on('execute', (func, input, pm) => act('execute', input, pm))
        ws.on('upload', (input, pm) => act('upload', input, pm))
        ws.on('download', (input, pm) => act('download', input, pm))
        assert.deepEqual(await ws.ready, true)
        wo = new WConverhpClient({ url: `http://127.0.0.1:${port}`, retryMain: 0, retryUpload: 0, retryDownload: 0, funLog: () => {} })
        wo.on('error', (e) => evC.push(e))
    })

    beforeEach(function() {
        evS.length = 0
        evC.length = 0
        act = null
    })

    after(async function() {
        await ws.stop()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    //genVal, 帶 toJSON 之值與其執行次數、所收到之鍵名
    let genVal = (f) => {
        let c = { n: 0, keys: [] }
        let v = {
            a: 1,
            toJSON(key) {
                c.n += 1
                c.keys.push(key)
                assert.equal(this, v) //以原物件為接收者
                return f()
            },
        }
        return { c, v }
    }
    class FromProto {
        toJSON() {
            return undefined
        }
    }
    let vanish = {
        'toJSON 回傳 undefined': () => genVal(() => undefined),
        'toJSON 回傳函數': () => genVal(() => () => 1),
        'toJSON 回傳 Symbol': () => genVal(() => Symbol('x')),
        '原型上之 toJSON 回傳 undefined': () => ({ c: null, v: new FromProto() }),
    }
    for (let [name, gen] of Object.entries(vanish)) {

        it(`execute / ${name}: 前端收到 null, 兩端 0 則事件, toJSON 執行 1 次`, async function() {
            let { c, v } = gen()
            act = (kind, input, pm) => pm.resolve(v)
            assert.deepEqual(await settle(wo.execute('f', 1)), { ok: null })
            assert.deepEqual([evS, evC], [[], []])
            if (c) {
                assert.deepEqual([c.n, c.keys], [1, ['output']])
            }
        })

        it(`execute 之拒絕值 / ${name}: 前端以 null 拒絕, 伺服器 0 則事件`, async function() {
            let { v } = gen()
            act = (kind, input, pm) => pm.reject(v)
            assert.deepEqual(await settle(wo.execute('f', 1)), { err: null })
            assert.deepEqual([evS, evC], [[], [null]])
        })

        it(`upload / ${name}: 合併完成者收到 null 而儲存之結果為 null(重送查詢得同一結果, 應用端不再被呼叫); 整檔已存在者亦為 null`, async function() {
            let { c, v } = gen()
            let calls = 0
            act = (kind, input, pm) => {
                calls += 1
                pm.resolve(v)
            }
            let buf = genBuf()
            let h = await w.getFileXxHash(new Blob([buf]))
            assert.deepEqual(await settle(wo.upload('a.bin', buf)), { ok: null })
            let fns = fs.readdirSync(fdUp).filter((x) => x.startsWith(h) && x.endsWith('.ro'))
            assert.deepEqual(fns.length, 1)
            assert.deepEqual(w.u8arr2obj(new Uint8Array(fs.readFileSync(path.join(fdUp, fns[0])))), { ro: null })
            if (c) {
                assert.deepEqual([c.n, c.keys], [1, ['ro']])
            }
            let seg = fns[0].slice(h.length + 2, -3)
            let r = await ulctr({ mode: 'merge-slices-get', fileHash: h, filename: 'a.bin', queueId: `${seg.slice(0, -6)}|${seg.slice(-6)}|${h}` })
            assert.deepEqual([r.success.state, r.success.msg, calls], ['success', null, 1])
            assert.deepEqual(await settle(wo.upload('a.bin', buf)), { ok: null })
            assert.deepEqual(calls, 2)
            assert.deepEqual([evS, evC], [[], []])
        })

    }

    it('toJSON 回傳可序列化之值者照舊: 前端得其回傳值(含 null、陣列、二進位、Date), toJSON 執行 1 次', async function() {
        for (let [f, exp] of [[() => ({ b: 2 }), { b: 2 }], [() => null, null], [() => [1, 'a'], [1, 'a']], [() => new Uint8Array([7, 8]), new Uint8Array([7, 8])], [() => 0, 0], [() => '', '']]) {
            let { c, v } = genVal(f)
            act = (kind, input, pm) => pm.resolve(v)
            assert.deepEqual(await settle(wo.execute('f', 1)), { ok: exp })
            assert.deepEqual(c.n, 1)
        }
        let d = new Date(0)
        act = (kind, input, pm) => pm.resolve(d)
        assert.deepEqual(await settle(wo.execute('f', 1)), { ok: '1970-01-01T00:00:00.000Z' })
        assert.deepEqual([evS, evC], [[], []])
    })

    it('巢狀之鍵值消失者照一般 JSON 之規則(該鍵不存在), 不改為 null', async function() {
        act = (kind, input, pm) => pm.resolve({ a: genVal(() => undefined).v, b: 1 })
        assert.deepEqual(await settle(wo.execute('f', 1)), { ok: { b: 1 } })
    })

    it('toJSON 拋錯、讀取 toJSON 即拋錯、同時帶不可讀之標籤者: 皆為不能序列化, 固定訊息與恰一則事件', async function() {
        for (let v of [
            {
                a: 1,
                get toJSON() {
                    throw new Error('getter boom')
                }
            },
            {
                toJSON() {
                    throw new Error('boom')
                }
            },
            Object.defineProperty({ toJSON: () => undefined }, Symbol.toStringTag, {
                get() {
                    throw new Error('tag boom')
                }
            }),
        ]) {
            evS.length = 0
            act = (kind, input, pm) => pm.resolve(v)
            assert.deepEqual(await settle(wo.execute('f', 1)), { err: 'output can not be serialized' })
            assert.deepEqual(evS.length, 1)
            assert.deepEqual(evS[0].startsWith('execute func[f] output can not be serialized: '), true, evS[0])
        }
    })

    it('合併佇列單獨使用時, 消費函數交回會消失之值者儲存為 null', async function() {
        let fd = path.join(fdRoot, 'alone')
        fs.mkdirSync(fd, { recursive: true })
        let buf = genBuf()
        let h = await w.getFileXxHash(new Blob([buf]))
        for (let [i, f] of [() => new FromProto(), () => () => 1, () => Symbol('x')].entries()) {
            fs.writeFileSync(path.join(fd, h), buf)
            fs.writeFileSync(path.join(fd, `${h}.done`), '')
            let id = `20260101|abcde${i}|${h}`
            let calls = 0
            let opt = {
                funConsume: async() => {
                    calls += 1
                    return f()
                }
            }
            let r1 = await mmg.get(id, fd, opt)
            let r2 = await mmg.get(id, fd, opt)
            assert.deepEqual([r1.state, r1.msg, r2.state, r2.msg, calls], ['success', null, 'success', null, 1])
        }
    })

    //讀取 then 即拋錯之值
    let unreadable = {
        '已撤銷之 Proxy': () => {
            let r = Proxy.revocable({}, {})
            r.revoke()
            return r.proxy
        },
        'get 陷阱拋錯之 Proxy': () => new Proxy({}, {
            get() {
                throw new Error('get boom')
            },
        }),
        'then 為拋錯之存取器': () => ({
            get then() {
                throw new Error('then boom')
            },
        }),
        '函數而 then 為拋錯之存取器': () => Object.defineProperty(() => 1, 'then', {
            get() {
                throw new Error('then boom')
            }
        }),
    }
    //causes, 事件所附之原因, 為讀取時所拋錯誤之訊息(只進事件, 不回前端)
    let causes = {
        '已撤銷之 Proxy': `Cannot perform 'get' on a proxy that has been revoked`,
        'get 陷阱拋錯之 Proxy': 'get boom',
        'then 為拋錯之存取器': 'then boom',
        '函數而 then 為拋錯之存取器': 'then boom',
    }
    for (let [name, gen] of Object.entries(unreadable)) {
        let cause = causes[name]
        it(`pm.resolve 直接交出讀取 then 即拋錯之值 / ${name}: 三種事件皆回固定訊息, 伺服器各恰一則事件`, async function() {
            act = (kind, input, pm) => pm.resolve(gen())
            let run = {
                execute: () => wo.execute('f', 1),
                download: () => wo.download('id', null, { fdDownload: path.join(fdRoot, 'dl') }),
            }
            //msgs, 下載路由對未取得檔案者一律回同一固定訊息
            let msgs = { execute: 'output can not be serialized', download: 'can not get file from fileId' }
            for (let k of Object.keys(run)) {
                evS.length = 0
                evC.length = 0
                assert.deepEqual(await settle(run[k]()), { err: msgs[k] }, k)
                assert.deepEqual(evS, [`event[${k}] output can not be serialized: ${cause}`], k)
                assert.deepEqual(evC, [msgs[k]], k)
            }
            //upload, 首次不合者由前端之輪詢再查, 其後交出可用之值即成功
            evS.length = 0
            evC.length = 0
            let calls = 0
            act = (kind, input, pm) => {
                calls += 1
                pm.resolve(calls === 1 ? gen() : 'second')
            }
            assert.deepEqual(await settle(wo.upload('a.bin', genBuf())), { ok: 'second' })
            assert.deepEqual([calls, evS, evC], [2, [`event[upload] output can not be serialized: ${cause}`], ['output can not be serialized']])
        })
    }

    it('download 直接交出讀取 then 即拋錯之物件而內含可讀串流: 固定訊息、恰一則事件, 其串流由本套件關閉(帳本 R40)', async function() {
        let streamRead = Readable.from([Buffer.from('abc')], { objectMode: false })
        let pmClose = new Promise((resolve) => streamRead.once('close', resolve))
        act = (kind, input, pm) => pm.resolve({
            streamRead,
            filename: 'a.txt',
            fileSize: 3,
            get then() {
                throw new Error('then boom')
            },
        })
        assert.deepEqual(await settle(wo.download('id', null, { fdDownload: path.join(fdRoot, 'dl') })), { err: 'can not get file from fileId' })
        assert.deepEqual([evS.length, evC], [1, ['can not get file from fileId']])
        await w.pmTimeout(pmClose, 5000) //未關閉者於此轉紅, 不等到整案逾時
        assert.deepEqual(streamRead.destroyed, true)
    })

    it('pm.resolve 不給值、給 undefined 或 null: 前端得 null, 兩端 0 則事件', async function() {
        for (let args of [[], [undefined], [null]]) {
            act = (kind, input, pm) => pm.resolve(...args)
            assert.deepEqual(await settle(wo.execute('f', 1)), { ok: null })
        }
        assert.deepEqual([evS, evC], [[], []])
    })

    it('應用端以 Promise 或 thenable 交出者照舊: 解出之值照常採用, 拒絕值原樣交出而伺服器 0 則事件', async function() {
        for (let [out, exp] of [
            [() => Promise.resolve('v1'), { ok: 'v1' }],
            [() => ({ then: (f) => f('v2') }), { ok: 'v2' }],
            [() => Promise.reject('no1'), { err: 'no1' }],
            [() => ({ then: (f, g) => g('no2') }), { err: 'no2' }],
            [() => ({ then: 5, a: 1 }), { ok: { then: 5, a: 1 } }],
        ]) {
            act = (kind, input, pm) => pm.resolve(out())
            assert.deepEqual(await settle(wo.execute('f', 1)), exp)
        }
        assert.deepEqual(evS, [])
    })

    it('只採用第一次交出者: 先交出可用之值, 其後再交出讀取即拋錯之值者, 結果照常而 0 則事件', async function() {
        act = (kind, input, pm) => {
            pm.resolve('first')
            pm.resolve(unreadable['已撤銷之 Proxy']())
        }
        assert.deepEqual(await settle(wo.execute('f', 1)), { ok: 'first' })
        act = (kind, input, pm) => {
            pm.resolve({ streamRead: Readable.from([Buffer.from('abc')], { objectMode: false }), filename: 'f.txt', fileSize: 3, fileType: 'text/plain' })
            pm.resolve(unreadable['已撤銷之 Proxy']())
        }
        let r = await settle(wo.download('id', null, { fdDownload: path.join(fdRoot, 'dl2') }))
        assert.deepEqual(fs.readFileSync(r.ok, 'utf8'), 'abc')
        assert.deepEqual(evS, [])
    })

    it('只採用第一次交出者: 兩次皆為讀取 then 即拋錯之值者, error 事件之原因為第一次者; 其後之值不讀取', async function() {
        let reads = []
        let bad = (name) => ({
            get then() {
                reads.push(name)
                throw new Error(name)
            },
        })
        act = (kind, input, pm) => {
            pm.resolve(bad('first'))
            pm.resolve(bad('second'))
        }
        assert.deepEqual(await settle(wo.execute('f', 1)), { err: 'output can not be serialized' })
        assert.deepEqual([evS.length, evS[0]?.includes('first'), evS[0]?.includes('second')], [1, true, false])
        assert.deepEqual(reads, ['first'])
    })

    it('型別陣列、ArrayBuffer、DataView、Buffer 皆以原種類與原內容往返(兩個方向, 含置於陣列與物件之內者)', async function() {
        let seen = null
        act = (kind, input, pm) => {
            seen = input
            pm.resolve(input)
        }
        let nums = [Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array]
        let vs = [
            ...nums.map((T) => T.from([1, 2, 100])),
            ...[BigInt64Array, BigUint64Array].map((T) => T.from([1n, 2n ** 40n])),
            new Float64Array([0.1, -0, 1e300]),
            new Uint8Array([4, 5]).buffer,
            new DataView(new Uint8Array([9, 6, 7, 8]).buffer, 1, 2),
            Buffer.from('ab'),
            new Float32Array(0),
        ]
        //view, 種類、是否為 Buffer 與其範圍內之位元組
        let view = (v) => [
            Object.prototype.toString.call(v),
            Buffer.isBuffer(v),
            Buffer.from(ArrayBuffer.isView(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v).toString('hex'),
        ]
        for (let v of vs) {
            let r = await settle(wo.execute('f', { v, in: [{ v }] }))
            for (let o of [seen, r.ok]) {
                assert.deepEqual([view(o.v), view(o.in[0].v)], [view(v), view(v)])
            }
        }
        assert.deepEqual([evS, evC], [[], []])
    })

})
