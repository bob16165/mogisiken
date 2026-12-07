import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { isExamTrendLedger, parseExamTrendWorkbook } from '../src/examTrendWorkbook.ts'

const directory = process.argv[2]
const ledgerPath = resolve(process.argv[3] ?? 'app/exam-trend-ledger.json')
if (!directory) {
  throw new Error('Usage: node scripts/update-exam-trend-frequent-words.mjs <workbook-directory> [trend-ledger.json]')
}

const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'))
if (!isExamTrendLedger(ledger)) throw new Error('Invalid exam trend ledger.')
const seen = new Set()
for (const file of (await readdir(directory)).filter((name) => name.endsWith('.xlsx') && !name.startsWith('~$'))) {
  const buffer = await readFile(join(directory, file))
  const report = parseExamTrendWorkbook(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
  const subject = report.summary.subject
  if (!ledger[subject]) throw new Error(`Unknown subject in ${file}: ${subject}`)
  if (seen.has(subject)) throw new Error(`Duplicate workbook for ${subject}.`)
  if (!report.frequentWords) throw new Error(`Frequent-word sheet missing in ${file}.`)
  ledger[subject].frequentWords = report.frequentWords
  ledger[subject].frequentWordMinimumRate = report.frequentWordMinimumRate
  seen.add(subject)
}
const missing = Object.keys(ledger).filter((subject) => !seen.has(subject))
if (missing.length) throw new Error(`Missing workbooks: ${missing.join(', ')}`)
if (!isExamTrendLedger(ledger)) throw new Error('Generated frequent-word data is invalid.')
await writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`)
console.log(`Updated frequent words for ${seen.size} subjects in ${ledgerPath}.`)
