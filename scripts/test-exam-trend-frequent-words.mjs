import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as XLSX from '@e965/xlsx'
import {
  frequentWordsForSelection, isExamTrendLedger, isHighFrequencyWord, judoRegionCategory,
  parseExamTrendWorkbook, splitJudoRegionMajors,
} from '../src/examTrendWorkbook.ts'

function workbook(subject, wordRows, rateHeader = '出題割合') {
  const book = XLSX.utils.book_new()
  const add = (name, rows) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name)
  add('1_分析概要', [
    ['科目', '分析対象回', '対象中項目数', '対象問題数', '大項目の問題数', '大項目内割合(%)', '対象が出題された回数', '集計可能回数'],
    [subject, '全期間', 1, 10, 10, 100, 1, 1],
  ])
  add('2_中項目別の出題状況', [
    ['中項目', '対象期間出題数', '出題回数', '大項目内割合(%)', '分析範囲内割合(%)'], ['中', 10, 1, 100, 100],
  ])
  add('3_対象中項目の年度推移', [['回', '対象中項目の問題数', '大項目の問題数', '分析範囲の問題数'], [1, 10, 10, 10]])
  add('4_中項目別の年度推移', [['回', '中項目', '問題数'], [1, '中', 10]])
  add('6_解釈上の注意', [['注意'], ['参考']])
  if (wordRows) add('16_医学用語・言語抽出の頻出語', [
    ['大項目', '中項目', '順位', '語', '出現問題数', '対象問題数', '', '', '', '', '', rateHeader],
    ...wordRows,
  ])
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' })
}

const row = (word, count, total, rate) => ['大', '中', 1, word, count, total, '', '', '', '', '', rate]

test('frequency thresholds use the raw rate and retain workbook categories', () => {
  const report = parseExamTrendWorkbook(workbook('解剖学', [
    row('excluded', 1, 10, 0.0999), row('reference', 1, 10, 0.1),
    row('below', 1, 10, 0.1999), row('boundary', 2, 10, 0.2),
    row('forty', 4, 10, 0.4), row('high', 5, 10, 0.5),
  ]))
  assert.deepEqual(report.frequentWords.map((word) => word.word), ['high', 'forty', 'boundary', 'below', 'reference'])
  assert.equal(report.frequentWords[0].major, '大')
  assert.equal(report.frequentWords[0].middle, '中')
  assert.equal(report.frequentWordMinimumRate, 0.1)
  assert.equal(isExamTrendLedger({ '解剖学': report }), true)
  assert.equal(isExamTrendLedger({ '解剖学': { ...report, frequentWordMinimumRate: undefined } }), false)
  assert.equal(isExamTrendLedger({ '解剖学': { ...report, frequentWordMinimumRate: undefined, frequentWords: report.frequentWords.filter((word) => word.rate >= 0.2) } }), true)
  assert.equal(isHighFrequencyWord(0.4), false)
  assert.equal(isHighFrequencyWord(0.40001), true)
})

test('missing rate is calculated only for 必修; old books without a sheet remain supported', () => {
  const report = parseExamTrendWorkbook(workbook('必修', [row('語', 2, 10)], ''))
  assert.equal(report.frequentWords[0].rate, 0.2)
  assert.throws(() => parseExamTrendWorkbook(workbook('解剖学', [row('語', 2, 10)], '')), /L列/)
  assert.equal(parseExamTrendWorkbook(workbook('解剖学', null)).frequentWords, undefined)
  assert.throws(() => parseExamTrendWorkbook(workbook('解剖学', [row('語', 2, 0, 0.2)])), /2行目/)
})

test('judo region categories distinguish dislocations with fractures and 肘内障', () => {
  assert.equal(judoRegionCategory('鎖骨骨折'), '骨折各論')
  assert.equal(judoRegionCategory('頸椎脱臼・脱臼骨折'), '脱臼各論')
  assert.equal(judoRegionCategory('肘内障'), '脱臼各論')
  assert.equal(judoRegionCategory('手関節部・手指部の変形および軟部組織損傷'), '軟部組織損傷各論')
  assert.equal(judoRegionCategory('不明'), 'その他')
})

test('judo regions become nine independent major items with conserved counts', () => {
  const counts = (n) => Array(34).fill(n)
  const regions = ['上肢', '下肢', '頭部・体幹']
  const majors = regions.map((name) => ({
    name, trendCounts: counts(6), middleItems: [
      { name: '鎖骨骨折', trendCounts: counts(1) },
      { name: '肘内障', trendCounts: counts(2) },
      { name: '肩部の軟部組織損傷', trendCounts: counts(3) },
    ],
  }))
  const original = { subject: '柔道整復学', majors }
  const result = splitJudoRegionMajors(original)
  assert.equal(result.majors.length, 9)
  for (const region of regions) {
    for (const category of ['骨折各論', '脱臼各論', '軟部組織損傷各論']) {
      assert.ok(result.majors.some((major) => major.name === region + category))
    }
    const split = result.majors.filter((major) => major.name.startsWith(region))
    assert.equal(split.reduce((sum, major) => sum + major.trendCounts[0], 0), 6)
  }
  assert.equal(original.majors.length, 3)
})

test('frequent words follow selected major and middle, including verified aliases', () => {
  const word = (major, middle, name, rate) => ({ major, middle, word: name, rate, questionCount: 1, targetCount: 2 })
  const words = [
    word('上肢骨折各論', '鎖骨骨折', '低', 0.2),
    word('上肢骨折各論', '鎖骨骨折', '高', 0.5),
    word('上肢骨折各論', '肩甲骨骨折', '別中項目', 0.9),
    word('下肢骨折各論', '鎖骨骨折', '別大項目', 0.8),
    word('骨折', '骨折症状', '骨折の症状', 0.3),
    word('脱臼', '脱臼症状', '脱臼の症状', 0.3),
    word('別', '記載なし', '曖昧', 0.3),
  ]
  assert.deepEqual(frequentWordsForSelection(words, '柔道整復学', '上肢骨折各論', '鎖骨骨折').map((x) => x.word), ['高', '低'])
  assert.deepEqual(frequentWordsForSelection(words, '柔道整復学', '骨折', '症状').map((x) => x.word), ['骨折の症状'])
  assert.deepEqual(frequentWordsForSelection(words, '柔道整復学', '脱臼', '症状').map((x) => x.word), ['脱臼の症状'])
  assert.deepEqual(frequentWordsForSelection(words, '柔道整復学', '大項目未設定', '記載なし'), [])
  assert.deepEqual(frequentWordsForSelection(words, '柔道整復学', '', '肩甲骨骨折').map((x) => x.word), ['別中項目'])
})
