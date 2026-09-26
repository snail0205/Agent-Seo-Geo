"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_AI_DISCLOSURE = exports.AI_DISCLOSURE_LABELS = exports.AI_DISCLOSURE_MODES = exports.LOW_CONFIDENCE_THRESHOLD = void 0;
exports.scoreTrust = scoreTrust;
exports.isAiDisclosureMode = isAiDisclosureMode;
exports.normalizeAiDisclosure = normalizeAiDisclosure;
exports.injectAiDisclosure = injectAiDisclosure;
exports.LOW_CONFIDENCE_THRESHOLD = 60;
function scoreTrust(input) {
    const reasons = [];
    if (input.ragRequested) {
        if (input.ragChunks === 0) {
            reasons.push({
                code: 'rag_empty',
                detail: '已请求检索但素材库没有命中,正文在无外部依据的情况下生成',
                penalty: 40,
            });
        }
        else if (input.ragChunks == null) {
            reasons.push({
                code: 'rag_unverified',
                detail: '未回传素材命中数,无法确认正文是否基于检索到的素材',
                penalty: 10,
            });
        }
    }
    else {
        reasons.push({
            code: 'rag_disabled',
            detail: '生成时未启用 RAG 素材检索',
            penalty: 20,
        });
    }
    const degraded = (input.degradedStages ?? []).filter((s) => !!s);
    if (degraded.length > 0) {
        const penalty = Math.min(30, degraded.length * 15);
        reasons.push({
            code: 'degraded_stage',
            detail: `${degraded.length} 个阶段生成失败被降级跳过(${degraded.slice(0, 5).join(' / ')})`,
            penalty,
        });
    }
    if ((input.fallbackCount ?? 0) > 0) {
        reasons.push({
            code: 'model_fallback',
            detail: `生成过程中发生 ${input.fallbackCount} 次模型回退`,
            penalty: 10,
        });
    }
    const penalty = reasons.reduce((sum, r) => sum + r.penalty, 0);
    const confidence = Math.max(0, Math.min(100, 100 - penalty));
    return { confidence, lowConfidence: confidence <= exports.LOW_CONFIDENCE_THRESHOLD, reasons };
}
exports.AI_DISCLOSURE_MODES = ['none', 'meta', 'jsonld', 'visible'];
exports.AI_DISCLOSURE_LABELS = {
    none: '不标注',
    meta: 'HTML meta 标记(机器可读)',
    jsonld: 'JSON-LD 结构化标记(机器可读)',
    visible: 'meta + 正文可见声明(人可读)',
};
exports.DEFAULT_AI_DISCLOSURE = 'meta';
function isAiDisclosureMode(value) {
    return typeof value === 'string' && exports.AI_DISCLOSURE_MODES.includes(value);
}
function normalizeAiDisclosure(value, fallback = exports.DEFAULT_AI_DISCLOSURE) {
    return isAiDisclosureMode(value) ? value : fallback;
}
const META_RE = /<meta[^>]+name=["']ai-generated["']/i;
const VISIBLE_RE = /data-ai-disclosure=/i;
function escapeAttr(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function agentName(ctx) {
    return ctx.agentName || process.env.AI_AGENT_NAME || 'SeoGeo Agent';
}
function metaBlock(ctx) {
    const tags = [
        '<meta name="ai-generated" content="true">',
        `<meta name="generator" content="${escapeAttr(agentName(ctx))}">`,
    ];
    const markers = ['meta:ai-generated', 'meta:generator'];
    if (ctx.confidence != null) {
        tags.push(`<meta name="ai-confidence" content="${Math.round(Number(ctx.confidence))}">`);
        markers.push('meta:ai-confidence');
    }
    if (ctx.lowConfidence) {
        tags.push('<meta name="ai-review-status" content="low-confidence">');
        markers.push('meta:ai-review-status');
    }
    return { html: tags.join('\n'), markers };
}
function jsonLdBlock(ctx) {
    const payload = {
        '@context': 'https://schema.org',
        '@type': 'CreativeWork',
        aiGenerated: true,
        creator: { '@type': 'SoftwareApplication', name: agentName(ctx) },
    };
    if (ctx.confidence != null)
        payload.aiConfidence = Math.round(Number(ctx.confidence));
    if (ctx.lowConfidence)
        payload.aiReviewStatus = 'low-confidence';
    return `<script type="application/ld+json">\n${JSON.stringify(payload, null, 2)}\n</script>`;
}
function visibleBlock(ctx) {
    const when = ctx.generatedAt ? new Date(ctx.generatedAt) : null;
    const whenText = when && !Number.isNaN(when.getTime()) ? `,生成于 ${when.toISOString().slice(0, 10)}` : '';
    const reviewText = ctx.lowConfidence
        ? '本文由 AI 辅助生成,检索依据不足,尚未经过充分人工核实,请谨慎参考。'
        : '本文由 AI 辅助生成并经人工审核后发布。';
    return (`<p data-ai-disclosure="true" style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #7E67F6;` +
        `background:#F8F9FD;font-size:13px;line-height:1.6;color:#475569">${reviewText}${whenText}。` +
        `标记方式:${exports.AI_DISCLOSURE_LABELS.visible}。</p>`);
}
function insertInHead(html, block) {
    const head = /<head[^>]*>/i.exec(html);
    if (head) {
        const at = head.index + head[0].length;
        return `${html.slice(0, at)}\n${block}${html.slice(at)}`;
    }
    const htmlTag = /<html[^>]*>/i.exec(html);
    if (htmlTag) {
        const at = htmlTag.index + htmlTag[0].length;
        return `${html.slice(0, at)}\n<head>\n${block}\n</head>${html.slice(at)}`;
    }
    return `<head>\n${block}\n</head>\n${html}`;
}
function insertTopOfBody(html, block) {
    const body = /<body[^>]*>/i.exec(html);
    if (body) {
        const at = body.index + body[0].length;
        return `${html.slice(0, at)}\n${block}${html.slice(at)}`;
    }
    const heading = /<h1[\s>]/i.exec(html);
    if (heading)
        return `${html.slice(0, heading.index)}${block}\n${html.slice(heading.index)}`;
    return `${block}\n${html}`;
}
function injectAiDisclosure(html, mode, ctx = {}) {
    const source = html ?? '';
    if (mode === 'none') {
        return { html: source, applied: 'none', markers: [], alreadyMarked: false };
    }
    const alreadyMarked = mode === 'visible' ? VISIBLE_RE.test(source) || META_RE.test(source) : META_RE.test(source);
    if (alreadyMarked) {
        return { html: source, applied: mode, markers: ['already-marked'], alreadyMarked: true };
    }
    const meta = metaBlock(ctx);
    let out = source;
    let markers = [];
    if (mode === 'meta' || mode === 'visible') {
        out = insertInHead(out, meta.html);
        markers = markers.concat(meta.markers);
    }
    if (mode === 'jsonld') {
        out = insertInHead(out, jsonLdBlock(ctx));
        markers.push('jsonld:CreativeWork');
    }
    if (mode === 'visible') {
        out = insertTopOfBody(out, visibleBlock(ctx));
        markers.push('visible:disclosure-paragraph');
    }
    return { html: out, applied: mode, markers, alreadyMarked: false };
}
//# sourceMappingURL=ai-disclosure.js.map