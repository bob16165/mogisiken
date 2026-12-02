import { readdir, readFile, mkdir, unlink, writeFile, copyFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

const root = process.cwd()
const buildHtmlPath = join(root, 'dist/exam-trend-analysis-dev.html')
const assetSourceDirectory = join(root, 'dist/assets')
const staticAssetDirectory = join(root, 'exam-trend-assets')
const buildHtml = await readFile(buildHtmlPath, 'utf8')
const entryFile = buildHtml.match(/<script[^>]+src="\/assets\/([^"]+\.js)"/)?.[1]
const stylesheetFiles = [...buildHtml.matchAll(/<link[^>]+href="\/assets\/([^"]+\.css)"/g)].map((match) => match[1])
if (!entryFile || stylesheetFiles.length === 0) {
  throw new Error('Vite output did not contain the trend analysis entry and stylesheet.')
}

await mkdir(staticAssetDirectory, { recursive: true })
for (const file of await readdir(staticAssetDirectory)) {
  if (file.endsWith('.js') || file.endsWith('.css')) {
    await unlink(join(staticAssetDirectory, file))
  }
}

const copiedChunks = new Set()
const pendingChunks = [entryFile]
while (pendingChunks.length > 0) {
  const file = pendingChunks.pop()
  if (!file || copiedChunks.has(file)) continue
  copiedChunks.add(file)
  const sourcePath = join(assetSourceDirectory, file)
  const code = await readFile(sourcePath, 'utf8')
  for (const match of code.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)["']([^"']+\.js)["']/g)) {
    const dependency = match[1]
    if (dependency.startsWith('./')) pendingChunks.push(basename(dependency))
  }
  const targetName = file === entryFile ? 'exam-trend-analysis.js' : file
  await copyFile(sourcePath, join(staticAssetDirectory, targetName))
}

const styles = await Promise.all(stylesheetFiles.map((file) => readFile(join(assetSourceDirectory, file), 'utf8')))
await writeFile(join(staticAssetDirectory, 'exam-trend-analysis.css'), styles.join('\n'))

const pageMarkup = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>国家試験過去問の出題傾向分析</title>
    <link rel="stylesheet" href="./exam-trend-assets/exam-trend-analysis.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./exam-trend-assets/exam-trend-analysis.js"></script>
  </body>
</html>
`
const productionPagePath = join(root, 'exam-trend-analysis.html')
await writeFile(productionPagePath, pageMarkup)

const previewAssetDirectory = join(root, 'dist/exam-trend-assets')
await mkdir(previewAssetDirectory, { recursive: true })
for (const file of await readdir(staticAssetDirectory)) {
  await copyFile(join(staticAssetDirectory, file), join(previewAssetDirectory, file))
}
await copyFile(productionPagePath, join(root, 'dist/exam-trend-analysis.html'))
const previewDataDirectory = join(root, 'dist/app')
await mkdir(previewDataDirectory, { recursive: true })
await copyFile(join(root, 'app/exam-trend-ledger.json'), join(previewDataDirectory, 'exam-trend-ledger.json'))
await copyFile(join(root, 'app/exam-trend-major-ledger.json'), join(previewDataDirectory, 'exam-trend-major-ledger.json'))

console.log(`Synced ${copiedChunks.size} JavaScript chunks and stylesheet to ${staticAssetDirectory}`)
