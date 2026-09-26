"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var QueueService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.QueueService = void 0;
const common_1 = require("@nestjs/common");
const ioredis_1 = require("ioredis");
const PENDING_KEY = 'seogeo:q:ai:pending';
const LEASE_KEY = 'seogeo:q:ai:lease';
const processingKey = (workerId) => `seogeo:q:ai:processing:${workerId}`;
const stateKey = (taskId) => `seogeo:task:${taskId}`;
const channelKey = (taskId) => `seogeo:task:${taskId}:events`;
const workerKey = (workerId) => `seogeo:worker:${workerId}`;
const STATE_TTL_SECONDS = 24 * 60 * 60;
const WORKER_TTL_SECONDS = 45;
let QueueService = QueueService_1 = class QueueService {
    constructor() {
        this.logger = new common_1.Logger(QueueService_1.name);
        this.url = process.env.REDIS_URL || 'redis://localhost:6379';
        this.cmd = null;
        this.blocking = new Map();
        this.sub = null;
        this.listeners = new Map();
        this.subReady = null;
        this.loggedDown = false;
    }
    client(kind) {
        if (this.cmd && kind === 'cmd')
            return this.cmd;
        const conn = new ioredis_1.Redis(this.url, {
            maxRetriesPerRequest: 2,
            enableOfflineQueue: true,
            commandTimeout: 3000,
            lazyConnect: false,
            retryStrategy: (times) => Math.min(times * 200, 3000),
        });
        this.attach(conn);
        this.cmd = conn;
        return conn;
    }
    blockingClient(slot) {
        const existing = this.blocking.get(slot);
        if (existing)
            return existing;
        const conn = new ioredis_1.Redis(this.url, {
            maxRetriesPerRequest: null,
            enableOfflineQueue: true,
            lazyConnect: false,
            retryStrategy: (times) => Math.min(times * 200, 3000),
        });
        this.attach(conn);
        this.blocking.set(slot, conn);
        return conn;
    }
    attach(conn) {
        conn.on('error', (e) => {
            if (!this.loggedDown) {
                this.loggedDown = true;
                this.logger.warn(`Redis 连接异常(${this.url}): ${e.message}`);
            }
        });
        conn.on('ready', () => {
            this.loggedDown = false;
        });
    }
    async enqueue(taskId) {
        const conn = this.client('cmd');
        await conn.lpush(PENDING_KEY, String(taskId));
        const depth = await conn.llen(PENDING_KEY);
        return depth;
    }
    async claim(workerId, timeoutSeconds = 5) {
        const conn = this.blockingClient(workerId);
        const raw = await conn.brpoplpush(PENDING_KEY, processingKey(workerId), timeoutSeconds);
        if (!raw)
            return null;
        const taskId = Number(raw);
        if (!Number.isFinite(taskId)) {
            this.logger.error(`队列中出现非法 taskId: ${raw}`);
            await conn.lrem(processingKey(workerId), 1, raw);
            return null;
        }
        await conn.zadd(LEASE_KEY, Date.now(), String(taskId));
        return taskId;
    }
    async ack(workerId, taskId) {
        const conn = this.client('cmd');
        await conn
            .multi()
            .lrem(processingKey(workerId), 1, String(taskId))
            .zrem(LEASE_KEY, String(taskId))
            .exec();
    }
    async recoverOrphans(workerId) {
        const conn = this.client('cmd');
        const pattern = `seogeo:q:ai:processing:${workerId.replace(/[*?[\]]/g, '?')}*`;
        const keys = await conn.keys(pattern);
        const ids = [];
        for (const key of keys) {
            for (;;) {
                const raw = await conn.rpop(key);
                if (!raw)
                    break;
                const taskId = Number(raw);
                if (Number.isFinite(taskId))
                    ids.push(taskId);
                await conn.zrem(LEASE_KEY, raw);
            }
        }
        if (ids.length > 0) {
            this.logger.warn(`worker ${workerId} 启动发现自己的在途任务 ${ids.length} 个: ${ids.join(', ')}`);
        }
        return ids;
    }
    async reclaimStale(leaseMs, isStillQueued) {
        const conn = this.client('cmd');
        const cutoff = Date.now() - leaseMs;
        const stale = await conn.zrangebyscore(LEASE_KEY, '-inf', cutoff, 'LIMIT', 0, 50);
        const reclaimed = [];
        for (const raw of stale) {
            const taskId = Number(raw);
            if (!(await isStillQueued(taskId))) {
                await conn.zrem(LEASE_KEY, raw);
                continue;
            }
            const processingLists = await conn.keys('seogeo:q:ai:processing:*');
            await conn.multi()
                .lrem(PENDING_KEY, 1, raw)
                .zrem(LEASE_KEY, raw)
                .exec();
            for (const list of processingLists)
                await conn.lrem(list, 1, raw);
            await conn.lpush(PENDING_KEY, raw);
            reclaimed.push(taskId);
        }
        if (reclaimed.length)
            this.logger.warn(`回收僵尸任务: ${reclaimed.join(', ')}`);
        return reclaimed;
    }
    async heartbeat(workerId, note) {
        const conn = this.client('cmd');
        await conn.set(workerKey(workerId), note ?? new Date().toISOString(), 'EX', WORKER_TTL_SECONDS);
    }
    async publish(event) {
        const conn = this.client('cmd');
        const payload = JSON.stringify(event);
        await conn
            .pipeline()
            .hset(stateKey(event.taskId), 'status', event.status, 'stage', event.stage ?? '', 'progress', String(event.progress), 'message', event.message ?? '', 'at', event.at)
            .expire(stateKey(event.taskId), STATE_TTL_SECONDS)
            .publish(channelKey(event.taskId), payload)
            .exec();
    }
    async getState(taskId) {
        const conn = this.client('cmd');
        const h = await conn.hgetall(stateKey(taskId));
        if (!h || !h.status)
            return null;
        return {
            taskId,
            status: h.status,
            stage: h.stage || null,
            progress: Number(h.progress || 0),
            message: h.message || null,
            at: h.at || new Date().toISOString(),
        };
    }
    async subscribe(taskId, listener) {
        const set = this.listeners.get(taskId) ?? new Set();
        set.add(listener);
        this.listeners.set(taskId, set);
        await this.ensureSubscriber();
        return () => {
            const current = this.listeners.get(taskId);
            if (!current)
                return;
            current.delete(listener);
            if (current.size === 0) {
                this.listeners.delete(taskId);
                void this.sub?.unsubscribe(channelKey(taskId)).catch(() => undefined);
            }
        };
    }
    async ensureSubscriber() {
        if (!this.sub) {
            this.sub = new ioredis_1.Redis(this.url, { maxRetriesPerRequest: null });
            this.sub.on('error', (e) => this.logger.warn(`Redis 订阅连接异常: ${e.message}`));
            this.sub.on('message', (channel, message) => {
                const match = /^seogeo:task:(\d+):events$/.exec(channel);
                if (!match)
                    return;
                const taskId = Number(match[1]);
                const set = this.listeners.get(taskId);
                if (!set || set.size === 0)
                    return;
                let event;
                try {
                    event = JSON.parse(message);
                }
                catch {
                    return;
                }
                for (const fn of set) {
                    try {
                        fn(event);
                    }
                    catch (e) {
                        this.logger.warn(`进度事件回调异常: ${e}`);
                    }
                }
            });
        }
        if (!this.subReady) {
            this.subReady = new Promise((resolve) => {
                const conn = this.sub;
                if (conn.status === 'ready')
                    return resolve();
                conn.once('ready', () => resolve());
            });
        }
        await this.subReady;
        for (const taskId of this.listeners.keys()) {
            await this.sub.subscribe(channelKey(taskId));
        }
    }
    async stats() {
        const conn = this.client('cmd');
        const [pending, processingLists, workerKeys] = await Promise.all([
            conn.llen(PENDING_KEY),
            conn.keys('seogeo:q:ai:processing:*'),
            conn.keys('seogeo:worker:*'),
        ]);
        let processing = 0;
        const replicas = {};
        for (const list of processingLists) {
            const n = await conn.llen(list);
            processing += n;
            replicas[list.replace('seogeo:q:ai:processing:', '')] = n;
        }
        const workers = workerKeys.map((k) => k.replace('seogeo:worker:', '')).sort();
        return { pending, processing, workers, replicas };
    }
    async onModuleDestroy() {
        const conns = [this.cmd, ...this.blocking.values(), this.sub].filter(Boolean);
        await Promise.all(conns.map((c) => c.quit().catch(() => c.disconnect())));
        this.cmd = null;
        this.blocking.clear();
        this.sub = null;
        this.subReady = null;
    }
};
exports.QueueService = QueueService;
exports.QueueService = QueueService = QueueService_1 = __decorate([
    (0, common_1.Injectable)()
], QueueService);
//# sourceMappingURL=queue.service.js.map