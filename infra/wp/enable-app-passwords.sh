#!/bin/sh
# 让 HTTP 开发站点上的应用密码可用(在 WordPress 容器内执行)。
#
# 背景:WordPress 的 wp_is_application_passwords_available() 在「非 SSL 且环境类型为
# production」时返回 false —— 于是 Basic Auth 必然 401,而错误信息只会说"未登录",
# 很难联想到是站点的环境类型问题。官方镜像**不读 WP_ENVIRONMENT_TYPE 环境变量**
# (实测:传了也没用),所以只能写进 wp-config.php。
#
# 幂等:已经有这行就跳过。用 stdin 灌进容器执行:
#   docker exec -i seogeo-wp sh -s < infra/wp/enable-app-passwords.sh
#
# 仅用于本地/CI 的测试站点,不要在生产站点上这么干(生产应该用 HTTPS)。
set -e

CFG=/var/www/html/wp-config.php
if [ ! -f "$CFG" ]; then
  echo "wp-config.php 尚未生成(容器可能还在初始化),稍后重试"
  exit 1
fi

if grep -q "WP_ENVIRONMENT_TYPE" "$CFG"; then
  echo "already-set"
else
  # 必须插在 require wp-settings.php 之前,定义晚了不生效
  sed -i "s|require_once ABSPATH . 'wp-settings.php';|define('WP_ENVIRONMENT_TYPE', 'local');\nrequire_once ABSPATH . 'wp-settings.php';|" "$CFG"
  echo "patched"
fi

grep -n "WP_ENVIRONMENT_TYPE" "$CFG" || true
