/**
 * The command-line surface. It is what a script, a launchd job or another agent
 * talks to, so the contract worth pinning down is: which command did I ask for,
 * what did it print, and what exit code do I get.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, helpText, statusReport, formatStatus, EXIT } from '../src/cli.ts';
import { plistFor, unitFor } from '../src/daemon.ts';

describe('parseArgs', () => {
  it('defaults to running the agent', () => {
    expect(parseArgs([])).toEqual({ command: 'run', json: false, rotate: false, rest: [] });
  });

  it('accepts every documented command', () => {
    for (const c of [
      'run',
      'login',
      'install',
      'uninstall',
      'status',
      'help',
      'version',
      'fleet-init',
      'doctor',
      'tick',
      'add',
      'decide',
      'history-grant',
    ] as const) {
      expect(parseArgs([c])?.command).toBe(c);
    }
  });

  it('accepts the conventional flags', () => {
    expect(parseArgs(['--help'])?.command).toBe('help');
    expect(parseArgs(['-h'])?.command).toBe('help');
    expect(parseArgs(['--version'])?.command).toBe('version');
    expect(parseArgs(['-v'])?.command).toBe('version');
    expect(parseArgs(['status', '--json'])).toEqual({
      command: 'status',
      json: true,
      rotate: false,
      rest: [],
    });
    expect(parseArgs(['history-grant', '--rotate'])).toEqual({
      command: 'history-grant',
      json: false,
      rotate: true,
      rest: [],
    });
  });

  it('collects rest args for add and decide', () => {
    expect(parseArgs(['add', 'Ship', 'notes'])).toEqual({
      command: 'add',
      json: false,
      rotate: false,
      rest: ['Ship', 'notes'],
    });
    expect(parseArgs(['decide', 'D-0012', 'A'])).toEqual({
      command: 'decide',
      json: false,
      rotate: false,
      rest: ['D-0012', 'A'],
    });
  });

  it('rejects anything it does not understand instead of guessing', () => {
    // Guessing here would mean starting an agent loop the caller never asked for.
    expect(parseArgs(['sttatus'])).toBeNull();
    expect(parseArgs(['--porcelain'])).toBeNull();
    expect(parseArgs(['status', '--jsonn'])).toBeNull();
  });
});

describe('help', () => {
  it('documents the exit codes a caller can branch on', () => {
    const help = helpText();
    for (const code of [EXIT.OK, EXIT.ERROR, EXIT.CONFIG]) expect(help).toContain(`  ${code}  `);
    expect(help).toContain('AGENTS_URL');
    expect(help).toContain('AGENTS_KEY');
    expect(help).toContain('history-grant');
  });
});

describe('statusReport', () => {
  /** Point every read at a directory that does not exist, so the real home is never involved. */
  // Every path must point nowhere, the legacy one included: leaving it at its real default
  // made "nothing is configured" pass or fail depending on whether the developer still had
  // a pre-rename ~/.tether.json lying around.
  const nowhere = {
    configPath: '/nonexistent/agents/.agents.json',
    legacyConfigPath: '/nonexistent/agents/.tether.json',
    sessionStorePath: '/nonexistent/agents/.agents-sessions.json',
    plistPath: '/nonexistent/agents/com.chaxus.agents.plist',
  };

  it('reports the relay URL and where it came from, but never the key', () => {
    const r = statusReport({
      ...nowhere,
      env: { AGENTS_URL: 'https://relay.example.com', AGENTS_KEY: 'super-secret' },
    });
    expect(r.url).toBe('https://relay.example.com');
    expect(r.source.url).toBe('env');
    expect(r.source.key).toBe('env');
    expect(r.configured).toBe(true);
    // Status output gets pasted into issues and logs; the key must never ride along.
    expect(JSON.stringify(r)).not.toContain('super-secret');
    expect(formatStatus(r)).not.toContain('super-secret');
  });

  it('says so plainly when nothing is configured', () => {
    const r = statusReport({ ...nowhere, env: {} });
    expect(r.configured).toBe(false);
    expect(r.source.url).toBe('none');
    expect(r.source.key).toBe('none');
    expect(r.service.installed).toBe(false);
    expect(r.fleet.seeded).toBe(false);
    expect(formatStatus(r)).toContain('missing');
    expect(formatStatus(r)).toContain('fleet-init');
  });

  it('prefers the environment over the config file', () => {
    const r = statusReport({ ...nowhere, env: { AGENTS_URL: 'https://from-env.example.com' } });
    expect(r.url).toBe('https://from-env.example.com');
    expect(r.source.url).toBe('env');
  });

  it('**a device token alone is enough** — `agents login` never writes a key, and status must not call that "unconfigured"', () => {
    const r = statusReport({
      ...nowhere,
      env: { AGENTS_URL: 'https://relay.example.com', AGENTS_TOKEN: 'agt_super-secret' },
    });
    expect(r.configured).toBe(true);
    expect(r.source.token).toBe('env');
    expect(r.source.key).toBe('none');
    expect(JSON.stringify(r)).not.toContain('agt_super-secret');
    expect(formatStatus(r)).toContain('device token');
    expect(formatStatus(r)).not.toContain('agt_super-secret');
  });

  it("token outranks key in what `credential` reports — matches connect()'s own priority", () => {
    const r = statusReport({
      ...nowhere,
      env: { AGENTS_URL: 'https://relay.example.com', AGENTS_KEY: 'a-key', AGENTS_TOKEN: 'agt_a-token' },
    });
    expect(formatStatus(r)).toContain('device token');
    expect(formatStatus(r)).not.toMatch(/credential\s+access key/);
  });

  it('reads a device token written to the config file, not just the environment', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agents-cli-status-'));
    const configPath = join(dir, 'config.json');
    writeFileSync(configPath, JSON.stringify({ url: 'https://relay.example.com', deviceToken: 'agt_from-file' }));
    try {
      const r = statusReport({ ...nowhere, configPath, env: {} });
      expect(r.configured).toBe(true);
      expect(r.source.token).toBe('file');
      expect(JSON.stringify(r)).not.toContain('agt_from-file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('launchd plist', () => {
  const plist = plistFor('/opt/agents-cli', '/usr/local/bin/node', '/tmp/agents.log');

  // The reason this test exists: the plist used to name `src/index.ts`, which works from a
  // checkout and cannot work from node_modules, where Node refuses to strip types. That
  // failure only ever shows up as a background service that quietly never starts.
  it('launches bin/agents.js, never the TypeScript source', () => {
    expect(plist).toContain('"/opt/agents-cli/bin/agents.js"');
    expect(plist).not.toContain('src/index.ts');
  });

  it('uses an absolute node path rather than npx, which hangs under launchd', () => {
    expect(plist).toContain('"/usr/local/bin/node"');
    expect(plist).not.toContain('npx');
  });

  it('pipes through tee, because Node block-buffers into a plain file', () => {
    expect(plist).toContain('tee -a "/tmp/agents.log"');
  });

  it('escapes the shell command for XML', () => {
    expect(plist).toContain('&amp;&amp;');
    expect(plist).toContain('2&gt;&amp;1');
    expect(plist).not.toMatch(/<string>[^<]*[^&;]&&/);
  });
});

describe('systemd unit', () => {
  const unit = unitFor('/opt/agents-cli', '/usr/local/bin/node', '/tmp/agents.log');

  it('launches bin/agents.js via absolute node, never npx or TypeScript source', () => {
    expect(unit).toContain('/opt/agents-cli/bin/agents.js');
    expect(unit).toContain('/usr/local/bin/node');
    expect(unit).not.toContain('npx');
    expect(unit).not.toContain('src/index.ts');
  });

  it('pipes through tee and restarts on failure', () => {
    expect(unit).toContain('tee -a "/tmp/agents.log"');
    expect(unit).toContain('Restart=always');
    expect(unit).toContain('WantedBy=default.target');
  });
});
