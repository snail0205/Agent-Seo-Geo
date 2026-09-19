import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Param,
  ParseIntPipe,
  Req,
  Res,
} from '@nestjs/common'
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'
import type { Request, Response } from 'express'
import { Public, Roles } from '../../common/auth.decorators'
import { AuthService, AuthUser, sessionCookieName } from './auth.service'

class LoginDto {
  @IsEmail({}, { message: '邮箱格式不正确' })
  email: string

  @IsString()
  @MinLength(1, { message: '请输入密码' })
  password: string
}

class SetupDto {
  @IsEmail({}, { message: '邮箱格式不正确' })
  email: string

  @IsString()
  @MinLength(8, { message: '密码至少 8 位' })
  @MaxLength(128)
  password: string

  @IsOptional()
  @IsString()
  @MaxLength(128)
  display_name?: string
}

class CreateUserDto extends SetupDto {
  @IsOptional()
  @IsString()
  role?: string
}

class UpdateUserDto {
  @IsOptional()
  @IsString()
  role?: string

  @IsOptional()
  @IsBoolean()
  isActive?: boolean

  @IsOptional()
  @IsString()
  @MaxLength(128)
  displayName?: string

  @IsOptional()
  @IsString()
  @MinLength(8, { message: '密码至少 8 位' })
  @MaxLength(128)
  password?: string
}

type AuthedRequest = Request & { user?: AuthUser; sessionToken?: string | null }

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** 未登录也能调:前端据此决定显示「登录」还是「首次初始化」 */
  @Public()
  @Get('status')
  async status() {
    return {
      setupRequired: await this.auth.setupRequired(),
      devBypass: process.env.AUTH_DEV_BYPASS === 'true',
    }
  }

  @Public()
  @Post('setup')
  async setup(@Body() dto: SetupDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.setup(dto)
    // 初始化完直接给登录态,省一次往返
    const session = await this.auth.login({
      email: dto.email,
      password: dto.password,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    this.setCookie(res, session.token, session.expiresAt)
    return { user, expiresAt: session.expiresAt }
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const session = await this.auth.login({
      email: dto.email,
      password: dto.password,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    this.setCookie(res, session.token, session.expiresAt)
    return { user: session.user, expiresAt: session.expiresAt }
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logout(req.sessionToken ?? null)
    res.clearCookie(sessionCookieName(), { path: '/' })
    return { ...result, devBypass: !!req.user?.devBypass }
  }

  @Post('logout-all')
  @HttpCode(200)
  async logoutAll(@Req() req: AuthedRequest) {
    if (req.user?.devBypass || !req.user) return { revoked: 0, devBypass: true }
    return this.auth.logoutAll(req.user.id)
  }

  @Get('me')
  me(@Req() req: AuthedRequest) {
    return {
      user: req.user ?? null,
      // 让前端能明确区分「真会话」与「开发期绕过」,避免误以为已经登录
      authenticated: !!req.user && !req.user.devBypass,
      devBypass: !!req.user?.devBypass,
    }
  }

  @Get('sessions')
  sessions(@Req() req: AuthedRequest) {
    if (req.user?.devBypass || !req.user) return []
    return this.auth.activeSessions(req.user.id)
  }

  // ---------- 用户管理(仅管理员) ----------

  @Roles('admin')
  @Get('users')
  listUsers() {
    return this.auth.listUsers()
  }

  @Roles('admin')
  @Post('users')
  createUser(@Body() dto: CreateUserDto) {
    return this.auth.createUser({
      email: dto.email,
      password: dto.password,
      role: dto.role,
      displayName: dto.display_name,
    })
  }

  @Roles('admin')
  @Patch('users/:id')
  updateUser(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserDto,
    @Req() req: AuthedRequest,
  ) {
    return this.auth.updateUser(id, dto, req.user as AuthUser)
  }

  private setCookie(res: Response, token: string, expires: Date): void {
    res.cookie(sessionCookieName(), token, {
      httpOnly: true, // JS 读不到:降低 XSS 直接偷登录态的风险
      sameSite: 'lax', // 阻断跨站 POST 携带,又保留顶层导航
      secure: process.env.NODE_ENV === 'production', // 生产(HTTPS)必须为 true
      path: '/',
      expires,
    })
  }
}
