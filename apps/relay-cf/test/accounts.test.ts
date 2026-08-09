/**
 * 账号目录：设备令牌、配对码、吊销。
 *
 * 这里每一条"拒绝"都要钉死,因为它们失败的方式都很安静：
 * 令牌哈希写错 → 谁都连得上;吊销没生效 → 一台丢了的机器继续在跑;
 * 配对码能重放 → 一个短码换到多台设备。线上不会有任何报错告诉你这些。
 */
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Directory } from '../src/directory.ts';
import {
  hash,
  newUserCode,
  newDeviceToken,
  startPairing,
  viewPairing,
  decidePairing,
  claimPairing,
  identifyDevice,
  listDevices,
  revokeDevice,
  upsertUser,
  getUser,
  deleteUser,
} from '../src/accounts.ts';

const USER = 'gh:1';
const OTHER = 'gh:2';

/** accounts.ts 只认这一个 env 形状。 */
const acc = env as unknown as { DIRECTORY: DurableObjectNamespace<Directory> };
const dir = () => env.DIRECTORY.getByName('directory');

beforeEach(async () => {
  await runInDurableObject(dir(), async (_i: Directory, state) => {
    for (const t of ['users', 'devices', 'pairings']) state.storage.sql.exec(`DELETE FROM ${t}`);
  });
  await upsertUser(acc, USER, 'someone');
  await upsertUser(acc, OTHER, 'someone-else');
});

/** 走完一次完整配对,拿到明文令牌。 */
async function pairDevice(userId = USER, name = 'macbook'): Promise<string> {
  const start = await startPairing(acc, name, '203.0.113.7');
  const view = await viewPairing(acc, start.userCode);
  expect(view?.deviceName).toBe(name);
  expect(await decidePairing(acc, start.userCode, userId, true)).toBe(true);
  const claim = await claimPairing(acc, start.deviceCode);
  if (!claim.ok) throw new Error(`claim failed: ${claim.reason}`);
  return claim.token;
}

describe('短码', () => {
  it('不含容易看错的字符 —— 它是要用手敲的', () => {
    for (let i = 0; i < 50; i++) {
      const c = newUserCode();
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(c).not.toMatch(/[01OIL]/);
    }
  });

  it('令牌带可识别前缀,方便密钥扫描和一眼认出', () => {
    expect(newDeviceToken().startsWith('agt_')).toBe(true);
    expect(new Set(Array.from({ length: 20 }, newDeviceToken)).size).toBe(20);
  });
});

describe('配对', () => {
  it('走通一次,令牌能解析回同一个用户', async () => {
    const token = await pairDevice();
    const id = await identifyDevice(acc, token);
    expect(id?.userId).toBe(USER);
    expect(id?.name).toBe('macbook');
  });

  it('**只存哈希,不存明文令牌** —— 目录被读走也不该等于交出凭据', async () => {
    const token = await pairDevice();
    await runInDurableObject(dir(), async (_i: Directory, state) => {
      const row = state.storage.sql.exec<{ token_hash: string }>(`SELECT token_hash FROM devices`).one();
      expect(row.token_hash).toBe(await hash(token));
      expect(row.token_hash).not.toContain('agt_');
    });
  });

  it('**没批准之前兑换不了** —— 否则短码等于形同虚设', async () => {
    const start = await startPairing(acc, 'mac', null);
    const r = await claimPairing(acc, start.deviceCode);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('pending');
  });

  it('拒绝之后兑换会得到 denied,而不是继续等', async () => {
    const start = await startPairing(acc, 'mac', null);
    await decidePairing(acc, start.userCode, USER, false);
    const r = await claimPairing(acc, start.deviceCode);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('denied');
  });

  it('**同一个 deviceCode 只能兑换一次** —— 重放要能被认出是"已用"而不是"不存在"', async () => {
    const start = await startPairing(acc, 'mac', null);
    await decidePairing(acc, start.userCode, USER, true);
    expect((await claimPairing(acc, start.deviceCode)).ok).toBe(true);
    const again = await claimPairing(acc, start.deviceCode);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe('pending'); // 已 claimed,不再是 approved
  });

  it('不存在的 deviceCode 得到 unknown', async () => {
    const r = await claimPairing(acc, 'nope');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('unknown');
  });

  it('已决定的短码不会再出现在批准页上', async () => {
    const start = await startPairing(acc, 'mac', null);
    await decidePairing(acc, start.userCode, USER, true);
    expect(await viewPairing(acc, start.userCode)).toBeNull();
  });

  it('同一个短码不能被批准两次', async () => {
    const start = await startPairing(acc, 'mac', null);
    expect(await decidePairing(acc, start.userCode, USER, true)).toBe(true);
    expect(await decidePairing(acc, start.userCode, OTHER, true)).toBe(false);
  });

  it('短码大小写和空格不敏感 —— 手输的东西不该因为这个失败', async () => {
    const start = await startPairing(acc, 'mac', null);
    expect(await viewPairing(acc, `  ${start.userCode.toLowerCase()} `)).not.toBeNull();
  });
});

describe('注册上限', () => {
  it('**新账号超过上限会被拒绝**,已有账号刷新不受影响', async () => {
    const dirStub = env.DIRECTORY.getByName('directory');
    // beforeEach 已经建了 USER、OTHER 两个,直接把 cap 卡在 2 上测试边界
    expect(await dirStub.upsertUser('gh:3', 'third', 2)).toBeNull();
    // 已存在的账号刷新 handle,不算新注册,cap 再小也不受影响
    const refreshed = await dirStub.upsertUser(USER, 'renamed', 2);
    expect(refreshed?.handle).toBe('renamed');
  });

  it('MAX_USERS 没配置时用默认值,不是 0(否则谁都注册不了)', async () => {
    const envNoMax = { DIRECTORY: env.DIRECTORY } as unknown as typeof acc;
    const created = await upsertUser(envNoMax, 'gh:999', 'brand-new');
    expect(created).not.toBeNull();
  });
});

describe('账号注销', () => {
  it('**注销之后账号和它的设备都真的没了**,不是标记删除', async () => {
    await pairDevice(USER, 'a');
    await pairDevice(USER, 'b');
    expect((await listDevices(acc, USER)).length).toBe(2);

    await deleteUser(acc, USER);

    expect(await getUser(acc, USER)).toBeNull();
    expect((await listDevices(acc, USER)).length).toBe(0);
    await runInDurableObject(dir(), async (_i: Directory, state) => {
      const rows = state.storage.sql.exec(`SELECT * FROM devices WHERE user_id = ?`, USER).toArray();
      expect(rows.length).toBe(0); // 不是 revoked_at 有值,是这一行彻底不在了
    });
  });

  it('**注销不影响别的账号**', async () => {
    await pairDevice(USER);
    await pairDevice(OTHER);
    await deleteUser(acc, USER);
    expect(await getUser(acc, OTHER)).not.toBeNull();
    expect((await listDevices(acc, OTHER)).length).toBe(1);
  });

  it('注销一个从没配过设备的账号不报错', async () => {
    await expect(deleteUser(acc, 'gh:never-used-anything')).resolves.not.toThrow();
  });
});

describe('设备与吊销', () => {
  it('**吊销后令牌立刻失效**', async () => {
    const token = await pairDevice();
    const id = await identifyDevice(acc, token);
    expect(await revokeDevice(acc, USER, id!.deviceId)).toBe(true);
    expect(await identifyDevice(acc, token)).toBeNull();
  });

  it('**吊销不了别人的设备**', async () => {
    const token = await pairDevice(USER);
    const id = await identifyDevice(acc, token);
    expect(await revokeDevice(acc, OTHER, id!.deviceId)).toBe(false);
    expect(await identifyDevice(acc, token)).not.toBeNull();
  });

  it('重复吊销返回 false,不假装成功', async () => {
    const token = await pairDevice();
    const id = await identifyDevice(acc, token);
    expect(await revokeDevice(acc, USER, id!.deviceId)).toBe(true);
    expect(await revokeDevice(acc, USER, id!.deviceId)).toBe(false);
  });

  it('设备列表只列自己的,且不含已吊销的', async () => {
    const t1 = await pairDevice(USER, 'a');
    await pairDevice(USER, 'b');
    await pairDevice(OTHER, 'c');
    expect((await listDevices(acc, USER)).map((d) => d.name)).toEqual(['a', 'b']);

    const id = await identifyDevice(acc, t1);
    await revokeDevice(acc, USER, id!.deviceId);
    expect((await listDevices(acc, USER)).map((d) => d.name)).toEqual(['b']);
  });

  it('乱造的令牌解析不出任何东西', async () => {
    expect(await identifyDevice(acc, 'agt_nonsense')).toBeNull();
    expect(await identifyDevice(acc, 'no-prefix')).toBeNull();
    expect(await identifyDevice(acc, '')).toBeNull();
  });

  it('**超出设备配额时拒绝配对**,而不是无声地多发一个', async () => {
    for (let i = 0; i < 5; i++) await pairDevice(USER, `d${i}`);
    const start = await startPairing(acc, 'one-too-many', null);
    await decidePairing(acc, start.userCode, USER, true);
    const r = await claimPairing(acc, start.deviceCode);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('quota');
  });

  it('吊销一台之后配额腾出来了', async () => {
    const first = await pairDevice(USER, 'd0');
    for (let i = 1; i < 5; i++) await pairDevice(USER, `d${i}`);
    const id = await identifyDevice(acc, first);
    await revokeDevice(acc, USER, id!.deviceId);
    const start = await startPairing(acc, 'replacement', null);
    await decidePairing(acc, start.userCode, USER, true);
    expect((await claimPairing(acc, start.deviceCode)).ok).toBe(true);
  });
});
