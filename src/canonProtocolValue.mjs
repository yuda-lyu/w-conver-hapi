import chkReadable from 'wsemi/src/chkReadable.mjs'


//isVanish, 作為物件之鍵值時會被 JSON 靜默丟棄整個鍵者; 以 typeof 判定, 不讀值之標籤、不觸發 Proxy 之陷阱(帳本 R6、R29)
let isVanish = (v) => {
    let tp = typeof v
    return v === undefined || tp === 'function' || tp === 'symbol'
}


/**
 * 正規化協定鍵之值, 使該鍵不可能於序列化時消失(帳本 R6)
 *
 * why: JSON對值為undefined、function、symbol之鍵是「靜默丟棄整個鍵」而非拋錯(見wsemi之obj2stru8arr檔頭所列失真集合),
 * 編碼器仍回報成功, 解回後卻連該鍵都不存在: 前端只能以無意義之原因拒絕, 而伺服器亦不發任何error事件, 應用端無從得知.
 * 帶toJSON之值由序列化器改取其回傳值, 該回傳值為上列三種者同樣使整個鍵消失
 *
 * 於包入協定外殼前先處置, 協定鍵遂於結構上不可能消失, 不需encode後再decode回來檢查(大輸出之代價加倍):
 *   - 值本身為上列三種者轉為null
 *   - 值帶可呼叫之toJSON者, 改交出一個只帶toJSON之物件: 序列化器取值時才呼叫原toJSON(接收者為原值, 參數為鍵名, 次數不變), 其回傳值為上列三種者轉為null, 拋錯者照拋
 *   - 其他值原樣交出
 *
 * 值可為任意值(含應用端之拒絕值), 本函數不拋錯: 讀取toJSON拋錯者, 以及帶toJSON而型別標籤不可讀者, 皆原樣交出, 由其後之encodeStrict收斂為[不能序列化](後者不可包裝, 否則探針看不到原值)
 *
 * @param {*} v 輸入協定鍵之值
 * @returns {*} 回傳可安全作為協定鍵之值
 */
function canonProtocolValue(v) {

    //check
    if (isVanish(v)) {
        return null
    }

    //check, 只有物件與BigInt會被序列化器取toJSON
    if (v === null || (typeof v !== 'object' && typeof v !== 'bigint')) {
        return v
    }

    //f
    let f = null
    try {
        f = v.toJSON
    }
    catch (err) {
        return v
    }
    if (typeof f !== 'function' || chkReadable(v) !== '') {
        return v
    }

    return {
        toJSON(key) {
            let r = Reflect.apply(f, v, [key])
            return isVanish(r) ? null : r
        },
    }
}


export default canonProtocolValue
