import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import http from 'http'
import axios from 'axios'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


/**
 * api: 上傳途中檔案已讀不到(帳本 R29)
 *
 * 規格(src/WConverhpClient.mjs 之 opt.retryUpload 與 upload 之 input):
 *   甲、切片送出失敗而該片於失敗當下已讀不到者(檔案被刪除、清空、縮短、增長、同長改寫): 恰一則 error 事件、不重試, 以讀取之錯誤訊息(字串)拒絕
 *   乙、該片仍讀得到者(斷線、逾時): 照常依 retryUpload 重試, 每次嘗試一則, 訊息為原錯誤
 *   丙、收到任何回應者(5xx、413、權限未通過、封包損毀)、取 token 拋錯、宿主攔截器以任意值拒絕者: 不試讀, 照既有處置
 *   丁、中止優先: 試讀前或試讀中已中止者以 signal.reason 拒絕、0 則事件(帳本 R27)
 *   戊、全部切片送完後檔案才被刪除者不影響結果
 *
 * nodejs 端以 fs.openAsBlob 取得以檔案為底之 Blob, 與瀏覽器選入之 File 同型(瀏覽器端見 test/e2e-upload.test.mjs)。
 * 修正前 nodejs 之拒絕訊息已是讀取錯誤, 故本檔一律斷言事件則數與重試次數, 不可只斷言訊息。
 * 網路之各種失敗由前端與伺服器之間之轉送伺服器製造(只作用於切片請求), 使同一組案例可區分「網路不通」與「檔案讀不到」
 */
describe('api-uploadUnreadable', function() {
    this.timeout(60000)

    let port = portOf('api-uploadUnreadable', 0)
    let portRelay = portOf('api-uploadUnreadable', 1)
    let fdRoot = path.resolve('./test/_tmp/api-uploadUnreadable')
    let pathUploadTemp = path.join(fdRoot, 'up')
    let sizeSlice = 64 * 1024

    let wsv = null
    let srv = null

    //allowSlice, 切片請求之權限; onHandler, 伺服器收到請求(通過權限)時之觸發; ups, 應用端收到之檔案
    let allowSlice = true
    let onHandler = null
    let ups = []

    //fault, 轉送伺服器對切片請求之處置: ''原樣轉送; onRelay, 收到請求本體後、轉送前之觸發
    let fault = ''
    let onRelay = null
    let relayed = []

    let settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))

    //uniq, 每次上傳之內容皆不同, 避免被去重而不送切片
    let seq = 0
    let uniq = (n) => {
        seq += 1
        let b = Buffer.alloc(n, (seq % 250) + 1)
        b.writeUInt32LE(seq * 7919, 0)
        return b
    }

    //mkFileBlob, 以檔案為底之 Blob; 修改時間設為過去, 使其後之改動必得不同之修改時間(同長改寫而修改時間亦相同者, 執行環境視為未改動)
    let mkFileBlob = async(name, buf) => {
        let fp = path.join(fdRoot, name)
        fs.writeFileSync(fp, buf)
        let t = new Date(Date.now() - 60 * 1000)
        fs.utimesSync(fp, t, t)
        return { fp, blob: await fs.openAsBlob(fp) }
    }

    //mkWatchBlob, 記憶體內之 Blob, 其切片被整片試讀(arrayBuffer)之次數記於 rec.n; rec.read 可指定試讀之行為
    //rec.on 於整檔雜湊之後才開啟, 使雜湊計算之讀取不計入; 切片之送出經 stream 讀取, 亦不計入
    let mkWatchBlob = (buf) => {
        let rec = { on: false, n: 0, read: null }
        let bb = new Blob([buf])
        bb.slice = (...a) => {
            let c = Blob.prototype.slice.apply(bb, a)
            c.arrayBuffer = () => {
                if (!rec.on) {
                    return Blob.prototype.arrayBuffer.call(c)
                }
                rec.n += 1
                return rec.read ? rec.read() : Blob.prototype.arrayBuffer.call(c)
            }
            return c
        }
        return { bb, rec }
    }

    //mkClient, 被測之 client: 記錄 error 事件、重試之觀察事件與取 token 之次數
    let mkClient = (opt = {}) => {
        let rec = { events: [], traces: [] }
        let wo = new WConverhpClient({
            url: `http://127.0.0.1:${portRelay}`,
            apiName: 'api',
            sizeSlice,
            timeout: 8000,
            getToken: () => 't',
            funLog: () => {},
            retryUpload: 1,
            onTrace: (e) => rec.traces.push(e.type),
            ...opt,
        })
        wo.on('error', (e) => rec.events.push(e))
        rec.nWait = () => rec.traces.filter((v) => v === 'retry-wait').length
        rec.nRetry = () => rec.traces.filter((v) => v === 'retry').length
        return { wo, rec }
    }

    //onSlice, 於第 k 個切片請求抵達伺服器時執行 fn 一次
    let onSlice = (k, fn) => {
        let n = 0
        onHandler = (d) => {
            if (d.api === 'apiUploadSlice') {
                n += 1
                if (n === k) {
                    fn()
                }
            }
        }
    }

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(pathUploadTemp, { recursive: true })

        wsv = new WConverhpServer({ port, apiName: 'api', useInert: false, pathUploadTemp, sizeSlice, delayForSlice: 0, verifyConn: ({ apiType }) => apiType !== 'upload-slice' || allowSlice })
        wsv.on('error', () => {})
        wsv.on('handler', (d) => {
            if (onHandler) {
                onHandler(d)
            }
        })
        wsv.on('upload', (input, pm) => {
            ups.push({ filename: input.filename, from: input.from, body: fs.readFileSync(input.path) })
            pm.resolve({ got: input.filename })
        })
        await wsv.ready

        srv = http.createServer((req, res) => {
            let cs = []
            req.on('error', () => {})
            req.on('data', (c) => cs.push(c))
            req.on('end', () => {
                let body = Buffer.concat(cs)
                let bSlice = req.url.indexOf('/api/slc') === 0
                let mode = ''
                if (!bSlice) {
                    try {
                        mode = JSON.parse(body.toString('utf8')).mode
                    }
                    catch (err) {}
                }
                relayed.push(bSlice ? 'slice' : mode)
                if (onRelay) {
                    onRelay({ bSlice, mode })
                }
                if (bSlice && fault === 'cut') {
                    req.socket.destroy()
                    return
                }
                if (bSlice && fault === 'hang') {
                    return //不回應, 由前端之 timeout 結束
                }
                if (bSlice && fault === 'garbage') {
                    res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
                    res.end('not a packet')
                    return
                }
                if (bSlice && /^\d+$/.test(fault)) {
                    res.writeHead(Number(fault))
                    res.end()
                    return
                }
                let r = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (rr) => {
                    res.writeHead(rr.statusCode, rr.headers)
                    rr.pipe(res)
                })
                r.on('error', () => res.destroy())
                r.end(body)
            })
        })
        await new Promise((resolve) => srv.listen(portRelay, '127.0.0.1', resolve))
    })

    after(async function() {
        srv.closeAllConnections()
        srv.close()
        await wsv.stop()
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    beforeEach(function() {
        allowSlice = true
        onHandler = null
        ups = []
        fault = ''
        onRelay = null
        relayed = []
    })

    let kpDisk = {
        '刪除': (fp) => fs.rmSync(fp),
        '清空': (fp) => fs.writeFileSync(fp, ''),
        '縮短': (fp, buf) => fs.writeFileSync(fp, buf.subarray(0, buf.length / 2)),
        '增長': (fp, buf) => fs.writeFileSync(fp, Buffer.concat([buf, buf])),
        '同長改寫': (fp, buf) => fs.writeFileSync(fp, Buffer.alloc(buf.length, 251)),
    }
    for (let [k, retryUpload] of [...Object.keys(kpDisk).map((v) => [v, 2]), ['刪除', 0]]) {
        it(`第一片送達後檔案被${k}(retryUpload: ${retryUpload}): 恰一則事件、不重試、以讀取之錯誤訊息拒絕, 應用端收不到檔案`, async function() {
            let buf = uniq(sizeSlice * 5 + 7)
            let { fp, blob } = await mkFileBlob('mid.bin', buf)
            let bDone = false
            onSlice(1, () => {
                kpDisk[k](fp, buf)
                bDone = true
            })
            let { wo, rec } = mkClient({ retryUpload })
            let r = await settle(wo.upload('mid.bin', blob))
            assert.deepEqual(bDone, true, '前提: 切片已開始送出')
            assert.deepEqual(r.ok, false)
            assert.deepEqual(typeof r.e, 'string') //甲: 訊息字串
            assert.deepEqual(/could not be read/.test(r.e), true, r.e) //甲: 讀取之錯誤訊息
            assert.deepEqual(rec.events, [r.e]) //甲: 恰一則, 不加前綴
            assert.deepEqual({ nWait: rec.nWait(), nRetry: rec.nRetry() }, { nWait: 0, nRetry: 0 }) //甲: 不重試
            assert.deepEqual(ups.length, 0)
        })
    }

    it('對照: 檔案未改動者照常完成, 應用端收到之內容與來源一致、0 則事件', async function() {
        let buf = uniq(sizeSlice * 5 + 7)
        let { blob } = await mkFileBlob('keep.bin', buf)
        let { wo, rec } = mkClient()
        let r = await settle(wo.upload('keep.bin', blob))
        assert.deepEqual(r, { ok: true, v: { got: 'keep.bin' } })
        assert.deepEqual(rec.events, [])
        assert.deepEqual(ups.map((v) => v.from), ['merge-slices-get'])
        assert.deepEqual(ups[0].body.equals(buf), true)
    })

    it('輸入為位元組視圖: 雜湊依其內容計算, 內容相異之兩次上傳各得自己之內容(不互相去重), 0 則事件', async function() {
        let { wo, rec } = mkClient()
        let bufs = [uniq(sizeSlice * 2 + 7), uniq(sizeSlice * 2 + 7)]
        for (let buf of bufs) {
            let r = await settle(wo.upload('view.bin', new Uint8Array(buf)))
            assert.deepEqual(r, { ok: true, v: { got: 'view.bin' } })
        }
        assert.deepEqual(rec.events, [])
        assert.deepEqual(ups.map((v) => v.from), ['merge-slices-get', 'merge-slices-get'])
        assert.deepEqual(ups.map((v, i) => v.body.equals(bufs[i])), [true, true])
    })

    it('全部切片送完後檔案才被刪除: 合併與合併輪詢不讀檔, 仍成功、0 則事件', async function() {
        let buf = uniq(sizeSlice * 3 + 7)
        let { fp, blob } = await mkFileBlob('late.bin', buf)
        onRelay = ({ mode }) => {
            if (mode === 'merge-slices-push') {
                fs.rmSync(fp)
            }
        }
        let { wo, rec } = mkClient()
        let r = await settle(wo.upload('late.bin', blob))
        assert.deepEqual(fs.existsSync(fp), false, '前提: 檔案已刪除')
        assert.deepEqual(r, { ok: true, v: { got: 'late.bin' } }) //戊
        assert.deepEqual(rec.events, [])
        assert.deepEqual(ups[0].body.equals(buf), true)
    })

    it('續傳時逐片計算雜湊而檔案已讀不到: 恰一則事件、不重試(既有處置不變)', async function() {
        let buf = uniq(sizeSlice * 4 + 7)

        //先送出兩片後中止, 使伺服器留有切片
        let { fp, blob } = await mkFileBlob('resume.bin', buf)
        let ac = new AbortController()
        onSlice(3, () => ac.abort())
        let c1 = mkClient()
        let r1 = await settle(c1.wo.upload('resume.bin', blob, null, { signal: ac.signal }))
        assert.deepEqual({ ok: r1.ok, isReason: r1.e === ac.signal.reason, events: c1.rec.events }, { ok: false, isReason: true, events: [] })
        onHandler = null

        //再傳: 整檔雜湊之後(check-total-hash 送出時)檔案被刪除, 逐片雜湊即讀不到
        relayed = []
        onRelay = ({ mode }) => {
            if (mode === 'check-total-hash') {
                fs.rmSync(fp)
            }
        }
        let c2 = mkClient()
        let r2 = await settle(c2.wo.upload('resume.bin', blob))
        assert.deepEqual(r2.ok, false)
        assert.deepEqual(typeof r2.e, 'string')
        assert.deepEqual(c2.rec.events, [r2.e])
        assert.deepEqual(c2.rec.nWait(), 0)
        assert.deepEqual(relayed, ['check-total-hash'], '前提: 失敗發生於逐片雜湊, 未送出 check-slices-hash 與切片')
    })

    //對照組: 檔案仍讀得到, 或本就不是讀檔之失敗; nRead 為整片試讀之次數(只有「切片送出失敗而未得任何回應」者試讀)
    let cases = [
        {
            name: '斷線',
            set: () => {
                fault = 'cut'
            },
            nRead: 2,
            msg: /socket hang up|ECONNRESET/
        }, //乙
        {
            name: '逾時',
            set: () => {
                fault = 'hang'
            },
            opt: { timeout: 300 },
            nRead: 2,
            msg: /timeout of 300ms exceeded/
        }, //乙
        {
            name: 'HTTP 500',
            set: () => {
                fault = '500'
            },
            nRead: 0,
            msg: /Internal Server Error/
        }, //丙
        {
            name: 'permission denied',
            set: () => {
                allowSlice = false
            },
            nRead: 0,
            msg: /^permission denied$/
        }, //丙
        {
            name: '封包損毀',
            set: () => {
                fault = 'garbage'
            },
            nRead: 0,
            msg: /^invalid packet from server/
        }, //丙
        {
            name: 'HTTP 413(不重試)',
            set: () => {
                fault = '413'
            },
            nRead: 0,
            msg: /Payload Too Large/,
            nTry: 1
        }, //丙
    ]
    for (let c of cases) {
        it(`${c.name}而檔案仍讀得到: ${c.nTry === 1 ? '不重試、一則事件' : '照常重試 retryUpload 次、每次嘗試一則'}, 切片被試讀 ${c.nRead} 次`, async function() {
            let nTry = c.nTry || 2
            let { bb, rec: watch } = mkWatchBlob(uniq(sizeSlice * 2))
            onRelay = ({ mode }) => {
                if (mode === 'check-total-hash') {
                    watch.on = true
                }
            }
            c.set()
            let { wo, rec } = mkClient({ retryUpload: 1, ...c.opt })
            let r = await settle(wo.upload('net.bin', bb))
            assert.deepEqual(r.ok, false)
            assert.deepEqual(c.msg.test(r.e), true, String(r.e))
            assert.deepEqual(rec.events, Array(nTry).fill(r.e))
            assert.deepEqual({ nWait: rec.nWait(), nRetry: rec.nRetry() }, { nWait: nTry - 1, nRetry: nTry - 1 })
            assert.deepEqual(relayed.filter((v) => v === 'slice').length, nTry)
            assert.deepEqual(watch.n, c.nRead)
        })
    }

    it('斷線一次後恢復: 重試後成功、只有失敗之那一次有事件', async function() {
        let buf = uniq(sizeSlice * 3)
        let { blob } = await mkFileBlob('flaky.bin', buf)
        let n = 0
        onRelay = ({ bSlice }) => {
            if (bSlice) {
                n += 1
                fault = n === 2 ? 'cut' : ''
            }
        }
        let { wo, rec } = mkClient()
        let r = await settle(wo.upload('flaky.bin', blob))
        assert.deepEqual(r, { ok: true, v: { got: 'flaky.bin' } })
        assert.deepEqual({ nEvent: rec.events.length, nRetry: rec.nRetry() }, { nEvent: 1, nRetry: 1 }) //乙
        assert.deepEqual(ups[0].body.equals(buf), true)
    })

    it('輸入為位元組視圖而斷線: 照常重試 retryUpload 次、每次嘗試一則', async function() {
        fault = 'cut'
        let { wo, rec } = mkClient()
        let r = await settle(wo.upload('u8a.bin', new Uint8Array(uniq(sizeSlice * 2))))
        assert.deepEqual(r.ok, false)
        assert.deepEqual({ events: rec.events, nRetry: rec.nRetry() }, { events: [r.e, r.e], nRetry: 1 })
    })

    it('切片階段 getToken 拋錯: 不試讀、照常重試、每次嘗試一則', async function() {
        let { bb, rec: watch } = mkWatchBlob(uniq(sizeSlice * 2))
        onRelay = () => {
            watch.on = true
        }
        let n = 0
        let { wo, rec } = mkClient({
            getToken: () => {
                n += 1
                if (n > 1) {
                    throw new Error('token error') //第 1 次為 check-total-hash, 其後為切片
                }
                return 't'
            },
        })
        let r = await settle(wo.upload('token.bin', bb))
        assert.deepEqual({ r, events: rec.events, nRetry: rec.nRetry(), nRead: watch.n }, { r: { ok: false, e: 'token error' }, events: ['token error', 'token error'], nRetry: 1, nRead: 0 })
    })

    it('宿主攔截器以任意值拒絕切片之失敗: 不試讀、照常重試、以原值拒絕(只有本套件之請求所生之錯誤才據以試讀)', async function() {
        let { bb, rec: watch } = mkWatchBlob(uniq(sizeSlice * 2))
        watch.on = true
        let v = { tag: 'host value' }
        let id = axios.interceptors.response.use(undefined, () => Promise.reject(v))
        try {
            fault = 'cut'
            let { wo, rec } = mkClient()
            watch.on = false
            onRelay = () => {
                watch.on = true
            }
            let r = await settle(wo.upload('hook.bin', bb))
            assert.deepEqual(r.e === v, true)
            assert.deepEqual({ events: rec.events, nRetry: rec.nRetry(), nRead: watch.n }, { events: [v, v], nRetry: 1, nRead: 0 })
        }
        finally {
            axios.interceptors.response.eject(id)
        }
    })

    it('試讀中中止: 立即以 signal.reason 拒絕、0 則事件、不重試; 其後試讀才失敗亦無未處理之 rejection', async function() {
        let { bb, rec: watch } = mkWatchBlob(uniq(sizeSlice * 2))
        onRelay = () => {
            watch.on = true
        }
        fault = 'cut'
        let failRead = null
        let ac = new AbortController()
        let reason = { tag: 'user abort' }
        watch.read = () => new Promise((resolve, reject) => {
            failRead = () => reject(new Error('read failed late'))
            setImmediate(() => ac.abort(reason))
        })
        let un = []
        let onUn = (e) => un.push(e)
        process.on('unhandledRejection', onUn)
        try {
            let { wo, rec } = mkClient()
            let r = await settle(wo.upload('abort.bin', bb, null, { signal: ac.signal }))
            assert.deepEqual(r.e === reason, true, String(r.e)) //丁
            assert.deepEqual(rec.events, []) //丁
            failRead()
            await new Promise((resolve) => setImmediate(() => setImmediate(resolve)))
            assert.deepEqual({ nWait: rec.nWait(), nRead: watch.n, events: rec.events, un }, { nWait: 0, nRead: 1, events: [], un: [] })
        }
        finally {
            process.off('unhandledRejection', onUn)
        }
    })

    it('切片失敗之當下已中止(試讀之前): 以 signal.reason 拒絕、0 則事件、不試讀', async function() {
        let { bb, rec: watch } = mkWatchBlob(uniq(sizeSlice * 2))
        onRelay = () => {
            watch.on = true
        }
        fault = 'cut'
        let ac = new AbortController()
        let reason = { tag: 'user abort' }
        let id = axios.interceptors.response.use(undefined, (err) => {
            ac.abort(reason)
            return Promise.reject(err)
        })
        try {
            let { wo, rec } = mkClient()
            let r = await settle(wo.upload('abort2.bin', bb, null, { signal: ac.signal }))
            assert.deepEqual(r.e === reason, true, String(r.e)) //丁
            assert.deepEqual({ events: rec.events, nWait: rec.nWait(), nRead: watch.n }, { events: [], nWait: 0, nRead: 0 })
        }
        finally {
            axios.interceptors.response.eject(id)
        }
    })

})
