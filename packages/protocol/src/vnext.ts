/**
 * vNext control-plane envelopes (Phase 0+).
 *
 * The relay fans opaque JSON; session chat/approvals ride these envelopes until a
 * richer DO hub lands.
 */

import type { SessionEvent } from './control.ts';

export const VNEXT_PROTOCOL_VERSION = 1 as const;

export type VNextEnvelope = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: string;
  payload: unknown;
};

/**
 * Peer capability hello (always cleartext). When `e2e: true`, subsequent application
 * frames are `vnext.sealed` (AES-256-GCM). `AGENTS_REQUIRE_E2E=1` refuses `e2e: false`.
 */
export type VNextHello = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'vnext.hello';
  payload: { role: 'device' | 'client'; e2e: boolean; features: string[] };
};

/** Encrypted application frame. Inner plaintext is a normal vNext envelope JSON. */
export type VNextSealed = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'vnext.sealed';
  payload: { alg: 'AES-256-GCM'; nonce: string; ciphertext: string };
};

/** Device → clients: host is ready to take enqueue/decide. */
export type VNextSessionReady = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'session.ready';
  payload: { sessionId: string; harness: string };
};

/** Device → clients: one ACP/session feed event. */
export type VNextSessionEvent = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'session.event';
  payload: { sessionId: string; event: SessionEvent };
};

/** Client → device: enqueue a user prompt. */
export type VNextSessionEnqueue = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'session.enqueue';
  payload: { sessionId: string; prompt: string };
};

/** Client → device: answer an approval request. */
export type VNextSessionDecide = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'session.decide';
  payload: { sessionId: string; requestId: string; allow: boolean };
};

/** Client → device: interrupt the current turn. */
export type VNextSessionStop = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'session.stop';
  payload: { sessionId: string };
};

/** Client → device: ask the host to start a WebRTC screen session. */
export type VNextMediaRequest = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'media.request';
  payload: { sessionId: string };
};

/** Device → client: screen path not ready / denied (stable reason tokens). */
export type VNextMediaUnavailable = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'media.unavailable';
  payload: { sessionId: string; reason: string };
};

/** WebRTC SDP / ICE signaling (Phase 2). Opaque JSON in `signal`. */
export type VNextMediaSignal = {
  v: typeof VNEXT_PROTOCOL_VERSION;
  type: 'media.signal';
  payload: { sessionId: string; signal: unknown };
};

export function helloEnvelope(
  role: 'device' | 'client',
  e2e: boolean,
  features: string[] = [],
): VNextHello {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'vnext.hello', payload: { role, e2e, features } };
}

export function isVNextEnvelope(value: unknown): value is VNextEnvelope {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  return o.v === VNEXT_PROTOCOL_VERSION && typeof o.type === 'string' && 'payload' in o;
}

export function sessionEventEnvelope(sessionId: string, event: SessionEvent): VNextSessionEvent {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'session.event', payload: { sessionId, event } };
}

export function sessionEnqueueEnvelope(sessionId: string, prompt: string): VNextSessionEnqueue {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'session.enqueue', payload: { sessionId, prompt } };
}

export function sessionDecideEnvelope(
  sessionId: string,
  requestId: string,
  allow: boolean,
): VNextSessionDecide {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'session.decide', payload: { sessionId, requestId, allow } };
}

export function sessionStopEnvelope(sessionId: string): VNextSessionStop {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'session.stop', payload: { sessionId } };
}

export function mediaRequestEnvelope(sessionId: string): VNextMediaRequest {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'media.request', payload: { sessionId } };
}

export function mediaUnavailableEnvelope(
  sessionId: string,
  reason: string,
): VNextMediaUnavailable {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'media.unavailable', payload: { sessionId, reason } };
}

export function mediaSignalEnvelope(sessionId: string, signal: unknown): VNextMediaSignal {
  return { v: VNEXT_PROTOCOL_VERSION, type: 'media.signal', payload: { sessionId, signal } };
}
