import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { Session, User } from '../../entities'

/** 请求上下文里的当前用户(guard 注入;开发期 bypass 的虚拟用户 devBypass=true) */
export interface AuthUser {
  id: number
  email: string
  role: string
  displayName: string | null
  devBypass?: boolean
}

export interface PublicUser {
  id: number
  email: string
  displayName: string | null
  role: string
  isActive: boolean
  lastLoginAt: Date | null
  createdAt: Date
}

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 64
const MIN_PASSWORD_LENGTH = 8

/**
 * 会话 Cookie 名。必须是函数而不是模块级常量:模块级常量在 import 期就求值,
 * 而 .env 要等 ConfigModule.forRoot() 执行时才载入 —— 常量会永远读不到 .env 里的覆盖值。
 */
export function sessionCookieName(): string {
  return process.env.SESSION_COOKIE_NAME || 'seogeo_session'
}

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name)

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
  ) {}

  private get sessionTtlMs(): number {
    const days = Number(process.env.SESSION_TTL_DAYS || 7)
    return (Number.isFinite(days) && days > 0 ? days : 7) * 24 * 60 * 60 * 1000
  }

  async onModuleInit(): Promise<void> {
    // 绕过开关是真实的后门口子:开着就必须在日志里显眼,不能悄悄留在生产环境
    if (process.env.AUTH_DEV_BYPASS === 'true') {
      this.logger.warn(
        'AUTH_DEV_BYPASS=true:X-Dev-Token 可绕过登录(仅限开发期)。生产环境务必设为 false。',
      )
    }
    // 会话 Cookie 会按 PUBLIC_BASE_URL 的协议决定是否带 Secure(见 auth.controller)。
    // 生产环境却在 http 上跑是个典型配置事故 —— 要么 TLS 没接上,要么地址填错了,
    // 启动时就说清楚,别让用户去猜"为什么登录成功又跳回登录页"。
    const base = (process.env.PUBLIC_BASE_URL || '').trim()
    if (process.env.NODE_ENV === 'production' && base.startsWith('http://')) {
      this.logger.warn(
        `PUBLIC_BASE_URL 是 http://(${base})且 NODE_ENV=production:会话 Cookie 不会带 Secure。` +
          '生产环境请接入 TLS 并把 PUBLIC_BASE_URL 改成 https://;' +
          '若 TLS 由外层代理终止,可显式设 COOKIE_SECURE=true。',
      )
    }
    // 首启引导:库里一个用户都没有时,用环境变量建管理员。没配就提示走 /auth/setup。
    const count = await this.users.count()
    if (count > 0) return
    const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim()
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || ''
    if (!email || !password) {
      this.logger.warn(
        '当前没有任何用户,且未配置 BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD。' +
          '请在登录页使用「首次初始化」创建管理员,或设置这两个环境变量后重启。',
      )
      return
    }
    try {
      await this.createUser({ email, password, role: 'admin', displayName: 'Administrator' })
      this.logger.log(`已创建初始管理员:${email}(来自 BOOTSTRAP_ADMIN_EMAIL)`)
    } catch (e) {
      this.logger.error(`初始管理员创建失败:${e instanceof Error ? e.message : e}`)
    }
  }

  // ---------- 口令 ----------

  /**
   * 登录失败限流(进程内)。单实例足够挡住在线爆破;多实例部署应换成 Redis 计数
   * ——PRD 5.1 把限流归给 Redis 层,这里先给单机版本,不引入额外依赖。
   */
  private readonly loginFailures = new Map<string, { count: number; firstAt: number }>()
  private static readonly FAIL_WINDOW_MS = 15 * 60 * 1000
  private static readonly FAIL_LIMIT = 10

  private assertNotThrottled(key: string): void {
    const rec = this.loginFailures.get(key)
    if (!rec) return
    if (Date.now() - rec.firstAt > AuthService.FAIL_WINDOW_MS) {
      this.loginFailures.delete(key)
      return
    }
    if (rec.count >= AuthService.FAIL_LIMIT) {
      const minutes = Math.max(1, Math.ceil((AuthService.FAIL_WINDOW_MS - (Date.now() - rec.firstAt)) / 60000))
      throw new HttpException(`登录失败次数过多,请 ${minutes} 分钟后再试`, 429)
    }
  }

  private recordLoginFailure(key: string): void {
    const rec = this.loginFailures.get(key)
    if (!rec || Date.now() - rec.firstAt > AuthService.FAIL_WINDOW_MS) {
      this.loginFailures.set(key, { count: 1, firstAt: Date.now() })
      return
    }
    rec.count += 1
  }

  /** scrypt 派生;格式 scrypt$N$r$p$salt$hash。参数写进串里,以后调参不会让旧口令失效。 */
  hashPassword(password: string): string {
    const salt = randomBytes(16)
    const key = scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
    return [
      'scrypt',
      SCRYPT_N,
      SCRYPT_R,
      SCRYPT_P,
      salt.toString('base64'),
      key.toString('base64'),
    ].join('$')
  }

  verifyPassword(password: string, stored: string): boolean {
    const parts = (stored || '').split('$')
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false
    const [, n, r, p, saltB64, hashB64] = parts
    try {
      const salt = Buffer.from(saltB64, 'base64')
      const expected = Buffer.from(hashB64, 'base64')
      const actual = scryptSync(password, salt, expected.length, {
        N: Number(n),
        r: Number(r),
        p: Number(p),
      })
      // 定长比较:避免按字节短路泄露信息
      return actual.length === expected.length && timingSafeEqual(actual, expected)
    } catch {
      return false
    }
  }

  // ---------- 会话 ----------

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
  }

  async login(input: {
    email: string
    password: string
    ip?: string | null
    userAgent?: string | null
  }): Promise<{ token: string; expiresAt: Date; user: PublicUser }> {
    const email = (input.email || '').trim().toLowerCase()
    if (!email || !input.password) throw new BadRequestException('请输入邮箱与密码')
    const throttleKey = `${email}|${input.ip ?? '-'}`
    this.assertNotThrottled(throttleKey)

    const user = await this.users.findOne({ where: { email } })
    // 用户不存在与口令错误返回同一句文案:不给账号枚举留口子
    const invalid = new UnauthorizedException('邮箱或密码不正确')
    if (!user) {
      // 仍然做一次派生,抹平"存在/不存在"的响应时间差
      this.verifyPassword(input.password, this.hashPassword('placeholder'))
      this.recordLoginFailure(throttleKey)
      throw invalid
    }
    if (!this.verifyPassword(input.password, user.passwordHash)) {
      this.recordLoginFailure(throttleKey)
      throw invalid
    }
    if (!user.isActive) throw new ForbiddenException('该账号已被停用,请联系管理员')
    this.loginFailures.delete(throttleKey)

    const token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + this.sessionTtlMs)
    await this.sessions.save(
      this.sessions.create({
        userId: user.id,
        tokenHash: this.hashToken(token),
        expiresAt,
        ip: input.ip?.slice(0, 64) ?? null,
        userAgent: input.userAgent?.slice(0, 255) ?? null,
        lastSeenAt: new Date(),
      }),
    )
    await this.users.update(user.id, { lastLoginAt: new Date() })
    // 顺手清掉该用户已过期很久的会话,避免表无限增长
    await this.sessions
      .createQueryBuilder()
      .delete()
      .where('user_id = :id', { id: user.id })
      .andWhere('expires_at < :cutoff', { cutoff: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) })
      .execute()

    this.logger.log(`用户登录成功:${email}(role=${user.role})`)
    return { token, expiresAt, user: this.toPublic(user) }
  }

  /**
   * 校验会话令牌并返回当前用户。令牌无效/已吊销/已过期/用户被停用都返回 null,
   * 由 guard 统一转 401 —— 调用方不需要区分失败原因。
   */
  async resolveSession(token: string): Promise<AuthUser | null> {
    if (!token) return null
    const session = await this.sessions.findOne({ where: { tokenHash: this.hashToken(token) } })
    if (!session || session.revokedAt) return null
    if (session.expiresAt.getTime() <= Date.now()) return null
    const user = await this.users.findOne({ where: { id: session.userId } })
    if (!user || !user.isActive) return null

    // 滑动续期:只在距上次活跃超过 1 分钟时写库,避免每个请求都写
    const lastSeen = session.lastSeenAt?.getTime() ?? 0
    if (Date.now() - lastSeen > 60_000) {
      await this.sessions.update(session.id, {
        lastSeenAt: new Date(),
        expiresAt: new Date(Date.now() + this.sessionTtlMs),
      })
    }
    return { id: user.id, email: user.email, role: user.role, displayName: user.displayName }
  }

  async logout(token: string | null): Promise<{ revoked: boolean }> {
    if (!token) return { revoked: false }
    // 必须用 query builder 显式写 SQL:走 update({ tokenHash, revokedAt: null }) 时
    // 那个 null 条件匹配不到行(affected=0),会话在库里其实没被吊销 —— 前端因为
    // Cookie 被清掉看起来"登出成功",但服务端旧令牌仍然可用,等于没有吊销。
    const res = await this.sessions
      .createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('token_hash = :hash', { hash: this.hashToken(token) })
      .andWhere('revoked_at IS NULL')
      .execute()
    return { revoked: (res.affected ?? 0) > 0 }
  }

  async logoutAll(userId: number): Promise<{ revoked: number }> {
    const res = await this.sessions
      .createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('user_id = :id', { id: userId })
      .andWhere('revoked_at IS NULL')
      .execute()
    return { revoked: res.affected ?? 0 }
  }

  async activeSessions(userId: number): Promise<Array<Pick<Session, 'id' | 'createdAt' | 'lastSeenAt' | 'expiresAt' | 'ip' | 'userAgent'>>> {
    return this.sessions.find({
      where: { userId },
      order: { id: 'DESC' },
      take: 20,
    })
  }

  // ---------- 用户管理 ----------

  async setupRequired(): Promise<boolean> {
    return (await this.users.count()) === 0
  }

  /** 首次初始化:只在还没有任何用户时可用,避免变成"匿名提权"接口 */
  async setup(input: { email: string; password: string; display_name?: string }): Promise<PublicUser> {
    if (!(await this.setupRequired())) {
      throw new ConflictException('系统已初始化,请直接登录')
    }
    const user = await this.createUser({
      email: input.email,
      password: input.password,
      role: 'admin',
      displayName: input.display_name || 'Administrator',
    })
    this.logger.log(`首次初始化完成,管理员:${user.email}`)
    return user
  }

  async createUser(input: {
    email: string
    password: string
    role?: string
    displayName?: string
  }): Promise<PublicUser> {
    const email = (input.email || '').trim().toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('邮箱格式不正确')
    }
    this.assertPasswordStrength(input.password)
    const role = input.role === 'admin' ? 'admin' : 'member'
    if (await this.users.findOne({ where: { email } })) {
      throw new ConflictException('该邮箱已存在')
    }
    const user = await this.users.save(
      this.users.create({
        email,
        passwordHash: this.hashPassword(input.password),
        displayName: input.displayName?.trim() || null,
        role,
        isActive: true,
      }),
    )
    return this.toPublic(user)
  }

  async listUsers(): Promise<PublicUser[]> {
    const rows = await this.users.find({ order: { id: 'ASC' } })
    return rows.map((u) => this.toPublic(u))
  }

  /**
   * 按账号(邮箱或用户名)精确查一个用户,供「把某人加进项目」这类操作使用。
   * 项目归属人不一定是全局管理员,不该为了加成员就拿到全站用户列表。
   */
  async findByAccount(account: string): Promise<PublicUser | null> {
    const key = (account || '').trim().toLowerCase()
    if (!key) return null
    const user = await this.users.findOne({ where: { email: key } })
    return user ? this.toPublic(user) : null
  }

  async updateUser(
    id: number,
    patch: { role?: string; isActive?: boolean; displayName?: string; password?: string },
    actor: AuthUser,
  ): Promise<PublicUser> {
    const user = await this.users.findOne({ where: { id } })
    if (!user) throw new NotFoundException('用户不存在')

    // 防呆:不允许把最后一个管理员降级/停用,否则系统会锁死没人能管理
    const losingAdmin =
      (patch.role !== undefined && patch.role !== 'admin' && user.role === 'admin') ||
      (patch.isActive === false && user.role === 'admin')
    if (losingAdmin) {
      const admins = await this.users.count({ where: { role: 'admin', isActive: true } })
      if (admins <= 1) throw new BadRequestException('系统必须保留至少一个启用状态的管理员')
    }
    if (actor.id === id && patch.isActive === false) {
      throw new BadRequestException('不能停用自己的账号')
    }
    if (patch.password !== undefined) this.assertPasswordStrength(patch.password)

    const update: Partial<User> = {}
    if (patch.role !== undefined) update.role = patch.role === 'admin' ? 'admin' : 'member'
    if (patch.isActive !== undefined) update.isActive = patch.isActive
    if (patch.displayName !== undefined) update.displayName = patch.displayName.trim() || null
    if (patch.password !== undefined) update.passwordHash = this.hashPassword(patch.password)
    if (Object.keys(update).length) await this.users.update(id, update)

    // 改密或停用后,把该用户已有会话全部吊销(否则旧登录态还能继续用)
    if (patch.password !== undefined || patch.isActive === false) {
      await this.logoutAll(id)
    }
    return this.toPublic((await this.users.findOne({ where: { id } })) as User)
  }

  private assertPasswordStrength(password: string): void {
    if (!password || password.length < MIN_PASSWORD_LENGTH) {
      throw new BadRequestException(`密码至少 ${MIN_PASSWORD_LENGTH} 位`)
    }
  }

  toPublic(user: User): PublicUser {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
    }
  }
}
