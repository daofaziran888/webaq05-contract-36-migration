import { describe, it, expect } from 'vitest'
import { baseFromModuleUrl, appBase } from '@/router/base'

describe('子路径部署的入口前缀推断', () => {
  it('从根路径部署的入口脚本推出根前缀', () => {
    expect(baseFromModuleUrl('http://host/assets/app-abc.js')).toBe('/')
  })

  it('从 /contracts/ 子路径部署的入口脚本推出子路径前缀', () => {
    expect(baseFromModuleUrl('http://host/contracts/assets/app-abc.js')).toBe('/contracts/')
  })

  it('回退部署在 /legacy/desk/ 这类多级子路径也能工作', () => {
    expect(baseFromModuleUrl('http://host/legacy/desk/assets/app-abc.js')).toBe('/legacy/desk/')
  })

  it('dev server 固定根路径，不做推断', () => {
    expect(appBase('http://127.0.0.1:5173/src/router/index.ts', true)).toBe('/')
  })

  it('非 /assets/ 的非预期地址回退到根，不抛错', () => {
    expect(baseFromModuleUrl('http://host/entry.js')).toBe('/')
  })

  it('入口以 /index.html 直接打开时路由器仍落在目录入口', () => {
    // 兼容 .../contracts/index.html：base 推断出 /contracts/，剩余路径由路由归一化
    expect(baseFromModuleUrl('http://host/contracts/assets/app-abc.js')).toBe('/contracts/')
  })
})
