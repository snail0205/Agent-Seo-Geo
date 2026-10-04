"""跨进程抓取限速(Redis 令牌槽)的单元测试。

为什么要单独测:这条逻辑的正常路径要真 Redis,而它**最容易出的错是"静默失效"** ——
连接参数写错、命令抛错被 catch 掉之后,抓取照常进行,只是限速悄悄退化成进程内,
端到端看起来一切正常(实测 NestJS 侧就踩过一次:`enableOfflineQueue: false` 让首条
命令直接抛错,两个实例的抓取间隔只有 48ms,而所有校验都是绿的)。

所以这里用替身客户端分别覆盖:抢到槽位 / 抢不到要等 TTL / 命令抛错要降级且不抛出去。
    cd ai-service && python -m unittest discover -s tests -v
"""

import os
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import crawl_policy  # noqa: E402


class _FakeRedis:
    """替身:按调用顺序返回预设结果,并记录被写入的键与参数。"""

    def __init__(self, set_results, pttl_result=120):
        self.set_results = list(set_results)
        self.pttl_result = pttl_result
        self.calls = []

    def set(self, key, value, px=None, nx=None):
        self.calls.append(("set", key, px, nx))
        return self.set_results.pop(0) if self.set_results else None

    def pttl(self, key):
        self.calls.append(("pttl", key))
        return self.pttl_result


class DistributedSlotTests(unittest.TestCase):
    def setUp(self):
        self._saved_client = crawl_policy._redis_client
        self._saved_tried = crawl_policy._redis_tried
        self._saved_warned = crawl_policy._redis_warned
        self._saved_interval = crawl_policy.settings.crawl_min_interval_ms
        crawl_policy.settings.crawl_min_interval_ms = 1000

    def tearDown(self):
        crawl_policy._redis_client = self._saved_client
        crawl_policy._redis_tried = self._saved_tried
        crawl_policy._redis_warned = self._saved_warned
        crawl_policy.settings.crawl_min_interval_ms = self._saved_interval

    def _inject(self, client):
        crawl_policy._redis_client = client
        crawl_policy._redis_tried = True
        crawl_policy._redis_warned = True  # 用例里不必打印告警

    def test_claims_slot_with_origin_key_and_interval_ttl(self):
        fake = _FakeRedis([True])
        self._inject(fake)
        crawl_policy._await_distributed_slot("http://example.com", 1.5)
        self.assertEqual(len(fake.calls), 1)
        kind, key, px, nx = fake.calls[0]
        self.assertEqual(kind, "set")
        # 键必须与 NestJS 侧完全一致,否则"共享同一批槽位"根本不成立
        self.assertEqual(key, "seogeo:crawl:slot:http://example.com")
        self.assertEqual(px, 1500, "TTL 必须等于本次的最小间隔(毫秒)")
        self.assertTrue(nx, "必须用 NX 抢槽,否则每次都会覆盖别人的槽位")

    def test_waits_for_slot_and_gives_up_at_deadline(self):
        # 永远抢不到:必须等到上限就放行,不能把抓取永久挂住
        fake = _FakeRedis([None] * 100, pttl_result=50)
        self._inject(fake)
        started = time.monotonic()
        crawl_policy._await_distributed_slot("http://example.com", 0.05)
        elapsed = time.monotonic() - started
        self.assertGreater(elapsed, 0.05, "抢不到槽位时不能立刻放行")
        self.assertLess(elapsed, 10.0, "等待必须有上限(deadline)")

    def test_command_failure_degrades_without_raising(self):
        class _Broken(_FakeRedis):
            def set(self, *args, **kwargs):
                raise RuntimeError("redis 挂了")

        self._inject(_Broken([]))
        # 关键:Redis 出问题不能把抓取流程炸掉,也不能无限重试
        crawl_policy._await_distributed_slot("http://example.com", 0.1)

    def test_no_redis_means_no_wait(self):
        self._inject(None)
        started = time.monotonic()
        crawl_policy._await_distributed_slot("http://example.com", 5.0)
        self.assertLess(time.monotonic() - started, 0.5, "没有 Redis 时应直接走进程内限速")

    def test_disabled_by_config(self):
        crawl_policy.settings.crawl_distributed_limit = False
        try:
            crawl_policy._redis_client = None
            crawl_policy._redis_tried = False
            self.assertIsNone(crawl_policy._rate_redis(), "设成 false 时不该去连 Redis")
        finally:
            crawl_policy.settings.crawl_distributed_limit = True


if __name__ == "__main__":
    unittest.main()
