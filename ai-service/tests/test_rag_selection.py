"""RAG 检索质量(相关性阈值 + MMR 去冗余)的单元测试。

为什么要有:这两个环节的失效**不会报错**,只会让生成的内容悄悄跑偏 ——
相似度很低的片段照样进提示词(模型拿无关材料硬写,是幻觉的主要来源),
同一页面的相邻分块彼此高度相似(Top-K 被同一段内容占满,模型看到同一个意思 K 遍)。
它们也没有便宜的端到端观测手段:接口照样 200,只是内容变差。

这里的用例都跑纯函数 select_chunks,不依赖数据库与嵌入模型。

运行:cd ai-service && python -m unittest discover -s tests -v
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import rag_service  # noqa: E402


def _cand(chunk: str, score: float, vec: list[float] | None = None) -> dict:
    return {"chunk": chunk, "source_url": f"https://example.com/{chunk}", "score": score, "_embedding": vec}


class ThresholdTests(unittest.TestCase):
    def test_drops_candidates_below_threshold(self):
        candidates = [
            _cand("相关", 0.9, [1.0, 0.0]),
            _cand("勉强", 0.31, [0.0, 1.0]),
            _cand("无关", 0.05, [0.0, 1.0]),
        ]
        selected, dropped_low, _ = rag_service.select_chunks(
            candidates, top_k=5, min_similarity=0.2, mmr_lambda=0.7
        )
        self.assertEqual([c["chunk"] for c in selected], ["相关", "勉强"], "低于阈值的片段必须被丢掉")
        self.assertEqual(dropped_low, 1, "丢掉的条数要如实回报(否则用户分不清'库里没有'与'被筛掉')")

    def test_threshold_zero_keeps_old_behaviour(self):
        candidates = [_cand("a", 0.01, [1.0, 0.0]), _cand("b", 0.0, [0.0, 1.0])]
        selected, dropped_low, _ = rag_service.select_chunks(
            candidates, top_k=5, min_similarity=0.0, mmr_lambda=0.7
        )
        self.assertEqual(len(selected), 2, "阈值设 0 时不应过滤(保留旧行为的开关)")
        self.assertEqual(dropped_low, 0)


class MmrTests(unittest.TestCase):
    def test_prefers_diverse_chunks_over_near_duplicates(self):
        # A 与 B 几乎同向(同一段内容的两个分块),C 与它们正交但相关性略低。
        # 纯按相似度取 2 条会得到 A+B(内容重复),MMR 应该取 A+C。
        candidates = [
            _cand("A", 0.90, [1.0, 0.0]),
            _cand("B", 0.89, [0.99, 0.01]),
            _cand("C", 0.70, [0.0, 1.0]),
        ]
        selected, _, dropped_redundant = rag_service.select_chunks(
            candidates, top_k=2, min_similarity=0.0, mmr_lambda=0.5
        )
        self.assertEqual([c["chunk"] for c in selected], ["A", "C"], "应当用不重复的内容替换近重复内容")
        self.assertEqual(dropped_redundant, 1)

    def test_lambda_one_degrades_to_pure_relevance(self):
        candidates = [
            _cand("A", 0.90, [1.0, 0.0]),
            _cand("B", 0.89, [0.99, 0.01]),
            _cand("C", 0.70, [0.0, 1.0]),
        ]
        selected, _, _ = rag_service.select_chunks(candidates, top_k=2, min_similarity=0.0, mmr_lambda=1.0)
        self.assertEqual([c["chunk"] for c in selected], ["A", "B"], "λ=1 时必须就是纯相似度排序")

    def test_missing_vectors_degrade_without_pretending(self):
        # 没有向量的候选(旧数据/降级路径)要按相关性排序,而不是假装做了去冗余
        candidates = [_cand("A", 0.5, None), _cand("B", 0.9, None), _cand("C", 0.7, None)]
        selected, _, _ = rag_service.select_chunks(candidates, top_k=2, min_similarity=0.0, mmr_lambda=0.5)
        self.assertEqual([c["chunk"] for c in selected], ["B", "C"], "没有向量时就是纯相似度序")

    def test_returns_all_when_fewer_candidates_than_top_k(self):
        candidates = [_cand("only", 0.8, [1.0])]
        selected, dropped_low, dropped_redundant = rag_service.select_chunks(
            candidates, top_k=5, min_similarity=0.0, mmr_lambda=0.7
        )
        self.assertEqual(len(selected), 1)
        self.assertEqual((dropped_low, dropped_redundant), (0, 0))

    def test_never_returns_more_than_top_k(self):
        candidates = [_cand(f"c{i}", 0.9 - i * 0.01, [1.0 if i % 2 else 0.0, 1.0 if i % 2 else 1.0]) for i in range(10)]
        selected, _, _ = rag_service.select_chunks(candidates, top_k=3, min_similarity=0.0, mmr_lambda=0.7)
        self.assertEqual(len(selected), 3)


if __name__ == "__main__":
    unittest.main()
