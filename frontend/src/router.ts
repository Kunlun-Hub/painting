import { createRouter, createWebHistory } from 'vue-router';
import HomeView from '@/views/HomeView.vue';
import { stashHallInvite } from '@/hall/pendingInvite';
import { authState, refreshMe, isAdmin } from '@/state/auth';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    {
      path: '/town',
      name: 'town',
      component: () => import('@/views/TownView.vue'),
      meta: { fullscreen: true },
    },
    {
      path: '/studio',
      name: 'studio',
      component: () => import('@/views/StudioView.vue'),
      meta: { requiresAuth: true, fullscreen: true },
    },
    {
      path: '/hall',
      name: 'hall',
      component: () => import('@/views/HallView.vue'),
      meta: { requiresAuth: true, fullscreen: true },
    },
    {
      path: '/hall/mine',
      name: 'hall-mine',
      component: () => import('@/views/HallView.vue'),
      meta: { requiresAuth: true, fullscreen: true },
    },
    {
      // 邀请链接：/hall/visit#<token>，token 放 hash 里不会发给服务端
      path: '/hall/visit',
      name: 'hall-visit',
      component: () => import('@/views/HallView.vue'),
      meta: { requiresAuth: true, fullscreen: true },
    },
    {
      // 已公开的私人展厅：从公共展厅的作品详情直接进入
      path: '/hall/visit/:userId',
      name: 'hall-visit-user',
      component: () => import('@/views/HallView.vue'),
      meta: { requiresAuth: true, fullscreen: true },
    },
    {
      // 小游戏房间：进入页面时自动加入等待中的房间
      path: '/hall/game/:roomId',
      name: 'hall-game',
      component: () => import('@/views/GameView.vue'),
      meta: { requiresAuth: true, fullscreen: true },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
    },
    {
      path: '/register',
      name: 'register',
      component: () => import('@/views/RegisterView.vue'),
    },
    {
      path: '/forgot',
      name: 'forgot',
      component: () => import('@/views/ForgotView.vue'),
    },
    {
      path: '/reset',
      name: 'reset',
      component: () => import('@/views/ResetView.vue'),
    },
    {
      path: '/reset-link',
      name: 'reset-link',
      component: () => import('@/views/ResetLinkView.vue'),
    },
    {
      path: '/artwork/:id',
      name: 'artwork',
      component: () => import('@/views/ArtworkView.vue'),
      // 未登录直接跳登录页并带回跳；页面内仍会再校验一次
      meta: { requiresAuth: true },
    },
    {
      path: '/mine',
      name: 'mine',
      component: () => import('@/views/MyArtworksView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/u/:nickname',
      name: 'profile',
      component: () => import('@/views/ProfileView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/admin/login',
      name: 'admin-login',
      component: () => import('@/views/AdminLoginView.vue'),
    },
    {
      path: '/admin',
      component: () => import('@/views/admin/AdminLayout.vue'),
      meta: { requiresAuth: true, requiresAdmin: true },
      children: [
        {
          path: '',
          name: 'admin-overview',
          component: () => import('@/views/admin/OverviewView.vue'),
        },
        {
          path: 'review',
          name: 'admin-review',
          component: () => import('@/views/admin/ReviewView.vue'),
        },
        {
          path: 'users',
          name: 'admin-users',
          component: () => import('@/views/admin/UsersView.vue'),
        },
        {
          path: 'artworks',
          name: 'admin-artworks',
          component: () => import('@/views/admin/ArtworksView.vue'),
        },
        {
          path: 'town',
          name: 'admin-town',
          component: () => import('@/views/admin/TownView.vue'),
        },
        {
          path: 'logs',
          name: 'admin-logs',
          component: () => import('@/views/admin/LogsView.vue'),
        },
      ],
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@/views/NotFoundView.vue'),
    },
  ],
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) return savedPosition;
    // 邀请链接的 hash 是 token，不是页面锚点
    if (to.hash && to.name !== 'hall-visit') return { el: to.hash, behavior: 'smooth' };
    return { top: 0 };
  },
});

router.beforeEach(async (to) => {
  if (!authState.loaded) {
    await refreshMe();
  }

  if (to.meta.requiresAuth && !authState.user) {
    // 邀请 token 在 hash 里：只暂存到 sessionStorage，不能编进登录跳转 query
    let next = to.fullPath;
    if (to.name === 'hall-visit' && to.hash) {
      stashHallInvite(to.path, to.hash);
      next = to.fullPath.replace(/#.*$/, '');
    }
    return { path: '/login', query: { next } };
  }

  if (to.meta.requiresAdmin && !isAdmin()) {
    return { path: '/admin/login', query: { next: to.fullPath } };
  }

  return true;
});
