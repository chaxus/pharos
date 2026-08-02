/** Rendering of a single session-feed entry. */
import { Div, View } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import type { Store, FeedItem } from '../store.ts';
import type { PermissionRequest } from '@alixex/tether-protocol';

/** Approval card: stays in place after a decision, greyed out with the verdict. */
function permCard(store: Store, req: PermissionRequest) {
  const { decided, decide } = store;
  return Div()
    .class(() => (decided()[req.requestId] === undefined ? 'ev perm' : 'ev perm decided'))
    .children(
      Div()
        .class('q')
        .text(() => {
          const v = decided()[req.requestId];
          if (v === undefined) return t('feed.permRequest', { tool: req.tool });
          return v ? t('feed.permAllowed') : t('feed.permDenied');
        }),
      Div().class('cmd').text(req.summary),
      Div()
        .class('btns')
        .children(
          View('r-button')
            .attr('type', 'warning')
            .text(() => t('action.deny'))
            .on('click', () => decide(req.requestId, false)),
          View('r-button')
            .attr('type', 'primary')
            .text(() => t('action.allow'))
            .on('click', () => decide(req.requestId, true)),
        ),
    );
}

export function feedItem(store: Store, item: FeedItem) {
  const ev = item.ev;
  switch (ev.kind) {
    case 'user':
      return Div().class('ev user').text(ev.text);
    case 'text':
      return Div().class('ev text').text(ev.text);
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
      return permCard(store, ev.req);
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
