"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchPageHtml = fetchPageHtml;
async function fetchPageHtml(url, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            redirect: 'follow',
            headers: { 'User-Agent': 'SeoGeo-Agent/1.0' },
        });
        if (!res.ok)
            throw new Error(`HTTP ${res.status}`);
        return await res.text();
    }
    catch (e) {
        const reason = e instanceof Error && e.name === 'AbortError' ? '请求超时' : e instanceof Error ? e.message : String(e);
        throw new Error(`无法抓取页面(${url}): ${reason}`);
    }
    finally {
        clearTimeout(timer);
    }
}
//# sourceMappingURL=page-fetch.js.map