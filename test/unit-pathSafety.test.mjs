import assert from 'assert'
import path from 'path'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import sanitizeFileName from 'wsemi/src/sanitizeFileName.mjs'


/**
 * 純函式層: 不可信檔名之淨化所依賴之 wsemi sanitizeFileName 語意(帳本 R19), 與落點判定所依賴之 wsemi isPathInside 語意(帳本 R35)
 *
 * sanitizeFileName 之接線: client 由 api-pathTraversal 驗, server 之 filenameSafe 由 api-uploadFilenameSanitize 驗
 * isPathInside 之各案以 path.win32 / path.posix 注入各驗一次, 不依賴執行平台; 本套件之接線(於下載落檔站點呼叫)由 api-pathTraversal 驗
 */
describe('unit-pathSafety', function() {

    describe('sanitizeFileName', function() {

        let cases = [
            //[輸入, 期望, 說明]
            ['a.bin', 'a.bin', '一般檔名原樣'],
            ['中文檔名 測試.7z', '中文檔名 測試.7z', '中文與空白保留'],
            ['../escaped.bin', 'escaped.bin', '去除 ../'],
            ['../../x/y/z.bin', 'z.bin', '多層路徑只取最末段'],
            ['..\\..\\y.bin', 'y.bin', '反斜線亦視為分隔符'],
            ['/etc/passwd', 'passwd', '絕對路徑只取最末段'],
            ['C:\\Windows\\evil.bin', 'evil.bin', 'Windows 絕對路徑只取最末段'],
            ['C:evil.bin', 'C_evil.bin', 'Windows 磁碟機相對路徑: 冒號替換, 不再能逸出'],
            ['..', 'unknown', '純 .. 落回預設'],
            ['.', 'unknown', '純 . 落回預設'],
            ['', 'unknown', '空字串落回預設'],
            ['   ', 'unknown', '純空白落回預設(結尾空白去除後為空)'],
            ['a<b>c:d"e|f?g*h.txt', 'a_b_c_d_e_f_g_h.txt', '非法字元替換為底線'],
            ['bad\x00name.bin', 'bad_name.bin', 'NUL 替換'],
            ['name.txt. . .', 'name.txt', '結尾點與空白去除'],
            ['..foo', '..foo', '前導點保留(非路徑段)'],
            ['CON', '_CON', '保留裝置名前置底線'],
            ['nul.txt', '_nul.txt', '保留裝置名不論副檔名與大小寫'],
            ['COM1.log', '_COM1.log', 'COM1'],
            ['console.txt', 'console.txt', '非保留名不動'],

            //2026-12-22 起替換與裝置名判定取自 wsemi, 下列為因而更嚴者(早前之自寫版原樣放行)
            ['NUL .txt', '_NUL .txt', '保留裝置名後接空白再接副檔名(Windows 去除空白後仍為裝置)'],
            ['COM0', '_COM0', 'COM0'],
            ['LPT0.txt', '_LPT0.txt', 'LPT0'],
            ['CONIN$', '_CONIN$', '主控台輸入'],
            ['conout$.txt', '_conout$.txt', '主控台輸出不論副檔名與大小寫'],
            ['COM\u00b9', '_COM\u00b9', '上標數字之裝置名'],
            ['a\ud83d.bin', 'a_.bin', '孤立代理碼元(無法編為 UTF-8)替換'],
            ['\u{1f600}.bin', '\u{1f600}.bin', '合法代理對保留'],

            //2026-12-22 之 wsemi 較寬、其後由其收緊者(不得比早前之自寫版放行更多, 亦不得使既有檔名改為預設名)
            ['a\u007fb.txt', 'a_b.txt', 'DEL 替換'],
            ['a/', 'a', '結尾分隔符: 取最末之有效路徑段'],
            ['a/b\\', 'b', '結尾反斜線亦同'],
            ['a/..', 'a', '最末段為 .. 者取其前之有效段'],
            ['a/. .', 'unknown', '最末有效段只由點與空白組成: 落回預設, 不取其前之段'],
        ]

        for (let [inp, exp, note] of cases) {
            it(`${note}: ${JSON.stringify(inp)} -> ${JSON.stringify(exp)}`, function() {
                assert.strict.deepEqual(sanitizeFileName(inp), exp)
            })
        }

        it('非字串輸入落回預設', function() {
            assert.strict.deepEqual(sanitizeFileName(null), 'unknown')
            assert.strict.deepEqual(sanitizeFileName(123), 'unknown')
            assert.strict.deepEqual(sanitizeFileName(undefined, { def: 'x' }), 'x')
        })

        it('無可用檔名時須恰回所給之預設(含空字串: upload 事件之 filenameSafe 以空字串表示無可用檔名)', function() {
            for (let inp of ['', '..', '/', '   ', '. .', null, 123, 'a/ ']) {
                assert.strict.deepEqual(sanitizeFileName(inp, { def: '' }), '', JSON.stringify(inp))
                assert.strict.deepEqual(sanitizeFileName(inp, { def: 'def' }), 'def', JSON.stringify(inp))
            }
            assert.strict.deepEqual(sanitizeFileName('CON', { def: '' }), '_CON')
        })

    })

    describe('wsemi isPathInside (win32)', function() {
        let p = { path: path.win32 }

        it('一般子項目為內', function() {
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl\\a.bin', p), true)
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl\\sub\\a.bin', p), true)
        })

        it('base 為磁碟根目錄時, 其下檔案須為內(startsWith(base+sep) 會在此誤判)', function() {
            assert.strict.deepEqual(isPathInside('C:\\', 'C:\\a.bin', p), true)
        })

        it('base 本身不算內', function() {
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl', p), false)
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl\\', p), false)
        })

        it('.. 與 ../ 逸出為外', function() {
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl\\..', p), false)
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl\\..\\x.bin', p), false)
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\x.bin', p), false)
        })

        it('同前綴之兄弟資料夾為外', function() {
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl-other\\a.bin', p), false)
        })

        it('不同磁碟機為外', function() {
            assert.strict.deepEqual(isPathInside('C:\\dl', 'D:\\dl\\a.bin', p), false)
        })

        it('大小寫不同之同一資料夾: 其子項仍為內(win32 不分大小寫), 其本身仍為外', function() {
            assert.strict.deepEqual(isPathInside('C:\\dl', 'c:\\DL\\a.bin', p), true)
            assert.strict.deepEqual(isPathInside('C:\\dl', 'c:\\DL', p), false)
        })

        it('以 .. 開頭之檔名(非路徑段)為內', function() {
            assert.strict.deepEqual(isPathInside('C:\\dl', 'C:\\dl\\..foo', p), true)
        })

    })

    describe('wsemi isPathInside (posix)', function() {
        let p = { path: path.posix }

        it('一般子項目為內', function() {
            assert.strict.deepEqual(isPathInside('/dl', '/dl/a.bin', p), true)
        })

        it('base 為根目錄時, 其下檔案須為內', function() {
            assert.strict.deepEqual(isPathInside('/', '/a.bin', p), true)
        })

        it('base 本身不算內', function() {
            assert.strict.deepEqual(isPathInside('/dl', '/dl', p), false)
        })

        it('.. 與 ../ 逸出及兄弟資料夾為外', function() {
            assert.strict.deepEqual(isPathInside('/dl', '/dl/..', p), false)
            assert.strict.deepEqual(isPathInside('/dl', '/dl/../x.bin', p), false)
            assert.strict.deepEqual(isPathInside('/dl', '/dl-other/a.bin', p), false)
        })

        it('大小寫不同者為外(posix 分大小寫)', function() {
            assert.strict.deepEqual(isPathInside('/dl', '/DL/a.bin', p), false)
        })

        it('以 .. 開頭之檔名為內', function() {
            assert.strict.deepEqual(isPathInside('/dl', '/dl/..foo', p), true)
        })

    })

})
