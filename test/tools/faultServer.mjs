/**
 * 收取本體時拋出未預期例外之伺服器子行程(供 test/api-replyFixedMessage.test.mjs 以 fork 執行)
 *
 * 刻意不掛 unhandledRejection 監聽: 未處理之 rejection 依 Node 預設使行程結束, 父行程以離開碼得知
 *
 * 環境變數: W_PORT 監聽埠、W_FD 切片暫存夾、W_SIZE_MSG 與 W_SIZE_SLICE 本體上限
 * 請求標頭 x-fault 指定於何時拋錯(見 faults), 未給者不動
 * 與父行程以 IPC 溝通: 就緒時送 { ready };
 *   收到 { cmd: 'stat' } 回 { stat: { evs, timers, rms } }: 自上次歸零以來之 error 事件、仍在途之收完時限計時器個數、刪除暫存檔失敗之診斷
 *   收到 { cmd: 'reset', msDrain } 歸零並回 { stat }; msDrain 有給者以之取代收完時限 60 秒
 * IPC 中斷(父行程結束或呼叫 disconnect)即自行結束, 不殘留
 */
import Hapi from '@hapi/hapi'
import WConverhpServer from '../../src/WConverhpServer.mjs'


let MS_DRAIN = 60000
let msDrain = MS_DRAIN
let evs = []
let rms = []

//timers, 仍在途之收完時限計時器
let timers = new Set()
let setTimeoutOrig = globalThis.setTimeout
let clearTimeoutOrig = globalThis.clearTimeout
globalThis.setTimeout = (f, ms, ...a) => {
    if (ms !== MS_DRAIN) {
        return setTimeoutOrig(f, ms, ...a)
    }
    let t = setTimeoutOrig(() => {
        timers.delete(t)
        f()
    }, msDrain)
    timers.add(t)
    return t
}
globalThis.clearTimeout = (t) => {
    timers.delete(t)
    return clearTimeoutOrig(t)
}

//throwOn, 使本體串流於註冊指定事件之監聽時拋錯, 各請求以前 times 次為限
let throwOn = (ev, times) => (p) => {
    let on = p.on
    let n = times
    p.on = function(e, f) {
        if (e === ev && n > 0) {
            n -= 1
            throw new Error('canary')
        }
        return on.call(this, e, f)
    }
}

//destroyedOf, 本體串流自身之 destroyed(定義於原型鏈上)
let destroyedOf = (p) => {
    let c = Object.getPrototypeOf(p)
    while (!Object.getOwnPropertyDescriptor(c, 'destroyed')) {
        c = Object.getPrototypeOf(c)
    }
    return Object.getOwnPropertyDescriptor(c, 'destroyed').get.call(p)
}

//throwOnDestroyed, 使第一次讀取 destroyed 時拋錯: 收取處於接上目的串流之後才讀它
let throwOnDestroyed = (p) => {
    let b = false
    Object.defineProperty(p, 'destroyed', {
        get: () => {
            if (!b) {
                b = true
                throw new Error('canary')
            }
            return destroyedOf(p)
        },
    })
}

//throwOnDrain, 使不帶引數之 unpipe 拋錯
let throwOnDrain = (p) => {
    let unpipe = p.unpipe
    p.unpipe = function(d) {
        if (d === undefined) {
            throw new Error('canary')
        }
        return unpipe.call(this, d)
    }
}

//faults, 拋錯之時點; end-twice 之第二次為其後之收完(drainPayload)所註冊者, 即收完亦無法進行(再後者為 Node 自身所註冊);
//drain 只在收完時拋錯(收完以不帶引數之 unpipe 起首), 供驗超限之計數處;
//destroyed-stuck 之目的串流已接上而收完時無從卸下(收完以不帶引數之 unpipe 卸下全部; 帶引數者為 Node 自身所呼叫)
let faults = {
    'pipe': (p) => {
        p.pipe = () => {
            throw new Error('canary')
        }
    },
    'end-once': throwOn('end', 1),
    'end-twice': throwOn('end', 2),
    'destroyed-once': throwOnDestroyed,
    'drain': throwOnDrain,
    'destroyed-stuck': (p) => {
        throwOnDestroyed(p)
        throwOnDrain(p)
    },
}

let hs = Hapi.server({ host: '127.0.0.1', port: Number(process.env.W_PORT), debug: false, routes: { timeout: { server: false, socket: false } } })
hs.ext('onPreHandler', (req, h) => {
    let f = faults[req.headers['x-fault']]
    if (f) {
        f(req.payload)
    }
    return h.continue
})
let wsv = new WConverhpServer({
    serverHapi: hs,
    pathUploadTemp: process.env.W_FD,
    sizeMsg: Number(process.env.W_SIZE_MSG),
    sizeSlice: Number(process.env.W_SIZE_SLICE),
    delayForSlice: 0,
    funLog: (label, v) => {
        if (label === 'apiUploadSlice remove temp err') {
            rms.push(v)
        }
    },
    verifyConn: () => true,
})
wsv.on('error', (e) => evs.push(e))
wsv.on('execute', (func, input, pm) => pm.resolve(1))
wsv.on('upload', (input, pm) => pm.resolve(1))
wsv.on('download', (input, pm) => pm.reject('no'))

process.on('message', (m) => {
    if (m.cmd === 'reset') {
        evs = []
        rms = []
        msDrain = m.msDrain === undefined ? MS_DRAIN : m.msDrain
    }
    process.send({ stat: { evs, timers: timers.size, rms } })
})
process.on('disconnect', () => process.exit(0))

let ready = await wsv.ready
await hs.start()
process.send({ ready })
