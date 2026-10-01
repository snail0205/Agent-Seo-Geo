import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common'
import { Type } from 'class-transformer'
import { IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString } from 'class-validator'
import { Roles } from '../../common/auth.decorators'
import { ToBoolean } from '../../common/to-boolean.decorator'
import { ModelConfigsService } from './model-configs.service'

  export class CreateModelConfigDto {
    @IsString()
    @IsNotEmpty()
    provider: string

    @IsString()
    @IsNotEmpty()
    model_name: string

    @IsOptional() @IsString() base_url?: string
    @IsOptional() @IsString() api_key?: string
    @IsOptional() @IsString() capability?: string
    @IsOptional() @Type(() => Number) @IsNumber() temperature?: number
    @IsOptional() @Type(() => Number) @IsInt() max_tokens?: number
    @IsOptional() @ToBoolean() @IsBoolean() is_default?: boolean
    @IsOptional() @ToBoolean() @IsBoolean() is_active?: boolean
  }

  export class UpdateModelConfigDto {
    @IsOptional() @IsString() provider?: string
    @IsOptional() @IsString() model_name?: string
    @IsOptional() @IsString() base_url?: string
    @IsOptional() @IsString() api_key?: string
    @IsOptional() @IsString() capability?: string
    @IsOptional() @Type(() => Number) @IsNumber() temperature?: number
    @IsOptional() @Type(() => Number) @IsInt() max_tokens?: number
    @IsOptional() @ToBoolean() @IsBoolean() is_default?: boolean
    @IsOptional() @ToBoolean() @IsBoolean() is_active?: boolean
  }

  // 模型配置里存着外部 Provider 的 api_key,普通成员不该看到,更不能改
  @Roles('admin')
  @Controller('model-configs')
  export class ModelConfigsController {
    constructor(private readonly configs: ModelConfigsService) {}

    @Get()
    list(@Query('capability') capability?: string) {
      return this.configs.list(capability)
    }

    @Post()
    create(@Body() dto: CreateModelConfigDto) {
      return this.configs.create(dto)
    }

    @Patch(':id')
    update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateModelConfigDto) {
      return this.configs.update(id, dto)
    }

    @Delete(':id')
    remove(@Param('id', ParseIntPipe) id: number) {
      return this.configs.remove(id)
    }
}