import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ModelConfig } from '../../entities'
import { ModelConfigsController } from './model-configs.controller'
import { ModelConfigsService } from './model-configs.service'

@Module({
    imports: [TypeOrmModule.forFeature([ModelConfig])],
    controllers: [ModelConfigsController],
    providers: [ModelConfigsService],
})

export class ModelConfigsModule{}