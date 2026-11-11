/** How an event moves the session's status and pending approval / choice. */
import type { ChoiceRequest, PermissionRequest, SessionEvent, SessionStatus } from '@alixex/agents-protocol';

export function statusFromEvent(e: SessionEvent): {
  status: SessionStatus | null;
  /** undefined = leave the pending tool approval untouched. */
  pending: PermissionRequest | null | undefined;
  /** undefined = leave the pending choice card untouched. */
  pendingChoice: ChoiceRequest | null | undefined;
} {
  switch (e.kind) {
    case 'permission':
      // Tool approval wins the composer; clear any open choice card.
      return { status: 'waiting', pending: e.req, pendingChoice: null };
    case 'decision':
      return { status: 'running', pending: null, pendingChoice: undefined };
    case 'choice':
      return { status: 'waiting', pending: null, pendingChoice: e.req };
    case 'choiceAnswer':
      return { status: 'running', pending: undefined, pendingChoice: null };
    case 'status':
      return {
        status: e.status,
        pending: e.status === 'waiting' ? undefined : null,
        pendingChoice: e.status === 'waiting' ? undefined : null,
      };
    case 'result':
      return { status: e.ok ? 'done' : 'error', pending: null, pendingChoice: null };
    default:
      return { status: null, pending: undefined, pendingChoice: undefined };
  }
}
