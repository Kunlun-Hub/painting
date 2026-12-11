// 首屏前应用已保存的主题，避免亮色用户看到暗色闪屏。
// 必须作为外部脚本引入（生产 CSP 只允许 'self'，内联脚本会被拦截）。
try {
  var saved = localStorage.getItem('and888-theme');
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.dataset.theme = saved;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', saved === 'light' ? '#f4f0e8' : '#0b0a0d');
  }
} catch (e) {
  // 隐私模式下 localStorage 不可用，保持默认暗色
}