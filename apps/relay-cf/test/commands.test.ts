/**
 * `/` 命令补全的过滤逻辑。
 *
 * 交互(上下键/回车/失焦)靠浏览器验证,这里只锁纯函数部分:
 * 什么时候该弹菜单、弹哪些——写错了表现是"该弹的时候不弹"或"打参数时挡着输入框"。
 */
import { describe, it, expect } from 'vitest';
import { matchCommands, SLASH_COMMANDS } from '../web/lib/commands.ts';

describe('何时弹菜单', () => {
  it('空输入不弹', () => {
    expect(matchCommands('')).toEqual([]);
  });

  it('普通文字不弹', () => {
    expect(matchCommands('帮我看看这个 bug')).toEqual([]);
  });

  it('单个 / 弹出全部命令', () => {
    expect(matchCommands('/')).toHaveLength(SLASH_COMMANDS.length);
  });

  it('斜杠不在开头不弹(路径、日期这些不该触发)', () => {
    expect(matchCommands('看下 src/app.ts')).toEqual([]);
    expect(matchCommands('2026/08/02')).toEqual([]);
  });

  it('**已经在打参数时不再弹** —— 否则菜单会一直挡着输入框', () => {
    expect(matchCommands('/model opus')).toEqual([]);
    expect(matchCommands('/model ')).toEqual([]);
  });

  it('多行输入不弹', () => {
    expect(matchCommands('/usage\n再看点别的')).toEqual([]);
  });
});

describe('过滤', () => {
  it('按前缀过滤', () => {
    expect(matchCommands('/us').map((c) => c.name)).toEqual(['/usage']);
  });

  it('前缀能命中多条时全给出来', () => {
    const names = matchCommands('/co').map((c) => c.name);
    expect(names).toContain('/context');
    expect(names).toContain('/cost');
    expect(names).toContain('/compact');
  });

  it('大小写不敏感', () => {
    expect(matchCommands('/USA').map((c) => c.name)).toEqual(['/usage']);
  });

  it('打完整命令名仍保留自己(可以直接回车确认)', () => {
    expect(matchCommands('/usage').map((c) => c.name)).toEqual(['/usage']);
  });

  it('匹配不到就不弹', () => {
    expect(matchCommands('/zzz')).toEqual([]);
  });
});

describe('命令表本身', () => {
  it('每条都有名字和文案键,名字以 / 开头且不重复', () => {
    const names = new Set<string>();
    for (const c of SLASH_COMMANDS) {
      expect(c.name.startsWith('/')).toBe(true);
      expect(c.descKey).toBeTruthy();
      expect(names.has(c.name)).toBe(false);
      names.add(c.name);
    }
  });

  it('/model 标了需要参数(选中后只补进输入框,不直接发)', () => {
    expect(SLASH_COMMANDS.find((c) => c.name === '/model')?.takesArg).toBe(true);
  });
});
