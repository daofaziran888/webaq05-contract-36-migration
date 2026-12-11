import { readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

// 公开构建要能被原样挂到站点根或子路径（如 /contracts/）。
// 入口 HTML 里写死 /assets/... 会让子路径部署请求到站点根，入口 200 而正文空白。
const entryNames = ['index.html', 'desk.html']
const absoluteRef = /<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']\/[^"']*["']/i

async function listHtml(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  return entries.filter((entry) => entry.isFile() && entry.name.endsWith('.html')).map((entry) => entry.name)
}

const directory = process.argv[2] ?? 'dist'
const files = await listHtml(directory)
const problems = []

for (const entry of entryNames) {
  if (!files.includes(entry)) problems.push(`缺少入口：${entry}`)
}
for (const file of files) {
  const text = await readFile(join(directory, file), 'utf8')
  if (absoluteRef.test(text)) problems.push(`${file} 含站点根绝对地址，无法在子路径下加载`)
  if (/sourceMappingURL/.test(text)) problems.push(`${file} 引用了调试映射`)
  if (/\.map["']/.test(text)) problems.push(`${file} 引用了调试映射文件`)
}

if (problems.length) {
  console.error(`公开构建不满足子路径部署要求（${relative(process.cwd(), directory) || '.'}）：`)
  for (const problem of problems) console.error(`- ${problem}`)
  process.exitCode = 1
} else {
  console.log(`公开构建可在根路径与子路径部署：${files.join(', ')}`)
}
