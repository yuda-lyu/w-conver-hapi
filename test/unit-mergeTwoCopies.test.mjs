import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import w from 'wsemi'
import mmg from '../src/managerMergeSlices.mjs'


/**
 * unit: 同一行程載入本套件兩份(不同版本, 或原始碼與打包檔並存)而共用同一上傳暫存夾(帳本 R18)
 *
 * 契約:
 *   - 合併進行中之登記為行程共用: 兩份同時受理同一檔者只合併一次, 兩者皆得成功, 暫存夾只留合併檔、完成標記與已儲存之結果
 *   - 一份進行中時, 由另一份查詢者得 merging 而非失敗
 *   - 不同暫存夾互不影響
 */
describe('unit-mergeTwoCopies', function() {
    this.timeout(30000)

    let fdRoot = path.resolve('./test/_tmp/unit-mergeTwoCopies')
    let mmgB = null

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.cpSync(path.resolve('./src'), path.join(fdRoot, 'src'), { recursive: true })
        mmgB = (await import(pathToFileURL(path.join(fdRoot, 'src', 'managerMergeSlices.mjs')).href)).default
    })

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    let n = 0
    let mk = async() => {
        n += 1
        let fd = path.join(fdRoot, `up${n}`)
        fs.mkdirSync(fd)
        let full = Buffer.from(Array.from({ length: 300000 }, (_, i) => (i * 7 + n) % 256))
        let h = await w.getFileXxHash(new Blob([full]))
        let put = (dir) => {
            fs.mkdirSync(dir, { recursive: true })
            fs.writeFileSync(path.join(dir, `${h}_0`), full.subarray(0, 200000))
            fs.writeFileSync(path.join(dir, `${h}_1`), full.subarray(200000))
        }
        put(fd)
        return { fd, full, h, put }
    }
    let logs = []
    let opt = { diag: Object.assign((label) => logs.push(label), { brief: () => undefined }), funConsume: async() => 'ok' }
    let poll = async(m, id, fd) => {
        let r = await m.get(id, fd, opt)
        while (r.state === 'merging') {
            await w.delay(10)
            r = await m.get(id, fd, opt)
        }
        return [r.state, r.msg]
    }

    it('兩份為不同之模組實例(前提)', function() {
        assert.deepEqual(mmgB === mmg, false)
    })

    it('登記之名稱固定: 不同版本之兩份以同一名稱取得同一份登記, 改名即各持一份', function() {
        assert.deepEqual(globalThis[Symbol.for('w-conver-hapi.merging.v1')] instanceof Set, true)
    })

    it('兩份同時受理同一檔之合併: 只合併一次, 兩者皆得成功, 切片不被互刪', async function() {
        for (let i = 0; i < 3; i++) {
            let t = await mk()
            logs = []
            let ids = await Promise.all([mmg.push(t.h, 2, t.fd, opt), mmgB.push(t.h, 2, t.fd, opt)])
            assert.deepEqual([(await mmg.get(ids[1], t.fd, opt)).state, (await mmgB.get(ids[0], t.fd, opt)).state], ['merging', 'merging'])
            assert.deepEqual([await poll(mmg, ids[0], t.fd), await poll(mmgB, ids[1], t.fd)], [['success', 'ok'], ['success', 'ok']])
            assert.deepEqual(logs, [])
            assert.deepEqual(fs.readdirSync(t.fd).map((v) => v.replace(t.h, '').replace(/\.q.*\.ro$/, '.ro')).sort(), ['', '.done', '.ro', '.ro'])
            assert.deepEqual(fs.readFileSync(path.join(t.fd, t.h)).equals(t.full), true)
        }
    })

    it('兩份各用一個暫存夾: 互不影響, 各自合併', async function() {
        let t = await mk()
        let fdB = path.join(t.fd, 'b')
        t.put(fdB)
        let ids = await Promise.all([mmg.push(t.h, 2, t.fd, opt), mmgB.push(t.h, 2, fdB, opt)])
        assert.deepEqual([await poll(mmg, ids[0], t.fd), await poll(mmgB, ids[1], fdB)], [['success', 'ok'], ['success', 'ok']])
        assert.deepEqual([t.fd, fdB].map((d) => fs.existsSync(path.join(d, `${t.h}.done`))), [true, true])
    })

})
