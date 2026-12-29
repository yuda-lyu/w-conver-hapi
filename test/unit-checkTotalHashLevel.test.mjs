import assert from 'assert'
import fs from 'fs'
import path from 'path'
import checkTotalHashSrc from '../src/checkTotalHash.mjs'
import checkTotalHashBundle from '../src/checkTotalHash.wk.umd.js'


/**
 * unit: checkTotalHash 僅列舉暫存夾(pathUploadTemp)第1層之切片檔(規則帳本 R-LIST-LEVEL)
 *
 * 規格對應:
 *   S1. 切片檔平放於 pathUploadTemp 下(`${fileHash}_${n}`), 子資料夾(含更深層)內之同前綴檔不是本檔之切片, 不得計入 slks; 名稱恰為切片檔名之資料夾亦不是切片
 *   S2. 第1層之合法切片(大小 > 0 且 <= sizeSlice)仍全數計入
 *   S3. 只查詢檔名屬本檔之切片者之狀態: 暫存夾內無關之檔再多, 亦不逐一查詢(耗時不隨其數量增加); 以計數 fs 之呼叫驗證, 產物執行於 worker 執行緒而計數不到, 故只驗 .mjs(兩者一致由 unit-workerBundles 把關)
 *   S4. 暫存夾為指向資料夾之目錄連結者, 結果與直接給該資料夾相同
 *
 * 兩個實作皆測: 伺服器實際執行者為 checkTotalHash.wk.umd.js(內嵌打包當時之 wsemi), .mjs 為其建置輸入(帳本 R14);
 * 只測 .mjs 時, 改了 .mjs 而未重產 .wk.umd.js 之偏差測不到, 只測產物時則反之(產物內嵌舊版 wsemi 時層數語意仍為舊預設)。
 */

let impls = [
    ['src/checkTotalHash.mjs', checkTotalHashSrc],
    ['src/checkTotalHash.wk.umd.js', checkTotalHashBundle],
]

let fdRoot = path.resolve('./test/_tmp/unit-checkTotalHashLevel')
let nRun = 0

//各檔大小逐筆相異, 使資料看值即知來源
let put = (fp, size) => {
    fs.mkdirSync(path.dirname(fp), { recursive: true })
    fs.writeFileSync(fp, Buffer.alloc(size, size % 251))
}

let freshDir = () => {
    nRun += 1
    let fd = path.join(fdRoot, `run${nRun}`)
    fs.rmSync(fd, { recursive: true, force: true })
    fs.mkdirSync(fd, { recursive: true })
    return fd
}

describe('unit-checkTotalHashLevel', function() {
    this.timeout(60000)

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        try {
            fs.rmdirSync(path.resolve('./test/_tmp')) //僅於已無其他測試之中介資料夾時刪除
        }
        catch (err) {}
    })

    for (let [name, fn] of impls) {

        it(`${name}: 只計第1層之切片檔, 子資料夾(含更深層)內之同前綴檔不計入 slks`, async function() {
            let fd = freshDir()

            //第1層: bb22_0(1024)、bb22_2(500), 皆為合法切片(大小 > 0 且 <= sizeSlice=1024)
            put(path.join(fd, 'bb22_0'), 1024)
            put(path.join(fd, 'bb22_2'), 500)

            //子層與更深層之同前綴檔(大小亦合法, 故若被列入即會計入 slks)
            put(path.join(fd, 'sub', 'bb22_5'), 800)
            put(path.join(fd, 'sub', 'deeper', 'bb22_9'), 700)

            //整檔不存在(pathFile = pathUploadTemp/bb22), 走切片候選分支
            let r = await fn(3000, 1024, 'bb22', fd)

            //S1, S2
            assert.ok(r.error === undefined, 'must not return error')
            assert.ok(r.bAllExist === false, 'whole file must not exist in this fixture')
            assert.deepStrictEqual([...r.slks].sort((a, b) => a - b), [0, 2])
            assert.ok(r.bSls === true, 'bSls must be true when level 1 slices exist')
        })

        it(`${name}: 只計大小合於上限且非空之檔; 名稱恰為切片檔名之資料夾、他檔之切片、前綴相近者不計入 slks`, async function() {
            let fd = freshDir()
            put(path.join(fd, 'cc33_1'), 1)
            put(path.join(fd, 'cc33_4'), 1024)
            put(path.join(fd, 'cc33_2'), 0) //空檔
            put(path.join(fd, 'cc33_3'), 1025) //逾切片上限
            fs.mkdirSync(path.join(fd, 'cc33_5')) //資料夾
            put(path.join(fd, 'cc3_6'), 600) //他檔
            put(path.join(fd, 'cc334_7'), 601) //他檔(前綴相近)
            put(path.join(fd, 'xcc33_8'), 602) //他檔(名稱內含)
            let r = await fn(9000, 1024, 'cc33', fd)
            assert.deepStrictEqual([r.error, r.bAllExist, r.bSls, [...r.slks].sort((a, b) => a - b)], [undefined, false, true, [1, 4]])
        })

        it(`${name}: 暫存夾為指向資料夾之目錄連結者, 結果與直接給該資料夾相同`, async function() {
            let fd = freshDir()
            let real = path.join(fd, 'real')
            let link = path.join(fd, 'link')
            put(path.join(real, 'ff66_0'), 1024)
            put(path.join(real, 'ff66_3'), 9)
            fs.symlinkSync(real, link, 'junction')
            try {
                let r1 = await fn(4000, 1024, 'ff66', real)
                let r2 = await fn(4000, 1024, 'ff66', link)
                assert.deepStrictEqual([...r1.slks].sort((a, b) => a - b), [0, 3])
                //path 為所給之夾加檔名, 兩者本就不同; 其餘欄位須逐一相同
                assert.deepStrictEqual([r1.path, r2.path], [path.join(real, 'ff66'), path.join(link, 'ff66')])
                assert.deepStrictEqual({ ...r2, path: '' }, { ...r1, path: '' })
            }
            finally {
                fs.rmdirSync(link) //只移除連結
            }
            assert.deepStrictEqual(fs.readdirSync(real).sort(), ['ff66_0', 'ff66_3'])
        })

    }

    it('src/checkTotalHash.mjs: 只查詢檔名屬本檔之切片者之狀態, 無關之檔不逐一查詢', async function() {
        let fd = freshDir()
        put(path.join(fd, 'dd44_0'), 1024)
        put(path.join(fd, 'dd44_1'), 77)
        for (let i = 0; i < 40; i++) {
            put(path.join(fd, `ee55_${i}`), 100 + i)
        }
        let names = []
        let wraps = ['statSync', 'lstatSync', 'readdirSync'].map((k) => [k, fs[k]])
        for (let [k, f] of wraps) {
            fs[k] = function(p, ...rest) {
                names.push([k, path.basename(String(p))])
                return f.call(this, p, ...rest)
            }
        }
        let r = null
        try {
            r = await checkTotalHashSrc(3000, 1024, 'dd44', fd)
        }
        finally {
            for (let [k, f] of wraps) {
                fs[k] = f
            }
        }
        assert.deepStrictEqual([...r.slks].sort((a, b) => a - b), [0, 1])
        assert.deepStrictEqual(names.some(([k, n]) => k !== 'readdirSync' && n === 'dd44_0'), true, '前提: 計數器須攔得到本檔切片之查詢')
        assert.deepStrictEqual(names.filter(([, n]) => n.startsWith('ee55_')), [])
    })

})
