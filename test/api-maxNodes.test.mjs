import assert from 'assert/strict'
import fs from 'fs'
import Hapi from '@hapi/hapi'
import obj2u8arr from 'wsemi/src/obj2u8arr.mjs'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: /main 請求封包之元素數上限(opt.maxNodes; 規則帳本 R4、R6)
 *
 *   元素數 = 主區塊(去除二進位段之 JSON 文字)中字串以外之「{」「[」「,」之個數
 *   超過者於解析之前即拒絕: 固定訊息 too many elements in payload、標示不可重試、恰一則 error 事件、不觸發 execute
 *   其他解析失敗照舊回 invalid request packet 而可重試
 *
 * 修正前不限元素數: 只由位元組數限制, 大量極小元素之封包照常解析並觸發 execute
 */
describe('api-maxNodes', function() {
    this.timeout(60000)

    let fd = './test/_tmp/api-maxNodes'
    let MSG = 'invalid u8a: must not have more than opt.maxNodes elements'
    let EV = `invalid request packet for apiMain: ${MSG}`
    let DENY = { status: 200, type: 'error', retryable: 'false', out: { error: 'too many elements in payload', retryable: false } }

    after(function() {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    //countOf, 元素數(所給之物件之字串內不含此三字元)
    let countOf = (o) => (JSON.stringify(o).match(/[{[,]/g) || []).length

    //packetOf, 恰有 n 個元素之請求物件(n >= 3)
    let packetOf = (n) => ({ func: 'f', input: new Array(n - 2).fill(0) })

    let mk = async(o) => {
        let hs = Hapi.server()
        let st = { hs, evs: [], execs: [], nHandler: 0 }
        let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: fd, verifyConn: () => true, ...o })
        wsv.on('error', (e) => st.evs.push(e))
        wsv.on('handler', () => {
            st.nHandler += 1
        })
        wsv.on('execute', (func, input, pm) => {
            st.execs.push(input)
            pm.resolve({ ok: 1 })
        })
        await wsv.ready
        st.send = async(body) => {
            let r = await hs.inject({ method: 'POST', url: '/api/main', headers: { 'authorization': 'Bearer t', 'content-type': 'application/octet-stream' }, payload: Buffer.from(body) })
            return { status: r.statusCode, type: r.headers['return-type'], retryable: r.headers['return-retryable'], out: u8arr2obj(new Uint8Array(r.rawPayload)) }
        }
        return st
    }

    it('釘住 wsemi: 元素數恰等於上限者成功, 多一個者失敗, 訊息為固定字串(本套件據以分辨超過上限與封包損毀)', function() {
        let u8a = obj2u8arr(packetOf(10))
        assert.equal(countOf(packetOf(10)), 10)
        assert.equal(u8arr2obj(u8a, { returnWithStateAndMsg: true, maxNodes: 10 }).state, 'success')
        assert.deepEqual(u8arr2obj(u8a, { returnWithStateAndMsg: true, maxNodes: 9 }), { state: 'error', msg: MSG })
    })

    it('恰等於上限者成功, 多一個者拒絕且不觸發 execute、恰一則事件', async function() {
        for (let maxNodes of [10, '10']) {
            let st = await mk({ maxNodes })
            let r = await st.send(obj2u8arr(packetOf(10)))
            assert.deepEqual(r.out.success.output, { ok: 1 })
            assert.deepEqual([st.evs, st.execs.length, st.nHandler], [[], 1, 1])

            r = await st.send(obj2u8arr(packetOf(11)))
            assert.deepEqual(r, DENY)
            assert.deepEqual([st.evs, st.execs.length, st.nHandler], [[EV], 1, 2])
        }
    })

    it('型別陣列與字串內容不計入元素數', async function() {
        let st = await mk({ maxNodes: 5 })
        let u8a = new Uint8Array(1000 * 1000).fill(7)
        let f64 = new Float64Array(1000).fill(0.5)
        let r = await st.send(obj2u8arr({ func: 'f', input: { u8a, f64, s: '{[,'.repeat(1000) } }))
        assert.deepEqual(r.out.success.output, { ok: 1 })
        assert.deepEqual([st.execs[0].u8a.length, st.execs[0].f64.length], [u8a.length, f64.length])
        assert.deepEqual(st.evs, [])
    })

    it('其他解析失敗照舊: invalid request packet, 不標示不可重試', async function() {
        let st = await mk({ maxNodes: 10 })
        let r = await st.send(Buffer.from('not a packet'))
        assert.deepEqual([r.retryable, r.out], [undefined, { error: 'invalid request packet' }])
        assert.equal(st.evs.length, 1)

        //頂層為物件以外之有效封包而內含上述固定字串: 封包本身未超過上限, 不得誤判
        r = await st.send(obj2u8arr([MSG]))
        assert.deepEqual([r.retryable, r.out], [undefined, { error: 'invalid request packet' }])
        assert.deepEqual([st.evs.length, st.execs.length], [2, 0])

        //頂層即為該字串者亦同: 解析成功, 其值恰與失敗訊息相同(obj2u8arr 不收字串, 故依封包格式自組: 分塊長度清單之長度、該清單、內容)
        let body = JSON.stringify(MSG)
        let pks = `[${body.length}]`
        let head = Buffer.alloc(8)
        head.writeDoubleBE(pks.length)
        let u8a = new Uint8Array(Buffer.concat([head, Buffer.from(pks + body)]))
        assert.deepEqual(u8arr2obj(u8a, { returnWithStateAndMsg: true, maxNodes: 10 }), { state: 'success', msg: MSG })
        r = await st.send(u8a)
        assert.deepEqual([r.retryable, r.out], [undefined, { error: 'invalid request packet' }])
        assert.deepEqual([st.evs.length, st.execs.length], [3, 0])
    })

    it('選項未給或無效者改用預設(不得原樣交給解析函數而使每一則請求失敗)', async function() {
        for (let v of [undefined, null, 0, -1, 1.5, 'x', '0x10', NaN, Infinity, true, {}, [10]]) {
            let st = await mk({ maxNodes: v })
            let r = await st.send(obj2u8arr(packetOf(1000)))
            assert.deepEqual(r.out.success.output, { ok: 1 }, String(JSON.stringify(v)))
            assert.deepEqual(st.evs, [])
        }
    })

    it('前端: 超過上限者不重試, 恰一則 error 事件', async function() {
        let port = portOf('api-maxNodes')
        let nHandler = 0
        let nExec = 0
        let evsSrv = []
        let wsv = new WConverhpServer({ port, useInert: false, pathUploadTemp: fd, maxNodes: 10, verifyConn: () => true, funLog: () => {} })
        wsv.on('error', (e) => evsSrv.push(e))
        wsv.on('handler', () => {
            nHandler += 1
        })
        wsv.on('execute', (func, input, pm) => {
            nExec += 1
            pm.resolve(input.length)
        })
        try {
            assert.equal(await wsv.ready, true)
            let evs = []
            let wo = new WConverhpClient({ url: `http://127.0.0.1:${port}`, getToken: () => 't', retryMain: 3 })
            wo.on('error', (e) => evs.push(e))
            assert.equal(await wo.execute('f', new Array(3).fill(0)), 3)
            nHandler = 0
            nExec = 0
            await assert.rejects(async() => {
                await wo.execute('f', new Array(100).fill(0))
            }, (err) => {
                assert.equal(err, 'too many elements in payload')
                return true
            })
            assert.deepEqual(evs, ['too many elements in payload'])
            assert.deepEqual([nHandler, nExec, evsSrv], [1, 0, [EV]])
        }
        finally {
            await wsv.stop()
        }
    })

    it('與本體大小上限並存: 本體超過 sizeMsg 者照舊回 413', async function() {
        let st = await mk({ maxNodes: 10, sizeMsg: 100 })
        let r = await st.hs.inject({ method: 'POST', url: '/api/main', headers: { 'authorization': 'Bearer t', 'content-type': 'application/octet-stream' }, payload: Buffer.from(obj2u8arr({ func: 'f', input: 'x'.repeat(200) })) })
        assert.equal(r.statusCode, 413)
        assert.equal(st.execs.length, 0)
    })

})
