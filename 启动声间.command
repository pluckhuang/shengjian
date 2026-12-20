#!/bin/zsh
set -e
cd "${0:A:h}"
if /usr/bin/curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:18746/ 2>/dev/null | /usr/bin/grep -q '<title>声间 · 本地配音</title>'; then
    /usr/bin/open http://127.0.0.1:18746/
else
    exec .venv/bin/python -u server.py --open
fi
