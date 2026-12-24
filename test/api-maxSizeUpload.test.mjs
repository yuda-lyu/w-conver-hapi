import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import Hapi from '@hapi/hapi'
import obj2u8arr from 'wsemi/src/obj2u8arr.mjs'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: 單一上傳檔案之大小上限(opt.maxSizeUpload; 規則帳本 R4、R26)
 *
 *   check-total-hash 以 fileSize 判定; /slc 與 merge-slices-push 以切片總數判定(上限為 maxSizeUpload 除以 sizeSlice 之無條件進位)
 *   超過者回固定訊息 file is too large 並標示不可重試, 0 則事件, 不落檔; 判定晚於驗證與參數檢核、早於接聽者確認
 *   給了而無效者不退回不限制: 建構期一則事件, 上傳相關請求一律 upload is unavailable, 其他功能照常
 */
describe('api-maxSizeUpload', function() {
    this.timeout(60000)

    let fd = './test/_tmp/api-maxSizeUpload'
    let id = 'abcdef0123456789'
    let TOO_LARGE = { retryable: 'false', out: { error: 'file is too large', retryable: false } }

    before(function() {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    after(function() {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    //mk, 以未啟動之外部 serverHapi 建構, 各自一個暫存夾
    let n = 0
    let mk = async(o, { bUpload = true } = {}) => {
        let hs = Hapi.server()
        let fdUp = path.join(fd, `up${n++}`)
        let st = { hs, fdUp, evs: [], nUpload: 0 }
        let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: fdUp, sizeSlice: 1000, delayForSlice: 0, verifyConn: () => true, ...o })
        wsv.on('error', (e) => st.evs.push(e))
        wsv.on('execute', (func, input, pm) => pm.resolve({ ok: 1 }))
        wsv.on('download', (input, pm) => pm.resolve({ streamRead: Buffer.from('abc'), filename: 'a.txt', fileSize: 3, fileType: 'text/plain' }))
        if (bUpload) {
            wsv.on('upload', (input, pm) => {
                st.nUpload += 1
                pm.resolve({ ok: 1 })
            })
        }
        assert.equal(await wsv.ready, true)
        st.post = async(url, headers, payload) => {
            let r = await hs.inject({ method: 'POST', url, headers: { authorization: 'Bearer t', ...headers }, payload })
            assert.equal(r.statusCode, 200)
            return { retryable: r.headers['return-retryable'], out: u8arr2obj(new Uint8Array(r.rawPayload)) }
        }
        st.ulctr = (p) => st.post('/api/ulctr', { 'content-type': 'application/json' }, JSON.stringify({ fileHash: id, filename: 'a.bin', ...p }))
        st.cth = (fileSize) => st.ulctr({ mode: 'check-total-hash', fileSize })
        st.slc = (index, total, pid = id) => st.post('/api/slc', { 'content-type': 'application/octet-stream', 'chunk-index': index, 'chunk-total': total, 'package-id': pid }, Buffer.from('ab'))
        st.push = (chunkTotal, h = id) => st.ulctr({ mode: 'merge-slices-push', chunkTotal, fileHash: h })
        st.main = () => st.post('/api/main', { 'content-type': 'application/octet-stream' }, Buffer.from(obj2u8arr({ func: 'f', input: {} })))
        st.ls = () => fs.readdirSync(fdUp)
        return st
    }

    it('check-total-hash: fileSize 恰等於上限者照收, 多一位元組者拒絕; 數值與數字字串同', async function() {
        for (let maxSizeUpload of [2500, '2500']) {
            let st = await mk({ maxSizeUpload })
            for (let v of [0, '0', 1, 2499, 2500, '2500', ' 2500 ', '+2500', '2.5e3', '2500.0', '02500']) {
                let r = await st.cth(v)
                assert.equal(r.out.success.sizeSlice, 1000, JSON.stringify(v))
            }
            for (let v of [2501, '2501', '3000', 1e15, Number.MAX_SAFE_INTEGER]) {
                assert.deepEqual(await st.cth(v), TOO_LARGE, JSON.stringify(v))
            }
            assert.deepEqual([st.evs, st.nUpload, st.ls()], [[], 0, []])
        }
    })

    it('數字字串之寫法: 十進位者(含前後空白、正號、指數)照收而取其值; 值域之下限為 1', async function() {
        for (let [v, max] of [[' 2500 ', 2500], ['+2500', 2500], ['2.5e3', 2500], ['2500.0', 2500], ['02500', 2500], ['1', 1], [1, 1]]) {
            let st = await mk({ maxSizeUpload: v })
            let r = await st.cth(max)
            assert.equal(r.out.success.sizeSlice, 1000, JSON.stringify(v))
            assert.deepEqual(await st.cth(max + 1), TOO_LARGE, JSON.stringify(v))
            assert.deepEqual(st.evs, [], JSON.stringify(v))
        }
    })

    it('check-total-hash: 不合格之 fileSize 不在此判定, 訊息與未給上限時相同', async function() {
        let st = await mk({ maxSizeUpload: 2500 })
        let st0 = await mk({})
        //十六、八、二進位字串與遺失精度者亦為不合格(與 opt.maxSizeUpload 同一套數字規則), 不論其值是否逾上限
        for (let v of ['x', '', -1, '-1', 2500.5, 9e15 * 10, '99999999999999999999', '9007199254740993', true, null, [3000], {}, '0x10', '0X10', '0xFFFF', '0b11', '0o7']) {
            let r = await st.cth(v)
            assert.deepEqual(r, { retryable: undefined, out: { error: 'check-total-hash: invalid fileSize in payload' } }, JSON.stringify(v))
            assert.deepEqual(await st0.cth(v), r, JSON.stringify(v))
        }
    })

    it('/slc: 切片總數之上限為無條件進位, 超過者不落檔', async function() {
        //[maxSizeUpload, 照收之最大切片總數]
        for (let [maxSizeUpload, nMax] of [[1, 1], [999, 1], [1000, 1], [1001, 2], [2000, 2], [2500, 3]]) {
            let st = await mk({ maxSizeUpload })
            assert.deepEqual(await st.slc('0', String(nMax + 1)), TOO_LARGE, `${maxSizeUpload}`)
            assert.deepEqual([st.ls(), st.evs], [[], []])
            let r = await st.slc('0', String(nMax))
            assert.deepEqual(r.out, { success: `chunk[1/${nMax}] of packageId[${id}] done` }, `${maxSizeUpload}`)
            assert.deepEqual(st.ls(), [`${id}_0`])
        }
    })

    it('merge-slices-push: 切片總數之上限同 /slc', async function() {
        let st = await mk({ maxSizeUpload: 2500 })
        for (let v of [4, '4', Number.MAX_SAFE_INTEGER]) {
            assert.deepEqual(await st.push(v), TOO_LARGE, JSON.stringify(v))
        }
        assert.deepEqual([st.ls(), st.evs], [[], []])
        for (let v of [3, '3']) {
            let r = await st.push(v)
            assert.equal('success' in r.out, true, JSON.stringify(r))
        }
    })

    it('check-slices-hash 與 merge-slices-get 不受限', async function() {
        let st = await mk({ maxSizeUpload: 1 })
        let r = await st.ulctr({ mode: 'check-slices-hash', fileSliceHashs: ['a', 'b', 'c'], fileSize: 99999, chunkTotal: 99 })
        assert.notDeepEqual(r, TOO_LARGE)
        r = await st.ulctr({ mode: 'merge-slices-get', queueId: 'q', fileSize: 99999, chunkTotal: 99 })
        assert.notDeepEqual(r, TOO_LARGE)
    })

    it('判定順序: 驗證 → 參數檢核 → 大小 → 接聽者', async function() {
        //未通過驗證
        let st = await mk({ maxSizeUpload: 2500, verifyConn: () => false })
        for (let r of [await st.cth(2501), await st.slc('0', '4'), await st.push(4)]) {
            assert.deepEqual(r.out, { error: 'permission denied' })
        }

        //參數不合者先於大小
        st = await mk({ maxSizeUpload: 2500 })
        assert.equal((await st.ulctr({ mode: 'check-total-hash', fileSize: 2501, fileHash: '../x' })).out.error, 'invalid fileHash in payload')
        assert.equal((await st.slc('0', '4', '../x')).out.error, 'invalid packageId in headers')
        assert.equal((await st.slc('4', '4')).out.error, 'invalid chunkIndex in headers')

        //無 upload 接聽者: 超過上限者 0 則事件, 未超過者照舊以無接聽者拒絕
        st = await mk({ maxSizeUpload: 2500 }, { bUpload: false })
        assert.deepEqual([await st.cth(2501), await st.slc('0', '4'), await st.push(4)], [TOO_LARGE, TOO_LARGE, TOO_LARGE])
        assert.deepEqual(st.evs, [])
        assert.equal((await st.slc('0', '3')).out.error, 'no listener for event[upload]')
        assert.deepEqual([st.evs, st.ls()], [['no listener for event[upload]'], []])
    })

    it('未給(鍵不存在、undefined、null): 不限, 0 則事件', async function() {
        for (let o of [{}, { maxSizeUpload: undefined }, { maxSizeUpload: null }]) {
            let st = await mk(o)
            assert.equal((await st.cth(Number.MAX_SAFE_INTEGER)).out.success.sizeSlice, 1000)
            assert.equal('success' in (await st.slc('0', String(Number.MAX_SAFE_INTEGER))).out, true)
            assert.deepEqual(st.evs, [])
        }
    })

    it('最小之有效值 1: 收 1 位元組, 拒絕 2 位元組, 0 則事件', async function() {
        let st = await mk({ maxSizeUpload: 1 })
        assert.equal((await st.cth(1)).out.success.sizeSlice, 1000)
        assert.equal((await st.cth(2)).out.error, 'file is too large')
        assert.deepEqual(st.evs, [])
    })

    it('給了而無效: 建構不拋出, 恰一則建構期事件, 上傳相關請求一律拒絕且逐請求 0 則事件, 其他功能照常', async function() {
        for (let v of [0, '0', -1, 1.5, '1.5', '', ' ', 'x', true, false, [], [2500], {}, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '9007199254740993', '0x10', '0X10', '0b11', '0o7']) {
            let tag = String(JSON.stringify(v))
            let st = await mk({ maxSizeUpload: v })
            assert.deepEqual(st.evs, ['invalid maxSizeUpload: must be a positive integer, all upload requests will be rejected'], tag)
            let r = { retryable: 'false', out: { error: 'upload is unavailable', retryable: false } }
            assert.deepEqual([await st.cth(1), await st.slc('0', '1'), await st.push(1), await st.ulctr({ mode: 'check-slices-hash', fileSliceHashs: ['a'] }), await st.ulctr({ mode: 'merge-slices-get', queueId: 'q' })], [r, r, r, r, r], tag)
            assert.deepEqual((await st.main()).out.success.output, { ok: 1 }, tag)
            assert.equal((await st.post('/api/dwgfn', { 'content-type': 'application/json' }, JSON.stringify({ fileId: 'f' }))).out.success !== undefined, true, tag)
            assert.deepEqual([st.evs.length, st.nUpload, st.ls()], [1, 0, []], tag)
        }
    })

    it('給了而無效且未通過驗證: 仍先回 permission denied', async function() {
        let st = await mk({ maxSizeUpload: 'x', verifyConn: () => false })
        assert.deepEqual([(await st.cth(1)).out, (await st.slc('0', '1')).out], [{ error: 'permission denied' }, { error: 'permission denied' }])
    })

    it('前端: 恰等於上限之檔上傳成功; 超過者於第一個請求即失敗, 不重試、恰一則事件、不傳切片', async function() {
        let port = portOf('api-maxSizeUpload')
        let apis = []
        let evsSrv = []
        let sizes = []
        let wsv = new WConverhpServer({ port, useInert: false, pathUploadTemp: path.join(fd, 'client'), sizeSlice: 1000, delayForSlice: 0, maxSizeUpload: 2500, verifyConn: () => true, funLog: () => {} })
        wsv.on('error', (e) => evsSrv.push(e))
        wsv.on('handler', (d) => apis.push(d.api))
        wsv.on('upload', (input, pm) => {
            sizes.push(fs.statSync(input.path).size)
            pm.resolve({ ok: 1 })
        })
        try {
            assert.equal(await wsv.ready, true)
            let evs = []
            let wo = new WConverhpClient({ url: `http://127.0.0.1:${port}`, getToken: () => 't', retryUpload: 3, sizeSlice: 1000 })
            wo.on('error', (e) => evs.push(e))
            await wo.upload('a.bin', new Uint8Array(2500).fill(1))
            assert.deepEqual([sizes, evs, evsSrv], [[2500], [], []])

            apis = []
            await assert.rejects(async() => {
                await wo.upload('b.bin', new Uint8Array(2501).fill(2))
            }, (err) => {
                assert.equal(err, 'file is too large')
                return true
            })
            assert.deepEqual([evs, apis, evsSrv, sizes], [['file is too large'], ['apiUploadCheck'], [], [2500]])
        }
        finally {
            await wsv.stop()
        }
    })

})
