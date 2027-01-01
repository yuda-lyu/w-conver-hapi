import assert from 'assert'
import fs from 'fs'
import crypto from 'crypto'
import http from 'http'
import Hapi from '@hapi/hapi'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


describe('api-executeProgress', function() {

    let port = portOf('api-executeProgress')

    //pathUploadTemp, 本檔之上傳暫存夾, 測完即刪(after)
    //why 不用伺服器之預設值(./uploadTemp): 預設值落在 repo 根, 本檔雖不上傳, 建構伺服器即於該處建立資料夾(帳本 R28)
    let pathUploadTemp = './test/_tmp/api-executeProgress'
    let url = `http://localhost:${port}`
    let apiName = 'myapi' //測試自訂apiName
    let wsv = null

    //md5, 用於驗證資料往返內容一致
    let md5 = (u8a) => {
        return crypto.createHash('md5').update(Buffer.from(u8a)).digest('hex')
    }

    //recorder, 收集進度事件並提供檢核
    let mkRecorder = () => {
        let evs = []
        let cb = (msg) => {
            evs.push(msg)
        }
        let pick = (m) => {
            return evs.filter((v) => v.m === m)
        }
        let isMonotonic = (arr) => {
            for (let i = 1; i < arr.length; i++) {
                if (arr[i].prog < arr[i - 1].prog) {
                    return false
                }
            }
            return true
        }
        return { evs, cb, pick, isMonotonic }
    }

    before(async function() {

        let opt = {
            port,
            apiName,
            pathStaticFiles: '.',
            pathUploadTemp,
            verifyConn: async({ authorization }) => {
                let token = w.strdelleft(authorization, 7) //刪除Bearer
                return w.isestr(token)
            },
        }

        //new
        wsv = new WConverhpServer(opt)

        wsv.on('execute', (func, input, pm) => {

            if (func === 'echo') {
                //原樣回傳u8a, 供驗證上下行內容一致
                pm.resolve({ u8a: input.u8a })
            }
            else if (func === 'noInput') {
                pm.resolve({ ok: true, hasInput: w.iseobj(input) })
            }
            else {
                pm.reject('invalid func')
            }

        })
        wsv.on('error', () => {})
        wsv.on('handler', () => {})

        await wsv.ready //待伺服器就緒(ready)

    })

    after(async function() {
        await wsv.stop()
        //清除本檔之暫存夾(測試中介資料測完即刪, 不留殘留)
        fs.rmSync(pathUploadTemp, { recursive: true, force: true })
    })

    //mkClient
    let mkClient = (o = {}) => {
        return new WConverhpClient({
            url,
            apiName,
            getToken: () => 'token-for-test',
            ...o,
        })
    }

    it('2MB資料往返後內容須完全一致(自訂apiName亦須可用)', async function() {
        let wo = mkClient()
        wo.on('error', () => {})

        //u8a, 造2MB可辨識資料
        let n = 2 * 1024 * 1024
        let u8a = new Uint8Array(n)
        for (let i = 0; i < n; i++) {
            u8a[i] = i % 251
        }
        let hashSend = md5(u8a)

        let r = await wo.execute('echo', { u8a }, () => {})

        //伺服器回傳之u8a須與送出者相同
        let u8aRecv = new Uint8Array(Object.values(r.u8a))
        assert.strict.deepEqual(u8aRecv.length, n)
        assert.strict.deepEqual(md5(u8aRecv), hashSend)
    })

    it('execute須回報上傳與下載兩階段進度, 且皆單調遞增至100', async function() {
        let wo = mkClient()
        wo.on('error', () => {})

        let rec = mkRecorder()
        let n = 2 * 1024 * 1024
        let u8a = new Uint8Array(n)
        await wo.execute('echo', { u8a }, rec.cb)

        let ups = rec.pick('upload')
        let dws = rec.pick('download')

        //兩階段皆須有事件
        assert.strict.deepEqual(ups.length > 0, true)
        assert.strict.deepEqual(dws.length > 0, true)

        //m僅允許upload與download
        let ms = [...new Set(rec.evs.map((v) => v.m))].sort()
        assert.strict.deepEqual(ms, ['download', 'upload'])

        //單調遞增
        assert.strict.deepEqual(rec.isMonotonic(ups), true)
        assert.strict.deepEqual(rec.isMonotonic(dws), true)

        //末值須為100
        assert.strict.deepEqual(ups[ups.length - 1].prog, 100)
        assert.strict.deepEqual(dws[dws.length - 1].prog, 100)

        //p須為數值且末值大於0
        assert.strict.deepEqual(rec.evs.every((v) => w.isnum(v.p)), true)
        assert.strict.deepEqual(ups[ups.length - 1].p > 0, true)
    })

    //mime-db 1.54.0 起把 application/octet-stream 列為可壓縮: hapi 即壓縮回應並移除 Content-Length, 前端算不出下載之總量而進度恆為 0
    //本組以 hapi 之 mime.override 指定之, 使結果與所安裝之 mime-db 版本無關
    describe('application/octet-stream 為可壓縮之型別時', function() {
        let hs = null
        let ws = null

        //fetchRaw, 以可接受壓縮之請求取回應之標頭與本體大小
        let fetchRaw = (method, path, headers, body) => new Promise((resolve, reject) => {
            let r = http.request({ host: '127.0.0.1', port, path, method, agent: false, headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers } }, (res) => {
                let n = 0
                res.on('data', (b) => {
                    n += b.length
                })
                res.on('end', () => resolve({ code: res.statusCode, type: res.headers['content-type'], enc: res.headers['content-encoding'], len: res.headers['content-length'], n }))
            })
            r.on('error', reject)
            r.end(body)
        })

        before(async function() {
            await wsv.stop() //同一個埠
            hs = Hapi.server({ port, host: '127.0.0.1', mime: { override: { 'application/octet-stream': { compressible: true } } } })
            hs.route({ method: 'GET', path: '/x', handler: (req, res) => res.response(Buffer.alloc(100000)).type('application/octet-stream') })
            ws = new WConverhpServer({ serverHapi: hs, apiName, pathUploadTemp, verifyConn: () => true, funLog: () => {} })
            ws.on('execute', (func, input, pm) => pm.resolve({ u8a: input.u8a }))
            await ws.ready
            await hs.start()
        })

        after(async function() {
            await ws.stop()
        })

        it('對照: 未指明編碼之回應即被壓縮且沒有 Content-Length(確認設定已生效)', async function() {
            let r = await fetchRaw('GET', '/x', {})
            assert.strict.deepEqual([r.code, r.enc, r.len, r.n < 100000], [200, 'gzip', undefined, true])
        })

        it('execute 之回應不壓縮而有 Content-Length, 下載進度單調遞增至 100, 內容一致', async function() {
            let r = await fetchRaw('POST', `/${apiName}/main`, { 'Content-Type': 'application/octet-stream' }, Buffer.from(w.obj2u8arr({ func: 'echo', input: { u8a: new Uint8Array(100000) } })))
            assert.strict.deepEqual([r.code, r.enc, r.len], [200, 'identity', String(r.n)])

            let rec = mkRecorder()
            let u8a = new Uint8Array(2 * 1024 * 1024).map((v, i) => i % 251)
            let o = await mkClient({ url: `http://127.0.0.1:${port}` }).execute('echo', { u8a }, rec.cb)
            assert.strict.deepEqual(md5(o.u8a), md5(u8a))
            let dws = rec.pick('download')
            assert.strict.deepEqual([dws.length > 0, rec.isMonotonic(dws), dws[dws.length - 1].prog, dws[dws.length - 1].p > u8a.length], [true, true, 100, true], JSON.stringify(dws.map((v) => [v.prog, v.p])))
        })

    })

    it('getToken回傳Promise時亦須可正常呼叫', async function() {
        let wo = mkClient({
            getToken: async() => {
                await w.delay(50)
                return 'token-for-test'
            },
        })
        wo.on('error', () => {})
        let r = await wo.execute('noInput', {}, () => {})
        assert.strict.deepEqual(r.ok, true)
    })

    it('空input亦須可正常呼叫', async function() {
        let wo = mkClient()
        wo.on('error', () => {})
        let r = await wo.execute('noInput', {}, () => {})
        assert.strict.deepEqual(r, { ok: true, hasInput: false })
    })

})
