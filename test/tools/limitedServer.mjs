/**
 * 限制記憶體之伺服器子行程(供 test/api-verifyBeforeBody.test.mjs 以 fork 執行, 由其給 --max-old-space-size)
 *
 * 環境變數: W_PORT 監聽埠、W_FD 切片暫存夾
 * 與父行程以 IPC 溝通: 就緒時送 { ready }, 收到 'stat' 回 { stat: { nVerify, nErrs } };
 * IPC 中斷(父行程結束或呼叫 disconnect)即自行結束, 不殘留
 */
import WConverhpServer from '../../src/WConverhpServer.mjs'


let stat = { nVerify: 0, nErrs: 0 }

let wsv = new WConverhpServer({
    port: Number(process.env.W_PORT),
    useInert: false,
    pathUploadTemp: process.env.W_FD,
    funLog: () => {},
    verifyConn: ({ headers }) => {
        stat.nVerify += 1
        return headers['x-pass'] === '1'
    },
})
wsv.on('error', () => {
    stat.nErrs += 1
})
wsv.on('upload', (input, pm) => pm.resolve(1))
wsv.on('download', (input, pm) => pm.reject('no'))

process.on('message', (m) => {
    if (m === 'stat') {
        process.send({ stat })
    }
})
process.on('disconnect', () => process.exit(0))

process.send({ ready: await wsv.ready })
