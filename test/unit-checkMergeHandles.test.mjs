import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import tool from './tools/checkMergeHandles.mjs'

let { heldFds, run } = tool


/**
 * unit: 合併用 worker 產物重建後之驗證工具(test/tools/checkMergeHandles.mjs)之列舉與計數
 *
 * 契約:
 *   - 列舉: 恰為本行程仍開啟而指向該檔者, 已關閉者與指向他檔者不計
 *   - 計數: 逾等待上限仍未釋放者計為殘留, 期間內釋放者不計; 合併未成功者另計
 *   - 命令列: 次數無效者離開碼為 1 而不執行
 *
 * 合併佇列以替身給予(實際之產物由該工具於重建後執行, 不於本檔驗)
 */
describe('unit-checkMergeHandles', function() {
    this.timeout(30000)

    let fd = path.resolve('./test/_tmp/unit-checkMergeHandles')
    let fds = []

    beforeEach(function() {
        fds = []
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    afterEach(function() {
        for (let f of fds) {
            fs.closeSync(f)
        }
        fs.rmSync(fd, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    })

    //mkMmg, 合併佇列之替身: 切片改名為合併檔, 第 i 次(自 0 起算)完成時呼叫 fun(i, 合併檔路徑)並以其回傳值為狀態(未給者為 success); 第一次查詢回 merging
    let mkMmg = (fun) => {
        let n = 0
        return {
            push: async(h, chunkTotal, fdUp) => {
                let fp = path.join(fdUp, h)
                fs.renameSync(`${fp}_0`, fp)
                n += 1
                return { b: false, state: fun(n - 1, fp) || 'success' }
            },
            get: async(id) => {
                if (!id.b) {
                    id.b = true
                    return { state: 'merging' }
                }
                return { state: id.state }
            },
        }
    }

    it('列舉: 恰為本行程仍開啟而指向該檔者', function() {
        let fpa = path.join(fd, 'a')
        let fpb = path.join(fd, 'b')
        fs.writeFileSync(fpa, 'a')
        fs.writeFileSync(fpb, 'b')
        assert.deepEqual(heldFds(fpa), [])
        let f1 = fs.openSync(fpa, 'r')
        let f2 = fs.openSync(fpb, 'r')
        let f3 = fs.openSync(fpa, 'r')
        fds = [f1, f2]
        assert.deepEqual(heldFds(fpa), [f1, f3].sort((a, b) => a - b))
        assert.deepEqual(heldFds(fpb), [f2])
        fs.closeSync(f3)
        assert.deepEqual(heldFds(fpa), [f1])
        assert.deepEqual(heldFds(fpa, f1), []) //只列舉至 max 之前
    })

    it('計數: 未釋放者計為殘留, 皆釋放者為 0; 逐一合併與同時合併相同', async function() {
        assert.deepEqual(await run(5, { fd, mmg: mkMmg(() => {}), msWait: 100 }), { nMerge: 5, nHeld: 0, nFail: 0 })
        let mmg = mkMmg((i, fp) => {
            if (i === 1 || i === 3) {
                fds.push(fs.openSync(fp, 'r'))
            }
        })
        assert.deepEqual(await run(5, { fd, mmg, msWait: 100, parallel: 1 }), { nMerge: 5, nHeld: 2, nFail: 0 })
        mmg = mkMmg((i, fp) => {
            if (i % 4 === 0) {
                fds.push(fs.openSync(fp, 'r'))
            }
        })
        assert.deepEqual(await run(20, { fd, mmg, msWait: 100 }), { nMerge: 20, nHeld: 5, nFail: 0 })
    })

    it('計數: 等待上限內釋放者不計', async function() {
        let nClose = 0
        let mmg = mkMmg((i, fp) => {
            let f = fs.openSync(fp, 'r')
            setTimeout(() => {
                fs.closeSync(f)
                nClose += 1
            }, 100)
        })
        assert.deepEqual(await run(2, { fd, mmg, msWait: 20000 }), { nMerge: 2, nHeld: 0, nFail: 0 })
        assert.equal(nClose, 2)
    })

    it('計數: 合併未成功者另計', async function() {
        assert.deepEqual(await run(3, { fd, mmg: mkMmg((i) => (i === 1 ? 'error' : 'success')), msWait: 100 }), { nMerge: 3, nHeld: 0, nFail: 1 })
    })

    it('命令列: 次數無效者離開碼為 1 而不執行', function() {
        for (let v of ['0', 'x']) {
            let r = spawnSync(process.execPath, ['test/tools/checkMergeHandles.mjs', v], { windowsHide: true, encoding: 'utf8', timeout: 20000, env: { ...process.env, NODE_OPTIONS: '' } })
            assert.equal(r.status, 1, v)
            assert.match(r.stdout, /^usage: /, v)
        }
    })

})
