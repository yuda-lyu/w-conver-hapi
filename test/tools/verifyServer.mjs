/**
 * 以各種形式回傳驗證結果之伺服器子行程(供 test/api-verifyTimeout.test.mjs 以 fork 執行)
 *
 * 環境變數: W_FD 切片暫存夾、W_MS 等候 verifyConn 之時限(ms)
 * 與父行程以 IPC(advanced 序列化)溝通: 就緒時送 { ready }; 收到 { kind, req } 時, 以 verifyConn 回傳 kinds[kind] 之值處理該請求(hapi 之 inject, 不佔埠),
 * 回 { status, out, evs, apps }: 狀態碼、解出之回應、error 事件之文字、通過驗證後所觸發之事件
 * IPC 中斷(父行程結束或呼叫 disconnect)即自行結束, 不殘留
 * 不掛 uncaughtException 與 unhandledRejection 之監聽
 */
import Hapi from '@hapi/hapi'
import u8arr2obj from 'wsemi/src/u8arr2obj.mjs'
import WConverhpServer from '../../src/WConverhpServer.mjs'


//tagged, 使 Promise 帶自訂之型別標籤
let tagged = (p) => Object.defineProperty(p, Symbol.toStringTag, { value: 'X' })

//Sub, SubTag, Promise 之子類別; 後者帶自訂之型別標籤
class Sub extends Promise {}
class SubTag extends Promise {
    get [Symbol.toStringTag]() {
        return 'X'
    }
}

//rejected, 於被等候之前即已拒絕者
let rejected = () => Promise.reject(new Error('canary'))

//revoked, 讀取任何屬性皆拋錯之值
let revoked = () => {
    let r = Proxy.revocable({}, {})
    r.revoke()
    return r.proxy
}

//kinds, verifyConn 之回傳值; own 為對照: 應用端自行產生而未交給本套件之拒絕
let kinds = {
    'native-true': () => Promise.resolve(true),
    'native-reject': rejected,
    'tag-true': () => tagged(Promise.resolve(true)),
    'tag-later': () => tagged(new Promise((resolve) => setTimeout(() => resolve(true), 5))),
    'tag-false': () => tagged(Promise.resolve(false)),
    'tag-one': () => tagged(Promise.resolve(1)),
    'tag-reject': () => tagged(rejected()),
    'tag-never': () => tagged(new Promise(() => {})),
    'sub-true': () => Sub.resolve(true),
    'sub-false': () => Sub.resolve(false),
    'sub-reject': () => Sub.reject(new Error('canary')),
    'subtag-true': () => SubTag.resolve(true),
    'subtag-false': () => SubTag.resolve(false),
    'subtag-reject': () => SubTag.reject(new Error('canary')),
    'then-true': () => ({ then: (resolve) => resolve(true) }),
    'then-later': () => ({ then: (resolve) => setTimeout(() => resolve(true), 5) }),
    'then-false': () => ({ then: (resolve) => resolve(false) }),
    'then-one': () => ({ then: (resolve) => resolve(1) }),
    'then-reject': () => ({ then: (resolve, reject) => reject(new Error('canary')) }),
    'then-throw': () => ({
        then: () => {
            throw new Error('canary')
        },
    }),
    'then-trap': () => ({
        get then() {
            throw new Error('canary')
        },
    }),
    'then-never': () => ({ then: () => {} }),
    revoked,
    'sync-true': () => true,
    'sync-false': () => false,
    'sync-one': () => 1,
    'sync-string': () => 'true',
    'sync-object': () => ({}),
    'sync-undefined': () => undefined,
    'sync-null': () => null,
    'sync-function': () => () => true,
    'sync-then-value': () => ({ then: true }),
    'own': () => {
        rejected()
        return true
    },
}

let kind = 'sync-true'
let evs = []
let apps = []
let hs = Hapi.server()
let wsv = new WConverhpServer({
    serverHapi: hs,
    pathUploadTemp: process.env.W_FD,
    checkTimeoutMs: Number(process.env.W_MS),
    delayForSlice: 0,
    funLog: () => {},
    verifyConn: () => kinds[kind](),
})
wsv.on('error', (e) => evs.push(e))
wsv.on('handler', (d) => apps.push(d.api))
wsv.on('execute', (func, input, pm) => pm.resolve({ ok: 1 }))
wsv.on('upload', (input, pm) => pm.resolve({ ok: 1 }))
wsv.on('download', (input, pm) => pm.resolve({ streamRead: Buffer.from('abc'), filename: 'a.txt', fileSize: 3, fileType: 'text/plain' }))

process.on('message', async(m) => {
    kind = m.kind
    evs = []
    apps = []
    let r = await hs.inject(m.req)
    await new Promise((resolve) => setTimeout(resolve, 5)) //使隨後之事件與行程之結束皆有機會發生
    process.send({ status: r.statusCode, out: u8arr2obj(new Uint8Array(r.rawPayload)), evs, apps })
})
process.on('disconnect', () => process.exit(0))

process.send({ ready: await wsv.ready })
