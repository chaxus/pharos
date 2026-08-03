#!/bin/sh
# Try DeepSeek here, without disturbing anything.
#
#   bin/ds.sh                     interactive
#   bin/ds.sh -p "run the tests"  one shot
#   bin/ds.sh --full -p "..."     keep CLAUDE.md / memory / hooks / skills
#
# Nothing persistent is changed: --settings only layers on top, so ~/.claude/settings.json,
# your subscription login and codex are all untouched. Every argument goes to claude as-is.
#
# Is it actually on DeepSeek? Check the token count, not the reply (the system prompt is
# still Claude Code's, so it will happily introduce itself as Claude):
#   bin/ds.sh -p --output-format json hi | tail -1 | grep -o '"input_tokens":[0-9]*'
# ~1,250 means yes. ~29,000 means it fell back to your subscription.
set -e
cd "$(dirname "$0")/.."

KEYFILE=.env.deepseek.local
SETTINGS="$HOME/.config/claude-deepseek.json"

# The key goes in a file rather than on the command line: --settings takes an inline JSON
# string too, but anything in argv is visible to `ps` for as long as the process runs.
if [ ! -f "$SETTINGS" ]; then
	[ -f "$KEYFILE" ] || {
		echo "No $KEYFILE. Put one line in it:  DEEPSEEK_API_KEY=sk-..." >&2
		exit 2
	}
	KEY=$(sed -n 's/^DEEPSEEK_API_KEY=//p' "$KEYFILE")
	[ -n "$KEY" ] || {
		echo "$KEYFILE has no DEEPSEEK_API_KEY= line" >&2
		exit 2
	}
	mkdir -p "$(dirname "$SETTINGS")"
	umask 077
	# claude-sonnet-4-5 maps to deepseek-v4-flash; an opus name would map to v4-pro.
	# A name DeepSeek does not recognise silently falls back to flash, so do not invent one.
	cat >"$SETTINGS" <<EOF
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://api.deepseek.com/anthropic",
    "ANTHROPIC_AUTH_TOKEN": "$KEY"
  },
  "model": "claude-sonnet-4-5"
}
EOF
	echo "Wrote $SETTINGS (0600)" >&2
fi

# --bare by default: ~1,250 input tokens a turn instead of ~29,000. DeepSeek has no prompt
# caching, so that difference is paid again on *every* turn, not once. What it costs you is
# exactly what those 27k tokens carry — CLAUDE.md, memory, hooks, skills. Use --full in a
# repo whose conventions matter; --bare for self-contained jobs.
if [ "$1" = "--full" ]; then
	shift
	exec claude --settings "$SETTINGS" "$@"
fi
exec claude --settings "$SETTINGS" --bare "$@"
