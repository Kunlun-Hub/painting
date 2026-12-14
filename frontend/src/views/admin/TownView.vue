<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import {
  api,
  HttpError,
  type AdminTownOverviewResponse,
  type TownBillboardOrder,
  type TownBillboardSlot,
} from '@/api/client';
import { toast } from '@/ui/toast';

const data = ref<AdminTownOverviewResponse | null>(null);
const loading = ref(false);
const error = ref('');
const activeTab = ref<'pending' | 'slots' | 'notices'>('pending');
const busyKey = ref<string | null>(null);

// 驳回申请弹窗
const rejectingOrder = ref<TownBillboardOrder | null>(null);
const rejectNote = ref('');

// 直投商业/官方广告弹窗
const directSlot = ref<TownBillboardSlot | null>(null);
const directBusy = ref(false);
const directForm = reactive({
  content_type: 'custom' as 'custom' | 'artwork',
  artwork_id: '',
  title: '',
  subtitle: '',
  badge: '官方推荐',
  bg_color: '#1a1b2e',
  accent_color: '#e8734a',
  link_url: '',
  duration_days: 7,
  image_base64: '',
});

const ZONE_LABELS: Record<string, string> = {
  plaza: '中心广场',
  avenue: '商业大道',
  gallery: '美术馆前',
  arcade: '游戏街区',
  park: '公园长廊',
};

const TIER_LABELS: Record<string, string> = {
  mega: 'LED 巨屏',
  large: '大道灯箱',
  standard: '街区展板',
  poster: '公园海报',
};

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    data.value = await api.admin.town.overview();
  } catch (err) {
    error.value = err instanceof HttpError ? err.message : '加载街区管理数据失败';
  } finally {
    loading.value = false;
  }
}

async function approveOrder(order: TownBillboardOrder): Promise<void> {
  busyKey.value = `approve-${order.id}`;
  try {
    await api.admin.town.approveOrder(order.id);
    toast(`已审核通过「${order.title}」，广告已实时上架`);
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyKey.value = null;
  }
}

function openReject(order: TownBillboardOrder): void {
  rejectingOrder.value = order;
  rejectNote.value = '';
}

async function submitReject(): Promise<void> {
  if (!rejectingOrder.value) return;
  busyKey.value = `reject-${rejectingOrder.value.id}`;
  try {
    const res = await api.admin.town.rejectOrder(
      rejectingOrder.value.id,
      rejectNote.value.trim() || undefined,
    );
    toast(`已驳回申请，自动退回 ${res.refunded} 币`);
    rejectingOrder.value = null;
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '驳回失败');
  } finally {
    busyKey.value = null;
  }
}

function openDirect(slot: TownBillboardSlot): void {
  directSlot.value = slot;
  directForm.content_type = 'custom';
  directForm.artwork_id = '';
  directForm.title = slot.order?.title ?? '';
  directForm.subtitle = slot.order?.subtitle ?? '';
  directForm.badge = slot.order?.badge || '官方推荐';
  directForm.bg_color = slot.order?.bg_color || '#1a1b2e';
  directForm.accent_color = slot.order?.accent_color || '#e8734a';
  directForm.link_url = slot.order?.link_url ?? '';
  directForm.duration_days = slot.duration_days;
  directForm.image_base64 = '';
}

function handleDirectFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 4.5 * 1024 * 1024) {
    toast('图片不能超过 4.5MB');
    input.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      directForm.image_base64 = reader.result;
    }
  };
  reader.readAsDataURL(file);
}

async function submitDirect(): Promise<void> {
  if (!directSlot.value) return;
  if (!directForm.title.trim()) {
    toast('请填写广告标题');
    return;
  }
  directBusy.value = true;
  try {
    await api.admin.town.directBillboard(directSlot.value.id, {
      content_type: directForm.content_type,
      artwork_id:
        directForm.content_type === 'artwork'
          ? Number.parseInt(directForm.artwork_id, 10)
          : undefined,
      title: directForm.title.trim(),
      subtitle: directForm.subtitle.trim(),
      badge: directForm.badge.trim(),
      bg_color: directForm.bg_color,
      accent_color: directForm.accent_color,
      link_url: directForm.link_url.trim() || undefined,
      duration_days: directForm.duration_days,
      image_base64:
        directForm.content_type === 'custom' ? directForm.image_base64 || undefined : undefined,
    });
    toast(`已向「${directSlot.value.name}」直投广告并广播全街区`);
    directSlot.value = null;
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '投放失败');
  } finally {
    directBusy.value = false;
  }
}

async function clearSlot(slot: TownBillboardSlot): Promise<void> {
  busyKey.value = `clear-${slot.id}`;
  try {
    await api.admin.town.clearBillboard(slot.id);
    toast(`已下架「${slot.name}」当前投放`);
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '下架失败');
  } finally {
    busyKey.value = null;
  }
}

async function deleteNotice(id: number): Promise<void> {
  busyKey.value = `notice-${id}`;
  try {
    await api.admin.town.deleteNotice(id);
    toast('已删除该便利贴');
    await load();
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '删除失败');
  } finally {
    busyKey.value = null;
  }
}

function fmt(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

onMounted(load);
</script>

<template>
  <div>
    <header class="page-head admin-head">
      <div>
        <span class="eyebrow">管理后台</span>
        <h1>2D 像素街区管理</h1>
        <p class="sub">审核用户认领广告、管理员直投商业/官方广告牌、清理社区公告便签</p>
      </div>
      <div class="side">
        <RouterLink to="/town" class="btn btn-sm">前往街区 ↗</RouterLink>
        <button class="btn btn-sm" :disabled="loading" @click="load">刷新</button>
      </div>
    </header>

    <div v-if="error" class="alert error">{{ error }}</div>

    <div v-if="data" class="stat-grid town-kpi-grid">
      <div class="stat">
        <div class="label">总广告位</div>
        <div class="value">{{ data.stats.totalSlots }}</div>
      </div>
      <div class="stat">
        <div class="label">当前在投</div>
        <div class="value">{{ data.stats.activeSlots }}</div>
      </div>
      <div class="stat">
        <div class="label">待审认领</div>
        <div class="value" :style="data.stats.pendingOrders > 0 ? 'color: var(--accent)' : ''">
          {{ data.stats.pendingOrders }}
        </div>
      </div>
      <div class="stat">
        <div class="label">累计曝光</div>
        <div class="value">{{ data.stats.totalImpressions }}</div>
      </div>
      <div class="stat">
        <div class="label">累计点击</div>
        <div class="value">{{ data.stats.totalClicks }}</div>
      </div>
      <div class="stat">
        <div class="label">平均点击率 CTR</div>
        <div class="value">{{ data.stats.ctr }}%</div>
      </div>
    </div>

    <div class="toolbar">
      <button
        class="btn btn-sm"
        :class="{ 'btn-primary': activeTab === 'pending' }"
        @click="activeTab = 'pending'"
      >
        待审核认领 ({{ data?.pendingOrders.length ?? 0 }})
      </button>
      <button
        class="btn btn-sm"
        :class="{ 'btn-primary': activeTab === 'slots' }"
        @click="activeTab = 'slots'"
      >
        广告位管理 ({{ data?.slots.length ?? 18 }})
      </button>
      <button
        class="btn btn-sm"
        :class="{ 'btn-primary': activeTab === 'notices' }"
        @click="activeTab = 'notices'"
      >
        公告板管理 ({{ data?.notices.length ?? 0 }})
      </button>
    </div>

    <!-- Tab 1: 待审核认领 -->
    <template v-if="activeTab === 'pending' && data">
      <div v-if="data.pendingOrders.length === 0" class="alert success">
        当前没有待审核的广告位认领申请。
      </div>
      <div v-else class="pending-list">
        <article v-for="ord in data.pendingOrders" :key="ord.id" class="pending-card">
          <div class="pending-thumb" :style="{ background: ord.bg_color }">
            <img v-if="ord.image_url" :src="ord.image_url" :alt="ord.title" />
            <span v-else class="pending-thumb-text">{{ ord.title }}</span>
          </div>
          <div class="pending-body">
            <div class="pending-top">
              <strong>{{ ord.title }}</strong>
              <code>{{ ord.slot_name || ord.slot_id }}</code>
              <span class="pill pending">{{ ord.cost_coins }} 币</span>
            </div>
            <p v-if="ord.subtitle" class="muted-line">{{ ord.subtitle }}</p>
            <p class="muted-line">
              申请人：{{ ord.owner_nickname || `#${ord.user_id}` }} ·
              类型：{{ ord.content_type === 'artwork' ? `绑定作品 #${ord.artwork_id}` : '自定义图文' }} ·
              提交于 {{ fmt(ord.created_at) }}
            </p>
            <p v-if="ord.link_url" class="muted-line">
              外链/跳转：<code>{{ ord.link_url }}</code>
            </p>
            <div class="pending-actions">
              <button
                class="btn btn-sm btn-primary"
                :disabled="busyKey !== null"
                @click="approveOrder(ord)"
              >审核通过并上架</button>
              <button
                class="btn btn-sm btn-danger"
                :disabled="busyKey !== null"
                @click="openReject(ord)"
              >驳回并退币</button>
            </div>
          </div>
        </article>
      </div>
    </template>

    <!-- Tab 2: 18 块广告位管理 -->
    <template v-if="activeTab === 'slots' && data">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>点位名称</th>
              <th>区域 / 规格</th>
              <th>当前状态</th>
              <th>曝光 / 点击</th>
              <th>截止时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="slot in data.slots" :key="slot.id">
              <td>
                <strong>{{ slot.name }}</strong>
                <div class="sub-code"><code>{{ slot.id }}</code> · {{ slot.price_coins }}币/{{ slot.duration_days }}天</div>
              </td>
              <td>{{ ZONE_LABELS[slot.zone] ?? slot.zone }} · {{ TIER_LABELS[slot.tier] ?? slot.tier }}</td>
              <td>
                <template v-if="slot.order">
                  <span class="pill active">在投</span>
                  <div class="sub-code">{{ slot.order.title }} ({{ slot.order.source === 'admin_direct' ? '官方直投' : slot.order.owner_nickname || '用户' }})</div>
                </template>
                <span v-else class="pill">空置</span>
              </td>
              <td>
                {{ slot.order ? `${slot.order.impressions} / ${slot.order.clicks}` : '—' }}
              </td>
              <td>{{ slot.order ? fmt(slot.order.ends_at) : '—' }}</td>
              <td>
                <div class="row-actions">
                  <button class="btn btn-sm btn-primary" @click="openDirect(slot)">直接投放</button>
                  <button
                    v-if="slot.order"
                    class="btn btn-sm btn-danger"
                    :disabled="busyKey !== null"
                    @click="clearSlot(slot)"
                  >下架</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- Tab 3: 公告板管理 -->
    <template v-if="activeTab === 'notices' && data">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>作者</th>
              <th>便利贴内容</th>
              <th>发布时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="data.notices.length === 0">
              <td colspan="5" class="empty">暂无社区便利贴</td>
            </tr>
            <tr v-for="n in data.notices" :key="n.id">
              <td>#{{ n.id }}</td>
              <td>{{ n.nickname }}</td>
              <td style="white-space: normal; max-width: 380px">{{ n.content }}</td>
              <td>{{ fmt(n.created_at) }}</td>
              <td>
                <button
                  class="btn btn-sm btn-danger"
                  :disabled="busyKey !== null"
                  @click="deleteNotice(n.id)"
                >删除</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- 驳回弹窗 -->
    <div v-if="rejectingOrder" class="modal-mask" @click.self="rejectingOrder = null">
      <div class="modal-box">
        <h3>驳回广告申请：{{ rejectingOrder.title }}</h3>
        <p class="muted-line" style="margin: 6px 0 12px">
          驳回后将自动向申请人钱包全额退回 {{ rejectingOrder.cost_coins }} 虚拟币。
        </p>
        <textarea
          v-model="rejectNote"
          class="admin-textarea"
          rows="3"
          maxlength="200"
          placeholder="可选填写驳回理由（将展示给申请人）"
        />
        <div class="modal-foot">
          <button class="btn btn-sm" @click="rejectingOrder = null">取消</button>
          <button class="btn btn-sm btn-danger" :disabled="busyKey !== null" @click="submitReject">
            确认驳回并退币
          </button>
        </div>
      </div>
    </div>

    <!-- 管理员直投弹窗 -->
    <div v-if="directSlot" class="modal-mask" @click.self="directSlot = null">
      <div class="modal-box wide">
        <h3>直投广告：{{ directSlot.name }}</h3>
        <p class="muted-line" style="margin: 4px 0 12px">
          直投将立即替换该点位现有在投内容，并实时广播至 2D 街区所有在线访客。
        </p>

        <div class="toolbar" style="margin-bottom: 12px">
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': directForm.content_type === 'custom' }"
            @click="directForm.content_type = 'custom'"
          >自定义图文/外链</button>
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': directForm.content_type === 'artwork' }"
            @click="directForm.content_type = 'artwork'"
          >绑定已发布作品 ID</button>
        </div>

        <form class="form-grid" @submit.prevent="submitDirect">
          <div v-if="directForm.content_type === 'artwork'" class="field-row">
            <label>已发布作品 ID</label>
            <input v-model="directForm.artwork_id" class="admin-input" type="number" min="1" required />
          </div>
          <div v-else class="field-row">
            <label>上传图片（可选，自动转为 WebP ≤ 800px）</label>
            <input type="file" accept="image/png,image/jpeg,image/webp" class="admin-input" @change="handleDirectFile" />
          </div>

          <div class="field-row">
            <label>主标题（必填）</label>
            <input v-model="directForm.title" class="admin-input" maxlength="36" required />
          </div>

          <div class="field-row">
            <label>副标题</label>
            <input v-model="directForm.subtitle" class="admin-input" maxlength="64" />
          </div>

          <div class="field-two">
            <div class="field-row">
              <label>角标徽章</label>
              <input v-model="directForm.badge" class="admin-input" maxlength="12" />
            </div>
            <div class="field-row">
              <label>投放天数（1-365）</label>
              <input v-model.number="directForm.duration_days" class="admin-input" type="number" min="1" max="365" />
            </div>
          </div>

          <div class="field-row">
            <label>点击跳转链接（可选，https:// / http:// / 站内 / 路径）</label>
            <input v-model="directForm.link_url" class="admin-input" maxlength="300" placeholder="例如：/hall 或 https://example.com" />
          </div>

          <div class="field-two">
            <div class="field-row">
              <label>背景色</label>
              <input v-model="directForm.bg_color" type="color" class="admin-input color-in" />
            </div>
            <div class="field-row">
              <label>强调色</label>
              <input v-model="directForm.accent_color" type="color" class="admin-input color-in" />
            </div>
          </div>

          <div class="modal-foot">
            <button type="button" class="btn btn-sm" @click="directSlot = null">取消</button>
            <button type="submit" class="btn btn-sm btn-primary" :disabled="directBusy">
              {{ directBusy ? '投放中…' : '立即上架投放' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.town-kpi-grid {
  grid-template-columns: repeat(3, 1fr);
}

.pending-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pending-card {
  display: grid;
  grid-template-columns: 180px 1fr;
  gap: 16px;
  padding: 14px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--panel-soft);
}

.pending-thumb {
  height: 112px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
}

.pending-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pending-thumb-text {
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  text-align: center;
}

.pending-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}

.muted-line {
  font-size: 12.5px;
  color: var(--muted);
  margin-bottom: 4px;
}

.pending-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.sub-code {
  font-size: 11.5px;
  color: var(--muted);
  margin-top: 3px;
}

.row-actions {
  display: flex;
  gap: 6px;
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: var(--mask);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.modal-box {
  width: 100%;
  max-width: 460px;
  max-height: 88vh;
  overflow-y: auto;
  padding: 20px;
  border-radius: 14px;
  background: var(--panel-solid);
  border: 1px solid var(--line-strong);
}

.modal-box.wide {
  max-width: 560px;
}

.field-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}

.field-row label {
  font-size: 12px;
  color: var(--ink-2);
}

.field-two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.admin-input,
.admin-textarea {
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
}

.color-in {
  height: 36px;
  padding: 3px;
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

@media (max-width: 760px) {
  .town-kpi-grid {
    grid-template-columns: 1fr 1fr;
  }
  .pending-card {
    grid-template-columns: 1fr;
  }
}
</style>
