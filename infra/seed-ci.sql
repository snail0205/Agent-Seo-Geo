-- CI / 全新环境的最小种子数据(init.sql 之外的部分)
--
-- 为什么单独一个文件:init.sql 是"产品初始化"(表结构 + 模型种子),任何环境都要跑;
-- 这里的东西只为让自动化校验能跑起来 —— 校验脚本会显式传 project_id=1,
-- 所以必须有一个 id=1 的项目存在,而真实部署里第一个项目是用户自己建的。
--
-- 幂等:CI 每次都是干净的库,但本地重复执行也不该报错。

INSERT INTO projects (id, name, domain, language)
VALUES (1, 'CI 默认项目', 'ci.example.com', 'zh')
ON CONFLICT (id) DO NOTHING;

-- 显式插了 id 之后要把序列推上去,否则后面用户建项目会撞主键
SELECT setval(pg_get_serial_sequence('projects', 'id'), GREATEST((SELECT COALESCE(max(id), 1) FROM projects), 1));
