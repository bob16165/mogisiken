import { readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as XLSX from '@e965/xlsx'
import {
  frequentWordsForSelection, isExamTrendLedger, isExamTrendMajorLedger, parseExamTrendWorkbook,
} from '../src/examTrendWorkbook.ts'

const [classificationPath, trendPath, majorPath, pathologyPath, hygienePath, surgeryPath, orthopedicsPath, outputPath] = process.argv.slice(2)
if (!outputPath || process.argv.length !== 10 || !isAbsolute(outputPath)) {
  throw new Error('Usage: node scripts/prepare-exam-trend-december-correction.mjs <frequency.xlsx> <trend.json> <major.json> <pathology.xlsx> <hygiene.xlsx> <surgery.xlsx> <orthopedics.xlsx> <absolute-output.sql>')
}

const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
const outputDirectory = await realpath(dirname(outputPath))
const outputRelative = relative(repo, outputDirectory)
if (outputRelative === '' || (!outputRelative.startsWith('..' + '/') && outputRelative !== '..')) {
  throw new Error('Write the private SQL file outside the repository.')
}

const trend = JSON.parse(await readFile(trendPath, 'utf8'))
const hierarchy = JSON.parse(await readFile(majorPath, 'utf8'))
if (!isExamTrendLedger(trend) || !isExamTrendMajorLedger(hierarchy)) throw new Error('Invalid baseline ledgers.')

const workbook = XLSX.read(await readFile(classificationPath), { type: 'buffer' })
const specs = [
  ['衛生学', '健康の保持増進と疾病予防', '環境と健康', '健康の保持増進と疾病予防の環境と健康', []],
  ['衛生学', '健康の保持増進と疾病予防', '疾病予防', '疾病予防', [[15, 5, 2]]],
  ['衛生学', '環境衛生', '環境と健康', '環境衛生の環境と健康', [[4, 1, 2], [15, 0, 1]]],
  ['衛生学', '環境衛生', '住居・衣服と健康', '住居・衣服と健康', [[4, 1, 0], [15, 0, 1]]],
  ['衛生学', '環境衛生', '上水、下水', '上水、下水', [[15, 0, 1]]],
  ['整形外科', '神経・筋疾患', '神経麻痺と絞扼性神経障害', '神経麻痺と絞扼性神経障害', [[33, 0, 1]]],
  ['整形外科', '神経・筋疾患', '腕神経叢損傷・分娩麻痺', '腕神経叢損傷・分娩麻痺', [[33, 1, 0]]],
  ['整形外科', '体幹', '胸部の疾患', '胸部の疾患', [[27, 0, 1]]],
  ['整形外科', '体幹', '腰部の疾患', '腰部の疾患', [[27, 1, 0]]],
]

function exactlyOne(items, label) {
  if (items.length !== 1) throw new Error(`${label}: expected exactly one item, found ${items.length}.`)
  return items[0]
}

const rowsBySubject = new Map()
for (const subject of ['衛生学', '整形外科']) {
  const sheet = workbook.Sheets[subject]
  if (!sheet) throw new Error(`Missing classification sheet: ${subject}`)
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true })
  const headers = rows[0]
  const columns = Array.from({ length: 34 }, (_, index) => exactlyOne(
    headers.flatMap((header, i) => header === `第${index + 1}回` ? [i] : []), `${subject}: exam ${index + 1}`,
  ))
  if (headers[0] !== '大項目' || headers[1] !== '中項目') throw new Error(`Unexpected columns: ${subject}`)
  let major = ''
  rowsBySubject.set(subject, rows.slice(1).flatMap((row) => {
    if (row[0]) major = String(row[0]).trim()
    if (!row[1]) return []
    return [{ major, middle: String(row[1]).trim(), counts: columns.map((index) => row[index] ?? 0) }]
  }))
}

const changes = specs.map(([subject, majorName, oldName, newName, edits]) => {
  const major = exactlyOne(hierarchy[subject].majors.filter((item) => item.name === majorName), `${subject}/${majorName}`)
  const middle = exactlyOne(major.middleItems.filter((item) => item.name === oldName), `${majorName}/${oldName}`)
  const topic = exactlyOne(trend[subject].topics.filter((item) => item.name === newName), `${subject}/${newName}`)
  if (JSON.stringify(topic.trendCounts) !== JSON.stringify(middle.trendCounts)) throw new Error(`Inconsistent baseline: ${subject}/${newName}`)
  const counts = [...middle.trendCounts]
  for (const [exam, expected, replacement] of edits) {
    if (counts[exam - 1] !== expected) throw new Error(`Unexpected baseline: ${subject}/${newName}, exam ${exam}`)
    counts[exam - 1] = replacement
  }
  const source = exactlyOne(rowsBySubject.get(subject).filter((row) => row.major === majorName && row.middle === newName), `${subject}/${majorName}/${newName}`)
  if (JSON.stringify(source.counts) !== JSON.stringify(counts)) throw new Error(`Classification workbook does not match expected changes: ${subject}/${newName}`)
  return { subject, major: majorName, oldName, newName, topic: newName, oldCounts: middle.trendCounts, newCounts: counts }
})

const words = []
const targets = []
for (const [subject, path] of [['病理学', pathologyPath], ['衛生学', hygienePath], ['外科学', surgeryPath], ['整形外科', orthopedicsPath]]) {
  const buffer = await readFile(path)
  const report = parseExamTrendWorkbook(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
  if (report.summary.subject !== subject || !report.frequentWords || !Array.isArray(trend[subject]?.frequentWords)) {
    throw new Error(`Invalid frequent-word workbook or baseline for ${subject}.`)
  }
  words.push({
    subject, expected: trend[subject].frequentWords, expectedMinimum: trend[subject].frequentWordMinimumRate ?? 0.2,
    replacement: report.frequentWords, minimum: report.frequentWordMinimumRate,
  })
  const matched = new Set()
  for (const major of hierarchy[subject].majors) {
    for (const middle of major.middleItems) {
      const entries = frequentWordsForSelection(report.frequentWords, subject, major.name, middle.name)
      if (!entries.length) continue
      entries.forEach((entry) => matched.add(entry))
      const target = exactlyOne([...new Set(entries.map((entry) => entry.targetCount))], `${subject}/${major.name}/${middle.name} target count`)
      const change = changes.find((item) => item.subject === subject && item.major === major.name && item.oldName === middle.name)
      targets.push({ subject, major: major.name, middle: change?.newName ?? middle.name, target })
    }
  }
  if (matched.size !== report.frequentWords.length) throw new Error(`Unmatched frequent-word categories in ${subject}.`)
}

const payload = JSON.stringify({ changes, words, targets }).replaceAll("'", "''")
const sql = `BEGIN;
DO $correction$
DECLARE
  v_data JSONB := '${payload}'::JSONB;
  v_trend JSONB;
  v_major JSONB;
  v_change JSONB;
  v_words JSONB;
  v_target JSONB;
  v_major_index INTEGER;
  v_middle_index INTEGER;
  v_topic_index INTEGER;
  v_counts JSONB;
  v_topic JSONB;
  v_major_item JSONB;
  v_question_count INTEGER;
  v_exam_count INTEGER;
  v_total INTEGER;
BEGIN
  SELECT trend_ledger, major_ledger INTO v_trend, v_major
  FROM public.exam_trend_data WHERE id = 'global' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Global exam trend data is not registered.'; END IF;

  FOR v_words IN SELECT * FROM jsonb_array_elements(v_data->'words') LOOP
    IF v_trend #> ARRAY[v_words->>'subject', 'frequentWords'] IS DISTINCT FROM v_words->'expected'
      OR COALESCE(NULLIF(v_trend #> ARRAY[v_words->>'subject', 'frequentWordMinimumRate'], 'null'::JSONB), '0.2'::JSONB)
        IS DISTINCT FROM v_words->'expectedMinimum' THEN
      RAISE EXCEPTION 'Frequent words changed since the baseline for %; no changes saved.', v_words->>'subject';
    END IF;
  END LOOP;

  FOR v_change IN SELECT * FROM jsonb_array_elements(v_data->'changes') LOOP
    IF (SELECT count(*) FROM jsonb_array_elements(v_major #> ARRAY[v_change->>'subject', 'majors']) AS item
        WHERE item->>'name' = v_change->>'major') <> 1 THEN
      RAISE EXCEPTION 'Major item not found exactly once: % / %', v_change->>'subject', v_change->>'major';
    END IF;
    SELECT (ordinality - 1)::INTEGER INTO v_major_index
    FROM jsonb_array_elements(v_major #> ARRAY[v_change->>'subject', 'majors']) WITH ORDINALITY AS items(item, ordinality)
    WHERE item->>'name' = v_change->>'major';
    v_major_item := v_major #> ARRAY[v_change->>'subject', 'majors', v_major_index::TEXT];
    IF (SELECT count(*) FROM jsonb_array_elements(v_major_item->'middleItems') AS item
        WHERE item->>'name' = v_change->>'oldName') <> 1
      OR (SELECT count(*) FROM jsonb_array_elements(v_trend #> ARRAY[v_change->>'subject', 'topics']) AS item
        WHERE item->>'name' = v_change->>'topic') <> 1 THEN
      RAISE EXCEPTION 'Middle item or topic not found exactly once: % / %', v_change->>'subject', v_change->>'oldName';
    END IF;
    SELECT (ordinality - 1)::INTEGER INTO v_middle_index
    FROM jsonb_array_elements(v_major_item->'middleItems') WITH ORDINALITY AS items(item, ordinality)
    WHERE item->>'name' = v_change->>'oldName';
    SELECT (ordinality - 1)::INTEGER INTO v_topic_index
    FROM jsonb_array_elements(v_trend #> ARRAY[v_change->>'subject', 'topics']) WITH ORDINALITY AS items(item, ordinality)
    WHERE item->>'name' = v_change->>'topic';
    v_topic := v_trend #> ARRAY[v_change->>'subject', 'topics', v_topic_index::TEXT];
    IF v_topic->'trendCounts' IS DISTINCT FROM v_change->'oldCounts'
      OR v_major_item #> ARRAY['middleItems', v_middle_index::TEXT, 'trendCounts'] IS DISTINCT FROM v_change->'oldCounts' THEN
      RAISE EXCEPTION 'Trend counts changed since the baseline for % / %; no changes saved.', v_change->>'subject', v_change->>'oldName';
    END IF;
    IF EXISTS (SELECT 1 FROM generate_series(0, 33) AS exam(i)
      WHERE (v_major_item->'trendCounts'->>i)::INTEGER IS DISTINCT FROM
        (SELECT SUM((middle->'trendCounts'->>i)::INTEGER)::INTEGER FROM jsonb_array_elements(v_major_item->'middleItems') AS middle)) THEN
      RAISE EXCEPTION 'Major item totals are inconsistent: % / %', v_change->>'subject', v_change->>'major';
    END IF;
    IF v_change->>'oldName' <> v_change->>'newName' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_major_item->'middleItems') AS item WHERE item->>'name' = v_change->>'newName'
    ) THEN RAISE EXCEPTION 'Renamed middle item already exists: %', v_change->>'newName'; END IF;

    v_counts := v_change->'newCounts';
    SELECT SUM(value::INTEGER)::INTEGER, count(*) FILTER (WHERE value::INTEGER > 0)::INTEGER
      INTO v_question_count, v_exam_count FROM jsonb_array_elements_text(v_counts) AS counts(value);
    v_total := (v_trend #>> ARRAY[v_change->>'subject', 'summary', 'allQuestionCount'])::INTEGER;
    IF v_total IS NULL OR v_total <= 0 THEN RAISE EXCEPTION 'Invalid subject total: %', v_change->>'subject'; END IF;
    v_topic := jsonb_set(v_topic, '{trendCounts}', v_counts);
    v_topic := jsonb_set(v_topic, '{questionCount}', to_jsonb(v_question_count));
    v_topic := jsonb_set(v_topic, '{examCount}', to_jsonb(v_exam_count));
    v_topic := jsonb_set(v_topic, '{subjectPercent}', to_jsonb(round(v_question_count * 100.0 / v_total, 1)));
    v_topic := jsonb_set(v_topic, '{scopePercent}', to_jsonb(round(v_question_count * 100.0 / v_total, 1)));
    v_trend := jsonb_set(v_trend, ARRAY[v_change->>'subject', 'topics', v_topic_index::TEXT], v_topic);
    v_major_item := jsonb_set(v_major_item, ARRAY['middleItems', v_middle_index::TEXT, 'name'], v_change->'newName');
    v_major_item := jsonb_set(v_major_item, ARRAY['middleItems', v_middle_index::TEXT, 'trendCounts'], v_counts);
    SELECT jsonb_agg(total ORDER BY i) INTO v_counts FROM (
      SELECT i, SUM((middle->'trendCounts'->>i)::INTEGER)::INTEGER AS total
      FROM generate_series(0, 33) AS exam(i)
      CROSS JOIN jsonb_array_elements(v_major_item->'middleItems') AS middle GROUP BY i
    ) AS totals;
    v_major_item := jsonb_set(v_major_item, '{trendCounts}', v_counts);
    v_major := jsonb_set(v_major, ARRAY[v_change->>'subject', 'majors', v_major_index::TEXT], v_major_item);
  END LOOP;

  FOR v_target IN SELECT * FROM jsonb_array_elements(v_data->'targets') LOOP
    IF (SELECT count(*) FROM jsonb_array_elements(v_major #> ARRAY[v_target->>'subject', 'majors']) AS item
        WHERE item->>'name' = v_target->>'major') <> 1 THEN
      RAISE EXCEPTION 'Frequent-word major not found exactly once: % / %',
        v_target->>'subject', v_target->>'major';
    END IF;
    SELECT item INTO v_major_item FROM jsonb_array_elements(v_major #> ARRAY[v_target->>'subject', 'majors']) AS item
    WHERE item->>'name' = v_target->>'major';
    IF (SELECT count(*) FROM jsonb_array_elements(v_major_item->'middleItems') AS item
        WHERE item->>'name' = v_target->>'middle') <> 1 THEN
      RAISE EXCEPTION 'Frequent-word middle not found exactly once: % / % / %',
        v_target->>'subject', v_target->>'major', v_target->>'middle';
    END IF;
    SELECT item->'trendCounts' INTO v_counts FROM jsonb_array_elements(v_major_item->'middleItems') AS item
    WHERE item->>'name' = v_target->>'middle';
    IF v_counts IS NULL OR (SELECT SUM(value::INTEGER)::INTEGER FROM jsonb_array_elements_text(v_counts) AS counts(value))
      IS DISTINCT FROM (v_target->>'target')::INTEGER THEN
      RAISE EXCEPTION 'Frequent-word target does not match classification: % / % / %',
        v_target->>'subject', v_target->>'major', v_target->>'middle';
    END IF;
  END LOOP;
  FOR v_words IN SELECT * FROM jsonb_array_elements(v_data->'words') LOOP
    v_trend := jsonb_set(v_trend, ARRAY[v_words->>'subject', 'frequentWords'], v_words->'replacement');
    v_trend := jsonb_set(v_trend, ARRAY[v_words->>'subject', 'frequentWordMinimumRate'], v_words->'minimum');
  END LOOP;
  UPDATE public.exam_trend_data SET trend_ledger = v_trend, major_ledger = v_major, updated_at = NOW()
  WHERE id = 'global';
END
$correction$;
COMMIT;
`

await writeFile(outputPath, sql, { flag: 'wx', mode: 0o600 })
console.log(`Prepared private SQL for ${changes.length} middle items and ${words.length} subjects: ${outputPath}`)
