import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Session, User } from '../../entities'
import { AuthController } from './auth.controller'
import { AuthGuard } from './auth.guard'
import { AuthService } from './auth.service'

/**
 * 用户与权限(PRD 5.1:NestJS 承担用户/权限与统一 API 出口)。
 * AuthGuard 在 AppModule 里注册为 APP_GUARD,因此这里导出 AuthService 供其它模块
 * 需要时读取当前用户上下文(如审计“谁改的”)。
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([User, Session])],
  controllers: [AuthController],
  providers: [AuthService, AuthGuard],
  exports: [AuthService],
})
export class AuthModule {}
