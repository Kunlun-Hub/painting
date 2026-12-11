<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, HttpError, type AdminArtworkItem } from '@/api/client';
import { confirmAction } from '@/ui/confirm';
import { toast } from '@/ui/toast';

const items = ref<AdminArtworkItem[]>([]);
const total = ref(0);
const page = ref(1);
const size = 20;
const status = ref('');
const keyword = ref('');
const loading = ref(false);
const error = ref('');
const busyId = ref<number | null>(null);

const removing = ref<AdminArtworkItem | null>(null);
const removeNote = ref('');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.admin.artworks({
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

function openRemove(item: AdminArtworkItem): void {
  removing.value = item;
  removeNote.value = '';
}

async function submitRemove(): Promise<void> {
  if (!removing.value) return;
  busyId.value = removing.value.id;
  try {
    await api.admin.removeArtwork(removing.value.id, removeNote.value.trim() || undefined);
    toast('已下架');
    removing.value = null;
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyId.value = null;
  }
}

async function restore(item: AdminArtworkItem): Promise<void> {
  busyId.value = item.id;
  try {
    await api.admin.restoreArtwork(item.id);
    toast('已恢复发布');
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyId.value = null;
  }
}

/** 踢出抽象动物园：作品墙不受影响 */
async function kickZoo(item: AdminArtworkItem): Promise<void> {
  const ok = await confirmAction(`把「${item.title}」移出抽象动物园？\n\n作品本身仍会在作品墙正常展示。`, {
    confirmText: '移出动物园',
    danger: true,
  });
  if (!ok) return;
  busyId.value = item.id;
  try {
    await api.adminKickZoo(item.id);
    toast('已移出动物园');
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyId.value = null;
  }
}

/** 放回抽象动物园 */
async function restoreZoo(item: AdminArtworkItem): Promise<void> {
  busyId.value = item.id;
  try {
    await api.adminRestoreZoo(item.id);
    toast('已放回动物园');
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
        <h1>作品管理</h1>
      </div>
    </header>

    <div class="toolbar">
      <select v-model="status" @change="search">
        <option value="">全部状态</option>
        <option value="published">已发布</option>
        <option value="draft">草稿</option>
        <option value="removed">已下架</option>
      </select>
      <input v-model="keyword" type="search" placeholder="标题关键词" @keyup.enter="search" />
      <button class="btn btn-sm" @click="search">搜索</button>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>
    <div v-if="loading" class="alert">加载中…</div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>预览</th>
            <th>ID</th>
            <th>标题</th>
            <th>作者</th>
            <th>状态</th>
            <th>更新时间</th>
            <th>作品</th>
            <th>动物园</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td>
              <div class="thumb">
                <img
                  v-if="item.status !== 'draft' || status === 'draft'"
                  :src="`/api/artworks/${item.id}/image?thumb=1`"
                  :alt="item.title"
                  loading="lazy"
                />
                <span v-else class="no-img">—</span>
              </div>
            </td>
            <td>#{{ item.id }}</td>
            <td>{{ item.title }}</td>
            <td>{{ item.author ?? '—' }}</td>
            <td><span class="pill" :class="item.status">{{ item.status }}</span></td>
            <td>{{ fmt(item.updated_at) }}</td>
            <td>
              <button
                v-if="item.status !== 'removed'"
                class="btn btn-sm btn-danger"
                :disabled="busyId === item.id"
                @click="openRemove(item)"
              >
                下架
              </button>
              <button
                v-else
                class="btn btn-sm"
                :disabled="busyId === item.id"
                @click="restore(item)"
              >
                恢复
              </button>
            </td>
            <td>
              <button
                v-if="!item.zoo_blocked"
                class="btn btn-sm"
                :disabled="busyId === item.id"
                title="把涂鸦移出抽象动物园（作品墙不受影响）"
                @click="kickZoo(item)"
              >
                踢出动物园
              </button>
              <button
                v-else
                class="btn btn-sm"
                :disabled="busyId === item.id"
                title="允许该作品重新进入抽象动物园"
                @click="restoreZoo(item)"
              >
                放回动物园
              </button>
            </td>
          </tr>
          <tr v-if="items.length === 0">
            <td colspan="8" class="empty">暂无作品</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="pager">
      <button class="btn btn-sm" :disabled="page <= 1" @click="prev">上一页</button>
      <span>第 {{ page }} 页 / 共 {{ Math.max(1, Math.ceil(total / size)) }} 页（{{ total }} 条）</span>
      <button class="btn btn-sm" :disabled="page * size >= total" @click="next">下一页</button>
    </div>

    <div v-if="removing" class="modal-mask" @click.self="removing = null">
      <div class="modal-card">
        <h3>下架「{{ removing.title }}」</h3>
        <div class="field">
          <label>下架原因（可选，5-200 字会记录到审计日志）</label>
          <textarea v-model="removeNote" rows="3" />
        </div>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="removing = null">取消</button>
          <button class="btn btn-sm btn-danger" :disabled="busyId === removing.id" @click="submitRemove">
            确认下架
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.thumb {
  width: 64px;
  height: 40px;
  border-radius: 6px;
  overflow: hidden;
  background: var(--chip-bg);
  display: flex;
  align-items: center;
  justify-content: center;
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.no-img {
  color: var(--muted);
  font-size: 12px;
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
