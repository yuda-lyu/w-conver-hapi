/**
 * 應用端交出各種串流之伺服器子行程(供 test/api-downloadStreamFail.test.mjs 以 fork 執行)
 *
 * fileId 為 <串流種類>[:<方法之異常>]/<回傳物件之形狀>[/<交出之時點>], 見下方 streams、faults、shapes 與 hands
 * 環境變數: W_PORT 監聽埠、W_FD 切片暫存夾
 * 與父行程以 IPC 溝通: 就緒時送 { ready }, 收到 'stat' 回 { stat: { evs, nOpen, nClose, nListen, nOnRead, nBad, nThen, nWarn } }, 收到 'reset' 歸零後回 { reset };
 * evs 為 error 事件之文字, nOpen 與 nClose 為交出與已關閉之串流數, nListen 為最近交出之串流之 error 監聽數, nOnRead 為 on-count 之串流其 on 被讀取之次數,
 * nBad 為不是串流之物件其 destroy 被呼叫之次數, nThen 為 then-own 之串流其 then 被呼叫之次數, nWarn 為行程警告數(啟動起累計);
 * IPC 中斷(父行程結束或呼叫 disconnect)即自行結束, 不殘留
 * 不掛 uncaughtException 與 unhandledRejection 之監聽
 */
import fs from 'fs'
import path from 'path'
import stream from 'stream'
import { fileURLToPath } from 'url'
import WConverhpServer from '../../src/WConverhpServer.mjs'


let evs = []
let nOpen = 0
let nClose = 0
let nOnRead = 0
let nBad = 0
let nThen = 0
let nWarn = 0
let last = null
let gone = null
let body = Buffer.from('0123456789')

process.on('warning', () => {
    nWarn += 1
})

//mk, 送出 body 之串流, 以 opt 覆寫其部分行為
let mk = (opt = {}) => new stream.Readable({
    read() {
        this.push(body)
        this.push(null)
    },
    ...opt,
})

//streams, 串流種類
//gone 為每次交出同一個已關閉之串流
let streams = {
    'ok': () => mk(),
    'file': () => fs.createReadStream(fileURLToPath(import.meta.url)),
    'missing': () => fs.createReadStream(path.resolve(process.env.W_FD, 'no-such-file')),
    'open-now': () => mk({
        construct(cb) {
            cb(new Error('canary'))
        },
    }),
    'aborted': () => fs.createReadStream(fileURLToPath(import.meta.url), { signal: AbortSignal.abort() }),
    'open-later': () => mk({
        construct(cb) {
            setTimeout(() => cb(new Error('canary')), 30)
        },
    }),
    'close': () => mk({
        destroy(e, cb) {
            cb(new Error('canary'))
        },
    }),
    'gone': () => {
        if (gone === null) {
            gone = streams['file']()
            gone.destroy()
        }
        return gone
    },
    'object': () => ({
        destroy() {
            nBad += 1
        },
    }),
}

//unreadable, 使物件之某屬性讀取時拋錯
let unreadable = (o, name) => Object.defineProperty(o, name, {
    enumerable: true,
    get() {
        throw new Error('canary')
    },
})

//tagged, 使 Promise 帶自訂之型別標籤
let tagged = (p) => Object.defineProperty(p, Symbol.toStringTag, { value: 'X' })

//faults, 串流方法之異常: <方法>-trap 為讀取時拋錯, <方法>-nofn 為不是函數, <方法>-async 為回傳拒絕之 Promise, <方法>-tag 為所回傳拒絕之 Promise 帶自訂之型別標籤, <方法>-throw 為呼叫時拋錯; destroy 之後三者仍會關閉串流
//on-async、on-tag 皆未掛上監聽; on-own 為 on-async 而應用端已自行掛一個; on-late 為稍後才掛上; on-wrap 為照常掛上而以另一函數包裝監聽者; on-count 計 on 被讀取之次數
//proto-trap 為讀取 pipe 與原型皆拋錯之代理物件
//<方法>-thenable 為回傳只有 then 之物件而其拒絕, <方法>-then-trap 為所回傳之物件讀取 then 時拋錯, then-own 為串流自身有 then 而方法回傳該串流(不得被當成 Promise)
let faults = {
    'on-thenable': (s) => Object.assign(s, { on: () => ({ then: (resolve, reject) => reject(new Error('canary')) }) }),
    'destroy-thenable': (s) => {
        let destroy = s.destroy
        return Object.assign(s, {
            destroy: () => {
                destroy.call(s)
                return { then: (resolve, reject) => reject(new Error('canary')) }
            },
        })
    },
    'destroy-then-trap': (s) => {
        let destroy = s.destroy
        return Object.assign(s, {
            destroy: () => {
                destroy.call(s)
                return unreadable({}, 'then')
            },
        })
    },
    'then-own': (s) => Object.assign(s, {
        then: (resolve) => {
            nThen += 1
            resolve(null)
        },
    }),
    'on-trap': (s) => unreadable(s, 'on'),
    'on-nofn': (s) => Object.assign(s, { on: 1 }),
    'on-throw': (s) => Object.assign(s, {
        on: () => {
            throw new Error('canary')
        },
    }),
    'on-tag': (s) => Object.assign(s, { on: () => tagged(Promise.reject(new Error('canary'))) }),
    'on-own': (s) => faults['on-async'](s.on('error', () => {})),
    'on-late': (s) => {
        let on = s.on
        return Object.assign(s, {
            on: async(...args) => {
                await null
                return on.apply(s, args)
            },
        })
    },
    'on-wrap': (s) => {
        let on = s.on
        return Object.assign(s, { on: (name, fun) => on.call(s, name, (...args) => fun(...args)) })
    },
    'on-count': (s) => {
        let on = s.on
        return Object.defineProperty(s, 'on', {
            get() {
                nOnRead += 1
                return on
            },
        })
    },
    'pipe-trap': (s) => unreadable(s, 'pipe'),
    'proto-trap': (s) => new Proxy(unreadable(s, 'pipe'), {
        getPrototypeOf() {
            throw new Error('canary')
        },
    }),
    'on-async': (s) => Object.assign(s, {
        on: async() => {
            throw new Error('canary')
        },
    }),
    'destroy-async': (s) => {
        let destroy = s.destroy
        return Object.assign(s, {
            destroy: async() => {
                destroy.call(s)
                throw new Error('canary')
            },
        })
    },
    'destroy-tag': (s) => {
        let destroy = s.destroy
        return Object.assign(s, {
            destroy: () => {
                destroy.call(s)
                return tagged(Promise.reject(new Error('canary')))
            },
        })
    },
    'destroy-throw': (s) => {
        let destroy = s.destroy
        return Object.assign(s, {
            destroy: () => {
                destroy.call(s)
                throw new Error('canary')
            },
        })
    },
}

//make, 產生一個串流並計其交出與關閉(重複交出者不計關閉, 不是串流之物件皆不計)
let make = (kind) => {
    let [name, fault] = kind.split(':')
    let s = streams[name]()
    if (name === 'object') {
        return s
    }
    nOpen += 1
    last = s
    if (name !== 'gone') {
        s.once('close', () => {
            nClose += 1
        })
    }
    return fault ? faults[fault](s) : s
}

//shapes, 回傳物件之形狀: plain 為四欄皆有效, bad 為檔名與大小皆無效(三條下載路由各取其必要者), trap 為檔名讀取時拋錯, getter 為每次讀取 streamRead 皆得新串流
let others = { filename: 'f.bin', fileSize: body.length, fileType: 'application/octet-stream' }
let shapes = {
    'plain': (get) => ({ ...others, streamRead: get() }),
    'bad': (get) => ({ ...others, streamRead: get(), filename: 1, fileSize: -1 }),
    'trap': (get) => unreadable({ ...others, streamRead: get() }, 'filename'),
    'getter': (get) => Object.defineProperty({ ...others }, 'streamRead', { enumerable: true, get }),
}

//wait, 延後 ms 毫秒之 Promise
let wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

//ok, 正常之回傳物件
let ok = () => shapes['plain'](() => make('ok'))

//hands, 交出之時點: now 為監聽器內, later 為計時器內, promise 為交出 Promise, again 為監聽器內交出正常之串流後於計時器內再次交出
//again-sync 為同時再次交出, again-promise 為再次交出 Promise, again-reject 為再次交出拒絕之 Promise,
//same 為再次交出之物件帶同一串流, same-promise 為先交出稍後才落定之 Promise 而再次交出者帶同一串流,
//refuse 為只拒絕, refused 為拒絕後才交出, refused-promise 為先交出稍後拒絕之 Promise 而後再次交出,
//own 為應用端不交出該串流而自行掛監聽(on 不可用者略過)並關閉, 另交出正常之串流
let hands = {
    'now': (pm, out) => pm.resolve(out()),
    'later': (pm, out) => setTimeout(() => pm.resolve(out()), 5),
    'promise': (pm, out) => pm.resolve(Promise.resolve(out())),
    'again': (pm, out) => {
        pm.resolve(shapes['plain'](() => make('ok')))
        setTimeout(() => pm.resolve(out()), 5)
    },
    'again-sync': (pm, out) => {
        pm.resolve(ok())
        pm.resolve(out())
    },
    'again-promise': (pm, out) => {
        pm.resolve(ok())
        setTimeout(() => pm.resolve(wait(5).then(out)), 5)
    },
    'again-reject': (pm) => {
        pm.resolve(ok())
        pm.resolve(Promise.reject(new Error('canary')))
    },
    'same': (pm, out) => {
        let o = out()
        pm.resolve(o)
        pm.resolve({ ...o })
    },
    'same-promise': (pm, out) => {
        let o = out()
        pm.resolve(wait(20).then(() => o))
        pm.resolve({ ...o })
    },
    'refuse': (pm) => pm.reject('canary'),
    'refused': (pm, out) => {
        pm.reject('canary')
        pm.resolve(out())
    },
    'refused-promise': (pm, out) => {
        pm.resolve(wait(20).then(() => Promise.reject(new Error('canary'))))
        pm.resolve(out())
    },
    'own': (pm, out) => {
        let s = out().streamRead
        try {
            s.on('error', () => {})
        }
        catch (err) {}
        s.destroy()
        pm.resolve(ok())
    },
}

let wsv = new WConverhpServer({
    port: Number(process.env.W_PORT),
    useInert: false,
    pathUploadTemp: process.env.W_FD,
    funLog: () => {},
    verifyConn: () => true,
})
wsv.on('error', (e) => evs.push(e))
wsv.on('execute', (func, input, pm) => pm.resolve(1))
wsv.on('upload', (input, pm) => pm.resolve(1))
wsv.on('download', (input, pm) => {
    let [kind, shape, hand = 'now'] = input.fileId.split('/')
    hands[hand](pm, () => shapes[shape](() => make(kind)))
})

process.on('message', (m) => {
    if (m === 'stat') {
        process.send({ stat: { evs, nOpen, nClose, nListen: last === null ? 0 : last.listenerCount('error'), nOnRead, nBad, nThen, nWarn } })
    }
    if (m === 'reset') {
        evs = []
        nOpen = 0
        nClose = 0
        nOnRead = 0
        nBad = 0
        nThen = 0
        process.send({ reset: true })
    }
})
process.on('disconnect', () => process.exit(0))

process.send({ ready: await wsv.ready })
