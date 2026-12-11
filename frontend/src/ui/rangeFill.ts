import type { Directive } from 'vue';

const listeners = new WeakMap<HTMLInputElement, () => void>();

/** 把当前值换算成百分比，供轨道渐变使用 */
function setFill(el: HTMLInputElement): void {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const value = Number(el.value || 0);
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--range-fill', `${Math.max(0, Math.min(100, percent))}%`);
}

/**
 * 自定义 range 滑块的已填充轨道。
 * 浏览器无法只靠 CSS 根据当前值绘制填充比例，这里在 input 事件里写入 --range-fill。
 */
export const vRangeFill: Directive<HTMLInputElement> = {
  mounted(el) {
    const update = (): void => setFill(el);
    listeners.set(el, update);
    setFill(el);
    el.addEventListener('input', update);
  },
  updated(el) {
    setFill(el);
  },
  unmounted(el) {
    const update = listeners.get(el);
    if (update) el.removeEventListener('input', update);
    listeners.delete(el);
  },
};