// 公开构建要能同时挂在站点根路径和任意子路径（例如 /contracts/）。
// 构建产物使用相对资源地址，运行时从入口脚本自身的地址反推出挂载前缀。
export function baseFromModuleUrl(moduleUrl: string): string {
  const path = new URL(moduleUrl).pathname
  const assets = path.lastIndexOf('/assets/')
  if (assets < 0) return '/'
  return path.slice(0, assets + 1)
}

export function appBase(moduleUrl: string, dev: boolean): string {
  // dev server 固定在根路径提供页面，不需要推断
  if (dev) return '/'
  return baseFromModuleUrl(moduleUrl)
}
