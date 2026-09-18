import { SetMetadata } from '@nestjs/common'

export const SKIP_RESPONSE_WRAP = 'skipResponseWrap'

/**
 * 跳过全局 ResponseInterceptor 的 {status,trace_id,duration_ms,data,error} 包装。
 * 仅用于 @Sse() 长连接:包装会把每个事件包成一层信封,前端拿到的就不再是进度对象。
 */
export const SkipResponseWrap = () => SetMetadata(SKIP_RESPONSE_WRAP, true)
