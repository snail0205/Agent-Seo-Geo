"""robots.txt 判定规则的单元测试(与 NestJS 侧共用同一份向量)。

为什么必须有这套:抓取合规的规则在 Python 与 NestJS 各有一份实现,而**两侧不一致
不会以报错的形式暴露** —— 只会表现为"同一个站点,一边抓得到一边抓不到",很难定位。
infra/robots-vectors.json 是唯一事实来源,两边各自跑同一组用例。

通配符用例尤其重要:上一版只做前缀匹配(且用的是标准库 urllib.robotparser,它不支持
通配),`Disallow: /*.pdf$` 会被当成字面量前缀,结果是**偏宽松**(该禁的没禁)。

运行:cd ai-service && python -m unittest discover -s tests -v
"""

import json
import os
import sys
import unittest
# 必须显式导入:unittest.mock 是惰性加载的子模块,不导入时 `unittest.mock` 会抛
# AttributeError —— 这里以前是"碰巧能跑"(另一个测试模块先 import 了它),
# 一旦换 discover 顺序就红,属于典型的隐藏耦合。
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import crawl_policy  # noqa: E402

_VECTORS_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "infra",
    "robots-vectors.json",
)


def _load_vectors() -> dict:
    with open(_VECTORS_PATH, encoding="utf-8") as fh:
        return json.load(fh)


class RulesVectorTests(unittest.TestCase):
    """逐条跑共享向量:任何一条不一致都要指出是哪条。"""

    def test_matches_shared_vectors(self):
        vectors = _load_vectors()
        ua = vectors["userAgent"]
        failures = []
        for case in vectors["cases"]:
            rules = crawl_policy.parse_robots(case["robots"], ua)
            allowed = crawl_policy.robots_allows_path(case["path"], rules)
            if allowed != case["allowed"]:
                failures.append(f"{case['name']}:path={case['path']} 期望 {case['allowed']} 实际 {allowed}")
        self.assertEqual(failures, [], " ; ".join(failures))

    def test_crawl_delay_matches_shared_vectors(self):
        vectors = _load_vectors()
        ua = vectors["userAgent"]
        failures = []
        for case in vectors["crawlDelayCases"]:
            rules = crawl_policy.parse_robots(case["robots"], ua)
            if rules.crawl_delay != case["seconds"]:
                failures.append(f"{case['name']}:期望 {case['seconds']} 实际 {rules.crawl_delay}")
        self.assertEqual(failures, [], " ; ".join(failures))

    def test_request_rate_matches_shared_vectors(self):
        """Request-rate(次数/秒)→ 最小间隔;非法值(分母 0)必须被忽略而不是当 0。"""
        vectors = _load_vectors()
        ua = vectors["userAgent"]
        failures = []
        self.assertGreaterEqual(len(vectors["requestRateCases"]), 3)
        for case in vectors["requestRateCases"]:
            rules = crawl_policy.parse_robots(case["robots"], ua)
            got = None if rules.request_rate is None else round(rules.request_rate * 1000)
            if got != case["milliseconds"]:
                failures.append(f"{case['name']}:期望 {case['milliseconds']} 实际 {got}")
        self.assertEqual(failures, [], " ; ".join(failures))

    def test_sitemap_matches_shared_vectors(self):
        """Sitemap 是全局指令:不做组过滤(与 NestJS 侧同口径)。"""
        vectors = _load_vectors()
        ua = vectors["userAgent"]
        failures = []
        self.assertGreaterEqual(len(vectors["sitemapCases"]), 3)
        for case in vectors["sitemapCases"]:
            rules = crawl_policy.parse_robots(case["robots"], ua)
            if rules.sitemaps != case["sitemaps"]:
                failures.append(f"{case['name']}:期望 {case['sitemaps']} 实际 {rules.sitemaps}")
        self.assertEqual(failures, [], " ; ".join(failures))

    def test_effective_delay_takes_the_stricter_one(self):
        """Crawl-delay 与 Request-rate 同时存在时取更严格的:取宽松的等于无视其中一条。"""
        rules = crawl_policy.parse_robots("User-agent: *\nCrawl-delay: 1\nRequest-rate: 1/5\n", "SeoGeo-Agent/1.0")
        self.assertEqual(rules.crawl_delay, 1.0)
        self.assertEqual(rules.request_rate, 5.0)
        self.assertEqual(rules.effective_delay, 5.0)


class RuleMatchingTests(unittest.TestCase):
    def test_wildcard_and_anchor_boundaries(self):
        self.assertTrue(crawl_policy.rule_matches_path("/a/b.pdf", "/*.pdf$"))
        self.assertFalse(crawl_policy.rule_matches_path("/a/b.pdf.html", "/*.pdf$"))
        self.assertTrue(crawl_policy.rule_matches_path("/a/b.pdf.x", "/*.pdf"), "无 $ 时是前缀匹配")
        self.assertTrue(crawl_policy.rule_matches_path("/a/x/b", "/a/*/b"))
        self.assertTrue(crawl_policy.rule_matches_path("/a//b", "/a/*/b"), "* 可匹配空序列")
        self.assertFalse(crawl_policy.rule_matches_path("/anything", ""), "空规则不匹配任何路径")

    def test_specificity_and_allow_tie_break(self):
        ua = "SeoGeo-Agent/1.0"
        rules = crawl_policy.parse_robots("User-agent: *\nDisallow: /a/\nAllow: /a/b/\n", ua)
        self.assertFalse(crawl_policy.robots_allows_path("/a/x", rules))
        self.assertTrue(crawl_policy.robots_allows_path("/a/b/x", rules), "更长的 Allow 覆盖更短的 Disallow")

        tie = crawl_policy.parse_robots("User-agent: *\nDisallow: /t\nAllow: /t\n", ua)
        self.assertTrue(crawl_policy.robots_allows_path("/t", tie), "等长时 Allow 胜")

    def test_check_allowed_uses_wildcard_rules(self):
        """端到端一点:check_allowed 走的是同一套判定(而不是另有一套)。"""
        saved = crawl_policy.settings.crawl_robots_enabled
        crawl_policy.settings.crawl_robots_enabled = True
        try:
            crawl_policy._robots.clear()
            rules = crawl_policy.RobotsRules(allow=[], disallow=["/*.pdf$"], crawl_delay=None)
            origin = "http://example.com"
            with mock.patch.object(crawl_policy._robots, "get", return_value=rules):
                allowed_pdf, reason_pdf, _ = crawl_policy.check_allowed("http://example.com/a/b.pdf")
                allowed_html, _, _ = crawl_policy.check_allowed("http://example.com/a/b.html")
            self.assertFalse(allowed_pdf, "通配规则应当拦住 PDF")
            self.assertIn("不允许", reason_pdf)
            self.assertTrue(allowed_html)
        finally:
            crawl_policy.settings.crawl_robots_enabled = saved
            crawl_policy._robots.clear()


if __name__ == "__main__":
    unittest.main()
