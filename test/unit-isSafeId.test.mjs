import assert from 'assert/strict'
import isSafeId from '../src/isSafeId.mjs'


/**
 * unit: isSafeId, 前端可控之識別字(fileHash、packageId)是否可作為上傳暫存夾內之檔名
 *
 * 規格對應:
 *   S1. 僅允許英數字, 長度 1 至 128
 *   S2. Windows 之裝置名(不分大小寫)不得為識別字, 各平台一致(不依伺服器所在平台而異)
 *   S3. 非字串一律為否, 不拋錯
 * 只判定字串, 不以裝置名建立檔案
 */
describe('unit-isSafeId', function() {

    it('英數字且長度 1 至 128 者為是(雜湊值、一般識別字; 名稱僅與裝置名相近者不受影響)', function() {
        for (let s of ['a1b2c3d4e5f60718', '0123456789abcdef', 'a', 'Z9', 'abcd1234', '0', 'x'.repeat(128), 'CON1', 'CONSOLE', 'xcon', 'COM', 'COM10', 'LPT', 'LPT10', 'NUL0', 'AUX1', 'PRN9']) {
            assert.deepEqual(isSafeId(s), true, s)
        }
    })

    it('含英數字以外之字元、空字串、逾長者為否', function() {
        for (let s of ['', ' ', 'a b', 'a.b', '..', '../x', 'a/b', 'a\\b', 'a:b', 'a-b', 'a_b', 'a\n', 'a\0', '中文', 'ａ', 'x'.repeat(129)]) {
            assert.deepEqual(isSafeId(s), false, JSON.stringify(s))
        }
    })

    it('Windows 之裝置名為否, 不分大小寫, 各平台一致', function() {
        let names = ['CON', 'PRN', 'AUX', 'NUL']
        for (let i = 1; i <= 9; i++) {
            names.push(`COM${i}`, `LPT${i}`)
        }
        for (let s of names) {
            for (let v of [s, s.toLowerCase(), s[0] + s.slice(1).toLowerCase()]) {
                assert.deepEqual(isSafeId(v), false, v)
            }
        }
    })

    it('判定不依執行平台而異: 換成其他平台之 process.platform 結果相同', function() {
        let d = Object.getOwnPropertyDescriptor(process, 'platform')
        for (let platform of ['linux', 'darwin', 'win32']) {
            Object.defineProperty(process, 'platform', { ...d, value: platform })
            try {
                assert.deepEqual([isSafeId('nul'), isSafeId('COM1'), isSafeId('a1b2c3d4e5f60718')], [false, false, true], platform)
            }
            finally {
                Object.defineProperty(process, 'platform', d)
            }
        }
    })

    it('非字串一律為否, 不拋錯', function() {
        let { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        for (let v of [undefined, null, 0, 1, true, [], ['a'], {}, () => {}, Symbol('a'), proxy, { toString: () => 'abc' }]) {
            assert.deepEqual(isSafeId(v), false)
        }
    })

})
