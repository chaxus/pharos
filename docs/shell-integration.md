# 精确命令日志（OSC 133 shell 集成，可选）

tether 网页端的命令日志默认用「Enter 分隔」启发式切分——够用，但边界不精确（输出末尾可能带上下一行提示符，也拿不到退出码）。

装上 shell 集成后，shell 会发 **OSC 133** 提示符标记，网页端据此**精确切分**每条命令（准确的输入/输出边界 + 退出码）。这是可选项，装在**跑 ttyd 的那台设备**上。

## zsh

把下面加进 `~/.zshrc`（或一个被 source 的文件）：

```zsh
# tether: OSC 133 提示符标记，供网页端精确切分命令日志
autoload -Uz add-zsh-hook
_tether_precmd()  { print -Pn "\e]133;D;%?\a\e]133;A\a" }  # 上条退出码 + 新提示符开始
_tether_preexec() { print -Pn "\e]133;C\a" }               # 命令开始执行（输出开始）
add-zsh-hook precmd  _tether_precmd
add-zsh-hook preexec _tether_preexec
PS1="%{$(print -Pn '\e]133;B\a')%}$PS1"                     # 提示符结束（命令开始）
```

改完对已有的 tmux 会话执行 `source ~/.zshrc`，或新开会话生效。

## bash

```bash
# tether: OSC 133
_tether_prompt() { printf '\e]133;D;%s\a\e]133;A\a' "$?"; }
PROMPT_COMMAND="_tether_prompt${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
PS1='\[\e]133;B\a\]'"$PS1"
trap 'printf "\e]133;C\a"' DEBUG
```

## 说明

- 标记语义：`133;A` 提示符开始 · `133;B` 命令开始 · `133;C` 执行(输出开始) · `133;D;<exit>` 结束。
- 网页端一旦在输出流里看到这些标记，就切到精确模式；没有则自动回退启发式，无需配置。
- 这些标记是不可见控制序列，不影响你正常用终端；很多现代终端(iTerm2/VSCode/WezTerm)也用同一套。
