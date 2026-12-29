import { createRouter, createWebHistory } from 'vue-router';
import HomeView from '@/views/HomeView.vue';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    {
      path: '/jianpu',
      name: 'jianpu',
      component: () => import('@/views/JianpuView.vue'),
    },
    { path: '/:pathMatch(.*)*', name: 'not-found', redirect: '/' },
  ],
});

export default router;
