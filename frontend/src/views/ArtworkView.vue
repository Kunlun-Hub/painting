<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError, type CommentItem, type VoteState } from '@/api/client';
import { authState } from '@/state/auth';
import { openAuth } from '@/ui/authModal';
import { toast } from '@/ui/toast';

const route = useRoute();
const router = useRouter();

interface Detail {
  id: number;
  title: string;
  author: string;
  status: 'draft' | 'published' | 'removed';
  is_owner: boolean;
  canvas_json: unknown;
  like_count: number;
  dislike_count: number;
  favorite_count: number;
  liked: boolean;
  disliked: boolean;
  favorited: boolean;
  like_remaining: number;
  dislike_remaining: number;
  daily_limit: number;
  created_at: number;
  updated_at: number;
}

const artwork = ref<Detail | null>(null);
const loading = ref(true);
const error = ref('');
const errorCode = ref('');
const busyLike = ref(false);
const busyDislike = ref(false);
const busyFav = ref(false);
const showShare = ref(false);

// ---------- 评论 ----------
const comments = ref<CommentItem[]>([]);
const commentTotal = ref(0);
const commentText = ref('');
const posting = ref(false);
const commentsLoading = ref(false);

async function loadComments(): Promise<void> {
  if (!canInteract.value) return;
  commentsLoading.value = true;
  try {
    const res = await api.comments(id.value, { page: 1, size: 50 });
    comments.value = res.items;
    commentTotal.value = res.total;
  } catch {
    // 评论加载失败不影响主内容
  } finally {
    commentsLoading.value = false;
  }
}

async function submitComment(): Promise<void> {
  const text = commentText.value.trim();
  if (!text) return;
  if (text.length > 300) {
    toast('评论不能超过 300 字');
    return;
  }
  posting.value = true;
  try {
    const res = await api.addComment(id.value, text);
    comments.value = [res.comment, ...comments.value];
    commentTotal.value += 1;
    commentText.value = '';
    toast('评论已发布');
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '评论失败');
  } finally {
    posting.value = false;
  }
}

async function removeComment(item: CommentItem): Promise<void> {
  if (!window.confirm('删除这条评论？')) return;
  try {
    await api.deleteComment(item.id);
    comments.value = comments.value.filter((c) => c.id !== item.id);
    commentTotal.value = Math.max(0, commentTotal.value - 1);
    toast('已删除');
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '删除失败');
  }
}

function fmtComment(ts: number): string {
  const d = new Date(ts);
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

const id = computed(() => Number.parseInt(String(route.params.id ?? ''), 10));
const canInteract = computed(() => authState.user?.status === 'active');

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  errorCode.value = '';
  try {
    const res = await api.artworkDetail(id.value);
    artwork.value = res.artwork as Detail;
    // 作品加载成功后再取评论，避免未通过门控时多打一次接口
    void loadComments();
  } catch (err) {
    if (err instanceof HttpError) {
      error.value = err.message;
      errorCode.value = err.code;
    } else {
      error.value = '加载失败';
    }
  } finally {
    loading.value = false;
  }
}

watch(id, () => {
  comments.value = [];
  commentTotal.value = 0;
  void load();
});
onMounted(() => {
  void load();
});

/** 标题区显示"未登录/审核中"时的分支 */
const gate = computed(() => {
  if (!authState.user) return 'guest';
  if (authState.user.status !== 'active') return 'pending';
  return 'ok';
});

/** 赞 / 踩共用：把接口返回的状态同步回详情 */
function applyVote(res: VoteState): void {
  if (!artwork.value) return;
  artwork.value.liked = res.liked;
  artwork.value.disliked = res.disliked;
  artwork.value.like_count = res.like_count;
  artwork.value.dislike_count = res.dislike_count;
  artwork.value.like_remaining = res.like_remaining;
  artwork.value.dislike_remaining = res.dislike_remaining;
}

async function toggleLike(): Promise<void> {
  if (!artwork.value || busyLike.value) return;
  if (gate.value !== 'ok') {
    openAuth('login');
    return;
  }
  busyLike.value = true;
  try {
    const res = await api.like(artwork.value.id);
    applyVote(res);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyLike.value = false;
  }
}

async function toggleDislike(): Promise<void> {
  if (!artwork.value || busyDislike.value) return;
  if (gate.value !== 'ok') {
    openAuth('login');
    return;
  }
  busyDislike.value = true;
  try {
    const res = await api.dislike(artwork.value.id);
    applyVote(res);
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyDislike.value = false;
  }
}

async function toggleFavorite(): Promise<void> {
  if (!artwork.value || busyFav.value) return;
  if (gate.value !== 'ok') {
    openAuth('login');
    return;
  }
  busyFav.value = true;
  try {
    const res = await api.favorite(artwork.value.id);
    artwork.value.favorited = res.favorited;
    artwork.value.favorite_count = res.favorite_count;
    toast(res.favorited ? '已收藏' : '已取消收藏');
  } catch (err) {
    toast(err instanceof HttpError ? err.message : '操作失败');
  } finally {
    busyFav.value = false;
  }
}

const shareUrl = computed(() => `${window.location.origin}/artwork/${id.value}`);

async function copyLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    toast('链接已复制');
    showShare.value = false;
  } catch {
    toast('复制失败，请手动复制');
  }
}

function fmt(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}
</script>

<template>
  <div class="wrap detail-view">
    <button class="btn btn-sm btn-ghost back" @click="router.back()">← 返回</button>

    <!-- 未登录 -->
    <div v-if="gate === 'guest'" class="panel">
      <div class="ico">🔒</div>
      <h1>仅注册用户可见</h1>
      <p class="muted">作品内容不对外公开，登录并审核通过后才能查看。</p>
      <button class="btn btn-primary" @click="openAuth('login')">登录查看</button>
    </div>

    <!-- 待审核 -->
    <div v-else-if="gate === 'pending'" class="panel">
      <div class="ico">⏳</div>
      <h1>账号正在审核中</h1>
      <p class="muted">管理员通过后即可浏览作品详情。</p>
    </div>

    <div v-else-if="loading" class="panel"><p class="muted">加载中…</p></div>

    <div v-else-if="error" class="panel">
      <h1>无法打开该作品</h1>
      <p class="muted">{{ errorCode === 'NOT_FOUND' ? '作品不存在或已下架。' : error }}</p>
    </div>

    <div v-else-if="artwork" class="detail">
      <div class="stage">
        <img :src="`/api/artworks/${artwork.id}/image`" :alt="artwork.title" />
      </div>

      <aside class="side-panel">
        <div class="title-block">
          <h1>{{ artwork.title }}</h1>
          <div class="byline">
            <span class="avatar"></span>
            <RouterLink
              :to="`/u/${encodeURIComponent(artwork.author)}`"
              class="author-link"
            >{{ artwork.author }}</RouterLink>
            <span>·</span>
            <span>{{ fmt(artwork.created_at) }}</span>
            <span v-if="artwork.is_owner" class="pill">作者本人</span>
          </div>
        </div>

        <div class="actions">
          <button
            class="btn btn-primary like-btn"
            :class="{ on: artwork.liked }"
            :disabled="busyLike"
            @click="toggleLike"
          >
            <span class="heart">{{ artwork.liked ? '♥' : '♡' }}</span>
            赞 <b>{{ artwork.like_count }}</b>
          </button>
          <button
            class="btn dislike-btn"
            :class="{ on: artwork.disliked }"
            :disabled="busyDislike"
            @click="toggleDislike"
          >
            <span class="thumb">👎</span>
            踩 <b>{{ artwork.dislike_count }}</b>
          </button>
          <button class="btn" :class="{ on: artwork.favorited }" :disabled="busyFav" @click="toggleFavorite">
            {{ artwork.favorited ? '★ 已收藏' : '☆ 收藏' }} <b>{{ artwork.favorite_count }}</b>
          </button>
          <button class="btn btn-ghost" @click="showShare = true">分享</button>
        </div>
        <div class="vote-quota">
          今日剩余：赞 <b>{{ artwork.like_remaining }}</b> 次 · 踩
          <b>{{ artwork.dislike_remaining }}</b> 次
        </div>

        <div v-if="artwork.is_owner" class="owner-actions">
          <button class="btn btn-sm btn-primary" @click="router.push(`/studio?id=${artwork.id}`)">重新编辑</button>
          <button class="btn btn-sm" @click="router.push('/studio')">再画一幅</button>
          <button class="btn btn-sm" @click="router.push('/mine')">我的作品</button>
        </div>

        <div class="spec">
          <div class="row"><span class="k">状态</span><span class="v">{{ artwork.status === 'published' ? '已发布' : artwork.status === 'draft' ? '草稿' : '已下架' }}</span></div>
          <div class="row"><span class="k">发布</span><span class="v">{{ fmt(artwork.created_at) }}</span></div>
        </div>
      </aside>
    </div>

    <!-- 评论区 -->
    <section v-if="artwork" class="comments">
      <div class="comments-head">
        <h2>评论 <span class="count">{{ commentTotal }}</span></h2>
      </div>

      <div class="comment-form">
        <textarea
          v-model="commentText"
          class="comment-input"
          rows="3"
          maxlength="300"
          placeholder="说点什么……"
          @keydown.ctrl.enter="submitComment"
          @keydown.meta.enter="submitComment"
        ></textarea>
        <div class="form-foot">
          <span class="counter">{{ commentText.length }} / 300</span>
          <button class="btn btn-sm btn-primary" :disabled="posting || !commentText.trim()" @click="submitComment">
            {{ posting ? '发布中…' : '发表评论' }}
          </button>
        </div>
      </div>

      <div v-if="commentsLoading" class="comment-empty">加载中…</div>
      <div v-else-if="comments.length === 0" class="comment-empty">还没有评论，来说第一句</div>

      <ul v-else class="comment-list">
        <li v-for="item in comments" :key="item.id" class="comment-item">
          <div class="avatar-sm" aria-hidden="true"></div>
          <div class="comment-main">
            <div class="comment-top">
              <RouterLink
                :to="`/u/${encodeURIComponent(item.author)}`"
                class="comment-author"
              >{{ item.author }}</RouterLink>
              <span v-if="item.author_role === 'admin'" class="pill admin-pill">管理员</span>
              <span class="comment-time">{{ fmtComment(item.created_at) }}</span>
              <button v-if="item.is_mine || authState.user?.role === 'admin'" class="del-btn" @click="removeComment(item)">
                删除
              </button>
            </div>
            <p class="comment-body">{{ item.body }}</p>
          </div>
        </li>
      </ul>
    </section>

    <!-- 分享弹窗 -->
    <div v-if="showShare" class="modal-mask" @click.self="showShare = false">
      <div class="modal-card">
        <h3>分享作品</h3>
        <div class="field">
          <label>作品链接（仅注册用户可打开）</label>
          <input :value="shareUrl" readonly @focus="($event.target as HTMLInputElement).select()" />
        </div>
        <div class="modal-actions">
          <button class="btn btn-sm" @click="showShare = false">关闭</button>
          <button class="btn btn-sm btn-primary" @click="copyLink">复制链接</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.detail-view { padding: 20px 28px 70px; }

.back { margin-bottom: 14px; }

.panel {
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: rgba(242, 239, 232, 0.02);
  padding: 44px 32px;
  text-align: center;
}
.panel .ico { font-size: 38px; margin-bottom: 12px; }
.panel h1 { font-size: 22px; margin-bottom: 8px; }
.panel .muted { color: var(--muted); font-size: 14px; margin-bottom: 20px; }

.detail {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 34px;
  align-items: start;
}

.stage {
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  overflow: hidden;
  background: #0e0c12;
  box-shadow: 0 30px 70px rgba(0, 0, 0, 0.5);
}
.stage img { width: 100%; display: block; }

.side-panel {
  position: sticky;
  top: calc(var(--nav-h) + 24px);
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.title-block h1 { font-size: 26px; font-weight: 900; letter-spacing: -0.01em; margin-bottom: 8px; }
.byline { display: flex; align-items: center; gap: 10px; color: var(--muted); font-size: 13px; flex-wrap: wrap; }

.author-link {
  color: var(--ink-2);
  font-weight: 600;
  transition: color 0.18s;
}
.author-link:hover { color: var(--accent); }
.avatar {
  width: 26px; height: 26px; border-radius: 50%;
  background: linear-gradient(135deg, var(--accent2), var(--accent));
  flex: none;
}

.actions { display: flex; gap: 8px; flex-wrap: wrap; }
.actions b { font-weight: 700; margin-left: 2px; }
.like-btn.on { background: linear-gradient(135deg, #ff7a6a, #e0453a); }
.actions .dislike-btn.on {
  background: linear-gradient(135deg, #59606e, #3a3f49);
  border-color: rgba(160, 170, 190, 0.45);
  color: #e8e6e0;
}
.btn.on { border-color: rgba(216, 176, 106, 0.5); color: var(--gold); background: rgba(216, 176, 106, 0.1); }
.heart { font-size: 15px; }
.thumb { font-size: 14px; }

.vote-quota { color: var(--muted); font-size: 12px; margin-top: -10px; }
.vote-quota b { color: var(--ink-2); font-weight: 700; }

.owner-actions { display: flex; gap: 8px; }

.spec { border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; font-size: 13px; }
.spec .row { display: flex; justify-content: space-between; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var(--line); }
.spec .row:last-child { border-bottom: none; }
.spec .k { color: var(--muted); }
.spec .v { color: var(--ink-2); }

@media (max-width: 900px) {
  .detail { grid-template-columns: 1fr; gap: 22px; }
  .side-panel { position: static; }
}

/* ---------- 评论区 ---------- */
.comments {
  margin-top: 40px;
  padding-top: 26px;
  border-top: 1px solid var(--line);
  max-width: 860px;
}

.comments-head h2 {
  font-size: 17px;
  font-weight: 800;
  margin-bottom: 16px;
}

.comments-head .count {
  color: var(--muted);
  font-weight: 500;
  font-size: 14px;
  margin-left: 4px;
}

.comment-form { margin-bottom: 24px; }

.comment-input {
  width: 100%;
  background: rgba(242, 239, 232, 0.04);
  border: 1px solid var(--line);
  border-radius: 12px;
  color: var(--ink);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.65;
  padding: 12px 14px;
  resize: vertical;
  outline: none;
  transition: 0.18s;
}

.comment-input:focus {
  border-color: rgba(232, 115, 74, 0.5);
  background: rgba(242, 239, 232, 0.06);
}

.form-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 10px;
}

.counter { font-size: 12px; color: var(--faint); font-variant-numeric: tabular-nums; }

.comment-empty {
  color: var(--muted);
  font-size: 13.5px;
  padding: 26px 0;
  text-align: center;
  border: 1px dashed var(--line);
  border-radius: 12px;
}

.comment-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.comment-item { display: flex; gap: 12px; }

.avatar-sm {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  flex: none;
  background: linear-gradient(135deg, var(--accent2), var(--accent));
  opacity: 0.75;
}

.comment-main { flex: 1; min-width: 0; }

.comment-top {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 3px;
  flex-wrap: wrap;
}

.comment-author {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink-2);
  transition: color 0.18s;
}
.comment-author:hover { color: var(--accent); }
.comment-time { font-size: 12px; color: var(--faint); }

.admin-pill {
  color: var(--gold);
  border-color: rgba(216, 176, 106, 0.35);
  background: rgba(216, 176, 106, 0.08);
  height: 19px;
  font-size: 10.5px;
}

.del-btn {
  margin-left: auto;
  border: none;
  background: none;
  color: var(--faint);
  font-size: 12px;
  padding: 2px 4px;
}
.del-btn:hover { color: #ff9b8a; }

.comment-body {
  font-size: 14px;
  color: var(--ink-2);
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

@media (max-width: 760px) {
  .detail-view { padding: 14px 16px 82px; }
  .comments { margin-top: 28px; }
}
</style>
