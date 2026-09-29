"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CrawlDeniedError = void 0;
exports.crawlUserAgent = crawlUserAgent;
exports.parseRobots = parseRobots;
exports.robotsAllowsPath = robotsAllowsPath;
exports.clearCrawlCache = clearCrawlCache;
exports.checkCrawlAllowed = checkCrawlAllowed;
exports.crawlFetch = crawlFetch;
const common_1 = require("@nestjs/common");
const logger = new common_1.Logger('CrawlPolicy');
class CrawlDeniedError extends Error {
    constructor(message) {
        super(message);
        this.code = 'crawl_denied';
        this.name = 'CrawlDeniedError';
    }
}
exports.CrawlDeniedError = CrawlDeniedError;
const robotsCache = new Map();
const hostState = new Map();
function envInt(name, fallback) {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}
const DEFAULT_CRAWL_UA = 'SeoGeo-Agent/1.0 (+https://github.com/snail0205/Agent-Seo-Geo; content research and site audit)';
let uaWarned = false;
function crawlUserAgent() {
    const raw = (process.env.CRAWL_USER_AGENT || DEFAULT_CRAWL_UA).trim();
    const ascii = raw.replace(/[^\x20-\x7e]/g, '').trim();
    if (ascii !== raw && !uaWarned) {
        uaWarned = true;
        logger.warn(`CRAWL_USER_AGENT 含非 ASCII 字符,已过滤为 "${ascii}"(HTTP 头只能是 ASCII)`);
    }
    return ascii || DEFAULT_CRAWL_UA;
}
function robotsEnabled() {
    return process.env.CRAWL_ROBOTS_ENABLED !== 'false';
}
function minIntervalMs() {
    return envInt('CRAWL_MIN_INTERVAL_MS', 1000);
}
function robotsTtlMs() {
    return envInt('CRAWL_ROBOTS_TTL_MS', 60 * 60 * 1000);
}
function robotsOnError() {
    return process.env.CRAWL_ROBOTS_ON_ERROR === 'deny' ? 'deny' : 'allow';
}
function originOf(url) {
    try {
        const u = new URL(url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:')
            return null;
        return `${u.protocol}//${u.host}`;
    }
    catch {
        return null;
    }
}
function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
function parseRobots(text, userAgent) {
    const ua = userAgent.toLowerCase();
    const groups = [];
    let current = null;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.split('#')[0].trim();
        if (!line)
            continue;
        const idx = line.indexOf(':');
        if (idx < 0)
            continue;
        const field = line.slice(0, idx).trim().toLowerCase();
        const value = line.slice(idx + 1).trim();
        if (field === 'user-agent') {
            if (current && (current.allow.length > 0 || current.disallow.length > 0 || current.crawlDelayMs !== null)) {
                current = null;
            }
            if (!current) {
                current = { agents: [], allow: [], disallow: [], crawlDelayMs: null };
                groups.push(current);
            }
            current.agents.push(value.toLowerCase());
            continue;
        }
        if (!current)
            continue;
        if (field === 'allow')
            current.allow.push(value);
        else if (field === 'disallow')
            current.disallow.push(value);
        else if (field === 'crawl-delay') {
            const secs = Number(value);
            if (Number.isFinite(secs) && secs >= 0)
                current.crawlDelayMs = Math.round(secs * 1000);
        }
    }
    const matches = (agents) => agents.some((a) => a === '*' || (a.length > 0 && ua.includes(a)));
    const specific = groups.filter((g) => matches(g.agents) && g.agents.every((a) => a !== '*'));
    const wildcard = groups.filter((g) => matches(g.agents) && g.agents.some((a) => a === '*'));
    const chosen = specific.length > 0 ? specific : wildcard;
    const allow = [];
    const disallow = [];
    let crawlDelayMs = null;
    for (const g of chosen) {
        allow.push(...g.allow);
        disallow.push(...g.disallow);
        if (g.crawlDelayMs != null)
            crawlDelayMs = Math.max(crawlDelayMs ?? 0, g.crawlDelayMs);
    }
    return { allow, disallow, crawlDelayMs };
}
function robotsAllowsPath(pathWithQuery, rules) {
    const path = pathWithQuery || '/';
    const len = (rule) => (rule === '' ? 0 : rule.length);
    let bestDisallow = -1;
    let bestAllow = -1;
    for (const rule of rules.disallow) {
        if (rule === '')
            continue;
        if (path.startsWith(rule))
            bestDisallow = Math.max(bestDisallow, len(rule));
    }
    for (const rule of rules.allow) {
        if (rule === '')
            continue;
        if (path.startsWith(rule))
            bestAllow = Math.max(bestAllow, len(rule));
    }
    if (bestDisallow < 0)
        return true;
    return bestAllow >= bestDisallow;
}
async function loadRobots(origin) {
    const cached = robotsCache.get(origin);
    if (cached && cached.expiresAt > Date.now())
        return cached.rules;
    const url = `${origin}/robots.txt`;
    let rules = null;
    try {
        const res = await fetch(url, {
            headers: { 'User-Agent': crawlUserAgent(), Accept: 'text/plain,*/*' },
            redirect: 'follow',
            signal: AbortSignal.timeout(10000),
        });
        if (res.status >= 200 && res.status < 300) {
            const parsed = parseRobots(await res.text(), crawlUserAgent());
            rules = { ...parsed, fetchedAt: Date.now() };
        }
        else if (res.status >= 500) {
            logger.warn(`robots.txt 返回 ${res.status}(${origin}):按 CRAWL_ROBOTS_ON_ERROR=${robotsOnError()} 处理`);
            rules = robotsOnError() === 'deny' ? { allow: [], disallow: ['/'], crawlDelayMs: null, fetchedAt: Date.now() } : null;
        }
    }
    catch (e) {
        logger.warn(`robots.txt 取不到(${origin}):${e instanceof Error ? e.message : String(e)}:按 CRAWL_ROBOTS_ON_ERROR=${robotsOnError()} 处理`);
        rules = robotsOnError() === 'deny' ? { allow: [], disallow: ['/'], crawlDelayMs: null, fetchedAt: Date.now() } : null;
    }
    robotsCache.set(origin, {
        rules,
        expiresAt: Date.now() + (rules ? robotsTtlMs() : Math.min(robotsTtlMs(), 60_000)),
    });
    return rules;
}
function clearCrawlCache() {
    robotsCache.clear();
    hostState.clear();
}
async function checkCrawlAllowed(url) {
    if (!robotsEnabled())
        return { allowed: true, reason: 'robots 校验已关闭(CRAWL_ROBOTS_ENABLED=false)', source: 'disabled', crawlDelayMs: null };
    const origin = originOf(url);
    if (!origin)
        return { allowed: true, reason: '非 http(s) 地址,跳过 robots 校验', source: 'disabled', crawlDelayMs: null };
    const rules = await loadRobots(origin);
    if (!rules) {
        return { allowed: true, reason: `未取到 ${origin}/robots.txt(视作无规则)`, source: 'unavailable', crawlDelayMs: null };
    }
    const u = new URL(url);
    const allowed = robotsAllowsPath(`${u.pathname}${u.search}`, rules);
    return {
        allowed,
        reason: allowed
            ? `robots.txt 允许(${origin})`
            : `robots.txt 不允许抓取该路径(${origin}${u.pathname});如有需要请先用其它方式获取内容,或改用明确授权的接口`,
        source: 'robots',
        crawlDelayMs: rules.crawlDelayMs,
    };
}
async function awaitCrawlSlot(origin, crawlDelayMs) {
    const interval = Math.max(minIntervalMs(), crawlDelayMs ?? 0);
    const state = hostState.get(origin) ?? { lastAt: 0, chain: Promise.resolve() };
    const previous = state.chain;
    let release = () => { };
    state.chain = new Promise((resolve) => {
        release = resolve;
    });
    hostState.set(origin, state);
    await previous;
    const wait = state.lastAt === 0 ? 0 : Math.max(0, interval - (Date.now() - state.lastAt));
    if (wait > 0)
        await sleep(wait);
    state.lastAt = Date.now();
    release();
}
async function crawlFetch(url, init = {}, timeoutMs = 15000) {
    const decision = await checkCrawlAllowed(url);
    if (!decision.allowed)
        throw new CrawlDeniedError(`抓取被站点规则拒绝:${decision.reason}`);
    const origin = originOf(url);
    if (origin)
        await awaitCrawlSlot(origin, decision.crawlDelayMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            redirect: 'follow',
            ...init,
            headers: { 'User-Agent': crawlUserAgent(), Accept: 'text/html,*/*', ...(init.headers ?? {}) },
            signal: controller.signal,
        });
    }
    finally {
        clearTimeout(timer);
    }
}
//# sourceMappingURL=crawl-policy.js.map