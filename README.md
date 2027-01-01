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
| WConverhpServer | [opt], [opt.port], [opt.useInert], [opt.pathStaticFiles], [opt.pathUploadTemp], [opt.apiName], [opt.tokenType], [opt.sizeSlice], [opt.sizeMsg], [opt.maxNodes], [opt.maxSizeUpload], [opt.verifyConn], [opt.checkTimeoutMs], [opt.corsOrigins], [opt.delayForSlice], [opt.debug], [opt.logDetail], [opt.funLog], [opt.serverHapi] | 建立Hapi伺服器 |
| WConverhpClient | opt, [opt.url], [opt.apiName], [opt.getToken], [opt.tokenTimeoutMs], [opt.tokenType], [opt.sizeSlice], [opt.timeout], [opt.retryMain], [opt.retryUpload], [opt.retryDownload], [opt.onTrace], [opt.logDetail], [opt.funLog] | 建立Hapi使用者(Node.js與Browser)端物件 |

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
    sizeMsg: 100 * 1024 * 1024, //單次請求本體上限, 預設100mb, 適用於除切片(/slc)外之各API(上傳控制與下載請求另有較小之固定上限); 切片單次上限為sizeSlice, 大檔案總大小不受限, 請改用upload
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
    console.log(`Server[port:${opt.port}]: upload`, input.from, input.filename)

    try {
        //input.token為上傳者之token, 供反查身分以決定是否受理; 為憑證故不回覆亦不印出
        let output = { from: input.from, filename: input.filename, filenameSafe: input.filenameSafe, path: input.path }
        ms.push({ 'receive and return': output })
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

### 失敗與重試(`retryMain`)

- 請求失敗時前端會自動重試,`execute`之重試次數以`retryMain`設定(預設3)。每次失敗各發一則`error`事件。
- 重試會使後端函數再執行一次:回應在途中遺失時,第一次可能已執行完。不可重複執行之操作(如扣款、寄信)由使用端自行避免重複,或給`retryMain: 0`不重試。

### 上傳暫存夾(`pathUploadTemp`)

- 一個上傳暫存夾只供一個行程之一個伺服器使用:多個行程(含叢集之各工作行程)或同一行程之多個伺服器須各給一個。共用者會互相改寫、刪除對方合併中之檔案,而使上傳失敗。同一檔案之各切片請求須到達同一個伺服器。
- 本套件不清除夾內之檔案:被放棄之上傳所留之切片、已完成之合併檔與狀態檔皆留存,供續傳與去重使用。請由應用端定期清理,依修改時間刪除確定已結束者;上傳可能仍在進行者不得刪除。
- 夾內之檔案不經靜態檔案之路由提供,即使`pathStaticFiles`包含該夾。
- 可以是指向既有資料夾之目錄連結,上層資料夾為連結者亦可。

### 相對路徑

相對路徑以呼叫當下之工作目錄為準,其後切換工作目錄(`process.chdir`)者不受影響:`pathUploadTemp`與`pathStaticFiles`為建構伺服器時,前端之`fdDownload`為呼叫`download`時。

### 自行提供靜態檔案(`genIsInUploadTemp`)

給予`serverHapi`者,靜態檔案由使用端自行提供。靜態夾包含上傳暫存夾時,須自行擋下暫存夾內之檔案,否則他人上傳之檔案可由網址取得。`genIsInUploadTemp`產生其判定函數,與本套件自建伺服器所用者相同:

```alias
import path from 'path'
import genIsInUploadTemp from 'w-conver-hapi/src/genIsInUploadTemp.mjs'

//兩引數為給予本套件之pathUploadTemp(未給者給undefined, 取相同之預設)與靜態夾
let isInUploadTemp = genIsInUploadTemp('./uploadTemp', '.')

//引數為靜態夾內之項目, 相對路徑以靜態夾為準; 無從判定者(如被其他程式占用)為true
console.log(isInUploadTemp('uploadTemp/abc_0'))
// => true
console.log(isInUploadTemp(path.resolve('package.json')))
// => false
```

資料夾之網址若由伺服器改送其`index.html`,該`index.html`亦須一併判定。

### 停止伺服器

`await wos.stop()`不再受理新請求,等待在途請求與進行中之合併結束後才返回,上限約5秒;逾時者發一則`error`事件即返回,不強制終止。停止失敗之`error`事件,第1個引數為訊息字串,第2個引數為原錯誤(已遮罩帳號、密碼等),可由其`code`判斷原因。給予`serverHapi`而由外部停止該伺服器者不經此處置。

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

Versions after 2.1.86. The server constructor reports two more things through the same exit (as `console.warn`, or to `funLog` when it is given):

* No verification: when `verifyConn` is not given, one notice `[w-conver-hapi] no verification is set, anyone who can connect can use this service; set opt.verifyConn to require it` is reported at construction. It does not depend on `debug`. Give `verifyConn: () => true` to declare a public service on purpose; then nothing is reported.
* `debug: true` (server, default `false`) reports each option which is invalid and replaced by its default, for example `[w-conver-hapi WConverhpServer] invalid opt.sizeMsg: must be a positive integer, using default 104857600`, and each unknown option name, for example `[w-conver-hapi WConverhpServer] invalid opt.verifyconn: unknown option, ignored`. The given values are never printed, and each option is reported once per process.

## Breaking changes
Versions after 2.1.92. Nothing changes as long as `url` of the client has exactly two slashes after `http:` or `https:`, `signal` is an `AbortSignal` of the browser or of nodejs, and your program does not change its working directory. The options, the routes, the event names and the packets are unchanged, and clients and servers of both sides of this change work together.

* **A `url` without exactly two slashes after the protocol is rejected at construction (client)**: `http:a.com`, `http:/a.com`, `http:///a.com` and the same with `\` get the fixed message `invalid opt.url: must be an http: or https: URL string without a query or fragment`. In a browser a relative address which starts with `///`, `/\` or `\\` is rejected too. These used to be accepted, and in a browser `http:a.com` could mean a path of the host of the page instead of the host `a.com`. Write `http://a.com`. Relative addresses such as `/`, `./` and `//a.com` are accepted as before.
* **An object which only looks like an `AbortSignal` is rejected (client)**: `signal` must be a real `AbortSignal`, from `AbortController`, `AbortSignal.timeout` and so on, also of another window or frame. Any other object gets `invalid opt.signal: must be an AbortSignal` with one `error` event, even when it has `aborted` and `addEventListener`. Such objects, for example of an older polyfill package, used to be accepted. What to do: give the signal of the `AbortController` of the browser or of nodejs.
* **Relative paths are fixed when they are given (client and server)**: `pathUploadTemp` and `pathStaticFiles` are resolved when the server is constructed, and `fdDownload` when `download` is called. They used to be resolved each time a file was read or written, so after `process.chdir` files were written to, and served from, a folder of the same name under the new working directory. In nodejs before 20.16 and 22.3, `fdDownload` is still resolved later. On Linux and macOS, `..` in a relative path now goes back one name of the path as written: `link/../x` is `x` beside the link, and no longer `x` beside the folder the link points to. What to do: when your program changes its working directory and relied on the later folder, give an absolute path.
* **The response of `execute` is not compressed (server)**: it is always sent with `Content-Encoding: identity` and `Content-Length`. With a newer version of `mime-db` (1.54.0), which is installed together with hapi, the server compressed it, and the progress of the download stayed at 0. What to do: when you need compression, use a reverse proxy in front of the server.
* **Three reason texts are fixed phrases (client and server)**: the reason after `input can not be serialized: ` of a `download` whose `fileId` can not be serialized, and the reason of a merge which failed because the merged file could not be renamed or read (now `operation failed (code EBUSY)` with the code of the system). They used to be the message of the JavaScript engine, or `can not read the state of the upload files`.

Versions after 2.1.91. Nothing changes as long as you do not send a `Buffer`, a `DataView` or a typed array other than `Uint8Array` and `Uint16Array`. The options, the routes and the event names are unchanged.

* **Every typed array, `DataView` and `Buffer` arrives as the same type (client and server)**: they are sent as binary data, also inside objects and arrays, and are not counted by `maxNodes`. Before, only `Uint8Array`, `Uint16Array` and `ArrayBuffer` were; the others arrived as ordinary objects (a `Buffer` as `{ type: 'Buffer', data: [...] }`), and `BigInt64Array` and `BigUint64Array` were rejected. A `Buffer` arrives as a `Buffer` in nodejs and as a `Uint8Array` where `Buffer` does not exist, as in a browser page. What to do: remove code which converts such objects back, and update the client and the server together. A side of a previous version can not read these types: a previous server answers `invalid request packet`, and the call of a previous client fails with an error which starts with `invalid packet from server`. All other values still work between this version and previous ones.

Versions after 2.1.90. Nothing changes as long as the files under `pathStaticFiles` are not reached through links. The options, the routes, the event names and the packets are unchanged.

* **A static file behind a link whose real location can not be read is answered as not existing (server)**: when a file under `pathStaticFiles` is reached through a link and its real location can not be read for a moment (for example because another program is using it), the static route answers with status 404. As soon as it can be read, it is served as usual. Files which are not reached through a link are not affected.

Versions after 2.1.89. Nothing changes as long as `url` of the client is a valid address without a username or password, `getToken` returns within 10 seconds a token of characters which an HTTP header can carry, your pages do not load files of `pathUploadTemp` as static files, each server has its own `pathUploadTemp`, and the values given to `pm.resolve` do not disappear when they are serialized. The routes, the event names and the packets are unchanged, and clients and servers of both sides of this change work together.

* **`pathUploadTemp` is not served as static files (server)**: when `pathStaticFiles` contains `pathUploadTemp` or is the same folder, the static route answers every address inside `pathUploadTemp`, and the address of the folder itself, with status 404, the same as for a file which does not exist. The constructor accepts these settings as before, and the other static files are served as before. To give an uploaded file to a browser, send it with the `download` event.
* **An invalid `url` is rejected at construction (client)**: when `url` is given but can not be used, `new WConverhpClient(opt)` throws an `Error` with the fixed message `invalid opt.url: must be an http: or https: URL string without a query or fragment`. The given value is not in the message. Values which are not strings and the empty string used to mean the default. Omitting `url` (or giving `undefined` or `null`) still uses the default. An empty string is invalid. In a browser a relative address such as `/` or `./` is accepted and is resolved by the address of the page; in nodejs the address must be complete.
* **A `url` with a username or a password is rejected at construction (client)**: `new WConverhpClient(opt)` throws an `Error` with the fixed message `invalid opt.url: must not contain a username or password`, for a relative address too. The given value is not in the message. Such an address used to be accepted. Remove the username and the password from the address, and give the identity of the user by `getToken`.
* **`apiName` must not change the host of `url` (client)**: an `apiName` which makes the address point to another host is rejected at construction, for example in a browser a `url` of `/` together with an `apiName` which starts with `/` or `\`. `new WConverhpClient(opt)` throws an `Error` with the fixed message `invalid opt.apiName: must not change the host of opt.url`. Give `apiName` without the leading `/`, the same as on the server.
* **Waiting for `getToken` has a time limit (client)**: when the promise returned by `getToken` is not settled within the new option `tokenTimeoutMs` (default 10000 milliseconds, an integer from 1 to 2147483647), the attempt fails with `getToken timeout`: one `error` event, and a retry which calls `getToken` again. A token which arrives later is not used. It used to wait without a limit. If your `getToken` needs more time, for example because it waits for the user to log in, increase `tokenTimeoutMs`, or create the client after the token is available.
* **A token which an HTTP header can not carry is rejected (client)**: a token given by `getToken` can contain the tab, the characters from `0x20` to `0x7E` (the visible ASCII characters and the space) and the characters from `0x80` to `0xFF`. Any other character (a line break or another control character, Chinese characters, emoji) is a failure of `getToken` (`invalid token from opt.getToken: must contain only characters allowed in an HTTP header`): no request is sent, there is one `error` event for each attempt, and it is retried. Such a token used to be accepted. If your token can contain them, for example a line break at the end of a token which is read from a file, remove them or encode the token (for example with `encodeURIComponent`, and decode it in `verifyConn`).
* **The second call of `getToken` for a download in a browser is not retried**: when the browser downloads by itself (`downloadByManager`, the default), `getToken` is called once more just before the download starts. A failure of that call (the two items above, or a rejection) ends the `download` without a retry, and its message and its `error` event start with `getToken error: `.
* **A `fileId` with an unpaired surrogate is rejected (client)**: `download` gives `invalid fileId: must be a well-formed string` with one `error` event, without sending a request and without a retry. In a browser such a value used to make `download` reject with an error of the browser and without an `error` event.
* **An output which disappears when it is serialized is `null` (server)**: when the value given to `pm.resolve` or `pm.reject` of an `execute` or `upload` event has a `toJSON` method which returns `undefined`, a function or a symbol, the client now receives `null`, the same as for `pm.resolve(undefined)`. `execute` used to reject with `invalid msg.output`, and `upload` used to resolve with `undefined`.
* **A value which can not be read is handled in the same way at the top level (server)**: `pm.resolve(v)` whose `v.then` throws (for example a revoked `Proxy`) now gives `output can not be serialized` and one `error` event, like the same value inside an object. It used to give the message of the JavaScript engine without an `error` event.
* **Encoding large data takes longer (client and server)**: the check for values which can not be read, which runs before a value is encoded, now uses the function of `wsemi`. One million objects take about 3 seconds more; up to a few thousand objects take a few milliseconds. Values which can be read are encoded as before. The text of the reason of an unreadable value (after `unreadable value: `) is now a fixed phrase.
* **Windows device names are not valid identifiers (server)**: `CON`, `PRN`, `AUX`, `NUL`, `COM0` to `COM9` and `LPT0` to `LPT9` (upper or lower case) as `fileHash` or `package-id` get `invalid fileHash in payload` or `invalid packageId in headers` on every platform, marked as not retryable. The client of this package sends a hash, so only requests which you build by yourself are affected.
* **Invalid UTF-8 is an invalid packet on the three JSON routes too (server)**: a body of `ulctr`, `dwgfn` or `dw` which is not valid UTF-8 now gets `invalid request packet` and one `error` event, like the `execute` route. The invalid bytes used to be replaced and the request was processed. Only requests which you build by yourself are affected.
* **A failure mark which can not be read does not end the upload (server)**: when `<fileHash>.error` exists but can not be read for a moment, the server now reports the query as failed with one `error` event, and the client asks again. The upload used to end with `merge slices failed`, without an `error` event on the server.
* **`stop` waits for the work in progress (server)**: replies of slices which wait for `delayForSlice` are sent at once, no new merge is started, and the promise of `stop` is fulfilled after the merges in progress have finished, within about 5 seconds in total. When the time is not enough, one `error` event (`stop server error: merging slices is still in progress`) is emitted and the merge is not interrupted. It used to return while a merge was still writing to `pathUploadTemp`. This applies to `stop` of this package, not to a `serverHapi` which you stop by yourself.
* **`pathUploadTemp` can be a link to a folder (server)**: a directory link (a junction or a symbolic link) to an existing folder used to be refused with an `error` event at construction, and uploads failed. Now it works like the folder itself.
* **One folder for one server**: `pathUploadTemp` must not be shared by several processes or by several servers, see [用法](#用法). This is not new, but it was not documented.

Versions after 2.1.87. Nothing changes as long as the files in `pathUploadTemp` can be read and written, your `download` listener answers each event once, with a stream which opens and closes normally and is not the HTTP response of another server, `verifyConn` returns a boolean or an ordinary promise, and a promise returned by your `cbProgress` is not rejected. The options, the routes, the event names and the packets are unchanged, and clients and servers of both sides of this change work together.

* **A state which can not be read is a failure, not a missing file (server)**: when the server could not read a merged file or one of its state files in `pathUploadTemp` (`<fileHash>`, `<fileHash>.done`, `<fileHash>.error` or `<fileHash>.q<queue>.ro`) because of permissions, a lock of another program or too many open files, it used to continue as if the file did not exist. Depending on the file, it called your `upload` listener again for an upload which was already processed and overwrote the stored result, deleted the completion mark and merged again, or answered with an error which ended the upload. Now the request fails, and the merged file, the received slices and the stored results are left as they are: the client gets `merge-slices-push failed` or `merge-slices-get failed`, and the server emits one `error` event for each such request, whose text ends with `can not read the state of the upload files`. The same applies when the merged file can not be read while it is being verified, or when the completion mark can not be written after that (the text of the event then ends with the reason); a query which met one of these used to end the upload with `merge slices failed`. The client of this package sends the request again as usual; as soon as the file can be read, the upload finishes with the correct result, and the `upload` listener is called only once.
* **A merged file which is locked right after merging is waited for (server)**: when the new merged file could not be read before it was verified or renamed, the upload used to fail with `merge slices failed`, and the whole file had to be sent again because the slices are deleted while they are merged. Now the server tries again for about 3 seconds, and the upload fails like this only when the file still can not be read. These retries, and the ones for renaming and deleting files on both sides, now also cover the errors for too many open files (`EMFILE`, `ENFILE`), not only the errors of a locked file.
* **A completion mark which can not be written does not end the upload (server)**: when `<fileHash>.done` could not be written after the merged file was verified and renamed, the upload used to fail with `merge slices failed` although the merged file was complete. Now the server tries again for about 3 seconds as well. Before each further attempt it reads and verifies the merged file again: when the content was changed in the meantime, the upload fails with `merge slices failed` and the `upload` listener is not called. When the mark still can not be written, the server reports `can not write .done file` with `{ errType, errCode }` through the diagnostic output and keeps the merged file; the next query of the client verifies this file, writes the mark and finishes the upload, so nothing is sent again.
* **A stream which fails to open or to close (server)**: when the stream given by your `download` listener fails to open or to close, the service keeps working.
* **`HEAD` of a download whose source is an HTTP response (server)**: when your `download` listener gives the HTTP response of another server as `streamRead` (for example the one received from `http.get`), a `HEAD` request of the download address (`dwgf`) used to be answered with the status code and the headers of that response. Now the status code and the headers are the same as for `GET`: status 200, without the headers of that response. `GET` is unchanged. If you need the headers of the other server, request them from that server.
* **A stream which is not used is closed (server)**: as before, only the first `pm.resolve` or `pm.reject` of a `download` event counts. A stream given by a later `pm.resolve` is not used, and now the service closes it, unless it is the same stream as the one in use.
* **Every result of `verifyConn` which is not a boolean is waited for (server)**: a promise which has its own `Symbol.toStringTag`, and an object with a `then` method (for example the promise of a library which has its own promise type), used to be refused without waiting for the result. Now the server waits for the result as for an ordinary promise, within `checkTimeoutMs`: only `true` lets the request pass; a rejection, or no result in time, gets `permission denied` and one `error` event. Booleans and ordinary promises are handled as before. If your `verifyConn` returns such a value, requests which used to be refused can pass now, so check that it gives `true` only for the requests you accept.
* **A rejected promise returned by `cbProgress` is reported (client)**: when `cbProgress` of `execute`, `upload` or `download` returned a promise (for example an async function) and the promise was rejected, this package did not handle the rejection. Now it is handled like an error thrown by `cbProgress`: the first failure of a call emits one `error` event (`cbProgress error: <message>`), the further ones of the same call are not reported, and the result of the call does not change. The promise is not waited for, and a rejection after the call was aborted is not reported. If you find these errors by the `unhandledRejection` event of your process, use the `error` event of the client instead.
* **One more diagnostic (server)**: when an upload-control request fails inside this package, the server also reports `upload-controller <step> error` with `{ errType, errCode }` through the diagnostic output (console, or `funLog` when it is given). The text of the event for a file which can not be read is fixed and has no system error code, so look for `errCode` here (for example `EPERM`, `EBUSY` or `EMFILE`). A rejection of your `upload` listener is not reported.
* **The diagnostic of a failed merge has the system error code (server)**: when the received slices can not be merged, or the merged file can not be read for the verification, because of an error of the file system, `merge slices error` in the diagnostic output now is `{ errType: 'object', errCode }` (for example `EISDIR` or `EBUSY`); it used to have no `errCode`. A merge which fails for another reason, for example a missing slice or a wrong hash, is still reported as `{ errType: 'Error' }`. The `error` event and the answer to the client are unchanged.
* What you may need to do: when this `error` event keeps appearing, check the permissions of `pathUploadTemp` and the programs which lock its files (antivirus, backup, synchronization). When `merge-slices-push` fails on every retry, `upload` rejects and you can call it again (the slices which were received are used again). When the state stays unreadable, or the completion mark stays unwritable, while the client asks for the result, the client keeps asking and `upload` stays pending, so give `opt.signal` to `upload` when you need a time limit. If you build the requests by yourself, treat these two messages as temporary failures and send the same request again.

Versions after 2.1.86. The routes, the headers, the status codes and the event names are unchanged, and clients and servers of both sides of this change work together. For requests the client of this package sends, only the cases listed here behave differently.

* **A file which disappeared after it was selected is rejected (client)**: when a file was picked in a browser and then deleted or emptied before `upload` read it, the upload used to finish with 0 bytes and to resolve. Now `upload` rejects with the read error message (a string), emits one `error` event and sends no request. Files which are really empty are uploaded as before.
* **A slice which can not be read any more is not retried (client)**: when a file is deleted, emptied or modified while it is being uploaded, the browser reports only a network error, and the upload used to be retried `retryUpload` times before it failed. Now the slice is read once more after such a failure: when it can not be read, `upload` rejects at once with the read error message and one `error` event; when it can be read, the failure is a network failure and is retried exactly as before. A file which is locked only for a moment is not retried either.
* **Slice numbers must be plain decimal integers (server)**: the headers `chunk-index` and `chunk-total` of the slice route, and `chunkTotal` of `merge-slices-push`, accept only `0` or digits which do not start with 0, within the safe integer range, and the index must be smaller than the total. Forms like `1e3`, `5.0`, `+1`, `05` and `0x10` used to be accepted; now they get `invalid chunkIndex in headers`, `invalid chunkTotal in headers` or `invalid chunkTotal in payload`, marked as not retryable. Only requests which you build by yourself are affected.
* **Three error messages sent to the client are fixed phrases (server)**: `invalid mode in payload`, `write chunk error` and `receive chunk error`. They used to contain values of the request or the underlying error message. The details are still in the `error` event on the server, with unchanged text.
* **The number of elements of an `execute` request is limited (server)**: the new option `maxNodes` (default 5,000,000) limits the objects, arrays and items of the packet, counted before it is parsed. A larger packet gets `too many elements in payload` (not retryable), emits one `error` event and does not reach the `execute` listener. Binary data (typed arrays, `ArrayBuffer`, `DataView` and `Buffer`; up to 2.1.91 only `Uint8Array`, `Uint16Array` and `ArrayBuffer`) is not counted. For large numeric data, send a typed array such as `Float64Array`, split the data, or increase `maxNodes`.
* **`verifyConn` has a time limit (server)**: when the promise returned by `verifyConn` is not settled within the new option `checkTimeoutMs` (default 10000 milliseconds), the request gets `permission denied` and one `error` event is emitted. A result which arrives later is ignored. Increase `checkTimeoutMs` when your check needs more time. A synchronous function can not be interrupted, so the limit does not apply to it.
* **A notice is printed when no verification is set (server)**: when `verifyConn` is not given (or its name is misspelled), requests are still accepted as before, and the constructor prints one notice. Give `verifyConn: () => true` when the service is public on purpose; see [Diagnostic output (console)](#diagnostic-output-console).
* **The body size is checked after the verification (server)**: a request whose `Content-Length` is larger than the limit used to get status 413 before `verifyConn` was called. Now a request which `verifyConn` refuses gets `permission denied` whatever its size is, and its body is not received; with a large body the client may see a connection reset before it reads the response. Both are retried by the client, while 413 is not. A request which passes calls `verifyConn` and emits the `handler` event first; then its body is received and discarded (for at most 60 seconds) and it gets status 413 as before. When you give `serverHapi`, this 413 is now a normal response and no longer an error of hapi (a Boom object), so an `onPreResponse` handler of your server which rewrites errors by `request.response.isBoom` does not receive it; check the status code instead. A request whose `Content-Length` is larger than `Number.MAX_SAFE_INTEGER` gets 413 at once without calling `verifyConn`, and its connection is closed; a value larger than 2^64−1 gets status 400 from Node.js while the headers are parsed, also without receiving the body or calling `verifyConn`, and its connection is closed too.
* **An `onPreAuth` extension returned by `server.rules` does not run on the five POST routes (only when you give `serverHapi`)**: these routes have their own `onPreAuth`, and hapi replaces the one returned by a `server.rules` processor with it. Set the extension in `routes.ext` of your server or register it with `server.ext` instead: both run on every route of this package. The download route by GET and the routes of your own server are not affected.
* **Requests which match no route are answered before their body is received (server started by this package)**: a request whose method or path matches no route used to have its whole body received and discarded, without calling `verifyConn`, before it got status 404 (or 400 when the path is invalid). Now it gets the same response at once, and the connection is closed when the body was not completely received, so a client which is still sending a large body may see a connection reset before it reads the response. An `OPTIONS` request which declares a body is not a preflight request and is answered the same way, with status 404. A request target without a path (such as `scheme://host`) always gets status 400; methods without any route used to get 404. Requests without a body, preflight requests, `HEAD` requests and static files are answered as before. This applies only to the server which this package starts: when you give `serverHapi`, requests which match no route belong to your server and are handled by it as before, except that a request target without a path gets status 400 from this package. The client of this package sends such a request only when `url` or `apiName` is wrong.
* **`Content-Type` is not checked on the `execute` route and the slice route (server)**: a malformed value used to get status 400 before `verifyConn` was called. Now `verifyConn` is always called first, and a request which passes is accepted whatever its `Content-Type` is, because the body of these two routes is the binary data of this package. When you give `serverHapi`, the settings `allow` and `failAction` of its `routes.payload` no longer affect the routes of this package either. The other routes still accept only JSON, which is checked after the verification. Only requests which you build by yourself are affected.
* **Hexadecimal, octal and binary strings are not valid numbers in the server options**: `'0x10'`, `'0o7'` and `'0b11'` given to `port`, `sizeSlice`, `sizeMsg` or `delayForSlice` used to be converted; now the default is used. The new number options do not accept them either. Decimal strings such as `'8080'` are accepted as before. When the getter of `port`, `sizeSlice`, `sizeMsg`, `maxNodes`, `delayForSlice` or `checkTimeoutMs` throws, the option is treated as invalid too, and the constructor no longer throws; `maxSizeUpload` is the exception, an error thrown by its getter is still thrown by the constructor. The `fileSize` of a `check-total-hash` request follows the same number rule: such a string gets `check-total-hash: invalid fileSize in payload`. The client of this package sends a number, so only requests which you build by yourself are affected. With the new option `debug: true`, every option which is invalid and replaced by its default, and every unknown option name, is reported.
* **New option `maxSizeUpload` (server)**: limits the size in bytes of one uploaded file; it is not limited when the option is not given. A larger file gets `file is too large` (not retryable) before anything is written to `pathUploadTemp`. Slices are counted, so up to one slice more than the limit may be received. When the option is given but is not a positive integer (a decimal string such as `'1048576'` is accepted, `'0x100000'` is not), the server emits one `error` event at construction and answers every upload request with `upload is unavailable`, because falling back to "not limited" would silently remove the protection.

Versions after 2.1.85. For everything the client of this package sends, the wire format (routes, headers, status codes, shapes of requests and responses), the event names and the default slice size, delays and retry counts are unchanged, so clients and servers of both sides of this change work together.

* **Names of the temporary slice files (server)**: while a slice is being received, it is written to `slc-<packageId>_<chunkIndex>-<unique id>.tmp` inside `pathUploadTemp`, and it is renamed to `<packageId>_<chunkIndex>` before the server replies with success. An interrupted, oversized or failed request removes only its own temporary file, so a slice which was already received stays usable when the same slice is sent again. If you clean `pathUploadTemp` by yourself, include old `slc-*.tmp` files (they are left when the process was killed while receiving, or when another program kept the file open for longer than the retries) and do not remove recent ones.
* **Downloads in nodejs replace the target file atomically (client)**: the content is written to `w-conver-hapi-<unique id>.tmp` in `fdDownload` and renamed to the final name after everything is received. When the download fails or is aborted, an existing file of the same name keeps its old content. If the target file is kept open by another process on Windows, the rename is retried for about 3 seconds and then the attempt fails (it is retried according to `retryDownload`, and finally rejected) with the old file intact; earlier versions overwrote the opened file in place. A target which exists and is not a regular file is rejected.
* **An invalid `fdDownload` is rejected at once**: a value which is not a string, is empty or blank, or contains a NUL character gives `invalid fdDownload for download in nodejs` without sending a request.
* **An invalid `pathUploadTemp` no longer falls back to `./uploadTemp` (server)**: when `pathUploadTemp` is given but is not a string, is empty or blank, or contains a NUL character, the server emits one `error` event at construction, creates no folder, and answers every upload request with `upload is unavailable` (marked as not retryable, so the client fails at once). The other functions (execute, download) keep working. Omitting `pathUploadTemp` (or giving `undefined` or `null`) still uses `./uploadTemp`.
* **More file names are rewritten to safe names**: Windows reserved device names followed by spaces before the extension (`NUL .txt`), `COM0`, `LPT0`, `CONIN$`, `CONOUT$`, superscript digits (`COM¹`) and unpaired surrogates are now sanitized too.
* **`verifyConn` runs before the request body is read, on every route (server)**: the upload-control route (`ulctr`) and the two download-request routes (`dwgfn`, `dw`) used to read and parse the body first; now they work like the main and slice routes. Three things follow. `req.payload` given to `verifyConn` is an unread stream on these routes too (it was the parsed object), so decide by the headers or the query and do not read the body. A request which `verifyConn` refuses always gets `permission denied` and never causes an `error` event, even when its body is invalid. A request which passes and has an invalid body now emits a `handler` event before the `error` event.
* **Fixed body limits on these three routes (server)**: the limit is the smaller of `sizeMsg` and 16 MB for `ulctr`, and the smaller of `sizeMsg` and 64 KB for `dwgfn` and `dw`; a larger body gets status 413 as before. The largest `ulctr` body is the list of slice hashes, about 36 bytes for each slice, so 16 MB is enough for a file of about 450 GB with the default `sizeSlice` of 1 MB. For larger files, increase `sizeSlice` on both sides.
* **Only plain JSON objects are accepted on these three routes (server)**: a compressed body (any `Content-Encoding` other than `identity`), a `Content-Type` which is not JSON (`application/json`, `application/<name>+json`, or no `Content-Type` at all, are accepted), an empty body, and a JSON value which is not an object now get `invalid request packet`. The client of this package never sends such requests; only requests which you build by yourself are affected.
* **The input of the `upload` event has a new field `token` (server)**: it is the token of the request, the same as in the `download` event. A file which is already merged on the server can be matched by its hash and size alone, without sending its content, so look up the user by `token` in your `upload` listener and decide whether to accept the upload. To refuse an upload for good, resolve with a value which says so: a rejection is treated as a temporary failure and is retried by the client, and after merging the client keeps asking until the upload is accepted (this behavior is not new). The token is a credential, so the field is not enumerable: read it as `input.token`; it is not included when you spread, print or serialize the whole input, so a listener which resolves the input as the output keeps working and does not store the token (the output is stored in `pathUploadTemp` and is sent back to the client). Do not print the token or put it into the output by yourself.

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