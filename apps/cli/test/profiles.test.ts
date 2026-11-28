/**
 * Provider profile 的解析与上报。
 *
 * 两条硬要求:**密钥不许离开设备**(上报只有名字和标签),
 * **未知名字必须报错**(静默回落到本机默认 = 你以为在用便宜的那个,其实在烧订阅)。
 */
import { describe, it, expect } from 'vitest';
import { resolveProfile, profileSummaries, type Profile } from '../src/profiles.ts';

const PROFILES: Record<string, Profile> = {
  deepseek: {
    label: 'DeepSeek V4 Flash',
    env: { ANTHROPIC_BASE_URL: 'https://example.invalid/anthropic', ANTHROPIC_API_KEY: 'sk-secret' },
    model: 'claude-sonnet-5',
  },
  bare: {},
};

describe('profileSummaries', () => {
  it('**只上报名字和标签** —— env 和 model 一个字都不能出现在线上', () => {
    const out = profileSummaries(PROFILES);
    expect(out).toEqual([
      { name: 'deepseek', label: 'DeepSeek V4 Flash' },
      { name: 'bare', label: 'bare' },
    ]);
    // 整个序列化结果里都不该出现密钥
    expect(JSON.stringify(out)).not.toContain('sk-secret');
    expect(JSON.stringify(out)).not.toContain('ANTHROPIC');
  });

  it('没有 label 就用 key 兜底', () => {
    expect(profileSummaries({ x: {} })).toEqual([{ name: 'x', label: 'x' }]);
  });

  it('没配 profiles 时是空数组,网页据此隐藏选择器', () => {
    expect(profileSummaries(undefined)).toEqual([]);
  });
});

describe('resolveProfile', () => {
  it('取出 env 和 model', () => {
    expect(resolveProfile(PROFILES, 'deepseek')).toEqual({
      env: { ANTHROPIC_BASE_URL: 'https://example.invalid/anthropic', ANTHROPIC_API_KEY: 'sk-secret' },
      model: 'claude-sonnet-5',
    });
  });

  it('空 profile 解析成空对象 —— 于是 SDK 选项一个都不多', () => {
    expect(resolveProfile(PROFILES, 'bare')).toEqual({});
  });

  it('**未知名字抛错,不静默回落**,并列出有哪些可选', () => {
    expect(() => resolveProfile(PROFILES, 'nope')).toThrow(/Unknown profile "nope"/);
    expect(() => resolveProfile(PROFILES, 'nope')).toThrow(/deepseek/);
  });

  it('一个 profile 都没配时也报错,而不是当作"用默认"', () => {
    expect(() => resolveProfile(undefined, 'deepseek')).toThrow(/No profiles are configured/);
  });

  it('models 列表上报给手机,密钥仍不出现', () => {
    const out = profileSummaries({
      deepseek: { ...PROFILES.deepseek, models: ['claude-sonnet-5', 'claude-haiku-4'] },
    });
    expect(out[0]?.models).toEqual(['claude-sonnet-5', 'claude-haiku-4']);
    expect(JSON.stringify(out)).not.toContain('sk-secret');
  });

  it('model override 必须在 models 列表内', () => {
    const profiles = {
      deepseek: { ...PROFILES.deepseek, models: ['claude-sonnet-5', 'claude-haiku-4'] },
    };
    expect(resolveProfile(profiles, 'deepseek', 'claude-haiku-4').model).toBe('claude-haiku-4');
    expect(() => resolveProfile(profiles, 'deepseek', 'nope')).toThrow(/Unknown model/);
  });
});
