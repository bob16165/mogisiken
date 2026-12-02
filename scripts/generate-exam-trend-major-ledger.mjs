import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import * as XLSX from '@e965/xlsx'

const sourcePath = process.argv[2]
if (!sourcePath) {
  throw new Error('Usage: node scripts/generate-exam-trend-major-ledger.mjs <classification-workbook.xlsx>')
}

const subjectSheets = [
  ['外科学', '外科'],
  ['必修', '必修'],
  ['整形外科', '整形'],
  ['生理学', '生理'],
  ['衛生学', '衛生'],
  ['柔道整復学', '柔理'],
  ['解剖学', '解剖'],
  ['運動学', '運動'],
  ['病理学', '病理'],
  ['リハ医学', 'リハ'],
  ['一般臨床', '一般臨床'],
]

const source = await readFile(resolve(sourcePath))
const workbook = XLSX.read(new Uint8Array(source), { type: 'array', cellDates: false })
const ledger = {}

function text(value) {
  return String(value ?? '').trim()
}

function countValue(value, label) {
  if (value === null || value === undefined || value === '') return 0
  const count = Number(value)
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`${label} must be a non-negative integer.`)
  }
  return count
}

for (const [subject, sheetName] of subjectSheets) {
  const sheet = workbook.Sheets[sheetName]
  if (!sheet) throw new Error(`Required classification sheet "${sheetName}" is missing.`)
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null })
  const headers = rows[0] ?? []
  const majorIndex = headers.findIndex((value) => text(value) === '大項目')
  const middleIndex = headers.findIndex((value) => text(value) === '中項目')
  const examColumns = headers.flatMap((value, index) => {
    const match = text(value).match(/^第(\d+)回$/)
    return match ? [{ index, exam: Number(match[1]) }] : []
  })

  if (majorIndex < 0 || middleIndex < 0 || examColumns.length === 0) {
    throw new Error(`Required hierarchy or exam columns are missing from "${sheetName}".`)
  }

  let currentMajor = ''
  const majorItems = new Map()
  for (const [rowIndex, row] of rows.entries()) {
    if (rowIndex === 0) continue
    const sourceMajor = text(row[majorIndex])
    const sourceMiddle = text(row[middleIndex])
    if (sourceMajor) currentMajor = sourceMajor
    if (!sourceMajor && !sourceMiddle) continue

    const majorName = sourceMajor || (sourceMiddle === '記載なし' ? '大項目未設定' : currentMajor || '大項目未設定')
    const middleName = sourceMiddle || '中項目未設定'
    const counts = Array(34).fill(0)
    for (const { index, exam } of examColumns) {
      if (exam < 1 || exam > counts.length) {
        throw new Error(`Exam number ${exam} is outside the supported range in "${sheetName}".`)
      }
      counts[exam - 1] = countValue(row[index], `${sheetName} row ${rowIndex + 1}`)
    }

    let major = majorItems.get(majorName)
    if (!major) {
      major = { name: majorName, trendCounts: Array(34).fill(0), middleItems: new Map() }
      majorItems.set(majorName, major)
    }
    let middle = major.middleItems.get(middleName)
    if (!middle) {
      middle = { name: middleName, trendCounts: Array(34).fill(0) }
      major.middleItems.set(middleName, middle)
    }
    counts.forEach((count, index) => {
      middle.trendCounts[index] += count
      major.trendCounts[index] += count
    })
  }

  ledger[subject] = {
    subject,
    majors: [...majorItems.values()].map((major) => ({
      ...major,
      middleItems: [...major.middleItems.values()],
    })),
  }
}

const outputPath = resolve('app/exam-trend-major-ledger.json')
await writeFile(outputPath, `${JSON.stringify(ledger, null, 2)}\n`)
const majorCount = Object.values(ledger).reduce((sum, subject) => sum + subject.majors.length, 0)
const middleCount = Object.values(ledger).reduce(
  (sum, subject) => sum + subject.majors.reduce((majorSum, major) => majorSum + major.middleItems.length, 0),
  0,
)
console.log(`Generated ${Object.keys(ledger).length} subjects, ${majorCount} major items, and ${middleCount} middle items.`)
