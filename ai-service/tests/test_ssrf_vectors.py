"""出站地址白名单(SSRF)的共享向量测试。

判定表放在 infra/ssrf-vectors.json,由 **NestJS 侧与 Python 侧读同一份文件**:
RAG 入库抓取在 Python,站内审计/外链检查/媒体导入在 NestJS,两侧规则漂移就等于
没规则。为什么要专门写这些用例:这条防线被放宽时(比如为了跑本地 mock 站点把
默认值改成允许内网),仓库里所有端到端校验**都会继续通过** —— 它们本来就跑在
127.0.0.1 上。也就是说它是唯一能从外部发现"防线被关掉"的地方。

用标准库 unittest,不引入新依赖:
    cd ai-service && python -m unittest discover -s tests -v
"""

import json
import os
import socket
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import crawl_policy  # noqa: E402

VECTORS_PATH = Path(__file__).resolve().parents[2] / "infra" / "ssrf-vectors.json"


def _load_vectors() -> dict:
    with VECTORS_PATH.open(encoding="utf-8") as fh:
        return json.load(fh)


def _getaddrinfo_returning(addresses: list[str]):
    """把解析结果伪装成 socket.getaddrinfo 的返回结构。"""

    def fake(host, port, *args, **kwargs):
        out = []
        for addr in addresses:
            if ":" in addr:
                out.append((socket.AF_INET6, socket.SOCK_STREAM, 6, "", (addr, port or 0, 0, 0)))
            else:
                out.append((socket.AF_INET, socket.SOCK_STREAM, 6, "", (addr, port or 0)))
        return out

    return fake


def _getaddrinfo_failing():
    def fake(host, port, *args, **kwargs):
        raise socket.gaierror(f"名字解析失败:{host}")

    return fake


class SharedVectorTests(unittest.TestCase):
    def setUp(self):
        self.vectors = _load_vectors()
        self._saved = crawl_policy.settings.crawl_allow_private_hosts
        crawl_policy.settings.crawl_allow_private_hosts = ""

    def tearDown(self):
        crawl_policy.settings.crawl_allow_private_hosts = self._saved

    def assert_blocked(self, url: str, why: str = ""):
        with self.assertRaises(crawl_policy.UnsafeUrlError, msg=f"{why} 应被拒绝: {url}"):
            crawl_policy.assert_url_allowed(url)

    def test_url_vectors_match(self):
        rows = self.vectors["urls"]
        self.assertGreaterEqual(len(rows), 30, "向量表条目太少,防线没有被真正覆盖")
        for row in rows:
            with self.subTest(url=row["url"], why=row["why"]):
                if row["blocked"]:
                    self.assert_blocked(row["url"], row["why"])
                else:
                    crawl_policy.assert_url_allowed(row["url"])

    def test_host_rule_vectors_match(self):
        for row in self.vectors["hostRules"]:
            with self.subTest(url=row["url"], why=row["why"]):
                if row.get("resolveError"):
                    patcher = mock.patch.object(crawl_policy.socket, "getaddrinfo", _getaddrinfo_failing())
                else:
                    patcher = mock.patch.object(
                        crawl_policy.socket, "getaddrinfo", _getaddrinfo_returning(row["resolvesTo"])
                    )
                with patcher:
                    if row["blocked"]:
                        self.assert_blocked(row["url"], row["why"])
                    else:
                        crawl_policy.assert_url_allowed(row["url"])

    def test_flag_is_the_only_way_to_allow_private(self):
        """开关必须显式:默认放行内网 = 这条防线不存在,而端到端校验发现不了。"""
        self.assert_blocked("http://127.0.0.1:8123/page.html")
        crawl_policy.settings.crawl_allow_private_hosts = "true"
        crawl_policy.assert_url_allowed("http://127.0.0.1:8123/page.html")

    def test_scoped_allowlist_only_opens_listed_targets(self):
        """白名单写法:只放开校验用的 mock 站点,其余内网目标照旧被拒。

        这条很关键 —— 端到端校验必须抓 127.0.0.1,如果只能靠 `true` 放开,
        那就等于把整条防线关掉,"重定向到内网被拦下"永远验不了。
        """
        crawl_policy.settings.crawl_allow_private_hosts = "127.0.0.1:8123"
        crawl_policy.assert_url_allowed("http://127.0.0.1:8123/page.html")
        self.assert_blocked("http://127.0.0.1:9999/other.html", "端口不在白名单")
        self.assert_blocked("http://169.254.169.254/latest/meta-data/", "云元数据不在白名单")
        self.assert_blocked("http://10.0.0.5/x", "内网地址不在白名单")

        crawl_policy.settings.crawl_allow_private_hosts = "localhost"
        crawl_policy.assert_url_allowed("http://localhost:9999/x")

    def test_cgnat_is_blocked_on_both_sides(self):
        """CPython 把 100.64.0.0/10 当公网,这里必须显式拒绝(两侧同表)。"""
        self.assertTrue(crawl_policy._is_blocked_ip("100.64.0.1"))
        self.assertTrue(crawl_policy._is_blocked_ip("100.127.255.254"))
        self.assertFalse(crawl_policy._is_blocked_ip("100.128.0.1"), "刚出 CGNAT 段,不能误杀")


if __name__ == "__main__":
    unittest.main()
