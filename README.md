# w-conver-hapi
An operator for hapi in nodejs and browser.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-conver-hapi.svg?style=flat)](https://npmjs.org/package/w-conver-hapi) 
[![license](https://img.shields.io/npm/l/w-conver-hapi.svg?style=flat)](https://npmjs.org/package/w-conver-hapi) 
[![npm download](https://img.shields.io/npm/dt/w-conver-hapi.svg)](https://npmjs.org/package/w-conver-hapi) 
[![npm download](https://img.shields.io/npm/dm/w-conver-hapi.svg)](https://npmjs.org/package/w-conver-hapi)
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-conver-hapi.svg)](https://www.jsdelivr.com/package/npm/w-conver-hapi)

## 定位
Hapi伺服端與前端(瀏覽器或Node.js)之間的資料控制與傳輸器

## 何時用 / 不適用
- 適用:瀏覽器或Node.js前端以HTTP呼叫Node.js伺服端函數並取得結果(含二進位資料)
- 適用:大檔切片上傳與串流下載(上傳與Node.js下載可回報進度;瀏覽器下載預設交由瀏覽器下載管理器,不回報)
- 適用:以`verifyConn`對每次API請求驗證權杖(靜態檔案不經此函數)
- 不適用:需要伺服端主動推播或長連線,請用`w-conver-ws`或`w-conver-socketio`
- 不適用:只需把伺服端函數映射到前端呼叫,可用`w-comor-hapi`;需要前後端資料同步請用`w-serv-webdata`或`w-serv-hapi`

## API 一覽
<!-- wpt:api:start files=WConverhpServer.mjs,WConverhpClient.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WConverhpServer | [opt], [opt.port], [opt.useInert], [opt.pathStaticFiles], [opt.pathUploadTemp], [opt.apiName], [opt.tokenType], [opt.sizeSlice], [opt.sizeMsg], [opt.verifyConn], [opt.corsOrigins], [opt.delayForSlice], [opt.logDetail], [opt.funLog], [opt.serverHapi] | 建立Hapi伺服器 |
| WConverhpClient | opt, [opt.url], [opt.apiName], [opt.getToken], [opt.tokenType], [opt.sizeSlice], [opt.timeout], [opt.retryMain], [opt.retryUpload], [opt.retryDownload], [opt.onTrace], [opt.logDetail], [opt.funLog] | 建立Hapi使用者(Node.js與Browser)端物件 |

<!-- wpt:api:end -->

## Parts
`w-conver-hapi` includes 2 parts: 
* `w-conver-hapi-server`: for nodejs server
* `w-conver-hapi-client`: for nodejs and browser client

## Installation

### Using npm(ES6 module):
```alias
npm i w-conver-hapi
```

#### Example for w-conver-hapi-server in nodejs:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conver-hapi/blob/master/srv.mjs)]
```alias
import fs from 'fs'
import _ from 'lodash-es'
import w from 'wsemi'
import WConverhpServer from './src/WConverhpServer.mjs'

let ms = []

let opt = {
    port: 8080,
    apiName: 'api',
    pathStaticFiles: '.', //要存取專案資料夾下web.html, 故不能給dist
    sizeMsg: 100 * 1024 * 1024, //單次請求本體上限, 預設100mb, 適用於除切片(/slc)外之各API; 切片單次上限為sizeSlice, 大檔案總大小不受限, 請改用upload
    verifyConn: async ({ apiType, authorization, headers, query }) => {
        console.log('verifyConn', `apiType[${apiType}]`, `authorization[${authorization}]`)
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

wo.on('execute', (func, input, pm) => {
    // console.log(`Server[port:${opt.port}]: execute`, func, input)
    console.log(`Server[port:${opt.port}]: execute`, func)

    try {

        if (func === 'add') {

            if (_.get(input, 'p.d.u8a', null)) {
                console.log('input.p.d.u8a', input.p.d.u8a)
                ms.push({ 'input.p.d.u8a': input.p.d.u8a })
            }

            let r = {
                _add: input.p.a + input.p.b,
                _data: [11, 22.22, 'abc', { x: '21', y: 65.43, z: 'test中文' }],
                _bin: {
                    name: 'zdata.b2',
                    u8a: new Uint8Array([52, 66, 97, 115]),
                },
            }

            pm.resolve(r)

        }
        else {
            console.log('invalid func')
            pm.reject('invalid func')
        }

    }
    catch (err) {
        console.log('execute error', err)
        pm.reject('execute error')
    }

})
wo.on('upload', (input, pm) => {
    console.log(`Server[port:${opt.port}]: upload`, input)

    try {
        ms.push({ 'receive and return': input })
        let output = input
        pm.resolve(output)
    }
    catch (err) {
        console.log('upload error', err)
        pm.reject('upload error')
    }

})
wo.on('download', (input, pm) => {
    console.log(`Server[port:${opt.port}]: download`, input)

    let streamRead = null
    try {
        ms.push({ 'download': input })

        //fp
        let fp = `./test/1mb.7z`

        //check, 檔案存在才往下

        //fileSize
        let stats = fs.statSync(fp)
        let fileSize = stats.size

        //streamRead
        streamRead = fs.createReadStream(fp)

        //filename
        let filename = `1mb中文.7z` //測試支援中文

        //fileType
        let fileType = 'application/x-7z-compressed'

        //output
        let output = {
            streamRead,
            filename,
            fileSize,
            fileType,
        }

        pm.resolve(output)
    }
    catch (err) {
        console.log('download error', err)
        // try {
        //     streamRead.destroy() //若fs.createReadStream早於fs.statSync執行, 但fs.statSync發生錯誤時, stream得要destroy
        // }
        // catch (err) {}
        pm.reject('download error')
    }

})
wo.on('error', (err) => {
    console.log(`Server[port:${opt.port}]: error`, err)
})
wo.on('handler', (data) => {
    // console.log(`Server[port:${opt.port}]: handler`, data)
})

setTimeout(() => {
    console.log('ms', ms)
    // console.log('ms', JSON.stringify(ms))
    wo.stop()
}, 3000)

```

#### Example for w-conver-hapi-client in nodejs:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conver-hapi/blob/master/scla.mjs)]
```alias
import WConverhpClient from './src/WConverhpClient.mjs'

let ms = []

let opt = {
    url: 'http://localhost:8080',
    apiName: 'api',
    getToken: () => {
        return 'token-for-test'
    },
}

//new
let wo = new WConverhpClient(opt)

wo.on('error', (err) => {
    console.log(`error`, err)
})

function downloadLargeFile() {
    let core = async() => {

        await wo.download('id-for-file',
            function ({ prog, p, m }) {
                // console.log('client web: download: prog', prog, p, m)
                if (m === 'download') {
                    console.log('client web: download: prog', prog)
                }
            },
            {
                fdDownload: './', //於後端nodejs環境才能提供
            })
            .then(function(res) {
                console.log('client web: download: then', res)
                ms.push({ 'download output': res })
            })
            .catch(function (err) {
                console.log('client web: download: catch', err)
            })

        console.log('ms', ms)

    }
    core()
}

downloadLargeFile()

```

### In a browser(UMD module):

Add script for w-conver-hapi-client.
```alias
<script src="https://yuda-lyu.github.io/w-conver-hapi/dist/w-converhp-client.umd.js"></script>
```

#### Example for w-conver-hapi-client in browser:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conver-hapi/blob/master/web.html)]
```alias

let opt = {
    url: 'http://localhost:8080',
    apiName: 'api',
}

//new
let WConverhpClient=window['w-converhp-client']
let wo = new WConverhpClient(opt)

async function execute(name, u8a){

    //p
    let p = {
        a: 12,
        b: 34.56,
        c: 'test中文',
        d: {
            name: name,
            u8a,
        },
    }
    console.log('p',p)

    //execute
    await wo.execute('add', { p },
        function ({ prog, p, m }) {
            console.log('client web: execute: prog', prog, p, m)
        })
        .then(function(r) {
            console.log('client web: execute: add', r)
            wsemi.downloadFileFromU8Arr(r._bin.name,r._bin.u8a)
        })
        .catch(function (err) {
            console.log('client web: execute: catch', err)
        })

}

function executeWithU8a() {
    let core = async()=>{

        //u8a
        let u8a = new Uint8Array([66, 97, 115])
        console.log('executeWithU8a u8a', u8a)
    
        //execute
        await execute('zdata.b1', u8a)

    }
    core()
}

function executeWithFile() {
    let core = async()=>{

        //execute會把整個檔案讀入伺服器記憶體再處理, 上限由伺服器opt.sizeMsg決定(預設100mb), 更大的檔案請改用uploadLargeFile(切片上傳)
        let msg = await wsemi.domShowInputAndGetFiles({ sizeMbLimit: 100 }) //100mb
        console.log('domShowInputAndGetFiles msg',msg)

        //check
        if(Object.keys(msg.errs).length > 0){
            console.log('errs',msg.errs)
            return
        }

        //check
        if(msg.files.length===0){
            return 
        }

        //file
        let file = msg.files[0]
        console.log('file',file)

        //blob2u8arr
        let u8a = await wsemi.blob2u8arr(file)
        console.log('executeWithFile u8a',u8a)
        
        //execute
        await execute(file.name,u8a)

    }
    core()
}

function uploadLargeFile(){
    let core = async()=>{

        let msg = await wsemi.domShowInputAndGetFiles({ sizeMbLimit: 100*1000 }) //100g
        console.log('domShowInputAndGetFiles msg',msg)

        //check
        if(Object.keys(msg.errs).length > 0){
            console.log('errs',msg.errs)
            return
        }

        //check
        if(msg.files.length===0){
            return 
        }

        //file
        let file = msg.files[0]
        console.log('file',file)

        //upload
        await wo.upload(file.name, file,
            function ({ prog, p, m }) {
                console.log('client web: upload: prog', prog, p, m)
            })
            .then(function(res) {
                console.log('client web: upload: then', res)
            })
            .catch(function (err) {
                console.log('client web: upload: catch', err)
            })

    }
    core()
}

```

## 用法

伺服端與Node.js用戶端寫在同一支程式(取自`srv.mjs`與`scla.mjs`之精簡):

```alias
import WConverhpServer from 'w-conver-hapi/src/WConverhpServer.mjs'
import WConverhpClient from 'w-conver-hapi/src/WConverhpClient.mjs'

//伺服端
let wos = new WConverhpServer({
    port: 8080,
    apiName: 'api',
    useInert: false, //不提供靜態檔案
    verifyConn: async ({ authorization }) => authorization === 'Bearer token-for-test',
})
wos.on('execute', (func, input, pm) => {
    if (func === 'add') {
        pm.resolve(input.a + input.b)
    }
    else {
        pm.reject('invalid func')
    }
})
await wos.ready //待伺服器就緒

//用戶端
let woc = new WConverhpClient({
    url: 'http://localhost:8080',
    apiName: 'api',
    getToken: () => 'token-for-test',
})
let r = await woc.execute('add', { a: 1, b: 2 })
console.log(r)
// => 3

await wos.stop()
```

## Diagnostic output (console)
Behavior change since 2.1.43. The console output of both parts (client in browser or nodejs, and server) goes through one exit built on wsemi's `getDiag`. By default it prints only fixed phrases and safe summaries: the error class and a whitelisted error code (`{ errType, errCode }`), `chunkNo`/`chunkTotal` (which slice of how many), and the shape (types and key names, never values) of an unexpected response. Response objects, error messages, stacks, request values (`queueId`, `packageId`, file names) and server paths are no longer printed. The retry hints (`wait 1.0(second) to retry...`, `retry n=1...`) and `Server running at: <uri>` are unchanged. Details still reach the application through the `error` event and the rejected values, as before.

Two options (client and server constructors) give control back to the application:

* `logDetail: true` prints the masked details to the console (credential-like key names and `token=...` patterns are masked, everything else is kept, so do not leave it on).
* `funLog: (label, safe, detail) => {}` receives every diagnostic instead of the console (`detail` is the masked detail and is omitted when there is none). `funLog: () => {}` silences the console output of this package; a throwing or rejecting `funLog` never affects a request.

```alias
let wo = new WConverhpClient({
    url: 'http://localhost:8080',
    funLog: (label, safe, detail) => {
        myLogger.debug(label, safe) //e.g. 'invalid msg.output', { msgShape: '(keys: func,note)' }
    },
})
```

## Testing
`npm test` runs the unit, api and e2e tests. The e2e tests drive a headless Chromium through [w-playwright](https://www.npmjs.com/package/w-playwright) (a dev dependency; this package depends on neither `playwright` nor `playwright-core` directly), and the browser is always started by `wpw.launchChromium`:

```alias
import wpw from 'w-playwright'

// Download Playwright's headless shell once (do not use `npx playwright install`:
// a different Playwright version in the dependency tree would download a different browser build)
await wpw.ensureChromium()
```

* Offline: copy Playwright's browser folder (for example `chromium_headless_shell-1248`) from a machine that ran `ensureChromium()` and point the environment variable `PLAYWRIGHT_BROWSERS_PATH` at it. Set it before w-playwright is loaded.
* The e2e tests use Playwright's managed headless shell, so Google Chrome is not required. Anyone who changes them to start a real Chrome (`channel: 'chrome'`) must install Google Chrome first.
* Guard parameter: w-playwright always adds the Chromium feature `AutofillAiWalletPrivatePasses` to the one and only `--disable-features` switch of each launch. On Windows, Chromium 153 and later calls `LogonUser` with a wrong password for the current user at every new browser root process (under a typical local policy, 10 wrong passwords within 10 minutes lock the account); disabling this feature prevents it. There is no option to turn the guard off.
* The environment variables `PWDEBUG` (inspector values) and `SELENIUM_REMOTE_URL` are not supported by w-playwright (they would bypass the guard).

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-conver-hapi/WConverhpServer.html).