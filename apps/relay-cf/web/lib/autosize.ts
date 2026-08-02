import { debounce } from 'ranuts';

/** 输入框自适应高度 (超过一行自动长高，上限见 CSS max-height)。 */
export function wireAutosize(id: string): void {
  const el = document.getElementById(id) as HTMLTextAreaElement | null;
  if (!el) return;
  const grow = debounce(() => {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, 16);
  el.addEventListener('input', () => grow());
}
