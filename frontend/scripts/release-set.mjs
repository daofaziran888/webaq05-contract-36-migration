import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { SourceMap } from 'node:module'

const entryNames = ['index.html', 'desk.html']

async function listFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const path = prefix + entry.name
    if (entry.isDirectory()) {
      files.push(...await listFiles(join(directory, entry.name), `${path}/`))
    } else if (entry.isFile()) {
      files.push(path)
    } else {
      throw new Error(`发布目录仅接受常规文件：${path}`)
    }
  }
  return files.sort()
}

function releaseId(version) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(version)) throw new Error('发布编号无效')
  return version
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function writeArtifact(directory, path, bytes) {
  const output = join(directory, path)
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, bytes, { flag: 'wx' })
}

async function readManifest(directory) {
  return JSON.parse(await readFile(join(directory, 'release.json'), 'utf8'))
}

function isWithin(parent, child) {
  const path = relative(parent, child)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..')
}

function checkPublicFile(path, bytes) {
  if (/\.map$/i.test(path)) throw new Error(`公开发布物含有调试映射：${path}`)
  if (!/\.(?:html|m?js|css)$/i.test(path)) return
  if (/(?:\/\/|\/\*)[#@]\s*sourceMappingURL\s*=/.test(bytes.toString('utf8'))) {
    throw new Error(`公开发布物引用了调试映射：${path}`)
  }
}

async function pack(version, build, output) {
  releaseId(version)
  if (isWithin(build, output) || isWithin(output, build)) throw new Error('构建目录与交接目录必须分开')
  const files = await listFiles(build)
  for (const entry of entryNames) {
    if (!files.includes(entry)) throw new Error(`构建缺少入口：${entry}`)
  }
  await mkdir(dirname(output), { recursive: true })
  const stage = await mkdtemp(join(dirname(output), '.release-set-'))
  try {
    const publicRoot = join(stage, 'public')
    const privateRoot = join(stage, 'private')
    await mkdir(publicRoot)
    await mkdir(privateRoot, { mode: 0o700 })
    const artifacts = Object.create(null)
    const maps = Object.create(null)
    for (const file of files) {
      const bytes = await readFile(join(build, file))
      if (/\.map$/i.test(file)) {
        const generated = file.slice(0, -4)
        if (!files.includes(generated)) throw new Error(`调试映射缺少对应发布物：${file}`)
        const parsed = JSON.parse(bytes.toString('utf8'))
        if (parsed.version !== 3 || !Array.isArray(parsed.sources)) throw new Error(`调试映射格式无效：${file}`)
        maps[generated] = { path: file, sha256: sha256(bytes), sourceCount: parsed.sources.length }
        await writeArtifact(privateRoot, file, bytes)
      } else {
        checkPublicFile(file, bytes)
        artifacts[file] = { sha256: sha256(bytes), bytes: bytes.length }
        await writeArtifact(publicRoot, file, bytes)
      }
    }
    const manifest = { format: 1, version, entries: entryNames, artifacts, maps }
    await writeFile(join(stage, 'release.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
    await verify(stage)
    await rename(stage, output)
    return { version, publicFiles: Object.keys(artifacts).length, privateMaps: Object.keys(maps).length }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function verify(directory) {
  const manifest = await readManifest(directory)
  if (manifest.format !== 1) throw new Error('该版本的交接档案无法读取')
  releaseId(manifest.version)
  const publicRoot = join(directory, 'public')
  const privateRoot = join(directory, 'private')
  const publicFiles = await listFiles(publicRoot)
  const privateFiles = await listFiles(privateRoot)
  if (publicFiles.length !== Object.keys(manifest.artifacts).length) throw new Error('公开文件数与交接记录不符')
  if (privateFiles.length !== Object.keys(manifest.maps).length) throw new Error('私有映射数与交接记录不符')
  for (const entry of entryNames) {
    if (!publicFiles.includes(entry)) throw new Error(`公开目录缺少入口：${entry}`)
  }
  for (const path of publicFiles) {
    const bytes = await readFile(join(publicRoot, path))
    checkPublicFile(path, bytes)
    const identity = Object.hasOwn(manifest.artifacts, path) ? manifest.artifacts[path] : null
    if (!identity || identity.bytes !== bytes.length || identity.sha256 !== sha256(bytes)) {
      throw new Error(`公开文件与交接记录不符：${path}`)
    }
  }
  for (const path of privateFiles) {
    const generated = path.slice(0, -4)
    const identity = Object.hasOwn(manifest.maps, generated) ? manifest.maps[generated] : null
    if (!path.endsWith('.map') || !identity || identity.path !== path || !publicFiles.includes(generated)) {
      throw new Error(`私有映射缺少匹配的公开文件：${path}`)
    }
    if (identity.sha256 !== sha256(await readFile(join(privateRoot, path)))) {
      throw new Error(`私有映射与交接记录不符：${path}`)
    }
  }
  return { version: manifest.version, publicFiles: publicFiles.length, privateMaps: privateFiles.length }
}

async function readMap(directory, artifact) {
  const verified = await verify(directory)
  const { maps } = await readManifest(directory)
  if (!Object.hasOwn(maps, artifact)) throw new Error(`该发布没有此公开文件的调试映射：${artifact}`)
  const bytes = await readFile(join(directory, 'private', maps[artifact].path), 'utf8')
  return { version: verified.version, artifact, map: JSON.parse(bytes) }
}

async function sources(directory, artifact) {
  const data = await readMap(directory, artifact)
  return { version: data.version, artifact, sources: data.map.sources }
}

function parsePosition(lineText, columnText) {
  const line = Number(lineText)
  const column = Number(columnText)
  if (!/^[1-9]\d*$/.test(lineText) || !/^[1-9]\d*$/.test(columnText) ||
      !Number.isSafeInteger(line) || !Number.isSafeInteger(column)) throw new Error('行列从 1 开始计数')
  return { line, column }
}

async function trace(directory, artifact, lineText, columnText) {
  const { line, column } = parsePosition(lineText, columnText)
  const data = await readMap(directory, artifact)
  const script = await readFile(join(directory, 'public', artifact), 'utf8')
  const generatedLine = script.split(/\r?\n/)[line - 1]
  if (!generatedLine || column > generatedLine.length) throw new Error('所报行列不在这份发布脚本内')
  const original = new SourceMap(data.map).findOrigin(line, column)
  if (!original.fileName || original.lineNumber < 1 || original.columnNumber < 1) throw new Error('该发布位置没有源码坐标')
  return { version: data.version, artifact, line, column, original }
}

async function compare(previous, candidate) {
  const [before, after] = await Promise.all([verify(previous), verify(candidate)])
  const [a, b] = await Promise.all([readManifest(previous), readManifest(candidate)])
  const fileChanges = []
  for (const path of [...new Set([...Object.keys(a.artifacts), ...Object.keys(b.artifacts)])].sort()) {
    const oldFile = a.artifacts[path]
    const newFile = b.artifacts[path]
    const oldMap = a.maps[path]
    const newMap = b.maps[path]
    const publicChange = !oldFile ? 'added' : !newFile ? 'removed' : oldFile.sha256 === newFile.sha256 ? 'same' : 'changed'
    const privateChange = !oldMap && !newMap ? 'none' : !oldMap ? 'added' : !newMap ? 'removed' : oldMap.sha256 === newMap.sha256 ? 'same' : 'changed'
    fileChanges.push({ path, publicChange, privateChange })
  }
  return { previous: before.version, candidate: after.version, fileChanges }
}

async function locate(catalog, artifact, digest) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('发布文件摘要无效')
  const entries = await readdir(catalog, { withFileTypes: true })
  const matches = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const directory = join(catalog, entry.name)
    let manifest
    try {
      manifest = await readManifest(directory)
    } catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }
    if (!Object.hasOwn(manifest.artifacts, artifact) || manifest.artifacts[artifact].sha256 !== digest) continue
    await verify(directory)
    matches.push({ version: manifest.version, directory: entry.name, hasPrivateMap: Object.hasOwn(manifest.maps, artifact) })
  }
  matches.sort((a, b) => a.directory.localeCompare(b.directory))
  return { artifact, digest, matches }
}

async function loadRecord(root, category, id) {
  return JSON.parse(await readFile(join(root, category, `${releaseId(id)}.json`), 'utf8'))
}

async function putRecord(root, category, id, value) {
  const directory = join(root, category)
  await mkdir(directory, { recursive: true })
  await writeArtifact(directory, `${releaseId(id)}.json`, JSON.stringify(value, null, 2) + '\n')
  return value
}

async function recordDeployment(root, id, channel, release) {
  releaseId(id)
  releaseId(channel)
  const { version } = await verify(release)
  const manifest = await readManifest(release)
  return putRecord(root, 'deployments', id, {
    id, channel, version, release, entries: manifest.entries,
    artifactDigests: Object.fromEntries(Object.entries(manifest.artifacts).map(([path, item]) => [path, item.sha256])),
    recordedAt: new Date().toISOString(),
  })
}

async function recordIncident(root, id, deploymentId, artifact, lineText, columnText) {
  releaseId(id)
  const deployment = await loadRecord(root, 'deployments', deploymentId)
  const position = parsePosition(lineText, columnText)
  if (!Object.hasOwn(deployment.artifactDigests, artifact)) throw new Error('该发布回执没有此公开文件')
  const next = {
    id, deploymentId, artifact, ...position, digest: deployment.artifactDigests[artifact],
    recordedAt: new Date().toISOString(),
  }
  // 已登记的故障单不可被后来的发布材料顶替：内容不同即拒绝，保留原核验位置。
  try {
    await loadRecord(root, 'incidents', id)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return putRecord(root, 'incidents', id, next)
  }
  const existing = await loadRecord(root, 'incidents', id)
  const identity = (item) => JSON.stringify([item.deploymentId, item.artifact, item.line, item.column, item.digest, item.status ?? null])
  if (identity(existing) !== identity(next)) {
    throw new Error('该故障单已核验，不能用其他发布材料替换已登记的脚本与位置')
  }
  return existing
}

// 故障没有真正执行到脚本时只登记访问事实，保留发布回执但不伪造行列。
// 状态为「待核」：等拿到实际执行的脚本和行列后，再用 report 补登记。
async function recordPendingIncident(root, id, deploymentId, note, evidence) {
  releaseId(id)
  const deployment = await loadRecord(root, 'deployments', deploymentId)
  return putRecord(root, 'incidents', id, {
    id,
    deploymentId,
    status: '待核',
    note,
    evidence: evidence || null,
    digest: null,
    artifact: null,
    recordedAt: new Date().toISOString(),
  })
}

async function resolveIncident(root, id) {
  const incident = await loadRecord(root, 'incidents', id)
  if (incident.status === '待核' || !incident.artifact) {
    throw new Error('该故障尚未拿到实际执行的脚本和行列，仍待核')
  }
  const deployment = await loadRecord(root, 'deployments', incident.deploymentId)
  const manifest = await readManifest(deployment.release)
  if (manifest.version !== deployment.version || !Object.hasOwn(manifest.artifacts, incident.artifact) ||
      manifest.artifacts[incident.artifact].sha256 !== incident.digest) {
    throw new Error('当前档案与故障单保存的发布凭据不符')
  }
  const position = await trace(deployment.release, incident.artifact, String(incident.line), String(incident.column))
  const result = { incidentId: id, deploymentId: deployment.id, channel: deployment.channel, ...position }
  try {
    return await putRecord(root, 'resolved', id, result)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const previous = await loadRecord(root, 'resolved', id)
    if (JSON.stringify(previous) !== JSON.stringify(result)) throw new Error('本次定位与已完成的故障记录不符')
    return previous
  }
}

const [action, ...args] = process.argv.slice(2)
try {
  let result
  if (action === 'pack' && args.length === 3) result = await pack(args[0], resolve(args[1]), resolve(args[2]))
  else if (action === 'verify' && args.length === 1) result = await verify(resolve(args[0]))
  else if (action === 'sources' && args.length === 2) result = await sources(resolve(args[0]), args[1])
  else if (action === 'trace' && args.length === 4) result = await trace(resolve(args[0]), args[1], args[2], args[3])
  else if (action === 'compare' && args.length === 2) result = await compare(resolve(args[0]), resolve(args[1]))
  else if (action === 'locate' && args.length === 3) result = await locate(resolve(args[0]), args[1], args[2])
  else if (action === 'deploy' && args.length === 4) result = await recordDeployment(resolve(args[0]), args[1], args[2], resolve(args[3]))
  else if (action === 'report' && args.length === 6) result = await recordIncident(resolve(args[0]), args[1], args[2], args[3], args[4], args[5])
  else if (action === 'report-pending' && args.length >= 4) result = await recordPendingIncident(resolve(args[0]), args[1], args[2], args[3], args[4])
  else if (action === 'resolve' && args.length === 2) result = await resolveIncident(resolve(args[0]), args[1])
  else throw new Error('用法：release-set.mjs pack <编号> <构建目录> <交接目录> | verify <交接目录> | sources <交接目录> <公开脚本> | trace <交接目录> <公开脚本> <行> <列> | compare <上一版交接目录> <候选交接目录> | locate <交接目录的上级目录> <公开文件> <SHA-256> | deploy <值班档案目录> <发布回执编号> <部署渠道> <交接目录> | report <值班档案目录> <故障号> <发布回执编号> <公开脚本> <行> <列> | report-pending <值班档案目录> <故障号> <发布回执编号> <说明> [访问凭据] | resolve <值班档案目录> <故障号>')
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
