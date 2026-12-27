/**
 * 以各種形式之 cbProgress 呼叫公開方法之前端子行程(供 test/api-callbackOptions.test.mjs 以 fork 執行)
 *
 * 環境變數: W_URL 伺服器網址、W_FD 下載資料夾
 * 與父行程以 IPC(advanced 序列化)溝通: 就緒時送 { ready }; 收到 { kind, method } 時, 以 kinds[kind] 為 cbProgress 呼叫該方法,
 * 回 { r, n, evs }: 呼叫之結果(拒絕者為 { err })、cbProgress 被呼叫之次數、error 事件之文字
 * IPC 中斷(父行程結束或呼叫 disconnect)即自行結束, 不殘留
 * 不掛 uncaughtException 與 unhandledRejection 之監聽
 */
import { randomUUID } from 'crypto'
import fs from 'fs'
import WConverhpClient from '../../src/WConverhpClient.mjs'


let wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let fail = () => new Error('canary')

//tagged, 使 Promise 帶自訂之型別標籤
let tagged = (p) => Object.defineProperty(p, Symbol.toStringTag, { value: 'X' })

//SubTag, 帶自訂型別標籤之 Promise 子類別
class SubTag extends Promise {
    get [Symbol.toStringTag]() {
        return 'X'
    }
}

//kinds, 依 (第幾次呼叫, 本次呼叫之 AbortController) 得 cbProgress 之回傳值; own 為對照: 應用端自行產生而未交給本套件之拒絕
let kinds = {
    'sync-ok': () => {},
    'sync-throw': () => {
        throw fail()
    },
    'async-ok': async() => {},
    'async-slow': () => wait(20),
    'never': () => new Promise(() => {}),
    'then-ok': () => ({ then: (resolve) => resolve() }),
    'then-value': () => ({ then: 1 }),
    'async-reject': async() => {
        throw fail()
    },
    'async-later': async() => {
        await wait(5)
        throw fail()
    },
    'reject-undefined': () => Promise.reject(),
    'tag-reject': () => tagged(Promise.reject(fail())),
    'subtag-reject': () => SubTag.reject(fail()),
    'then-reject': () => ({ then: (resolve, reject) => reject(fail()) }),
    'then-throw': () => ({
        then: () => {
            throw fail()
        },
    }),
    'then-trap': () => ({
        get then() {
            throw fail()
        },
    }),
    'throw-then-reject': (i) => {
        if (i === 1) {
            throw fail()
        }
        return Promise.reject(new Error(`later ${i}`))
    },
    'reject-then-throw': (i) => {
        if (i === 1) {
            return Promise.reject(fail())
        }
        throw new Error(`later ${i}`)
    },
    'abort-reject': (i, ac) => {
        ac.abort('stop')
        return Promise.reject(fail())
    },
    'reject-after-abort': async(i, ac) => {
        await null
        ac.abort('stop')
        await wait(5)
        throw fail()
    },
    'own': () => {
        Promise.reject(fail())
    },
}

//methods, 三個公開方法; upload 每次之內容皆不同(伺服器已有同內容者只回報一次進度); download 之結果為所存檔案之內容
let methods = {
    execute: (wo, cb, opt) => wo.execute('fn', { a: 1 }, cb, opt),
    upload: (wo, cb, opt) => wo.upload('x.bin', Buffer.from(randomUUID()), cb, opt),
    download: async(wo, cb, opt) => fs.readFileSync(await wo.download('f1', cb, { ...opt, fdDownload: process.env.W_FD }), 'utf8'),
}

process.on('message', async(m) => {
    let n = 0
    let evs = []
    let ac = new AbortController()
    let wo = new WConverhpClient({ url: process.env.W_URL, apiName: 'api', retryMain: 0, retryUpload: 0, retryDownload: 0 })
    wo.on('error', (e) => evs.push(e))
    let cb = () => {
        n += 1
        return kinds[m.kind](n, ac)
    }
    let r = await methods[m.method](wo, cb, { signal: ac.signal }).catch((err) => ({ err }))
    await wait(50) //使隨後之事件與行程之結束皆有機會發生
    process.send({ r, n, evs })
})
process.on('disconnect', () => process.exit(0))

process.send({ ready: true })
