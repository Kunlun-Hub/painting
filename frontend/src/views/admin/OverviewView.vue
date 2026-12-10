<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, HttpError, type AdminStats, type AuditLogItem } from '@/api/client';

const stats = ref<AdminStats | null>(null);
const logs = ref<AuditLogItem[]>([]);
const error = ref('');

async function load(): Promise<void> {
  try {
    const [statsRes, logsRes] = await Promise.all([
      api.admin.stats(),
      api.admin.logs({ page: 1, size: 10 }),
    ]);
    stats.value = statsRes;
    logs.value = logsRes.items;
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '加载失败';
  }
}

function fmt(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

onMounted(load);
</script>

<template>
  <div>
    <div class="toolbar">
      <h2 class="title">概览</h2>
      <span class="spacer"></span>
      <button class="btn btn-sm" @click="load">刷新</button>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>

    <div class="stat-grid">
      <div class="stat">
        <div class="label">待审核</div>
        <div class="value">{{ stats?.pending ?? '—' }}</div>
      </div>
      <div class="stat">
        <div class="label">用户总数</div>
        <div class="value">{{ stats?.users ?? '—' }}</div>
      </div>
      <div class="stat">
        <div class="label">作品总数</div>
        <div class="value">{{ stats?.artworks ?? '—' }}</div>
      </div>
      <div class="stat">
        <div class="label">今日新增注册</div>
        <div class="value">{{ stats?.today ?? '—' }}</div>
      </div>
    </div>

    <h3 class="sub-title">最近 10 条审计记录</h3>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>时间</th>
            <th>操作人</th>
            <th>动作</th>
            <th>对象</th>
            <th>IP</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="log in logs" :key="log.id">
            <td>{{ fmt(log.created_at) }}</td>
            <td>{{ log.actor_nickname ?? (log.actor_id ?? '—') }}</td>
            <td><code>{{ log.action }}</code></td>
            <td>{{ log.target_type ?? '—' }} {{ log.target_id ?? '' }}</td>
            <td>{{ log.ip ?? '—' }}</td>
          </tr>
          <tr v-if="logs.length === 0">
            <td colspan="5" class="empty">暂无记录</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.title {
  font-size: 20px;
  font-weight: 800;
}
.sub-title {
  font-size: 15px;
  margin-bottom: 12px;
}
code {
  background: rgba(255, 255, 255, 0.06);
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
}
.empty {
  text-align: center;
  color: var(--muted);
  padding: 26px;
}
</style>
