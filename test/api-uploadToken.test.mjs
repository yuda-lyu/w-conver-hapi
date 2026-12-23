import assert from 'assert'
import fs from 'fs'
import path from 'path'
import util from 'util'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: upload 事件之輸入帶 token, 供應用端反查上傳者身分(JSDoc @returns 之 upload 事件)
 *
 * why: 合併完成(merge-slices-get)與整檔已存在之去重(check-total-hash)皆只憑檔案雜湊與大小對應到既有合併檔,
 * 而事件原本不帶 token(download 事件有), 應用端無從得知是誰要求, 不能逐人決定是否受理。
 * token 之取得同 download 事件(ctx.token): 取自 authorization 標頭, 未帶或授權方案不符者為空字串。
 */
describe('api-uploadToken', function() {
    this.timeout(60000)

    let port = portOf('api-uploadToken')
    let fd = './test/_tmp/api-uploadToken'
    let wsv = null
    let seen = []
    let onSeen = null
    let echo = null

    before(async function() {
        fs.rmSync(fd, { recursive: true, force: true })
        wsv = new WConverhpServer({ port, useInert: false, pathUploadTemp: fd, funLog: () => {} })
        wsv.on('error', () => {})
        wsv.on('upload', (input, pm) => {
            seen.push(input)
            onSeen && onSeen()
            if (input.token === 'tk-deny') {
                pm.reject('not allowed')
                return
            }
            pm.resolve(echo ? echo(input) : { from: input.from })
        })
        await wsv.ready
    })

    after(async function() {
        await wsv.stop()
        fs.rmSync(fd, { recursive: true, force: true })
    })

    let upload = async(token, u8a, opt = {}) => {
        let wo = new WConverhpClient({ url: `http://127.0.0.1:${port}`, apiName: 'api', getToken: () => token, retryUpload: 0, funLog: () => {} })
        wo.on('error', () => {})
        return wo.upload('a.bin', u8a, () => {}, opt).then((v) => ({ ok: v }), (e) => ({ no: e }))
    }

    it('合併完成與去重兩處之 upload 事件皆帶該次請求者之 token, 內容相同而上傳者不同時各得其 token', async function() {
        seen.length = 0
        let u8a = new Uint8Array(3000).fill(1)
        assert.strict.deepEqual(await upload('tk-a', u8a), { ok: { from: 'merge-slices-get' } })
        assert.strict.deepEqual(await upload('tk-b', u8a), { ok: { from: 'check-total-hash' } })
        assert.strict.deepEqual(seen.map((v) => [v.from, v.token]), [['merge-slices-get', 'tk-a'], ['check-total-hash', 'tk-b']])
        assert.strict.deepEqual(seen[0].path, seen[1].path, '前提: 兩者對應到同一合併檔')
        for (let v of seen) {
            assert.strict.deepEqual(Object.keys(v).sort(), ['filename', 'filenameSafe', 'from', 'path'], 'token 不可列舉')
        }
    })

    it('應用端把整個輸入原樣或展開回覆時, token 不進入回應、暫存資料夾與列印(JSDoc: 不可列舉)', async function() {
        let k = 0
        try {
            for (let [name, f] of [['原樣', (v) => v], ['展開', (v) => ({ ...v })], ['JSON', (v) => JSON.parse(JSON.stringify(v))]]) {
                for (let from of ['merge-slices-get', 'check-total-hash']) {
                    seen.length = 0
                    echo = f
                    let r = await upload('tk-echo', new Uint8Array(3000).fill(100 + k))
                    let msg = `${name} ${from}`
                    assert.strict.deepEqual(Object.keys(r.ok).sort(), ['filename', 'filenameSafe', 'from', 'path'], msg)
                    assert.strict.deepEqual(r.ok.from, from, msg)
                    assert.strict.deepEqual(seen.map((v) => v.token), ['tk-echo'], `${msg}: 應用端仍取得到 token`)
                    assert.strict.deepEqual(util.inspect(seen[0]).includes('tk-echo'), false, msg)
                }
                k++
            }
        }
        finally {
            echo = null
        }
        let fns = fs.readdirSync(fd).filter((v) => v.endsWith('.ro'))
        assert.strict.deepEqual(fns.length >= 3, true, `前提: 須有已儲存之結果 ${fns.join()}`)
        for (let fn of fns) {
            assert.strict.deepEqual(fs.readFileSync(path.join(fd, fn)).includes('tk-echo'), false, fn)
        }
    })

    it('應用端得以 token 拒絕受理(兩處皆然), 同一內容由他人上傳則受理', async function() {
        seen.length = 0
        let u8a = new Uint8Array(3000).fill(2)
        //合併完成後遭拒: 前端依設計持續輪詢直到被接受, 故於應用端收到該則事件後以 signal 結束
        let ac = new AbortController()
        onSeen = () => ac.abort('stop')
        assert.strict.deepEqual(await upload('tk-deny', u8a, { signal: ac.signal }), { no: 'stop' })
        onSeen = null
        assert.strict.deepEqual(seen.map((v) => [v.from, v.token]), [['merge-slices-get', 'tk-deny']])
        //去重時遭拒: 前端收到應用端之拒絕值
        seen.length = 0
        assert.strict.deepEqual(await upload('tk-deny', u8a), { no: 'not allowed' })
        assert.strict.deepEqual(await upload('tk-a', u8a), { ok: { from: 'check-total-hash' } })
        assert.strict.deepEqual(seen.map((v) => [v.from, v.token]), [['check-total-hash', 'tk-deny'], ['check-total-hash', 'tk-a']])
    })

    it('未帶 authorization 或授權方案不符者之 token 為空字串(同 download 事件)', async function() {
        let u8a = new Uint8Array(3000).fill(3)
        await upload('tk-a', u8a)
        let fileHash = path.basename(seen[seen.length - 1].path)
        for (let headers of [{}, { Authorization: 'Basic abc' }]) {
            seen.length = 0
            let r = await fetch(`http://127.0.0.1:${port}/api/ulctr`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({ mode: 'check-total-hash', fileHash, filename: 'a.bin', fileSize: u8a.length }),
            })
            await r.arrayBuffer()
            assert.strict.deepEqual(r.headers.get('return-type'), 'success')
            assert.strict.deepEqual(seen.map((v) => [v.from, v.token]), [['check-total-hash', '']], JSON.stringify(headers))
        }
    })

    it('套件自身不把 token 寫入暫存資料夾(狀態標記檔只存應用端之回覆)', async function() {
        await upload('tk-secret', new Uint8Array(3000).fill(4))
        let fns = fs.readdirSync(fd)
        assert.strict.deepEqual(fns.some((v) => v.endsWith('.ro')), true, `前提: 須有已儲存之結果 ${fns.join()}`)
        for (let fn of fns) {
            assert.strict.deepEqual(fn.includes('tk-secret') || fs.readFileSync(path.join(fd, fn)).includes('tk-secret'), false, fn)
        }
    })

})
