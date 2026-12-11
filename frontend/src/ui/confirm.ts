import { reactive } from 'vue';

export interface ConfirmOptions {
  title?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface ConfirmState {
  open: boolean;
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  danger: boolean;
}

export const confirmState = reactive<ConfirmState>({
  open: false,
  title: '请确认',
  message: '',
  confirmText: '确定',
  cancelText: '取消',
  danger: false,
});

let resolver: ((value: boolean) => void) | null = null;

/** 打开确认框，返回用户选择；重复调用时旧的确认框按取消处理 */
export function confirmAction(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  if (resolver) {
    const previous = resolver;
    resolver = null;
    previous(false);
  }

  Object.assign(confirmState, {
    open: true,
    title: options.title ?? '请确认',
    message,
    confirmText: options.confirmText ?? '确定',
    cancelText: options.cancelText ?? '取消',
    danger: options.danger ?? false,
  });

  return new Promise<boolean>((resolve) => {
    resolver = resolve;
  });
}

export function settleConfirm(value: boolean): void {
  if (!confirmState.open) return;
  confirmState.open = false;
  const resolve = resolver;
  resolver = null;
  resolve?.(value);
}