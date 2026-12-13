/**
 * Extract Claude-Artifacts-style interactive HTML / SVG blocks from assistant messages
 * so Pharos can render live, sandboxed UI widgets right inside the chat stream.
 */

export interface ExtractedArtifact {
  id: string;
  kind: 'html' | 'svg';
  title: string;
  code: string;
}

const FENCE_RE = /```(artifact|html|svg)(?:[ \t]+([^\n]*))?\n([\s\S]*?)```/gi;

export function extractArtifacts(markdown: string, blockId: string): ExtractedArtifact[] {
  const out: ExtractedArtifact[] = [];
  let idx = 0;
  for (const m of markdown.matchAll(FENCE_RE)) {
    const lang = (m[1] ?? '').toLowerCase();
    const meta = (m[2] ?? '').trim();
    const code = (m[3] ?? '').trim();
    if (!code) continue;
    const isSvg = lang === 'svg' || code.startsWith('<svg');
    // Require actual markup for ```html so plain snippets like `<div>` aren't treated as full widgets.
    if (lang === 'html' && code.length < 40) continue;
    out.push({
      id: `${blockId}-art-${idx++}`,
      kind: isSvg ? 'svg' : 'html',
      title: meta || (isSvg ? 'Interactive SVG' : 'Interactive Artifact'),
      code,
    });
  }
  return out;
}

/** Wrap raw HTML or SVG snippet in a clean sandboxed document with a `window.pharosSend(text)` bridge. */
export function buildArtifactDocument(artifact: ExtractedArtifact): string {
  const bridge = `<script>
window.pharosSend = function(text) {
  try {
    var payload = JSON.stringify({ type: 'pharos.send', text: String(text || '') });
    if (window.nsh && window.nsh.postMessage) window.nsh.postMessage(payload);
    else if (window.parent && window.parent !== window) window.parent.postMessage(payload, '*');
  } catch (e) {}
};
</script>`;
  if (artifact.kind === 'svg') {
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:12px;display:grid;place-items:center;background:#fff;color:#111;font-family:system-ui,-apple-system,sans-serif}svg{max-width:100%;height:auto}</style>${bridge}</head><body>${artifact.code}</body></html>`;
  }
  if (/<html[\s>]/i.test(artifact.code)) {
    return artifact.code.includes('</head>')
      ? artifact.code.replace('</head>', `${bridge}</head>`)
      : `${bridge}${artifact.code}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:14px;background:#fff;color:#111;font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.5}button{cursor:pointer;padding:6px 12px;border-radius:6px;border:1px solid #d4d4d8;background:#18181b;color:#fff;font-size:13px}input,select,textarea{padding:6px 8px;border-radius:6px;border:1px solid #d4d4d8;font-size:13px}</style>${bridge}</head><body>${artifact.code}</body></html>`;
}
