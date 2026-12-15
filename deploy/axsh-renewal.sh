#!/usr/bin/env bash
set -euo pipefail

if [[ "${RENEWED_LINEAGE:-}" == /etc/letsencrypt/live/axsh.maishikeji.com.cn ]]; then
    nginx -t
    systemctl reload nginx
fi
