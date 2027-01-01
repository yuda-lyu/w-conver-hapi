import assert from 'assert'
import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'
import funShapes from './tools/funShapes.mjs'

let { usable, unusable } = funShapes


/**
 * unit: 回呼型選項是否可用之判定(帳本 R36)
 *
 * 判定函數為 wsemi 之 isCallbackFun; 本檔鎖住本套件所依賴之契約(wsemi 曾改變函數判定之口徑, 見 test/tools/funShapes.mjs), 各站點之接線由 test/api-callbackOptions.test.mjs 鎖
 *
 * 契約: 可用 = 可讀(wsemi chkReadable)之函數(typeof)且非 async generator 函數。
 * async generator 之呼叫只回傳 AsyncGenerator 物件、函式本體不執行, 取不到任何結果, 故不能作為回呼。
 * 不可讀之值(已撤銷之 Proxy、讀 Symbol.toStringTag 即拋者)依本套件既有口徑視為非函數(帳本 R32、dspec〈輸入參數之檢測機制〉V11)。
 * 判定不呼叫受檢之值、永不拋錯。
 */
describe('unit-isCallbackFun', function() {

    for (let [name, make] of Object.entries(usable)) {
        it(`可用: ${name}`, function() {
            let s = make('x')
            assert.ok(isCallbackFun(s.v) === true, name) //契約: 可讀且非 async generator 之函數
            assert.strict.deepEqual(s.n(), 0, '判定不得呼叫受檢之值')
        })
    }

    for (let [name, make] of Object.entries(unusable)) {
        it(`不可用: ${name}`, function() {
            let s = make('x')
            assert.ok(isCallbackFun(s.v) === false, name) //契約: async generator 或不可讀者
            assert.strict.deepEqual(s.n(), 0, '判定不得呼叫受檢之值')
        })
    }

    it('非函數一律不可用, 且判定不拋錯(含已撤銷之物件 Proxy、偽標籤 [object Function] 之物件)', function() {
        let revObj = (() => {
            let r = Proxy.revocable({}, {})
            r.revoke()
            return r.proxy
        })()
        let fakeFun = { [Symbol.toStringTag]: 'Function' }
        for (let [name, v] of [['undefined', undefined], ['null', null], ['0', 0], ['字串', 'x'], ['物件', {}], ['陣列', []], ['Promise', Promise.resolve(1)], ['已撤銷之物件 Proxy', revObj], ['偽標籤 Function 之物件', fakeFun]]) {
            assert.ok(isCallbackFun(v) === false, name) //契約: typeof 非 function 者不是函數
        }
    })

    it('標籤第二次讀取才拋錯之函數: 依第一次讀得者判定為可用, 且不拋錯(讀取行為每次可不同)', function() {
        let nRead = 0
        let f = function() {}
        Object.defineProperty(f, Symbol.toStringTag, {
            get() {
                nRead += 1
                if (nRead > 1) {
                    throw new Error('second read boom')
                }
                return 'Function'
            },
        })
        assert.ok(isCallbackFun(f) === true) //契約: 型別標籤只讀一次, 判定與其後之讀取無關
        assert.strict.deepEqual(nRead, 1)
        assert.throws(() => Object.prototype.toString.call(f), { message: 'second read boom' }) //前提: 再讀即拋錯
    })

    it('class 與 sync generator 函數: 本輪不改其處置(改版前後皆為函數, 帳本 R36)', function() {
        assert.ok(isCallbackFun(class A {}) === true)
        assert.ok(isCallbackFun(function * () {}) === true)
    })

})
