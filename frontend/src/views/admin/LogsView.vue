<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, HttpError, type AuditLogItem } from '@/api/client';

const items = ref<AuditLogItem[]>([]);
const total = ref(0);
const page = ref(1);
const size = 30;
const action = ref('');
const loading = ref(false);
const error = ref('');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.admin.logs({ action: action.value.trim() || undefined, page: page.value, size });
    items.value = res.items;
    total.value = res.total;
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function search(): void {
  page.value = 1;
  void load();
}

function prev(): void {
  if (page.value > 1) {
    page.value -= 1;
    void load();
  }
}

function next(): void {
  if (page.value * size < total.value) {
    page.value += 1;
    void load();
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
      <h2 class="title">审计日志</h2>
      <span class="spacer"></span>
      <input v-model="action" type="search" placeholder="按动作筛选，如 admin.user" @keyup.enter="search" />
      <button class="btn btn-sm" @click="search">筛选</button>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-if="loading" class="alert">加载中…</div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>时间</th>
            <th>操作人</th>
            <th>动作</th>
            <th>对象</th>
            <th>详情</th>
            <th>IP</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="log in items" :key="log.id">
            <td>{{ fmt(log.created_at) }}</td>
            <td>{{ log.actor_nickname ?? (log.actor_id ?? '—') }}</td>
            <td><code>{{ log.action }}</code></td>
            <td>{{ log.target_type ?? '—' }} {{ log.target_id ?? '' }}</td>
            <td class="detail">{{ log.detail ?? '—' }}</td>
            <td>{{ log.ip ?? '—' }}</td>
          </tr>
          <tr v-if="items.length === 0">
            <td colspan="6" class="empty">暂无记录</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="pager">
      <button class="btn btn-sm" :disabled="page <= 1" @click="prev">上一页</button>
      <span>第 {{ page }} 页 / 共 {{ Math.max(1, Math.ceil(total / size)) }} 页（{{ total }} 条）</span>
      <button class="btn btn-sm" :disabled="page * size >= total" @click="next">下一页</button>
    </div>
  </div>
</template>

<style scoped>
.title {
  font-size: 20px;
  font-weight: 800;
}
code {
  background: rgba(255, 255, 255, 0.06);
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 12px;
}
.detail {
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
}
.empty {
  text-align: center;
  color: var(--muted);
  padding: 26px;
}
.pager {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 14px;
  font-size: 13px;
  color: var(--muted);
}
</style>
