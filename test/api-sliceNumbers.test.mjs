import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'


/**
 * api: 請求所帶之切片序號與切片總數(/slc 之標頭 chunk-index、chunk-total 與 /ulctr merge-slices-push 之 chunkTotal; 規則帳本 R4)
 *
 *   須為十進位整數字面(0, 或不以 0 起首之數字串; 不收正負號、小數點、科學記號、十六進位、前後空白)且為安全整數;
 *   總數至少為 1; 序號小於總數. 不符者回固定訊息並標示不可重試, 不落檔、0 則事件
 *
 * 修正前收 '1e21'、'Infinity'、'0x10' 等, 其序號成為切片檔名之一部分而永遠不會被合併取用; 序號不小於總數者亦照收
 *
 * 以未啟動之外部 serverHapi 與 inject 驗, 不佔埠; inject 之標頭值不經 HTTP 剖析器, 故前後空白者可原樣送達
 */
describe('api-sliceNumbers', function() {
    this.timeout(60000)

    let fd = './test/_tmp/api-sliceNumbers'
    let id = 'abcdef0123456789'
    let hs = null
    let evs = []

    before(async function() {
        fs.rmSync(fd, { recursive: true, force: true })
        hs = Hapi.server()
        let wsv = new WConverhpServer({ serverHapi: hs, pathUploadTemp: fd, delayForSlice: 0, verifyConn: () => true })
        wsv.on('error', (e) => evs.push(e))
        wsv.on('upload', (input, pm) => pm.resolve({ ok: 1 }))
        assert.equal(await wsv.ready, true)
    })

    after(function() {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    beforeEach(function() {
        evs = []
        for (let fn of fs.readdirSync(fd)) {
            fs.rmSync(path.join(fd, fn), { force: true })
        }
    })

    let post = async(url, headers, payload) => {
        let r = await hs.inject({ method: 'POST', url, headers: { authorization: 'Bearer t', ...headers }, payload })
        assert.equal(r.statusCode, 200)
        return { retryable: r.headers['return-retryable'], out: w.u8arr2obj(new Uint8Array(r.rawPayload)) }
    }

    //slc, 值為 undefined 之標頭不送
    let slc = (index, total) => {
        let hd = { 'content-type': 'application/octet-stream', 'package-id': id }
        if (index !== undefined) {
            hd['chunk-index'] = index
        }
        if (total !== undefined) {
            hd['chunk-total'] = total
        }
        return post('/api/slc', hd, Buffer.from('ab'))
    }

    //notInt, 不屬十進位整數字面或非安全整數之字串
    let notInt = ['', 'x', '-1', '-0', '+1', '1.0', '1.5', '.5', '1e0', '1E1', '1e21', '0x1', '0b1', '0o1', ' 1', '1 ', '\t1', '01', '00', '1,2', '1_0', 'Infinity', 'NaN', '１', '9007199254740992', '99999999999999999999']

    let expectReject = async(r, msg, tag) => {
        assert.deepEqual(r, { retryable: 'false', out: { error: msg, retryable: false } }, tag)
        assert.deepEqual(evs, [], tag)
        assert.deepEqual(fs.readdirSync(fd), [], tag)
    }

    it('chunk-index: 未給、非十進位整數字面、非安全整數者拒絕', async function() {
        for (let v of [undefined, ...notInt]) {
            await expectReject(await slc(v, '9007199254740991'), 'invalid chunkIndex in headers', JSON.stringify(v))
        }
    })

    it('chunk-total: 未給、非十進位整數字面、非安全整數、小於 1 者拒絕', async function() {
        for (let v of [undefined, '0', ...notInt]) {
            await expectReject(await slc('0', v), 'invalid chunkTotal in headers', JSON.stringify(v))
        }
    })

    it('chunk-index 不小於 chunk-total 者拒絕, 用序號之訊息', async function() {
        for (let [i, n] of [['1', '1'], ['2', '1'], ['10', '9'], ['9007199254740991', '9007199254740991']]) {
            await expectReject(await slc(i, n), 'invalid chunkIndex in headers', `${i}/${n}`)
        }
    })

    it('合法者照收並以該序號落檔', async function() {
        for (let [i, n] of [['0', '1'], ['2', '3'], ['9', '10'], ['1234', '4000'], ['9007199254740990', '9007199254740991']]) {
            let r = await slc(i, n)
            assert.deepEqual(r, { retryable: undefined, out: { success: `chunk[${Number(i) + 1}/${n}] of packageId[${id}] done` } })
            assert.equal(fs.readFileSync(path.join(fd, `${id}_${i}`), 'utf8'), 'ab')
            assert.deepEqual(evs, [])
        }
    })

    it('merge-slices-push 之 chunkTotal: 非安全正整數者拒絕, 字串依同一字面規則', async function() {
        for (let v of [undefined, null, true, false, [], [2], {}, 0, '0', -1, 1.5, 2 ** 53, 1e21, ...notInt]) {
            let r = await post('/api/ulctr', { 'content-type': 'application/json' }, JSON.stringify({ mode: 'merge-slices-push', fileHash: id, chunkTotal: v }))
            await expectReject(r, 'invalid chunkTotal in payload', JSON.stringify(v))
        }
    })

    it('merge-slices-push 之 chunkTotal 為安全正整數或其十進位字串者照收, 合併成功', async function() {
        let n = 0
        for (let v of [1, '1', 2, '2']) {
            n += 1
            let bs = [Buffer.alloc(1024 * 1024, n), Buffer.from('tail')].slice(0, Number(v)) //1 為最小之有效值
            let fileHash = await w.getFileXxHash(new Blob(bs))
            bs.forEach((b, i) => fs.writeFileSync(path.join(fd, `${fileHash}_${i}`), b))
            let rp = await post('/api/ulctr', { 'content-type': 'application/json' }, JSON.stringify({ mode: 'merge-slices-push', fileHash, chunkTotal: v }))
            let queueId = rp.out.success.queueId
            let state = ''
            await w.waitFun(async() => {
                let rg = await post('/api/ulctr', { 'content-type': 'application/json' }, JSON.stringify({ mode: 'merge-slices-get', fileHash, filename: 'a.bin', queueId }))
                state = rg.out.success.state
                return state === 'success' || state === 'error' //其餘為處理中
            }, { timeInterval: 20, attemptNum: 1000 })
            assert.equal(state, 'success', JSON.stringify(v))
            assert.equal(fs.readFileSync(path.join(fd, fileHash)).equals(Buffer.concat(bs)), true)
            assert.deepEqual(evs, [])
        }
    })

})
