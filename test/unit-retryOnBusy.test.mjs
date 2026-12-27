import assert from 'assert'
import retryOnBusy from '../src/retryOnBusy.mjs'


/**
 * unit: 檔案操作遇占用或開檔數過多之重試(帳本 R37)
 *
 * 契約:
 *   - 只有占用類(EPERM、EBUSY、EACCES)與開檔數過多(EMFILE、ENFILE)之錯誤碼才重試, 其餘原因一次即交出, 且原因原樣(同一物件)
 *   - 共 7 次嘗試, 各次間隔 50、100、200、400、800、1600ms(合計 3150ms), 用盡即以最後一次之原因拒絕
 *   - background(無人等待其結果, 如刪除暫存檔): 7 次用盡後續試 3 次, 間隔 3200、6400、12800ms, 後三次之計時器不使行程延後結束
 *   - 每次嘗試以其次序(自 1 起)為引數: 供呼叫端於重試時多做一步(如寫完成標記之前重新核對; 帳本 R18)
 *   - 首次嘗試於呼叫當下同步執行: client 之中止須於 abort() 之同步期間刪除暫存檔, 依賴此性質
 *   - canRetry 供呼叫端排除「同碼而非占用」者(Windows 上改名之目標為資料夾時亦回 EPERM)
 *   - wait 供呼叫端以可中止之延遲代之, 其拒絕即停止重試並以該原因拒絕
 * 以注入之 wait 記錄間隔(不真的等待), 另以置換 setTimeout 驗預設計時器
 */
describe('unit-retryOnBusy', function() {
    this.timeout(30000)

    let waits = [50, 100, 200, 400, 800, 1600]
    let waitsBackground = [3200, 6400, 12800]

    //mkErr, 帶錯誤碼之錯誤
    let mkErr = (code) => Object.assign(new Error(`${code}: operation not permitted`), { code })

    //mkWait, 只記錄間隔而立即放行之等待函數
    let mkWait = () => {
        let ms = []
        let wait = async(n) => {
            ms.push(n)
        }
        return { ms, wait }
    }

    //rejectOf, 取拒絕之原因(原物件); 未拒絕者 bReject 為 false
    let rejectOf = (pm) => pm.then((value) => ({ bReject: false, value }), (reason) => ({ bReject: true, reason }))

    it('首次嘗試於呼叫當下同步執行; 一次成功者不等待, 且回傳該次之值(同步與 async 函數皆可)', async function() {
        let n = 0
        let { ms, wait } = mkWait()
        let pm = retryOnBusy(() => {
            n += 1
            return 'v1'
        }, { wait })
        assert.strict.deepEqual(n, 1, '呼叫返回時首次嘗試須已執行(不得延到下一個 tick)')
        assert.strict.deepEqual(await pm, 'v1')
        assert.strict.deepEqual(await retryOnBusy(async() => 'v2', { wait }), 'v2')
        assert.strict.deepEqual(n, 1)
        assert.strict.deepEqual(ms, [], '成功者不等待')
    })

    it('每次嘗試以其次序為引數: 自 1 起逐次加 1', async function() {
        let ns = []
        let { wait } = mkWait()
        let r = await rejectOf(retryOnBusy((...args) => {
            ns.push(args)
            throw mkErr('EBUSY')
        }, { wait }))
        assert.strict.deepEqual([r.bReject, ns], [true, [[1], [2], [3], [4], [5], [6], [7]]])
    })

    it('給 wait: 等待全由 wait 決定, 其放行後立即再試, 不另起計時器(另起者不隨呼叫端中止而結束)', async function() {
        let { ms, wait } = mkWait()
        let msTimer = []
        let n = 0
        let _setTimeout = globalThis.setTimeout
        globalThis.setTimeout = (f, t, ...args) => {
            msTimer.push(t)
            return _setTimeout(f, 0, ...args)
        }
        let r = null
        try {
            r = await rejectOf(retryOnBusy(() => {
                n += 1
                throw mkErr('EPERM')
            }, { wait }))
        }
        finally {
            globalThis.setTimeout = _setTimeout
        }
        assert.strict.deepEqual([r.bReject, n], [true, 7])
        assert.strict.deepEqual(ms, waits)
        assert.strict.deepEqual(msTimer.filter((t) => t !== 0), [])
    })

    for (let code of ['EPERM', 'EBUSY', 'EACCES', 'EMFILE', 'ENFILE']) {
        it(`可重試之錯誤碼 ${code}: 前兩次失敗、第三次成功 → 共 3 次嘗試, 間隔依序 50、100`, async function() {
            let n = 0
            let { ms, wait } = mkWait()
            let r = await retryOnBusy(() => {
                n += 1
                if (n <= 2) {
                    throw mkErr(code)
                }
                return `ok${n}`
            }, { wait })
            assert.strict.deepEqual(r, 'ok3')
            assert.strict.deepEqual(n, 3)
            assert.strict.deepEqual(ms, waits.slice(0, 2))
        })
    }

    it('占用始終未解除: 共 7 次嘗試、間隔依序 50~1600(合計 3150ms), 以最後一次之原因(同一物件)拒絕', async function() {
        let errs = []
        let { ms, wait } = mkWait()
        let r = await rejectOf(retryOnBusy(() => {
            let e = mkErr('EPERM')
            errs.push(e)
            throw e
        }, { wait }))
        assert.strict.deepEqual(r.bReject, true)
        assert.strict.deepEqual(errs.length, 7)
        assert.strict.deepEqual(r.reason === errs[6], true, '須為最後一次之原因本身')
        assert.strict.deepEqual(ms, waits)
        assert.strict.deepEqual(ms.reduce((a, b) => a + b, 0), 3150)
    })

    it('其餘之原因(ENOENT、EEXIST、ENAMETOOLONG、EIO、無 code 之錯誤、字串、undefined): 只嘗試 1 次, 原因原樣拒絕', async function() {
        for (let reason of [mkErr('ENOENT'), mkErr('EEXIST'), mkErr('ENAMETOOLONG'), mkErr('EIO'), new Error('plain'), 'msg', undefined]) {
            let n = 0
            let { ms, wait } = mkWait()
            let r = await rejectOf(retryOnBusy(() => {
                n += 1
                throw reason
            }, { wait }))
            assert.strict.deepEqual(r.bReject, true, String(reason))
            assert.strict.deepEqual(r.reason === reason, true, String(reason))
            assert.strict.deepEqual(n, 1, String(reason))
            assert.strict.deepEqual(ms, [], String(reason))
        }
    })

    it('canRetry 回 false 者不重試(同碼而非占用); 其後轉為 false 者即停, 非占用類錯誤不問 canRetry', async function() {
        let n = 0
        let { ms, wait } = mkWait()
        let e = mkErr('EPERM')
        let fun = () => {
            n += 1
            throw e
        }
        let r = await rejectOf(retryOnBusy(fun, { canRetry: () => false, wait }))
        assert.strict.deepEqual(r.reason === e, true)
        assert.strict.deepEqual([n, ms], [1, []])

        n = 0
        r = await rejectOf(retryOnBusy(fun, { canRetry: () => n < 3, wait }))
        assert.strict.deepEqual(r.reason === e, true)
        assert.strict.deepEqual([n, ms], [3, [50, 100]])

        let nAsk = 0
        await rejectOf(retryOnBusy(() => {
            throw mkErr('ENOENT')
        }, {
            canRetry: () => {
                nAsk += 1
                return true
            },
            wait,
        }))
        assert.strict.deepEqual(nAsk, 0)
    })

    it('wait 拒絕(呼叫端中止): 即停止重試, 以 wait 之原因拒絕, 不再嘗試', async function() {
        let n = 0
        let reason = new Error('aborted')
        let r = await rejectOf(retryOnBusy(() => {
            n += 1
            throw mkErr('EBUSY')
        }, {
            wait: async() => {
                throw reason
            },
        }))
        assert.strict.deepEqual(r.bReject, true)
        assert.strict.deepEqual(r.reason === reason, true)
        assert.strict.deepEqual(n, 1)
    })

    it('background: 占用始終未解除者共 10 次嘗試, 間隔於 50~1600 之後續 3200、6400、12800(合計 25550ms), 以最後一次之原因拒絕; false 與未給者仍為 7 次', async function() {
        for (let [opt, exp] of [[{ background: true }, [...waits, ...waitsBackground]], [{ background: false }, waits], [{}, waits]]) {
            let errs = []
            let { ms, wait } = mkWait()
            let r = await rejectOf(retryOnBusy(() => {
                let e = mkErr('EBUSY')
                errs.push(e)
                throw e
            }, { ...opt, wait }))
            assert.strict.deepEqual([r.bReject, errs.length], [true, exp.length + 1], JSON.stringify(opt))
            assert.strict.deepEqual(r.reason === errs[errs.length - 1], true, JSON.stringify(opt))
            assert.strict.deepEqual(ms, exp, JSON.stringify(opt))
        }
        assert.strict.deepEqual([...waits, ...waitsBackground].reduce((a, b) => a + b, 0), 25550)
    })

    it('background 而未給 wait: 前六次等待之計時器照常, 其後者不使行程延後結束; 占用於第 8 次解除即成功; 計時器為數字者(瀏覽器)同樣可用', async function() {
        for (let bNum of [false, true]) {
            let recs = []
            let n = 0
            let _setTimeout = globalThis.setTimeout
            globalThis.setTimeout = (f, t, ...args) => {
                let rec = { t, unref: 0 }
                recs.push(rec)
                _setTimeout(f, 0, ...args)
                let unref = () => {
                    rec.unref += 1
                }
                return bNum ? recs.length : { unref }
            }
            let r = null
            try {
                r = await rejectOf(retryOnBusy(() => {
                    n += 1
                    if (n <= 8) {
                        throw mkErr('EPERM')
                    }
                    return 'ok'
                }, { background: true }))
            }
            finally {
                globalThis.setTimeout = _setTimeout
            }
            assert.strict.deepEqual(r, { bReject: false, value: 'ok' })
            assert.strict.deepEqual(n, 9)
            let rs = recs.filter((v) => v.t !== 0) //改以自有計時器等待者, 其後之重試間隔為 0
            assert.strict.deepEqual(rs.map((v) => v.t), [...waits, 3200, 6400])
            assert.strict.deepEqual(rs.map((v) => v.unref), [0, 0, 0, 0, 0, 0, ...(bNum ? [0, 0] : [1, 1])])
        }
    })

    it('未給 wait: 以計時器依同一序列等待(不阻塞事件迴圈), 等待期間其他工作照常執行', async function() {
        let ms = []
        let _setTimeout = globalThis.setTimeout
        let nOther = 0
        let n = 0
        globalThis.setTimeout = (f, t, ...args) => {
            ms.push(t)
            setImmediate(() => {
                nOther += 1
            })
            return _setTimeout(f, 0, ...args)
        }
        let r = null
        try {
            r = await rejectOf(retryOnBusy(() => {
                n += 1
                throw mkErr('EPERM')
            }))
        }
        finally {
            globalThis.setTimeout = _setTimeout
        }
        assert.strict.deepEqual(r.bReject, true)
        assert.strict.deepEqual(n, 7)
        assert.strict.deepEqual(ms, waits)
        assert.strict.deepEqual(nOther > 0, true, '等待期間事件迴圈須可執行其他工作')
    })

})
