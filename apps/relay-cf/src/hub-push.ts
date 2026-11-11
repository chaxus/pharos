/** Notify stored Web Push subscribers when a session parks on the owner. */
import type { SessionEvent, RelayToCli } from '@alixex/agents-protocol';
import type { HubStorage } from './storage.ts';
import type { Env } from './env.ts';
import type { HubBudget } from './budget.ts';
import { deliverPush, payloadForWaiting } from './push.ts';

export function hubPushOnEvent(
  store: HubStorage,
  env: Env,
  deviceId: string,
  sessionId: string,
  event: SessionEvent,
  budget?: HubBudget,
): void {
  if (event.kind !== 'choice' && event.kind !== 'permission') return;
  // Shed push under TARGET — the console Notification path still works in-tab.
  if (budget && !budget.allow('push')) return;
  if (event.kind === 'choice') {
    void deliverPush(
      store,
      env,
      payloadForWaiting({
        kind: 'decision',
        text: event.req.question,
        sessionId,
        deviceId,
        choiceId: event.req.choiceId,
        options: event.req.options,
      }),
    );
  } else {
    void deliverPush(
      store,
      env,
      payloadForWaiting({
        kind: 'approval',
        text: event.req.summary,
        sessionId,
        deviceId,
        requestId: event.req.requestId,
      }),
    );
  }
}

/** Forward a notification-action answer to the device CLI. */
export function forwardPushAnswer(
  msg: {
    kind: 'choice' | 'perm';
    deviceId: string;
    sessionId: string;
    choiceId?: string;
    requestId?: string;
    answer?: string;
    allow?: boolean;
  },
  cli: WebSocket | null,
  sendCli: (ws: WebSocket, frame: RelayToCli) => void,
): boolean {
  if (!cli) return false;
  if (msg.kind === 'choice' && msg.choiceId && msg.answer != null) {
    sendCli(cli, { t: 'choice.answer', sessionId: msg.sessionId, choiceId: msg.choiceId, answer: msg.answer });
    return true;
  }
  if (msg.kind === 'perm' && msg.requestId && typeof msg.allow === 'boolean') {
    sendCli(cli, { t: 'perm.decision', sessionId: msg.sessionId, requestId: msg.requestId, allow: msg.allow });
    return true;
  }
  return false;
}
