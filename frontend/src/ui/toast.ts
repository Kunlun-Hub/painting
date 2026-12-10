// 轻量全局 toast，不引额外依赖
import { reactive } from 'vue';

export const toastState = reactive({
  message: '',
  visible: false,
});

let timer: ReturnType<typeof setTimeout> | null = null;

export function toast(message: string, duration = 2600): void {
  toastState.message = message;
  toastState.visible = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    toastState.visible = false;
  }, duration);
}
