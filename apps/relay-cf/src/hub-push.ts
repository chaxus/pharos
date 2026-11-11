/** Notify stored Web Push subscribers when a session parks on the owner. */
import type { SessionEvent } from '@alixex/agents-protocol';
import type { HubStorage } from './storage.ts';
import type { Env } from './env.ts';
import { deliverPush, payloadForWaiting } from './push.ts';

export function hubPushOnEvent(
  store: HubStorage,
  env: Env,
  deviceId: string,
  sessionId: string,
  event: SessionEvent,
): void {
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
  } else if (event.kind === 'permission') {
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
