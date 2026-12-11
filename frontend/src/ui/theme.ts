import { ref, watch } from 'vue';

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'and888-theme';

function savedTheme(): Theme {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // 隐私模式下 localStorage 不可用，使用默认
  }
  return 'dark';
}

/** 全站主题：展厅默认暗色，可切换为亮色纸本 */
export const theme = ref<Theme>(savedTheme());

const THEME_COLOR: Record<Theme, string> = {
  dark: '#0b0a0d',
  light: '#f4f0e8',
};

function apply(value: Theme): void {
  document.documentElement.dataset.theme = value;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[value]);
}

apply(theme.value);

watch(theme, (value) => {
  apply(value);
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // 忽略存储失败
  }
});

export function toggleTheme(): void {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
}
