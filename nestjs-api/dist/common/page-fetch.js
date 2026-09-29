"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchPageHtml = fetchPageHtml;
const crawl_policy_1 = require("./crawl-policy");
async function fetchPageHtml(url, timeoutMs = 15000) {
    try {
        const res = await (0, crawl_policy_1.crawlFetch)(url, {}, timeoutMs);
        if (!res.ok)
            throw new Error(`HTTP ${res.status}`);
        return await res.text();
    }
    catch (e) {
        if (e instanceof Error && e.name === 'CrawlDeniedError')
            throw e;
        const reason = e instanceof Error && e.name === 'AbortError' ? '请求超时' : e instanceof Error ? e.message : String(e);
        throw new Error(`无法抓取页面(${url}): ${reason}`);
    }
}
//# sourceMappingURL=page-fetch.js.map