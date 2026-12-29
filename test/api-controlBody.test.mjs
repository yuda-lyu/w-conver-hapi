import assert from 'assert'
import fs from 'fs'
import http from 'http'
import zlib from 'zlib'
import Hapi from '@hapi/hapi'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../src/WConverhpServer.mjs'
import axes from './tools/api-axes.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts
let { allRoutes } = axes


/**
 * api: 控制類路由(/ulctr、/dwgfn、/dw)驗證通過後之本體收取與解析(規則帳本 R38、R6)
 *
 * 三路由之本體由套件自行收取與解析(原為 hapi 之 parse:true), 接受之範圍不得比原本寬鬆:
 *   - 上限: 取 opt.sizeMsg 與固定上限(軸之 bodyMax)之小者, 等於上限者接受, 多 1 位元組即 413; 帶與不帶 Content-Length 之回應相同
 *   - Content-Type: 未給視為 JSON; 有給須為 application/json 或 application/<x>+json, 其餘為無效封包
 *   - Content-Encoding: 不解壓, 有給而非 identity 者為無效封包
 *   - 本體: 須為有效之 UTF-8(無效者不以替代字元續行); 須為 JSON 且頂層為物件(BOM 不予去除, 帶者非 JSON, 與 /main 一致); 名為 __proto__ 之鍵(含跳脫與巢狀)為無效封包
 * 無效封包一律 HTTP 200 + Return-Type error + invalid request packet(不標示 retryable) + 恰一則事件, 事件之原因為固定詞彙而不含本體內容
 */
describe('api-controlBody', function() {
    this.timeout(60000)

    let fdRoot = './test/_tmp/api-controlBody'
    let keys = Object.keys(allRoutes).filter((k) => allRoutes[k].reqBody === 'json')
    let agent = new http.Agent({ keepAlive: true })
    let SMALL = 2048

    //svs, def 為預設 sizeMsg; small 為 sizeMsg 小於兩種固定上限; ext 為外部伺服器自訂 payload.failAction; nofd 為 pathUploadTemp 有給而無效
    let svs = {
        def: { port: portOf('api-controlBody', 0), opt: {} },
        small: { port: portOf('api-controlBody', 1), opt: { sizeMsg: SMALL } },
        ext: { port: portOf('api-controlBody', 2), opt: { sizeMsg: SMALL }, ext: true },
        nofd: { port: portOf('api-controlBody', 3), opt: { pathUploadTemp: '' } },
    }

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        for (let name of Object.keys(svs)) {
            let sv = svs[name]
            sv.errs = []
            sv.apps = []
            sv.nVerify = 0
            let opt = {
                pathUploadTemp: `${fdRoot}/${name}`,
                funLog: () => {},
                verifyConn: () => {
                    sv.nVerify += 1
                    return true
                },
                ...sv.opt,
            }
            if (sv.ext) {
                sv.server = Hapi.server({ port: sv.port, host: '127.0.0.1', routes: { payload: { failAction: 'ignore' } } })
                sv.wsv = new WConverhpServer({ ...opt, pathUploadTemp: opt.pathUploadTemp, serverHapi: sv.server })
            }
            else {
                sv.wsv = new WConverhpServer({ ...opt, pathUploadTemp: opt.pathUploadTemp, port: sv.port, useInert: false })
            }
            sv.wsv.on('error', (e) => sv.errs.push(String(e)))
            sv.wsv.on('upload', (input, pm) => pm.resolve(1))
            sv.wsv.on('download', (input, pm) => {
                sv.apps.push(input.fileId)
                pm.resolve({ streamRead: Buffer.from('abc'), filename: 'a.txt', fileSize: 3, fileType: 'text/plain' })
            })
            await sv.wsv.ready
            if (sv.ext) {
                await sv.server.start()
            }
        }
    })

    after(async function() {
        agent.destroy()
        for (let name of Object.keys(svs)) {
            await (svs[name].ext ? svs[name].server.stop() : svs[name].wsv.stop())
        }
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    //hit, 送一格並取觀察值; ct、ce 為 undefined 者不給該標頭
    let hit = async(name, k, body, { ct = 'application/json', ce, chunked = false } = {}) => {
        let sv = svs[name]
        sv.errs.length = 0
        sv.apps.length = 0
        sv.nVerify = 0
        body = Buffer.isBuffer(body) ? body : Buffer.from(body)
        let headers = { 'Authorization': 'Bearer t', ...(chunked ? { 'Transfer-Encoding': 'chunked' } : { 'Content-Length': body.length }) }
        if (ct !== null) {
            headers['Content-Type'] = ct
        }
        if (ce !== undefined) {
            headers['Content-Encoding'] = ce
        }
        let r = await new Promise((resolve, reject) => {
            let req = http.request({ host: '127.0.0.1', port: sv.port, path: `/api/${k}`, method: 'POST', headers, agent }, (res) => {
                let bs = []
                res.on('data', (b) => bs.push(b))
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(bs) }))
                res.on('error', reject)
            })
            req.on('error', reject)
            req.end(body)
        })
        let rt = r.headers['return-type']
        return {
            status: r.status,
            returnType: rt,
            retryable: r.headers['return-retryable'],
            connection: r.headers.connection,
            o: rt === 'error' ? u8arr2obj(new Uint8Array(r.buf)) : null,
            text: r.status === 413 ? r.buf.toString('utf8') : '',
            errs: [...sv.errs],
            nApp: sv.apps.length,
            nVerify: sv.nVerify,
        }
    }

    //goodOf, 該路由之合法本體(取自軸)
    let goodOf = (k) => String(allRoutes[k].requestOf(1, 'f1').init.body)

    //okOf, 斷言該請求被接受而進到路由之正常處理
    let okOf = (r, k, tag) => {
        assert.strict.deepEqual(r.status, 200, tag)
        assert.strict.deepEqual(r.returnType !== 'error', true, `${tag}: ${JSON.stringify(r)}`)
        assert.strict.deepEqual(r.errs, [], tag)
        assert.strict.deepEqual(r.nApp, allRoutes[k].appEvent === 'download' ? 1 : 0, tag)
        assert.strict.deepEqual(r.connection, 'keep-alive', tag)
    }

    //badOf, 斷言為無效封包: 固定封包 + 恰一則固定詞彙之事件, 應用端事件不觸發, 本體已讀完故連線得以沿用
    let badOf = (r, k, reason, tag) => {
        assert.strict.deepEqual({ status: r.status, returnType: r.returnType, retryable: r.retryable, o: r.o, errs: r.errs, nApp: r.nApp, connection: r.connection }, {
            status: 200,
            returnType: 'error',
            retryable: undefined,
            o: { error: 'invalid request packet' },
            errs: [`invalid request packet for ${allRoutes[k].api}: ${reason}`],
            nApp: 0,
            connection: 'keep-alive',
        }, tag)
    }

    //padTo, 以 JSON 之空白補至指定位元組數
    let padTo = (s, n) => Buffer.concat([Buffer.from(s), Buffer.alloc(n - Buffer.byteLength(s), 32)])

    for (let k of keys) {
        let df = allRoutes[k]

        for (let { name, max, why } of [
            { name: 'def', max: df.bodyMax, why: `預設 sizeMsg 下取固定上限 ${df.bodyMax}` },
            { name: 'small', max: SMALL, why: 'sizeMsg 較小時取 sizeMsg' },
        ]) {
            it(`/${k} 本體上限(${why}): 等於上限者接受; 多 1 位元組即 413, 帶與不帶 Content-Length 之回應本體相同, 0 則 error 事件`, async function() {
                okOf(await hit(name, k, padTo(goodOf(k), max)), k, '等於上限')
                okOf(await hit(name, k, padTo(goodOf(k), max), { chunked: true }), k, '等於上限(無 Content-Length)')
                let expect = { statusCode: 413, error: 'Request Entity Too Large', message: `Payload content length greater than maximum allowed: ${max}` }
                for (let chunked of [false, true]) { //兩者皆於驗證通過後判定, 故 verifyConn 皆為一次(帳本 R38)
                    let r = await hit(name, k, padTo(goodOf(k), max + 1), { chunked })
                    assert.strict.deepEqual({ status: r.status, o: JSON.parse(r.text || 'null'), returnType: r.returnType, errs: r.errs, nApp: r.nApp, nVerify: r.nVerify }, { status: 413, o: expect, returnType: undefined, errs: [], nApp: 0, nVerify: 1 }, `chunked[${chunked}]`)
                }
            })
        }

        it(`/${k} 外部 serverHapi 另設 routes.payload.failAction 為 ignore 時, 超過上限者仍為 413 而不觸發應用端`, async function() {
            let r = await hit('ext', k, padTo(goodOf(k), SMALL + 1))
            assert.strict.deepEqual({ status: r.status, nVerify: r.nVerify, errs: r.errs, nApp: r.nApp }, { status: 413, nVerify: 1, errs: [], nApp: 0 })
            okOf(await hit('ext', k, goodOf(k)), k, '對照組')
        })

        it(`/${k} Content-Type: 未給與 JSON 類接受, 其餘一律為無效封包`, async function() {
            for (let ct of [null, 'application/json', 'APPLICATION/JSON', 'application/json;charset=utf-8', 'application/json; charset="utf-8"', 'application/json ; charset=utf-8', 'application/vnd.api+json', 'application/problem+json; charset=utf-8']) {
                okOf(await hit('def', k, goodOf(k), { ct }), k, `ct[${ct}]`)
            }
            let bads = [
                'application/jsonx', 'xapplication/json', 'application/json+x', 'application/+json', 'application/x y+json',
                'text/json', 'text/plain', 'multipart/form-data; boundary=BB', 'application/x-www-form-urlencoded', 'application/octet-stream', 'application/xml',
                'abc', 'application/json; charset=utf-8; charset=utf-8', 'application/json; charset="utf-8";charset=big5',
            ]
            for (let ct of bads) {
                badOf(await hit('def', k, goodOf(k), { ct }), k, 'Content-Type must be application/json', `ct[${ct}]`)
            }
        })

        it(`/${k} Content-Encoding: 未給、空字串與 identity 接受; 其餘不解壓而為無效封包(含內容確為該壓縮格式者)`, async function() {
            for (let ce of [undefined, '', 'identity', 'IDENTITY']) {
                okOf(await hit('def', k, goodOf(k), { ce }), k, `ce[${ce}]`)
            }
            for (let [ce, body] of [
                ['gzip', zlib.gzipSync(goodOf(k))],
                ['deflate', zlib.deflateSync(goodOf(k))],
                ['br', zlib.brotliCompressSync(goodOf(k))],
                ['x-foo', goodOf(k)],
                ['identity, gzip', goodOf(k)],
            ]) {
                badOf(await hit('def', k, body, { ce }), k, 'encoded body is not accepted', `ce[${ce}]`)
            }
        })

        it(`/${k} 本體形狀: 空本體、截斷、帶 BOM 者非 JSON; 頂層為陣列、null、數字、字串、布林者非物件; 空物件為有效封包而由參數檢核回應`, async function() {
            for (let body of ['', ' ', '{"fileId":', `\ufeff${goodOf(k)}`]) {
                badOf(await hit('def', k, body), k, 'body is not a valid JSON text', `body[${body}]`)
            }
            for (let body of ['null', '[]', `[${goodOf(k)}]`, '1', '"s"', 'true']) {
                badOf(await hit('def', k, body), k, 'body is not a JSON object', `body[${body}]`)
            }
            let r = await hit('def', k, '{}')
            assert.strict.deepEqual({ status: r.status, returnType: r.returnType, retryable: r.retryable, r: r.o.retryable, errs: r.errs }, { status: 200, returnType: 'error', retryable: 'false', r: false, errs: [] })
            assert.strict.deepEqual(/^invalid (mode|fileId) in payload$/.test(r.o.error), true, r.o.error)
        })

        it(`/${k} 本體含無效之 UTF-8 位元組(鍵值內、鍵名內、字串外、尾端截斷)為無效封包, 不以替代字元續行; 有效之多位元組文字照常接受`, async function() {
            //wrap, 於合法本體之末鍵後加一鍵, 其值之位元組自訂
            let head = goodOf(k).replace(/\}$/, '')
            let wrap = (bs) => Buffer.concat([Buffer.from(`${head},"p":"`), Buffer.from(bs), Buffer.from('"}')])
            let bads = {
                '單獨之後續位元組': wrap([0x80]),
                '不存在之起始位元組': wrap([0xff]),
                '過長編碼': wrap([0xc0, 0xaf]),
                '代理碼位': wrap([0xed, 0xa0, 0x80]),
                '超出範圍之碼位': wrap([0xf4, 0x90, 0x80, 0x80]),
                '序列不完整': wrap([0xe4, 0xb8]),
                '鍵名內': Buffer.concat([Buffer.from(`${head},"`), Buffer.from([0xff]), Buffer.from('":1}')]),
                '字串外之尾端': Buffer.concat([Buffer.from(goodOf(k)), Buffer.from([0xe4])]),
            }
            for (let [name, body] of Object.entries(bads)) {
                badOf(await hit('def', k, body), k, 'body is not valid UTF-8', name)
            }
            for (let s of ['中文', '😀', '\u00e9', '\ufffd']) {
                okOf(await hit('def', k, wrap(Buffer.from(s))), k, `有效[${s}]`)
            }
        })

        it(`/${k} 名為 __proto__ 之鍵(頂層、巢狀、陣列內、以跳脫表達、冒號前有空白)為無效封包; 字串值內之同名文字與相近之鍵不受影響`, async function() {
            let withKey = (s) => goodOf(k).replace(/\}$/, `,${s}}`)
            let esc = (s, up) => [...s].map((c) => {
                let h = c.charCodeAt(0).toString(16).padStart(4, '0')
                return `\\u${up ? h.toUpperCase() : h}`
            }).join('')
            for (let s of [
                '"__proto__":{"z":1}',
                '"__proto__" \n\t:{"z":1}',
                '"p":{"__proto__":{"z":1}}',
                '"p":[{"q":{"__proto__":1}}]',
                `"${esc('__proto__', false)}":{"z":1}`,
                `"${esc('__proto__', true)}":{"z":1}`,
                '"_\\u005fproto\\u005F_":{"z":1}',
            ]) {
                assert.strict.deepEqual(typeof JSON.parse(withKey(s)), 'object', `前提: 須為合法 JSON ${s}`)
                badOf(await hit('def', k, withKey(s)), k, 'body contains forbidden key', s)
            }
            for (let s of ['"p":"__proto__"', '"p":"\\"__proto__\\":1"', '"_proto_":1', '"proto":1', '"x__proto__":1', '"__proto__x":1', '"constructor":{"prototype":{"z":1}}']) {
                okOf(await hit('def', k, withKey(s)), k, s)
            }
            assert.strict.deepEqual({}.z, undefined, '其他物件不得受影響')
        })

    }

    it('/ulctr 各欄未給時之回應: 逐欄指明缺少者; 屬參數錯誤者標示不可重試, 0 則事件; queueId 未給者之原因以事件通知', async function() {
        let fileHash = 'abcdef0123456789'
        let one = async(body) => {
            let r = await hit('def', 'ulctr', JSON.stringify(body))
            return { status: r.status, returnType: r.returnType, o: r.o, errs: r.errs }
        }
        let param = (error) => ({ status: 200, returnType: 'error', o: { error, retryable: false }, errs: [] })
        let fail = (error) => ({ status: 200, returnType: 'error', o: { error }, errs: [] })
        for (let [body, expect] of [
            [{ fileHash }, param('invalid mode in payload')],
            [{ mode: 'check-total-hash', fileSize: 1 }, param('invalid fileHash in payload')],
            [{ mode: 'check-slices-hash', fileSliceHashs: ['a'] }, param('invalid fileHash in payload')],
            [{ mode: 'merge-slices-push', chunkTotal: 1 }, param('invalid fileHash in payload')],
            [{ mode: 'merge-slices-get', queueId: 'a|b|c' }, param('invalid fileHash in payload')],
            [{ mode: 'merge-slices-push', fileHash }, param('invalid chunkTotal in payload')],
            [{ mode: 'check-total-hash', fileHash }, fail('check-total-hash: invalid fileSize in payload')],
            [{ mode: 'check-slices-hash', fileHash }, fail('check-slices-hash: no fileSliceHashs')],
        ]) {
            assert.strict.deepEqual(await one(body), expect, JSON.stringify(body))
        }
        let r = await one({ mode: 'merge-slices-get', fileHash })
        assert.strict.deepEqual({ returnType: r.returnType, errs: r.errs }, { returnType: 'success', errs: [`invalid queueId for fileHash[${fileHash}]: invalid queueId[]`] })
    })

    it('/ulctr 於 pathUploadTemp 無效時之拒絕位於收完本體之後: 回應內容不變, 連線得以沿用', async function() {
        let r = await hit('nofd', 'ulctr', goodOf('ulctr'))
        assert.strict.deepEqual({ status: r.status, o: r.o, connection: r.connection, errs: r.errs }, { status: 200, o: { error: 'upload is unavailable', retryable: false }, connection: 'keep-alive', errs: [] })
        badOf(await hit('nofd', 'ulctr', '{'), 'ulctr', 'body is not a valid JSON text', '無效封包先於此判定')
    })

})
