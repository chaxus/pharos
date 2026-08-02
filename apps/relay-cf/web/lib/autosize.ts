import { debounce } from 'ranuts';

/** Grow a textarea with its content; the ceiling comes from CSS max-height. */
export function wireAutosize(el: HTMLTextAreaElement | null): void {
  if (!el) return;
  const grow = debounce(() => {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, 16);
  el.addEventListener('input', () => grow());
}
