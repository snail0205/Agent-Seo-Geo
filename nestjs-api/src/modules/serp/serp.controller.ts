import { Body, Controller, Post } from '@nestjs/common'
import { Transform, Type } from 'class-transformer'
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator'
import { SerpService } from './serp.service'

export class SerpSearchDto {
  // 先 trim 再校验:`@IsNotEmpty()` 认 "   " 为通过,脏值会一路送到 ai-service 才报
  // bad_query,再被 AiClientService 统一映射成 502「AI 服务错误」——把调用方参数
  // 错误伪装成基础设施故障。在网关侧就 trim 掉,让它老实返回 400。
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  query: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  // 上限 10 是数据源的真实能力,不是随手取的:bing 引擎单页固定 10 条,SearXNG
  // 的 pageno 分页在本机 bing 配置下返回空、也没有 count 参数(见 serp_service)。
  // 放宽这里只会让调用方误以为能拿到 30 条。
  @Max(10)
  limit?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  project_id?: number
}

@Controller('serp')
export class SerpController {
  constructor(private readonly serp: SerpService) {}

  @Post('search')
  search(@Body() dto: SerpSearchDto) {
    return this.serp.search(dto.query, dto.limit ?? 10, dto.project_id)
  }
}
