<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { toast } from '@/ui/toast';
import AppIcon from '@/components/AppIcon.vue';

interface MineItem {
  id: number;
  title: string;
  status: 'draft' | 'published' | 'removed';
  has_image: boolean;
  in_zoo: boolean;
  zoo_blocked: boolean;
  created_at: number;
  updated_at: number;
}

const router = useRouter();
const items = ref<MineItem[]>([]);
const loading = ref(true);
const error = ref('');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.myArtworks();
    items.value = res.items;
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

// ---------- 私人展厅公开开关 ----------
const hallPublic = ref(false);
const hallPublicLoading = ref(true);
const hallPublicBusy = ref(false);

async function loadHallSettings(): Promise<void> {
  hallPublicLoading.value = true;
  try {
    const res = await api.hallSettings();
    hallPublic.value = res.hall_public;
  } catch {
    // 设置加载失败不影响作品列表，保持默认「私密」
  } finally {
    hallPublicLoading.value = false;
  }
}

async function toggleHallPublic(): Promise<void> {
  if (hallPublicLoading.value || hallPublicBusy.value) return;
  const next = !hallPublic.value;
  hallPublicBusy.value = true;
  try {
    const res = await api.updateHallSettings(next);
    hallPublic.value = res.hall_public;
    toast(res.hall_public ? '私人展厅已公开' : '私人展厅已设为私密');
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '设置失败，请稍后再试');
  } finally {
    hallPublicBusy.value = false;
  }
}

async function publish(item: MineItem): Promise<void> {
  try {
    await api.publishArtwork(item.id);
    toast('已发布');
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '发布失败');
  }
}

// ---------- 抽象动物园开关 ----------
const zooBusy = ref<number | null>(null);

async function toggleZoo(item: MineItem): Promise<void> {
  if (zooBusy.value === item.id) return;
  zooBusy.value = item.id;
  try {
    const res = await api.setZooMembership(item.id, !item.in_zoo);
    item.in_zoo = res.in_zoo;
    toast(res.in_zoo ? '已加入抽象动物园' : '已退出抽象动物园');
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    zooBusy.value = null;
  }
}

// ---------- 下架（可恢复） ----------
async function unpublish(item: MineItem): Promise<void> {
  try {
    await api.unpublishArtwork(item.id);
    toast('已下架');
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '下架失败');
  }
}

// ---------- 恢复上架 ----------
async function restore(item: MineItem): Promise<void> {
  try {
    await api.restoreArtwork(item.id);
    toast('已重新上架');
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '恢复失败');
  }
}

// ---------- 彻底删除（双重确认） ----------
const purgeTarget = ref<MineItem | null>(null);
const purgeInput = ref('');
const purging = ref(false);

function openPurge(item: MineItem): void {
  purgeTarget.value = item;
  purgeInput.value = '';
}

function closePurge(): void {
  purgeTarget.value = null;
  purgeInput.value = '';
}

const purgeMatched = computed(
  () => Boolean(purgeTarget.value) && purgeInput.value.trim() === purgeTarget.value!.title.trim(),
);

async function confirmPurge(): Promise<void> {
  if (!purgeTarget.value || !purgeMatched.value) return;
  purging.value = true;
  try {
    await api.purgeArtwork(purgeTarget.value.id, purgeInput.value.trim());
    toast('作品已彻底删除');
    closePurge();
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '删除失败');
  } finally {
    purging.value = false;
  }
}

function fmt(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

const labels: Record<MineItem['status'], string> = {
  draft: '草稿',
  published: '已发布',
  removed: '已下架',
};

onMounted(() => {
  void load();
  void loadHallSettings();
});
</script>

<template>
  <div class="wrap view">
    <header class="page-head">
      <div>
        <span class="eyebrow">创作档案</span>
        <h1>我的作品</h1>
        <p v-if="!loading && !error" class="sub">共 {{ items.length }} 件</p>
      </div>
      <div class="side">
        <button class="btn" @click="router.push('/hall/mine')">3D 展厅</button>
        <button class="btn btn-primary" @click="router.push('/studio')">再画一幅</button>
      </div>
    </header>

    <section class="hall-setting" aria-label="私人展厅设置">
      <div class="hall-setting-text">
        <span class="eyebrow">展厅设置</span>
        <h2>公开私人展厅</h2>
        <p>
          开启后，其他用户在公共展厅查看你的作品时，可以直接进入你的私人展厅；关闭后只能通过邀请链接参观。
        </p>
      </div>
      <button
        class="hall-switch"
        type="button"
        role="switch"
        :aria-checked="hallPublic"
        :disabled="hallPublicLoading || hallPublicBusy"
        @click="toggleHallPublic"
      >
        <span class="hall-switch-track" aria-hidden="true"><span class="hall-switch-thumb"></span></span>
        <span class="hall-switch-text">
          {{ hallPublicLoading ? '读取中…' : hallPublic ? '已公开' : '私密' }}
        </span>
      </button>
    </section>

    <p v-if="error" class="alert error">{{ error }}</p>
    <p v-else-if="loading" class="alert notice">加载中…</p>
    <div v-else-if="items.length === 0" class="empty">
      <AppIcon name="pen" :size="26" class="big" />
      <div>还没有作品</div>
      <button class="btn btn-primary btn-sm" @click="router.push('/studio')">去创作</button>
    </div>

    <div v-else class="list">
      <article v-for="item in items" :key="item.id" class="item">
        <div class="thumb">
          <img
            v-if="item.has_image && item.status !== 'removed'"
            :src="`/api/artworks/${item.id}/image?thumb=1`"
            :alt="item.title"
            loading="lazy"
          />
          <span v-else class="no-img">{{ item.status === 'removed' ? '已下架' : '无图' }}</span>
        </div>
        <div class="info">
          <h3>{{ item.title }}</h3>
          <div class="meta">
            <span class="pill" :class="item.status">{{ labels[item.status] }}</span>
            <span>{{ fmt(item.updated_at) }}</span>
            <!-- 动物园状态 -->
            <span
              v-if="item.zoo_blocked"
              class="zoo-tag blocked"
              title="已被管理员移出抽象动物园"
            >动物园·已移除</span>
            <button
              v-else-if="item.status === 'published'"
              class="zoo-tag"
              :class="{ on: item.in_zoo }"
              :disabled="zooBusy === item.id"
              :title="item.in_zoo ? '点击退出抽象动物园' : '点击加入抽象动物园'"
              @click="toggleZoo(item)"
            >
              动物园 · {{ item.in_zoo ? '已加入' : '未加入' }}
            </button>
          </div>
        </div>
        <div class="act">
          <button
            v-if="item.status === 'published'"
            class="btn btn-sm"
            @click="router.push(`/artwork/${item.id}`)"
          >
            查看
          </button>

          <!-- 草稿 -->
          <template v-if="item.status === 'draft'">
            <button class="btn btn-sm" @click="router.push(`/studio?id=${item.id}`)">编辑</button>
            <button class="btn btn-sm btn-primary" @click="publish(item)">发布</button>
          </template>

          <!-- 已发布 -->
          <template v-else-if="item.status === 'published'">
            <button class="btn btn-sm" @click="router.push(`/studio?id=${item.id}`)">编辑</button>
            <button class="btn btn-sm" @click="unpublish(item)">下架</button>
          </template>

          <!-- 已下架 -->
          <template v-else>
            <button class="btn btn-sm btn-primary" @click="restore(item)">重新上架</button>
            <button class="btn btn-sm btn-danger" @click="openPurge(item)">彻底删除</button>
          </template>
        </div>
      </article>
    </div>

    <!-- 彻底删除确认弹窗：必须输入完整标题 -->
    <div v-if="purgeTarget" class="modal-mask" @click.self="closePurge">
      <div class="modal-card danger-card">
        <h3>彻底删除「{{ purgeTarget.title }}」</h3>

        <div class="danger-notice">
          <strong>此操作不可恢复</strong>
          <span>作品记录与图片文件将被永久删除。</span>
        </div>

        <div class="field">
          <label>请输入作品标题以确认：<code>{{ purgeTarget.title }}</code></label>
          <input
            v-model="purgeInput"
            type="text"
            :placeholder="purgeTarget.title"
            autocomplete="off"
            @keyup.enter="confirmPurge"
          />
        </div>

        <div class="modal-actions">
          <button class="btn btn-sm" @click="closePurge">取消</button>
          <button
            class="btn btn-sm btn-danger"
            :disabled="!purgeMatched || purging"
            @click="confirmPurge"
          >
            {{ purging ? '删除中…' : '确认彻底删除' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.view {
  padding-bottom: 60px;
}

/* 私人展厅公开开关 */
.hall-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 22px;
  padding: 18px 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel-soft);
}

.hall-setting-text {
  min-width: 0;
}

.hall-setting-text h2 {
  margin: 5px 0 6px;
  font-size: 15px;
  font-weight: 600;
}

.hall-setting-text p {
  max-width: 62ch;
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.7;
}

.hall-switch {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.hall-switch:disabled {
  opacity: 0.55;
  cursor: wait;
}

.hall-switch-track {
  position: relative;
  width: 42px;
  height: 24px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--chip-bg);
  transition: background 0.18s, border-color 0.18s;
}

.hall-switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--muted);
  transition: transform 0.18s, background 0.18s;
}

.hall-switch[aria-checked='true'] .hall-switch-track {
  border-color: rgba(77, 201, 138, 0.45);
  background: rgba(77, 201, 138, 0.16);
}

.hall-switch[aria-checked='true'] .hall-switch-thumb {
  background: var(--ok-fg);
  transform: translateX(18px);
}

.hall-switch[aria-checked='true'] .hall-switch-text {
  color: var(--ok-fg);
}

@media (max-width: 720px) {
  .hall-setting {
    align-items: flex-start;
    flex-direction: column;
    gap: 14px;
  }
}

.list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.item {
  display: flex;
  align-items: center;
  gap: 16px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 12px 16px;
  background: var(--panel-soft);
}
.thumb {
  width: 96px;
  height: 60px;
  border-radius: 8px;
  overflow: hidden;
  background: var(--chip-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.no-img {
  font-size: 12px;
  color: var(--muted);
}
.info {
  flex: 1;
  min-width: 0;
}
.info h3 {
  font-size: 15px;
  margin-bottom: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta {
  display: flex;
  gap: 12px;
  align-items: center;
  font-size: 12px;
  color: var(--muted);
}
.muted {
  color: var(--muted);
  font-size: 13px;
}

/* 动物园开关 */
.zoo-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11.5px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--faint);
  font-family: inherit;
  cursor: pointer;
  transition: 0.18s;
}
.zoo-tag:hover:not(:disabled) { border-color: var(--line-strong); color: var(--ink-2); }
.zoo-tag.on {
  color: var(--ok-fg);
  border-color: rgba(77, 201, 138, 0.35);
  background: rgba(77, 201, 138, 0.08);
}
.zoo-tag.blocked {
  color: var(--danger-fg);
  border-color: rgba(224, 92, 92, 0.3);
  background: rgba(224, 92, 92, 0.08);
  cursor: default;
}
.zoo-tag:disabled { opacity: 0.5; cursor: wait; }

/* 彻底删除确认弹窗 */
.danger-card {
  border-color: rgba(224, 92, 92, 0.35);
}

.danger-notice {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  margin-bottom: 16px;
  border-radius: 10px;
  border: 1px solid rgba(224, 92, 92, 0.35);
  background: rgba(224, 92, 92, 0.08);
  font-size: 12.5px;
  color: var(--danger-fg);
  line-height: 1.6;
}

.danger-notice strong {
  font-size: 13px;
  color: var(--danger-strong);
}

.danger-card code {
  background: var(--chip-bg);
  padding: 1px 6px;
  border-radius: 4px;
  color: var(--ink);
  font-size: 12px;
}
</style>
