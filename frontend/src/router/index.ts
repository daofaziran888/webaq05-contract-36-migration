import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import CirculationView from '@/views/CirculationView.vue'
import DeliveryReaderView from '@/views/DeliveryReaderView.vue'
import { appBase } from './base'

const router = createRouter({
  history: createWebHistory(appBase(import.meta.url, import.meta.env.DEV)),
  routes: [
    // 入口文件也可能被直接按 .../index.html 打开，归一化到目录入口
    { path: '/index.html', redirect: '/' },
    { path: '/', name: 'overview', component: Overview },
    { path: '/circulation', name: 'circulation', component: CirculationView },
    { path: '/delivery-reader', name: 'delivery-reader', component: DeliveryReaderView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
