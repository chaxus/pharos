/**
 * Parse untrusted `pharos://` deep links opened by notifications or external apps.
 *
 * Supported targets:
 *   - pharos://session/<deviceId>/<sessionId>
 *   - pharos://goal
 *   - pharos://fleet
 *   - pharos://usage
 *   - pharos://screen
 */

export type DeepLinkRoute =
  | { kind: 'session'; deviceId: string; sessionId: string }
  | { kind: 'goal' }
  | { kind: 'tab'; tab: 'board' | 'fleet' | 'usage' | 'screen' };

const SAFE_SEGMENT = /^[a-zA-Z0-9._:-]{1,128}$/;

export function parseDeepLink(rawUrl: string): DeepLinkRoute | null {
  if (!rawUrl || rawUrl.length > 512) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'pharos:') return null;

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (host === 'session' && segments.length >= 2) {
    const deviceId = decodeURIComponent(segments[0]!);
    const sessionId = decodeURIComponent(segments[1]!);
    if (!SAFE_SEGMENT.test(deviceId) || !SAFE_SEGMENT.test(sessionId)) return null;
    return { kind: 'session', deviceId, sessionId };
  }
  if (host === 'goal') return { kind: 'goal' };
  if (host === 'board' || host === 'fleet' || host === 'usage' || host === 'screen') {
    return { kind: 'tab', tab: host };
  }
  return null;
}
