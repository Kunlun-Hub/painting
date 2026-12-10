<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, HttpError, type AdminUser } from '@/api/client';
import { toast } from '@/ui/toast';

const items = ref<AdminUser[]>([]);
const loading = ref(false);
const error = ref('');
const busyId = ref<number | null>(null);

const rejecting = ref<AdminUser | null>(null);
const rejectNote = ref('');
const banning = ref<AdminUser | null>(null);
const banNote = ref('');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.admin.users({ status: 'pending', page: 1, size: 50 });
    items.value = res.items;
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function approve(user: AdminUser): Promise<void> {
  busyId.value = user.id;
  try {
    await api.admin.approve(user.id);
    toast(`已通过 ${user.nickname}`);
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyId.value = null;
  }
}

function openReject(user: AdminUser): void {
  rejecting.value = user;
  rejectNote.value = '';
}

async function submitReject(): Promise<void> {
  if (!rejecting.value) return;
  const note = rejectNote.value.trim();
  if (note.length < 5 || note.length > 200) {
    toast('拒绝原因需 5-200 个字符');
    return;
  }
  busyId.value = rejecting.value.id;
  try {
    await api.admin.reject(rejecting.value.id, note);
    toast('已拒绝');
    rejecting.value = null;
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyId.value = null;
  }
}

function openBan(user: AdminUser): void {
  banning.value = user;
  banNote.value = '';
}

async function submitBan(): Promise<void> {
  if (!banning.value) return;
  const note = banNote.value.trim();
  if (note.length < 5 || note.length > 200) {
    toast('封禁原因需 5-200 个字符');
    return;
  }
  busyId.value = banning.value.id;
  try {
    await api.admin.ban(banning.value.id, note);
    toast('已封禁');
    banning.value = null;
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyId.value = null;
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
      <h2 class="title">待审核队列</h2>
      <span class="count">共 {{ items.length }} 个</span>
      <span class="spacer"></span>
      <button class="btn btn-sm" :disabled="loading" @click="load">刷新</button>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-else-if="loading" class="alert">加载中…</div>
    <div v-else-if="items.length === 0" class="alert success">没有待审核的申请，队列已清空。</div>

    <div v-else class="review-list">
      <article v-for="user in items" :key="user.id" class="review-card">
        <div class="head">
          <strong>{{ user.nickname }}</strong>
          <span class="pill pending">待审核</span>
        </div>
        <div class="row"><span class="k">邮箱</span><span class="v">{{ user.email }}</span></div>
        <div class="row"><span class="k">申请时间</span><span class="v">{{ fmt(user.created_at) }}</span></div>
        <div class="row"><span class="k">用户 ID</span><span class="v">#{{ user.id }}</span></div>
        <div class="actions">
          <button class="btn btn-sm btn-primary" :disabled="busyId === user.id" @click="approve(user)">
            通过
          </button>
          <button class="btn btn-sm btn-danger" :disabled="busyId === user.id" @click="openReject(user)">
            拒绝
          </button>
          <button class="btn btn-sm btn-danger" :disabled="busyId === user.id" @click="openBan(user)">
            封禁
          </button>
        </div>
      </article>
    </div>

    <!-- 拒绝弹窗 -->
    <div v-if="rejecting" class="modal-mask" @click.self="rejecting = null">
      <div class="modal-card">
        <h3>拒绝 {{ rejecting.nickname }} 的申请</h3>
        <div class="field">
          <label>拒绝原因（5-200 字，用户登录时能看到）</label>
          <textarea v-model="rejectNote" rows="3" />
        </div>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="rejecting = null">取消</button>
          <button class="btn btn-sm btn-danger" :disabled="busyId === rejecting.id" @click="submitReject">
            确认拒绝
          </button>
        </div>
      </div>
    </div>

    <!-- 封禁弹窗 -->
    <div v-if="banning" class="modal-mask" @click.self="banning = null">
      <div class="modal-card">
        <h3>封禁 {{ banning.nickname }}</h3>
        <div class="field">
          <label>封禁原因（5-200 字），封禁会立即踢下线</label>
          <textarea v-model="banNote" rows="3" />
        </div>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="banning = null">取消</button>
          <button class="btn btn-sm btn-danger" :disabled="busyId === banning.id" @click="submitBan">
            确认封禁
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.title {
  font-size: 20px;
  font-weight: 800;
}

.count {
  font-size: 13px;
  color: var(--muted);
}

.review-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 14px;
}

.review-card {
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 16px;
  background: rgba(255, 255, 255, 0.025);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  gap: 12px;
}

.k {
  color: var(--muted);
}

.v {
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
</style>
