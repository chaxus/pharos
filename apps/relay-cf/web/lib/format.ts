/** 纯文本格式化工具 (无 DOM/框架依赖)。 */

/** 长路径截尾：只保留末尾 32 字符，前面加省略号。 */
export const shortPath = (p: string): string => (p.length > 34 ? '…' + p.slice(-32) : p);

/** 相对时间：1s/5m/3h/2d。 */
export function ago(ts: number): string {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
