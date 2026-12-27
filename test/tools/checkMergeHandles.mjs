/**
 * 合併用 worker 產物(src/mergeSlices.wk.umd.js)重建後之驗證: 連續合併多次, 每次完成後本行程不得仍持有合併檔之檔案代碼
 *
 * 用法(於套件根執行): node test/tools/checkMergeHandles.mjs [次數, 預設 300]
 *   每次合併一個內容相異之單片檔(經 src/managerMergeSlices.mjs, 即伺服器所走者), 完成後列舉指向合併檔之檔案代碼, 逾 3 秒仍未釋放者計為殘留
 *   印出已安裝之 wsemi 版本、合併次數、殘留次數與未成功次數; 離開碼: 殘留與未成功皆為 0 者為 0, 否則 1
 *   一律另起子行程執行(檔案作業之執行緒池為 1, 即 UV_THREADPOOL_SIZE)並同時合併 8 條: 逐一合併時殘留少見, 不合格之產物亦可能得 0
 *   (以不合格之產物量測, 逐一合併 300 次之殘留為 0～5, 如上執行者為 35～56; 合格之產物皆為 0)
 *
 * 暫存置於 test/_tmp/checkMergeHandles, 結束時刪除
 * 不是測試(不帶 .test. 中綴, 不被 mocha 抓取); 其列舉與計數由 test/unit-checkMergeHandles.test.mjs 驗
 */
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import w from 'wsemi'
import mmgSrc from '../../src/managerMergeSlices.mjs'


//heldFds, 列舉本行程指向 fp 之檔案代碼(3 起至 max 前); 各 worker 執行緒所開者亦計入
let heldFds = (fp, max = 256) => {
    let ino = fs.statSync(fp, { bigint: true }).ino
    let r = []
    for (let i = 3; i < max; i++) {
        try {
            if (fs.fstatSync(i, { bigint: true }).ino === ino) {
                r.push(i)
            }
        }
        catch (err) {} //未使用之代碼
    }
    return r
}


//run, 合併 n 次; opt.fd 為暫存夾, opt.mmg 為合併佇列, opt.msWait 為等待釋放之上限毫秒數, opt.parallel 為同時合併之條數
//回傳 { nMerge, nHeld, nFail }: 合併次數、殘留次數、未成功次數(未成功者不列舉)
let run = async(n, opt = {}) => {
    let { fd, mmg = mmgSrc, msWait = 3000, parallel = 8 } = opt
    let r = { nMerge: 0, nHeld: 0, nFail: 0 }
    let optMmg = {
        diag: Object.assign(() => {}, { brief: () => ({}) }),
        funLog: () => {},
        funConsume: async() => 'ok',
    }
    let one = async(i) => {

        //b, 每次內容相異
        let b = Buffer.alloc(5000, i % 251)
        b.writeUInt32LE(i + 1, 0)
        let h = await w.getFileXxHash(new Blob([b]))
        let fp = path.join(fd, h)
        fs.writeFileSync(`${fp}_0`, b)

        //merge
        let id = await mmg.push(h, 1, fd, optMmg)
        let res = await mmg.get(id, fd, optMmg)
        while (res.state === 'merging') {
            await w.delay(5)
            res = await mmg.get(id, fd, optMmg)
        }
        r.nMerge += 1

        //held
        if (res.state === 'success') {
            let max = 256 + 8 * (r.nHeld + parallel) //已殘留者占用較小之代碼
            let t = Date.now()
            let held = heldFds(fp, max)
            while (held.length > 0 && Date.now() - t < msWait) {
                await w.delay(50)
                held = heldFds(fp, max)
            }
            r.nHeld += held.length > 0 ? 1 : 0
        }
        else {
            r.nFail += 1
        }

        //clean
        for (let v of fs.readdirSync(fd).filter((v) => v.startsWith(h))) {
            fs.rmSync(path.join(fd, v), { force: true, maxRetries: 3, retryDelay: 100 })
        }
    }
    fs.mkdirSync(fd, { recursive: true })
    let next = 0
    await Promise.all(Array.from({ length: parallel }, async() => {
        while (next < n) {
            next += 1
            await one(next - 1)
        }
    }))
    return r
}


//main, 由命令列執行者
let main = async() => {
    let n = Number(process.argv[2] || 300)
    if (!w.ispint(n)) {
        console.log('usage: node test/tools/checkMergeHandles.mjs [次數, 正整數, 預設 300]')
        process.exitCode = 1
        return
    }
    if (process.env.UV_THREADPOOL_SIZE !== '1') {
        let cp = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), String(n)], { env: { ...process.env, UV_THREADPOOL_SIZE: '1' }, stdio: 'inherit', windowsHide: true })
        process.exitCode = cp.status === 0 ? 0 : 1
        return
    }
    let fd = path.resolve('./test/_tmp/checkMergeHandles')
    fs.rmSync(fd, { recursive: true, force: true })
    try {
        let r = await run(n, { fd })
        console.log(`wsemi ${JSON.parse(fs.readFileSync('./node_modules/wsemi/package.json', 'utf8')).version}: 合併 ${r.nMerge} 次, 殘留 ${r.nHeld}, 未成功 ${r.nFail}`)
        process.exitCode = r.nHeld === 0 && r.nFail === 0 ? 0 : 1
    }
    finally {
        fs.rmSync(fd, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    }
}
if (process.argv[1] && fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(fileURLToPath(import.meta.url))) {
    await main()
}


let r = {
    heldFds,
    run,
}


export default r
