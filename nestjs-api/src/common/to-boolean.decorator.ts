import { Transform } from 'class-transformer'

/**
 * 把请求里的布尔字段真正解析成布尔值。
 *
 * 为什么不能用 `@Type(() => Boolean)`:那个写法实际执行的是 `Boolean(value)`,
 * 而 `Boolean('false')`、`Boolean('0')` 都是 **true** —— 字符串/表单/查询串传来的
 * 假值会被静默翻转成真值。而 `@Type(() => Boolean)` 只对 JSON body 里真正的
 * `true/false`(已经是 boolean)才表现得像是"对的",所以在 curl 里试不出来,
 * 只在 query string 或 form-data 这类一切都变成字符串的入口上出现。
 *
 * 命中真/假字面量才转换;其余一律原样返回,交给后面的 `@IsBoolean()` 拒绝(400),
 * 而不是猜一个值 —— 与其把 `"maybe"` 当 true,不如直接告诉调用方参数非法。
 */
const TRUE_LITERALS = new Set(['true', '1'])
const FALSE_LITERALS = new Set(['false', '0'])

export function ToBoolean() {
  return Transform(({ value }) => {
    if (typeof value === 'boolean') return value
    if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : value
    if (typeof value === 'string') {
      const v = value.trim().toLowerCase()
      if (TRUE_LITERALS.has(v)) return true
      if (FALSE_LITERALS.has(v)) return false
    }
    return value
  })
}
