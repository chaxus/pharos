#!/usr/bin/env bash
# agents ttyd launcher —— attach-or-create 一个 tmux 会话，可选工作目录。
#
# 由 ttyd 以 `-a`（允许 ws 传参）调用；agent 把 会话名/目录 作为参数传入：
#   $1 = 会话名（默认 main，即设备级终端）
#   $2 = 工作目录（可选，项目级终端）
#
# ttyd 启动示例：
#   ttyd -p 7681 -i lo0 -W -a -c <user>:<pass> /path/to/agents-tmux.sh
set -eu

session="${1:-main}"
# 只允许安全的会话名字符，避免奇怪输入
session="$(printf '%s' "$session" | tr -cd '[:alnum:]._-')"
[ -n "$session" ] || session="main"

dir="${2:-}"
if [ -n "$dir" ] && [ -d "$dir" ]; then
  exec tmux new-session -A -s "$session" -c "$dir"
else
  exec tmux new-session -A -s "$session"
fi
