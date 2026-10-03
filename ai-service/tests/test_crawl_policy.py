"""抓取出站策略的单元测试(SSRF 白名单 + 重定向逐跳校验)。

用标准库 unittest,不引入新依赖:
    cd ai-service && python -m unittest discover -s tests -v

为什么这些用例必须存在:抓取的 SSRF 防线一旦被放宽(比如为了跑本地 mock 站点
顺手把 `crawl_allow_private_hosts` 默认改成 True),仓库里其他端到端校验**全都会
继续通过** —— 它们本来就跑在 127.0.0.1 上。也就是说,这条防线没有任何端到端
测试能从外部发现它被关掉,只能由这里的单元测试守住。
"""

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import crawl_policy  # noqa: E402


class _FakeResponse:
    def __init__(self, *, status_code=200, text="", location=None):
        self.status_code = status_code
        self.text = text
        self.headers = {"location": location} if location else {}
        self.is_redirect = 300 <= status_code < 400 and location is not None

    def raise_for_status(self):
        if self.status_code >= 400:
            raise crawl_policy.httpx.HTTPStatusError(
                f"status {self.status_code}", request=None, response=None
            )


class _FakeClient:
    """替身 httpx.Client:只记录被请求的 URL,不做真实网络访问。"""

    requested: list[str] = []
    response_factory = staticmethod(lambda url: _FakeResponse())

    def __init__(self, *args, **kwargs):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def get(self, url):
        type(self).requested.append(url)
        return type(self).response_factory(url)


class UrlAllowlistTests(unittest.TestCase):
    def setUp(self):
        self._saved = crawl_policy.settings.crawl_allow_private_hosts
        crawl_policy.settings.crawl_allow_private_hosts = False

    def tearDown(self):
        crawl_policy.settings.crawl_allow_private_hosts = self._saved

    def assert_blocked(self, url: str, note: str = ""):
        with self.assertRaises(crawl_policy.UnsafeUrlError, msg=f"{note} 应被拒绝: {url}"):
            crawl_policy.assert_url_allowed(url)

    def test_blocks_loopback_and_localhost(self):
        for url in (
            "http://127.0.0.1:8000/x",
            "http://127.1.2.3/x",
            "http://localhost:8000/x",
            "http://foo.localhost/x",
            "http://[::1]/x",
        ):
            self.assert_blocked(url, "环回")

    def test_blocks_private_and_link_local(self):
        for url in (
            "http://10.0.0.5/x",
            "http://172.16.9.9/x",
            "http://192.168.1.1/x",
            "http://169.254.169.254/latest/meta-data/",  # 云元数据
        ):
            self.assert_blocked(url, "内网/链路本地")

    def test_blocks_non_http_schemes(self):
        for url in ("file:///etc/passwd", "javascript:alert(1)", "ftp://example.com/x", "gopher://x/1"):
            self.assert_blocked(url, "非法协议")

    def test_allows_public_ip_literal(self):
        # 用公网 IP 字面量而不是域名:不依赖 DNS,离线也能跑
        crawl_policy.assert_url_allowed("http://93.184.216.34/page.html")

    def test_blocks_hostname_resolving_to_private(self):
        with mock.patch.object(
            crawl_policy.socket,
            "getaddrinfo",
            return_value=[(2, 1, 6, "", ("127.0.0.1", 80))],
        ):
            self.assert_blocked("http://evil.example.com/x", "DNS 指向内网")

    def test_flag_explicitly_opens_private_hosts(self):
        crawl_policy.settings.crawl_allow_private_hosts = True
        crawl_policy.assert_url_allowed("http://127.0.0.1:8123/page.html")


class GuardedGetTests(unittest.TestCase):
    """get() 的两个关键行为:内网目标不发出任何请求;重定向逐跳校验。"""

    def setUp(self):
        self._saved_private = crawl_policy.settings.crawl_allow_private_hosts
        self._saved_robots = crawl_policy.settings.crawl_robots_enabled
        self._saved_interval = crawl_policy.settings.crawl_min_interval_ms
        crawl_policy.settings.crawl_allow_private_hosts = False
        crawl_policy.settings.crawl_robots_enabled = False
        crawl_policy.settings.crawl_min_interval_ms = 0
        _FakeClient.requested = []

    def tearDown(self):
        crawl_policy.settings.crawl_allow_private_hosts = self._saved_private
        crawl_policy.settings.crawl_robots_enabled = self._saved_robots
        crawl_policy.settings.crawl_min_interval_ms = self._saved_interval

    def test_private_target_never_reaches_network(self):
        with mock.patch.object(crawl_policy.httpx, "Client", _FakeClient):
            with self.assertRaises(crawl_policy.UnsafeUrlError):
                crawl_policy.get("http://169.254.169.254/latest/meta-data/")
        self.assertEqual(_FakeClient.requested, [], "被拒绝的地址不应该发出任何请求")

    def test_redirect_to_private_address_is_blocked(self):
        # 第一跳是公网地址,第二跳跳到内网 —— 这正是 follow_redirects=True 的绕过口子
        _FakeClient.response_factory = staticmethod(
            lambda url: _FakeResponse(status_code=302, location="http://169.254.169.254/secret")
        )
        with mock.patch.object(crawl_policy.httpx, "Client", _FakeClient):
            with self.assertRaises(crawl_policy.UnsafeUrlError):
                crawl_policy.get("http://93.184.216.34/redirect-me")
        self.assertEqual(_FakeClient.requested, ["http://93.184.216.34/redirect-me"])

    def test_normal_public_fetch_returns_body(self):
        _FakeClient.response_factory = staticmethod(lambda url: _FakeResponse(text="<html>ok</html>"))
        with mock.patch.object(crawl_policy.httpx, "Client", _FakeClient):
            self.assertEqual(crawl_policy.get("http://93.184.216.34/page"), "<html>ok</html>")

    def test_redirect_loop_gives_up(self):
        _FakeClient.response_factory = staticmethod(
            lambda url: _FakeResponse(status_code=302, location="/loop")
        )
        with mock.patch.object(crawl_policy.httpx, "Client", _FakeClient):
            with self.assertRaises(crawl_policy.CrawlDeniedError):
                crawl_policy.get("http://93.184.216.34/loop", max_redirects=3)


if __name__ == "__main__":
    unittest.main()
