/**
 * 权限模式解析 —— 决定远程 agent 能不能不问自动干活,是安全上最要紧的一段。
 *
 * 背景见 changelog/2026-08-02-first-day-in-production §7②:
 * SDK 会过滤掉设置文件里的提权模式,且 bypassPermissions 不配
 * allowDangerouslySkipPermissions 会静默回落成 default,所以必须自己解析再显式传。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolvePermissionMode } from '../src/claude-settings.ts';

let projectDir: string;
let fakeHome: string;
let realHome: string | undefined;

/** 在临时项目目录里写一个 .claude/settings*.json。 */
function writeSettings(file: 'settings.json' | 'settings.local.json', defaultMode: string): void {
  const dir = join(projectDir, '.claude');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), JSON.stringify({ permissions: { defaultMode } }));
}

/** 写"用户级"配置(通过临时 HOME 隔离,不碰真实的 ~/.claude)。 */
function writeUserSettings(defaultMode: string): void {
  const dir = join(fakeHome, '.claude');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { defaultMode } }));
}

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), 'agents-perm-'));
  fakeHome = mkdtempSync(join(tmpdir(), 'agents-home-'));
  // 必须隔离 HOME:否则结果取决于跑测试这台机器的 ~/.claude/settings.json,
  // 换台机器就红(第一版就是这么挂的——本机恰好配了 bypassPermissions)。
  realHome = process.env.HOME;
  process.env.HOME = fakeHome;
});
afterEach(() => {
  if (realHome === undefined) delete process.env.HOME;
  else process.env.HOME = realHome;
  rmSync(projectDir, { recursive: true, force: true });
  rmSync(fakeHome, { recursive: true, force: true });
});

describe('优先级', () => {
  it('agents 自己的配置优先级最高', () => {
    writeSettings('settings.local.json', 'bypassPermissions');
    const r = resolvePermissionMode('default', projectDir);
    expect(r.mode).toBe('default');
    expect(r.source).toBe('agents-config');
  });

  it('local 层压过 project 层', () => {
    writeSettings('settings.json', 'plan');
    writeSettings('settings.local.json', 'acceptEdits');
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.mode).toBe('acceptEdits');
    expect(r.source).toBe('local');
  });

  it('都没配时回落到 default', () => {
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.mode).toBe('default');
    expect(r.source).toBe('default');
  });

  it('无效值当作没配', () => {
    writeSettings('settings.local.json', 'not-a-real-mode');
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.source).not.toBe('local');
  });

  it('settings 文件不是合法 JSON 时不炸,当作没配', () => {
    const dir = join(projectDir, '.claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'settings.local.json'), '{ broken');
    expect(() => resolvePermissionMode(undefined, projectDir)).not.toThrow();
  });
});

describe('project 层的信任边界', () => {
  it('**project 层的提权模式一律忽略** —— 那文件会进仓库,克隆一个仓库不该获得免批准执行权', () => {
    for (const escalating of ['bypassPermissions', 'acceptEdits']) {
      writeSettings('settings.json', escalating);
      const r = resolvePermissionMode(undefined, projectDir);
      expect(r.source).not.toBe('project');
      expect(r.mode).not.toBe(escalating);
    }
  });

  it('project 层的**收紧**模式则采纳(收紧无风险)', () => {
    writeSettings('settings.json', 'plan');
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.mode).toBe('plan');
    expect(r.source).toBe('project');
  });

  it('local 层的提权可信(该文件不入库)', () => {
    writeSettings('settings.local.json', 'bypassPermissions');
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.mode).toBe('bypassPermissions');
    expect(r.source).toBe('local');
  });
});

describe('bypassPermissions 的配套开关', () => {
  it('**选了 bypassPermissions 必须同时给 allowDangerouslySkipPermissions** —— 否则 SDK 静默回落成 default', () => {
    const r = resolvePermissionMode('bypassPermissions', projectDir);
    expect(r.mode).toBe('bypassPermissions');
    expect(r.allowDangerouslySkipPermissions).toBe(true);
  });

  it('其它模式不带这个危险开关', () => {
    for (const m of ['default', 'acceptEdits', 'plan', 'dontAsk']) {
      expect(resolvePermissionMode(m, projectDir).allowDangerouslySkipPermissions).toBe(false);
    }
  });
});

describe('user 层', () => {
  it('项目里什么都没配时读 ~/.claude/settings.json', () => {
    writeUserSettings('acceptEdits');
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.mode).toBe('acceptEdits');
    expect(r.source).toBe('user');
  });

  it('user 层的提权可信(是你自己机器上的设置)', () => {
    writeUserSettings('bypassPermissions');
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.mode).toBe('bypassPermissions');
    expect(r.allowDangerouslySkipPermissions).toBe(true);
  });

  it('project 层提权被忽略后,继续往下落到 user 层', () => {
    writeSettings('settings.json', 'bypassPermissions'); // 仓库里的,不可信
    writeUserSettings('plan'); // 自己机器上的,可信
    const r = resolvePermissionMode(undefined, projectDir);
    expect(r.mode).toBe('plan');
    expect(r.source).toBe('user');
  });
});
