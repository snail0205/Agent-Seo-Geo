"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PUBLISHER_KINDS = exports.internalPublisher = exports.webhookPublisher = exports.wordpressPublisher = void 0;
exports.publisherFor = publisherFor;
const TIMEOUT_MS = 15000;
function trimBase(url) {
    return (url || '').trim().replace(/\/+$/, '');
}
function basicAuth(user, pass) {
    return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}
function errText(e) {
    if (e instanceof Error) {
        if (e.name === 'TimeoutError')
            return `请求超时(>${TIMEOUT_MS}ms)`;
        return e.message;
    }
    return String(e);
}
async function wordpressRestBase(base) {
    const build = (pretty) => (route, params) => {
        const query = params ? Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&') : '';
        return pretty
            ? `${base}/wp-json${route}${query ? `?${query}` : ''}`
            : `${base}/?rest_route=${route}${query ? `&${query}` : ''}`;
    };
    try {
        const res = await fetch(`${base}/wp-json/`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        const contentType = res.headers.get('content-type') ?? '';
        if (res.status >= 200 && res.status < 300 && contentType.includes('application/json')) {
            const body = await res.text();
            if (body.includes('"namespaces"') || body.includes('"routes"')) {
                return { pretty: true, restUrl: build(true) };
            }
        }
    }
    catch {
    }
    return { pretty: false, restUrl: build(false) };
}
function wordpressAuthHint(base, status, body) {
    const baseMsg = `WordPress 返回 ${status}:${body.slice(0, 200)}`;
    if (status !== 401 && status !== 403)
        return baseMsg;
    if (base.startsWith('http://')) {
        return (`${baseMsg} 提示:该站点是 HTTP(非 HTTPS),WordPress 在非 SSL 且环境类型为 production 时` +
            '会禁用应用密码,Basic Auth 必然 401。请给站点启用 HTTPS;开发站点可设 WP_ENVIRONMENT_TYPE=local。');
    }
    return `${baseMsg} 提示:确认用户名与「应用密码」正确(不是登录密码),且该应用密码未被撤销。`;
}
exports.wordpressPublisher = {
    async publish(site, input) {
        const base = trimBase(site.baseUrl);
        if (!base)
            throw new Error('WordPress 站点缺少 base_url');
        if (!site.username || !site.secret)
            throw new Error('WordPress 站点缺少用户名或应用密码');
        const rest = await wordpressRestBase(base);
        const res = await fetch(rest.restUrl('/wp/v2/posts'), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: basicAuth(site.username, site.secret),
            },
            body: JSON.stringify({
                title: input.title,
                content: input.html,
                status: input.status,
                slug: input.slug,
                excerpt: input.excerpt ?? undefined,
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const text = await res.text();
        if (!res.ok)
            throw new Error(wordpressAuthHint(base, res.status, text));
        const data = JSON.parse(text);
        return {
            remoteId: data.id != null ? String(data.id) : null,
            remoteUrl: data.link ?? null,
            detail: { id: data.id, status: data.status, link: data.link, rest_route: rest.pretty ? 'pretty' : 'plain' },
        };
    },
    async test(site) {
        const base = trimBase(site.baseUrl);
        if (!base)
            return { ok: false, message: '缺少 base_url' };
        if (!site.username || !site.secret)
            return { ok: false, message: '缺少用户名或应用密码' };
        try {
            const rest = await wordpressRestBase(base);
            const res = await fetch(rest.restUrl('/wp/v2/users/me', { context: 'edit' }), {
                headers: { Authorization: basicAuth(site.username, site.secret) },
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (res.ok) {
                const text = await res.text();
                try {
                    const me = JSON.parse(text);
                    return {
                        ok: true,
                        message: `认证通过:${me.name ?? me.slug ?? 'unknown'}(REST 入口 ${rest.pretty ? '/wp-json' : '?rest_route='})`,
                        detail: { id: me.id, restRoute: rest.pretty ? 'pretty' : 'plain' },
                    };
                }
                catch {
                    const ct = res.headers.get('content-type') ?? 'unknown';
                    return {
                        ok: false,
                        message: `站点返回 200 但不是 JSON(content-type: ${ct}),说明 REST 入口不对或已被安全插件改写。` +
                            `请检查固定链接设置,或确认 /wp-json 未被拦截。`,
                    };
                }
            }
            const text = await res.text();
            return { ok: false, message: wordpressAuthHint(base, res.status, text) };
        }
        catch (e) {
            return { ok: false, message: `无法连接:${errText(e)}` };
        }
    },
};
exports.webhookPublisher = {
    async publish(site, input) {
        const url = trimBase(site.baseUrl);
        if (!url)
            throw new Error('Webhook 站点缺少接收地址');
        const headers = { 'Content-Type': 'application/json' };
        if (site.secret)
            headers.Authorization = `Bearer ${site.secret}`;
        const res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                event: 'article.publish',
                article_id: input.articleId,
                title: input.title,
                slug: input.slug,
                status: input.status,
                excerpt: input.excerpt ?? null,
                html: input.html,
                ai: input.ai ?? null,
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const text = await res.text();
        if (!res.ok)
            throw new Error(`Webhook 返回 ${res.status}:${text.slice(0, 300)}`);
        let data = null;
        try {
            data = text ? JSON.parse(text) : null;
        }
        catch {
        }
        return {
            remoteId: data?.id != null ? String(data.id) : null,
            remoteUrl: data?.url ?? data?.link ?? null,
            detail: { status: res.status, body: text.slice(0, 200) },
        };
    },
    async test(site) {
        const url = trimBase(site.baseUrl);
        if (!url)
            return { ok: false, message: '缺少接收地址' };
        const headers = { 'Content-Type': 'application/json' };
        if (site.secret)
            headers.Authorization = `Bearer ${site.secret}`;
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers,
                body: JSON.stringify({ event: 'ping', at: new Date().toISOString() }),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (res.ok)
                return { ok: true, message: `接收端已响应(${res.status})`, detail: { status: res.status } };
            if (res.status === 401 || res.status === 403)
                return { ok: false, message: '鉴权失败:检查令牌是否正确' };
            return { ok: false, message: `接收端返回 ${res.status}:${(await res.text()).slice(0, 200)}` };
        }
        catch (e) {
            return { ok: false, message: `无法连接:${errText(e)}` };
        }
    },
};
exports.internalPublisher = {
    async publish(_site, input) {
        const base = trimBase(process.env.PUBLIC_BASE_URL || 'http://localhost:3000');
        return { remoteId: String(input.articleId), remoteUrl: `${base}/blog/${input.articleId}`, detail: { kind: 'internal' } };
    },
    async test() {
        return { ok: true, message: '站内发布无需连接测试(由本服务渲染 /blog/:id)' };
    },
};
exports.PUBLISHER_KINDS = ['internal', 'wordpress', 'webhook'];
function publisherFor(kind) {
    switch (kind) {
        case 'wordpress':
            return exports.wordpressPublisher;
        case 'webhook':
            return exports.webhookPublisher;
        case 'internal':
            return exports.internalPublisher;
        default:
            throw new Error(`不支持的发布目标类型:${kind}`);
    }
}
//# sourceMappingURL=cms-publishers.js.map