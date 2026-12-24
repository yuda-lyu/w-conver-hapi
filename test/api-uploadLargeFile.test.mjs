import assert from 'assert'
import fs from 'fs'
import w from 'wsemi'
import WConverhpServer from '../src/WConverhpServer.mjs'
import WConverhpClient from '../src/WConverhpClient.mjs'
import wPorts from './tools/ports.mjs'

let { portOf } = wPorts


describe('api-uploadLargeFile', function() {

    let port = portOf('api-uploadLargeFile')

    //pathUploadTemp, 本檔之上傳暫存夾, 測完即刪(after)
    //why 不用伺服器之預設值(./uploadTemp): 預設值落在 repo 根, 而本檔之應用端只刪合併檔與 .done, 合併查詢之結果檔(.ro)每跑一次留一個(run02 盤點: 已累積 117 個)
    let pathUploadTemp = './test/_tmp/api-uploadLargeFile'

    let ms = []

    let runServer = () => {

        // let ms = []

        let opt = {
            port,
            apiName: 'api',
            pathStaticFiles: '.', //要存取專案資料夾下web.html, 故不能給dist
            pathUploadTemp,
            verifyConn: async ({ apiType, authorization, query, headers, req }) => {
                // console.log('verifyConn', `apiType[${apiType}]`, `authorization[${authorization}]`)
                let token = w.strdelleft(authorization, 7) //刪除Bearer
                if (!w.isestr(token)) {
                    return false
                }
                // await w.delay(3000)
                return true
            },
        }

        //new
        let wo = new WConverhpServer(opt)

        wo.on('upload', (input, pm) => {
            // console.log(`Server[port:${opt.port}]: upload`, input)

            try {

                let b = fs.readFileSync(`${input.path}`)
                let u8a = new Uint8Array(b)
                let t = u8a
                let ts = [t[0], t[1], t[2]]
                ms.push({ 'server receive': ts })

                fs.unlinkSync(`${input.path}`) //測試完刪除臨時檔
                fs.unlinkSync(`${input.path}.done`) //測試完刪除臨時檔

                let output = input
                pm.resolve(output)
            }
            catch (err) {
                console.log('upload error', err)
                pm.reject('upload error')
            }

        })
        wo.on('error', () => {
            // console.log(`Server[port:${opt.port}]: error`, err)
        })
        wo.on('handler', (data) => {
            // console.log(`Server[port:${opt.port}]: handler`, data)
        })

        setTimeout(() => {
            // console.log('ms', ms)
            wo.stop()
        }, 5000)

    }

    let runClient = () => {

        let opt = {
            url: `http://localhost:${port}`,
            apiName: 'api',
            getToken: () => {
                return 'token-for-test'
            },
        }

        //new
        let wo = new WConverhpClient(opt)

        wo.on('error', () => {
            // console.log(`error`, err)
        })

        function uploadLargeFile() {
            let core = async() => {

                //u8a
                let u8a = new Uint8Array(fs.readFileSync('./test/1mb.7z')) //readFileSync得指定使用test內檔案
                // console.log('u8a.length', u8a.length)
                // console.log('uploadLargeFile u8a', u8a)
                let t = u8a
                let ts = [t[0], t[1], t[2]]
                ms.push({ 'client upload start': `u8a.length[${ts}]` })

                await wo.upload('./1mb.7z', u8a,
                    function ({ prog, p, m }) {
                        // console.log('client web: upload: prog', prog, p, m)
                        if (m === 'upload') {
                            // console.log('client web: upload: prog', prog)
                        }
                    })
                    .then(function(res) {
                        // console.log('client web: upload: then', res)
                        ms.push({ 'client upload done': { filename: res.filename } })
                    })
                    .catch(function () {
                        // console.log('client web: upload: catch', err)
                    })

                // console.log('ms', ms)

            }
            core()
                .catch(() => {
                    // console.log(err)
                })
        }

        uploadLargeFile()

    }

    let run = () => {
        let pm = w.genPm()
        runServer()
        runClient()
        setTimeout(() => {
            // console.log('ms', ms)
            // fs.writeFileSync('./test_uploadLargeFile.json', JSON.stringify(ms), 'utf8')
            pm.resolve(ms)
        }, 6000)
        return pm
    }

    let res = `[{"client upload start":"u8a.length[55,122,188]"},{"server receive":[55,122,188]},{"client upload done":{"filename":"./1mb.7z"}}]`
    it(`should return ${res} when test`, async function() {
        let r = await run()
        r = JSON.stringify(r)
        let rr = res
        assert.strict.deepEqual(r, rr)
    })

    after(function() {
        //清除本檔之暫存夾(伺服器已於 run 內之 5 秒計時器停止)
        fs.rmSync(pathUploadTemp, { recursive: true, force: true })
    })

})
