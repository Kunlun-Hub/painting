// 全局站点状态：健康检查结果跨组件共享
import { reactive } from 'vue';

export type HealthState = 'checking' | 'up' | 'down';

export const siteState = reactive({
  health: 'checking' as HealthState,
});
