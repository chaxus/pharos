/** Rendering of a single session-feed entry. */
import { Div, View } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import type { Store, FeedItem } from '../store.ts';
import type { ChoiceRequest, PermissionRequest } from '@alixex/agents-protocol';

/**
 * The record of an approval, once it has been answered.
 *
 * A pending one renders nothing here: it has taken over the composer, where a thumb already
 * is. Leaving a second copy in the flow would mean two places to answer the same question,
 * and the one that scrolled away is the one people hunt for.
 */
function permRecord(store: Store, req: PermissionRequest) {
  const { decided } = store;
  return Div()
    .class(() => (decided()[req.requestId] === undefined ? 'ev perm pending' : 'ev perm decided'))
    .text(() => {
      const verdict = decided()[req.requestId];
      if (verdict === undefined) return t('feed.permWaiting', { tool: req.tool });
      return `${verdict ? t('feed.permAllowed') : t('feed.permDenied')} · ${req.summary}`;
    });
}

/** Same idea as {@link permRecord}: pending choices live in the composer, answered ones stay as a trail. */
function choiceRecord(store: Store, req: ChoiceRequest) {
  return Div()
    .class(() => (store.pendingChoice()?.choiceId === req.choiceId ? 'ev perm pending' : 'ev perm decided'))
    .text(() => {
      // answeredChoices is private to the store; pendingChoice being null after this id
      // means it was answered — the answer text is already gone from the open card.
      if (store.pendingChoice()?.choiceId === req.choiceId) {
        return t('feed.choiceWaiting', { question: req.question });
      }
      return t('feed.choiceAnswered', { question: req.question });
    });
}

/**
 * Reasoning: collapsed, with the latest line as its summary.
 *
 * Collapsed because a chain of thought is not the answer and should never push the answer off
 * a phone screen; the moving summary because the alternative — a spinner — cannot tell a
 * thinking agent apart from a stuck one, which is the single most common thing a reader wants
 * to know while waiting.
 */
function thinkingRow(item: FeedItem, text: () => string) {
  const latestLine = (): string => {
    const lines = text()
      .split('\n')
      .filter((l) => l.trim());
    return lines[lines.length - 1] ?? '';
  };
  return View('details')
    .class('ev thinking')
    .children(
      View('summary').children(
        View('span')
          .class('think-label')
          .text(() => t('feed.thinking')),
        View('span')
          .class('think-tail')
          .text(() => latestLine()),
      ),
      View('pre').class('think-body').text(text),
    );
}

export function feedItem(store: Store, item: FeedItem) {
  const ev = item.ev;
  switch (ev.kind) {
    case 'user':
      return Div().class('ev user').text(ev.text);
    case 'text':
      return Div().class('ev text').text(ev.text);
    case 'thinking':
      // Read through the store so a merged continuation updates the row in place: the event
      // captured here is the one that opened the block, not the one that ends it.
      return thinkingRow(item, () => {
        const live = store.feed().find((i) => i.k === item.k);
        return live?.ev.kind === 'thinking' ? live.ev.text : ev.text;
      });
    case 'plan':
      // The plan strip above the composer owns this; a row per revision would bury the
      // conversation under its own bookkeeping.
      return null;
    case 'tool':
      // The result may still be pending, so render the call row now and let the
      // reactive body fill in once the matching toolResult arrives.
      return View('details')
        .class('ev tool')
        .children(
          View('summary').text(`⚙ ${ev.tool}  ${ev.summary}`),
          View('pre')
            .class('tool-out')
            .text(() => store.toolOutputs()[ev.id ?? ''] ?? t('feed.toolRunning')),
        );
    case 'toolResult':
      // Handled by the branch above — never its own row.
      return null;
    case 'permission':
      return permRecord(store, ev.req);
    case 'choice':
      return choiceRecord(store, ev.req);
    case 'decision':
    case 'choiceAnswer':
      // The matching permission / choice row already shows the outcome.
      return null;
    case 'status':
      return Div()
        .class('ev meta')
        .text(() => (ev.status === 'interrupted' ? t('feed.stopped') : t('feed.failed', { detail: ev.detail ?? '' })));
    case 'usage': {
      // One line per model the turn touched: input / output / cache read.
      const line = ev.usage
        .map(
          (u) =>
            `${u.model} ↑${u.inputTokens.toLocaleString()} ↓${u.outputTokens.toLocaleString()} ⟳${u.cacheReadTokens.toLocaleString()}`,
        )
        .join('  ·  ');
      return Div().class('ev meta dim').text(line);
    }
    case 'result': {
      const cost = ev.costUsd != null ? ` · $${ev.costUsd.toFixed(3)}` : '';
      const dur = ev.durationMs != null ? ` · ${Math.round(ev.durationMs / 1000)}s` : '';
      return Div()
        .class('ev meta')
        .text(() => `${ev.ok ? t('feed.done') : t('feed.resultFailed')}${dur}${cost}`);
    }
    default:
      return Div();
  }
}
