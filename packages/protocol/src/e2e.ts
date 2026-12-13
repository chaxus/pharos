/**
 * Optional end-to-end encryption helpers for the main control plane (AES-256-GCM).
 *
 * Uses Web Crypto via globalThis so the exact same code compiles under ES2023-only
 * tsconfig and runs in Node (device CLI), Cloudflare Workers, browsers, and nsh clients.
 */
import type { SessionEvent } from './control.ts';

export const E2E_PROMPT_PREFIX = 'e2e:v1:';

type Bytes = ArrayBuffer | Uint8Array;

interface WebCryptoGlobals {
  TextEncoder: new () => { encode(input: string): Uint8Array };
  TextDecoder: new () => { decode(input: Bytes): string };
  btoa(data: string): string;
  atob(data: string): string;
  crypto: {
    getRandomValues<T extends ArrayBufferView>(array: T): T;
    subtle: {
      digest(algo: string, data: Bytes): Promise<ArrayBuffer>;
      importKey(
        format: 'raw',
        keyData: Bytes,
        algo: { name: string },
        extractable: boolean,
        usages: string[],
      ): Promise<unknown>;
      encrypt(algo: { name: string; iv: Bytes }, key: unknown, data: Bytes): Promise<ArrayBuffer>;
      decrypt(algo: { name: string; iv: Bytes }, key: unknown, data: Bytes): Promise<ArrayBuffer>;
    };
  };
}

const g = globalThis as unknown as WebCryptoGlobals;
const te = new g.TextEncoder();
const td = new g.TextDecoder();

function toB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return g.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64Url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = g.atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase: string) {
  const digest = await g.crypto.subtle.digest('SHA-256', te.encode(`pharos-e2e-v1:${passphrase}`));
  return g.crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function sealJson(passphrase: string, value: unknown): Promise<{ iv: string; ct: string }> {
  const key = await deriveAesKey(passphrase);
  const iv = g.crypto.getRandomValues(new Uint8Array(12));
  const pt = te.encode(JSON.stringify(value));
  const ct = new Uint8Array(await g.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt));
  return { iv: toB64Url(iv), ct: toB64Url(ct) };
}

export async function openJson<T>(passphrase: string, iv: string, ct: string): Promise<T | null> {
  try {
    const key = await deriveAesKey(passphrase);
    const ivBytes = fromB64Url(iv);
    const ctBytes = fromB64Url(ct);
    const pt = await g.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: ivBytes.buffer.slice(ivBytes.byteOffset, ivBytes.byteOffset + ivBytes.byteLength) as ArrayBuffer,
      },
      key,
      ctBytes.buffer.slice(ctBytes.byteOffset, ctBytes.byteOffset + ctBytes.byteLength) as ArrayBuffer,
    );
    return JSON.parse(td.decode(pt)) as T;
  } catch {
    return null;
  }
}

export async function sealSessionEvent(passphrase: string, event: SessionEvent): Promise<SessionEvent> {
  if (event.kind === 'e2e') return event;
  const { iv, ct } = await sealJson(passphrase, event);
  return { kind: 'e2e', v: 1, iv, ct, ts: event.ts };
}

export async function openSessionEvent(passphrase: string, event: SessionEvent): Promise<SessionEvent> {
  if (event.kind !== 'e2e') return event;
  if (!passphrase) {
    return {
      kind: 'status',
      status: 'waiting',
      detail: 'Encrypted event (enter E2E passphrase in Access & Devices)',
      ts: event.ts,
    };
  }
  const opened = await openJson<SessionEvent>(passphrase, event.iv, event.ct);
  if (!opened) {
    return { kind: 'status', status: 'error', detail: 'Unable to decrypt event (check E2E passphrase)', ts: event.ts };
  }
  return opened;
}

export async function sealPrompt(passphrase: string, prompt: string): Promise<string> {
  if (!passphrase || prompt.startsWith(E2E_PROMPT_PREFIX)) return prompt;
  const { iv, ct } = await sealJson(passphrase, { p: prompt });
  return `${E2E_PROMPT_PREFIX}${iv}:${ct}`;
}

export async function openPrompt(passphrase: string, prompt: string): Promise<string> {
  if (!prompt.startsWith(E2E_PROMPT_PREFIX)) return prompt;
  if (!passphrase) throw new Error('Received E2E-encrypted prompt but e2eKey is not configured on this device');
  const rest = prompt.slice(E2E_PROMPT_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) throw new Error('Malformed E2E prompt envelope');
  const opened = await openJson<{ p: string }>(passphrase, rest.slice(0, sep), rest.slice(sep + 1));
  if (!opened || typeof opened.p !== 'string') throw new Error('Failed to decrypt E2E prompt (wrong e2eKey)');
  return opened.p;
}
