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
exports.wordpressPublisher = {
    async publish(site, input) {
        const base = trimBase(site.baseUrl);
        if (!base)
            throw new Error('WordPress 站点缺少 base_url');
        if (!site.username || !site.secret)
            throw new Error('WordPress 站点缺少用户名或应用密码');
        const res = await fetch(`${base}/wp-json/wp/v2/posts`, {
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
            throw new Error(`WordPress 返回 ${res.status}:${text.slice(0, 300)}`);
        const data = JSON.parse(text);
        return {
            remoteId: data.id != null ? String(data.id) : null,
            remoteUrl: data.link ?? null,
            detail: { id: data.id, status: data.status, link: data.link },
        };
    },
    async test(site) {
        const base = trimBase(site.baseUrl);
        if (!base)
            return { ok: false, message: '缺少 base_url' };
        if (!site.username || !site.secret)
            return { ok: false, message: '缺少用户名或应用密码' };
        try {
            const res = await fetch(`${base}/wp-json/wp/v2/users/me?context=edit`, {
                headers: { Authorization: basicAuth(site.username, site.secret) },
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (res.ok) {
                const me = (await res.json());
                return { ok: true, message: `认证通过:${me.name ?? me.slug ?? 'unknown'}`, detail: { id: me.id } };
            }
            if (res.status === 401 || res.status === 403) {
                return {
                    ok: false,
                    message: '认证失败(401/403):检查用户名与「应用密码」,并确认站点允许 REST API',
                };
            }
            return { ok: false, message: `站点返回 ${res.status}:${(await res.text()).slice(0, 200)}` };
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