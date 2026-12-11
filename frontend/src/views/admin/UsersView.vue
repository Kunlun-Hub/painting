<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, HttpError, type AdminUser } from '@/api/client';
import { toast } from '@/ui/toast';

const items = ref<AdminUser[]>([]);
const total = ref(0);
const page = ref(1);
const size = 20;
const status = ref('');
const keyword = ref('');
const loading = ref(false);
const error = ref('');
const busyId = ref<number | null>(null);

// 二次确认
const confirming = ref<{ user: AdminUser; action: 'ban' | 'unban' } | null>(null);
const confirmNote = ref('');

// 重置链接
const resetLink = ref<{ user: AdminUser; url: string } | null>(null);
const generating = ref<number | null>(null);

async function generateLink(user: AdminUser): Promise<void> {
  generating.value = user.id;
  try {
    const res = await api.admin.resetLink(user.id);
    resetLink.value = { user, url: res.url };
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '生成失败');
  } finally {
    generating.value = null;
  }
}

async function copyLink(): Promise<void> {
  if (!resetLink.value) return;
  try {
    await navigator.clipboard.writeText(resetLink.value.url);
    toast('链接已复制');
  } catch {
    toast('复制失败，请手动全选复制');
  }
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.admin.users({
      status: status.value || undefined,
      q: keyword.value.trim() || undefined,
      page: page.value,
      size,
    });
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

function ask(user: AdminUser, action: 'ban' | 'unban'): void {
  confirming.value = { user, action };
  confirmNote.value = '';
}

async function confirmAction(): Promise<void> {
  if (!confirming.value) return;
  const { user, action } = confirming.value;
  busyId.value = user.id;
  try {
    if (action === 'ban') {
      const note = confirmNote.value.trim();
      if (note.length < 5 || note.length > 200) {
        toast('封禁原因需 5-200 个字符');
        return;
      }
      await api.admin.ban(user.id, note);
      toast('已封禁，该用户会话已失效');
    } else {
      await api.admin.unban(user.id);
      toast('已解封');
    }
    confirming.value = null;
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
    <header class="page-head admin-head">
      <div>
        <span class="eyebrow">管理后台</span>
        <h1>用户管理</h1>
      </div>
    </header>

    <div class="toolbar">
      <select v-model="status" @change="search">
        <option value="">全部状态</option>
        <option value="pending">待审核</option>
        <option value="active">正常</option>
        <option value="rejected">已拒绝</option>
        <option value="banned">已封禁</option>
      </select>
      <input v-model="keyword" type="search" placeholder="邮箱或昵称" @keyup.enter="search" />
      <button class="btn btn-sm" @click="search">搜索</button>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-if="loading" class="alert">加载中…</div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>昵称</th>
            <th>邮箱</th>
            <th>角色</th>
            <th>状态</th>
            <th>注册时间</th>
            <th>备注</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="user in items" :key="user.id">
            <td>#{{ user.id }}</td>
            <td>{{ user.nickname }}</td>
            <td>{{ user.email }}</td>
            <td>{{ user.role === 'admin' ? '管理员' : '用户' }}</td>
            <td><span class="pill" :class="user.status">{{ user.status }}</span></td>
            <td>{{ fmt(user.created_at) }}</td>
            <td class="note">{{ user.review_note ?? '—' }}</td>
            <td>
              <button
                class="btn btn-sm"
                :disabled="generating === user.id"
                @click="generateLink(user)"
              >
                重置链接
              </button>
              <button
                v-if="user.status === 'active'"
                class="btn btn-sm btn-danger"
                :disabled="busyId === user.id"
                @click="ask(user, 'ban')"
              >
                封禁
              </button>
              <button
                v-else-if="user.status === 'banned'"
                class="btn btn-sm"
                :disabled="busyId === user.id"
                @click="ask(user, 'unban')"
              >
                解封
              </button>
            </td>
          </tr>
          <tr v-if="items.length === 0">
            <td colspan="8" class="empty">没有匹配的用户</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="pager">
      <button class="btn btn-sm" :disabled="page <= 1" @click="prev">上一页</button>
      <span>第 {{ page }} 页 / 共 {{ Math.max(1, Math.ceil(total / size)) }} 页（{{ total }} 条）</span>
      <button class="btn btn-sm" :disabled="page * size >= total" @click="next">下一页</button>
    </div>

    <div v-if="resetLink" class="modal-mask" @click.self="resetLink = null">
      <div class="modal-card">
        <h3>{{ resetLink.user.nickname }} 的一次性重置链接</h3>
        <p class="text">30 分钟内有效、只能使用一次。请通过安全渠道发给用户。</p>
        <div class="field">
          <label>链接</label>
          <input :value="resetLink.url" readonly @focus="($event.target as HTMLInputElement).select()" />
        </div>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="resetLink = null">关闭</button>
          <button class="btn btn-sm btn-primary" @click="copyLink">复制链接</button>
        </div>
      </div>
    </div>

    <div v-if="confirming" class="modal-mask" @click.self="confirming = null">
      <div class="modal-card">
        <h3>
          {{ confirming.action === 'ban' ? '封禁' : '解封' }} {{ confirming.user.nickname }}
        </h3>
        <div v-if="confirming.action === 'ban'" class="field">
          <label>封禁原因（5-200 字，会记录到审计日志）</label>
          <textarea v-model="confirmNote" rows="3" />
        </div>
        <p v-else class="text">确认恢复该用户的正常访问权限？</p>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="confirming = null">取消</button>
          <button
            class="btn btn-sm"
            :class="confirming.action === 'ban' ? 'btn-danger' : 'btn-primary'"
            :disabled="busyId === confirming.user.id"
            @click="confirmAction"
          >
            确认
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.note {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
}
.empty {
  text-align: center;
  color: var(--muted);
  padding: 26px;
}
.muted {
  color: var(--muted);
}
.pager {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 14px;
  font-size: 13px;
  color: var(--muted);
}
td .btn + .btn {
  margin-left: 6px;
}
.text {
  font-size: 14px;
  color: var(--muted);
}
</style>
