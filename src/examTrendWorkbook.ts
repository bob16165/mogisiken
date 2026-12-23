import * as XLSX from '@e965/xlsx';

export interface ExamTrendSummary {
  subject: string;
  scope: string;
  topicCount: number;
  analyzedQuestionCount: number;
  allQuestionCount: number;
  coveragePercent: number;
  examsWithTopics: number;
  availableExamCount: number;
}

export interface TopicFrequency {
  name: string;
  questionCount: number;
  examCount: number;
  subjectPercent: number;
  scopePercent: number;
  trendCounts?: number[];
}

export interface ExamYearTrend {
  exam: number;
  analyzedQuestionCount: number;
  allQuestionCount: number;
  questionCount: number;
}

export interface TopicExamTrend {
  exam: number;
  topic: string;
  questionCount: number;
}

export interface FrequentWord {
  major: string;
  middle: string;
  word: string;
  questionCount: number;
  targetCount: number;
  rate: number;
}

export interface ExamTrendWorkbook {
  summary: ExamTrendSummary;
  topics: TopicFrequency[];
  overallTrend: ExamYearTrend[];
  topicTrends: TopicExamTrend[];
  interpretationNote: string;
  frequentWords?: FrequentWord[];
  frequentWordMinimumRate?: number;
}

export type ExamTrendLedger = Record<string, ExamTrendWorkbook>;

export interface ExamTrendMajorTopic {
  name: string;
  trendCounts: number[];
}

export interface ExamTrendMajorItem extends ExamTrendMajorTopic {
  middleItems: ExamTrendMajorTopic[];
}

export interface ExamTrendMajorSubject {
  subject: string;
  majors: ExamTrendMajorItem[];
}

export type ExamTrendMajorLedger = Record<string, ExamTrendMajorSubject>;

export function isHighFrequencyWord(rate: number): boolean {
  return rate > 0.4;
}

export function judoRegionCategory(name: string): '骨折各論' | '脱臼各論' | '軟部組織損傷各論' | 'その他' {
  if (name.includes('軟部組織損傷')) return '軟部組織損傷各論';
  if (name.includes('脱臼') || name === '肘内障') return '脱臼各論';
  if (name.includes('骨折')) return '骨折各論';
  return 'その他';
}

export function splitJudoRegionMajors(subject: ExamTrendMajorSubject): ExamTrendMajorSubject {
  if (subject.subject !== '柔道整復学') return subject;
  const majors = subject.majors.flatMap((major) => {
    if (!['上肢', '下肢', '頭部・体幹'].includes(major.name)) return [major];
    const groups = new Map<string, ExamTrendMajorItem>();
    for (const middle of major.middleItems) {
      const name = `${major.name}${judoRegionCategory(middle.name)}`;
      let group = groups.get(name);
      if (!group) {
        group = { name, trendCounts: Array(34).fill(0), middleItems: [] };
        groups.set(name, group);
      }
      group.middleItems.push(middle);
      middle.trendCounts.forEach((count, index) => { group.trendCounts[index] += count; });
    }
    return [...groups.values()];
  });
  return { ...subject, majors };
}

const FREQUENT_WORD_MIDDLE_ALIASES: Record<string, Record<string, Record<string, string>>> = {
  '柔道整復学': {
    '骨折': { '分類': '骨折分類', '症状': '骨折症状', '合併症': '骨折合併症' },
    '脱臼': { '分類': '脱臼分類', '症状': '脱臼症状', '合併症': '脱臼合併症' },
  },
  '解剖学': {
    '感覚器系': { '外皮': '感覚器外皮' },
    '神経系': { '概説': '神経概説' },
    '体表解剖': { '骨格': '体表解剖骨格', '筋': '体表解剖筋' },
  },
  '病理学': {
    '炎症': { '一般': '炎症の一般', '分類': '炎症の分類' },
    '腫瘍': { '分類': '腫瘍の分類' },
  },
  '一般臨床': { '触診': { '腹部': '触診腹部' } },
  '外科学': {
    '意識障害': { '分類': '意識障害の分類' },
    '滅菌法と消毒法': { '種類': '滅菌、消毒の種類' },
  },
  '衛生学': { '環境衛生': { '環境と健康': '環境衛生の環境と健康' } },
};

export function frequentWordsForSelection(
  words: FrequentWord[],
  subject: string,
  major: string,
  middle: string,
): FrequentWord[] {
  if (!middle || (major === '大項目未設定' && middle === '記載なし')) return [];
  const workbookMiddle = FREQUENT_WORD_MIDDLE_ALIASES[subject]?.[major]?.[middle] ?? middle;
  return words.filter((entry) => entry.middle === workbookMiddle && (!major || entry.major === major))
    .sort((left, right) => right.rate - left.rate || left.word.localeCompare(right.word, 'ja'));
}

const SUBJECT_ALIASES: Record<string, string> = {
  'リハビリ医学': 'リハ医学',
  '柔整理論': '柔道整復学',
};

const SUBJECT_ORDER = [
  '必修',
  '解剖学',
  '生理学',
  '運動学',
  '病理学',
  '衛生学',
  'リハ医学',
  '一般臨床',
  '外科学',
  '整形外科',
  '柔道整復学',
];

export function compareExamTrendSubjects(left: string, right: string): number {
  const leftIndex = SUBJECT_ORDER.indexOf(SUBJECT_ALIASES[left] ?? left);
  const rightIndex = SUBJECT_ORDER.indexOf(SUBJECT_ALIASES[right] ?? right);
  if (leftIndex !== rightIndex) {
    if (leftIndex < 0) return 1;
    if (rightIndex < 0) return -1;
    return leftIndex - rightIndex;
  }
  return left.localeCompare(right, 'ja');
}

export function isExamTrendLedger(value: unknown): value is ExamTrendLedger {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([subject, report]) => {
    if (!report || typeof report !== 'object') return false;
    const candidate = report as Partial<ExamTrendWorkbook>;
    const minimumRate = candidate.frequentWordMinimumRate ?? 0.2;
    return candidate.summary?.subject === subject
      && Array.isArray(candidate.topics)
      && Array.isArray(candidate.overallTrend)
      && Array.isArray(candidate.topicTrends)
      && (minimumRate === 0.1 || minimumRate === 0.2)
      && (candidate.frequentWords === undefined || (Array.isArray(candidate.frequentWords)
        && candidate.frequentWords.every((entry) => entry
          && typeof entry.major === 'string' && !!entry.major.trim()
          && typeof entry.middle === 'string' && !!entry.middle.trim()
          && typeof entry.word === 'string' && !!entry.word.trim()
          && Number.isInteger(entry.questionCount) && entry.questionCount >= 0
          && Number.isInteger(entry.targetCount) && entry.targetCount > 0
          && entry.questionCount <= entry.targetCount
          && Number.isFinite(entry.rate) && entry.rate >= minimumRate && entry.rate <= 1)));
  });
}

export function isExamTrendMajorLedger(value: unknown): value is ExamTrendMajorLedger {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([subject, entry]) => {
    if (!entry || typeof entry !== 'object') return false;
    const candidate = entry as Partial<ExamTrendMajorSubject>;
    if (candidate.subject !== subject || !Array.isArray(candidate.majors) || candidate.majors.length === 0) {
      return false;
    }

    return candidate.majors.every((major) => {
      if (!major || typeof major.name !== 'string' || !major.name.trim()
        || !Array.isArray(major.trendCounts) || major.trendCounts.length !== 34
        || !major.trendCounts.every((count) => Number.isInteger(count) && count >= 0)
        || !Array.isArray(major.middleItems) || major.middleItems.length === 0) {
        return false;
      }

      return major.middleItems.every((middle) =>
        typeof middle.name === 'string'
        && !!middle.name.trim()
        && Array.isArray(middle.trendCounts)
        && middle.trendCounts.length === 34
        && middle.trendCounts.every((count) => Number.isInteger(count) && count >= 0))
        && major.trendCounts.every((count, index) =>
          count === major.middleItems.reduce((sum, middle) => sum + middle.trendCounts[index], 0));
    });
  });
}

export function resolveExamTrendWorkbook(ledger: ExamTrendLedger, subject: string) {
  const key = SUBJECT_ALIASES[subject] ?? subject;
  return ledger[key] ?? null;
}

export function summarizeTopicPeriod(
  analysis: ExamTrendWorkbook,
  topicName: string,
  startExam: number,
  endExam: number,
) {
  const topic = analysis.topics.find((entry) => entry.name === topicName);
  if (!topic) return null;

  const examNumbers = new Set(
    analysis.overallTrend
      .filter((entry) => entry.exam >= startExam && entry.exam <= endExam)
      .map((entry) => entry.exam),
  );
  const counts = new Map<number, number>();
  if (topic.trendCounts) {
    analysis.overallTrend.forEach((entry, index) => {
      if (examNumbers.has(entry.exam)) counts.set(entry.exam, topic.trendCounts?.[index] ?? 0);
    });
  } else {
    analysis.topicTrends.forEach((entry) => {
      if (entry.topic === topicName && examNumbers.has(entry.exam)) {
        counts.set(entry.exam, entry.questionCount);
      }
    });
  }

  return {
    questionCount: [...counts.values()].reduce((sum, count) => sum + count, 0),
    examAppearances: [...counts.values()].filter((count) => count > 0).length,
    examCount: examNumbers.size,
  };
}

type SheetRow = unknown[];

const SHEETS = {
  summary: '1_分析概要',
  topics: '2_中項目別の出題状況',
  overallTrend: '3_対象中項目の年度推移',
  topicTrends: '4_中項目別の年度推移',
  notes: '6_解釈上の注意',
  frequentWords: '16_医学用語・言語抽出の頻出語',
} as const;

const text = (value: unknown) => String(value ?? '').trim();

function numberValue(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${label}の数値を読み取れません。`);
  return parsed;
}

function rowsFor(workbook: XLSX.WorkBook, sheetName: string): SheetRow[] {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new Error(`「${sheetName}」シートが見つかりません。`);
  return XLSX.utils.sheet_to_json<SheetRow>(sheet, { header: 1, defval: '', raw: false });
}

function columnIndex(headers: SheetRow, name: string, sheetName: string): number {
  const index = headers.findIndex((value) => text(value) === name);
  if (index < 0) throw new Error(`「${sheetName}」シートに「${name}」列がありません。`);
  return index;
}

function cell(row: SheetRow, headers: SheetRow, name: string, sheetName: string) {
  return row[columnIndex(headers, name, sheetName)];
}

function parseFrequentWords(workbook: XLSX.WorkBook, subject: string): FrequentWord[] | undefined {
  const sheet = workbook.Sheets[SHEETS.frequentWords];
  if (!sheet) return undefined;
  const rows = XLSX.utils.sheet_to_json<SheetRow>(sheet, { header: 1, defval: '', raw: true });
  const headers = rows[0] ?? [];
  const expectedHeaders = ['大項目', '中項目', '語', '出現問題数', '対象問題数'];
  const indices = [0, 1, 3, 4, 5];
  if (indices.some((index, i) => text(headers[index]) !== expectedHeaders[i])) {
    throw new Error(`「${SHEETS.frequentWords}」シートの列が正しくありません。`);
  }
  const hasRate = text(headers[11]) === '出題割合';
  if (!hasRate && (subject !== '必修' || text(headers[11]))) {
    throw new Error(`「${SHEETS.frequentWords}」シートに出題割合（L列）がありません。`);
  }
  return rows.slice(1).filter((row) => row.some((value) => text(value))).map((row, index) => {
    const major = text(row[0]);
    const middle = text(row[1]);
    const word = text(row[3]);
    const questionCount = row[4];
    const targetCount = row[5];
    const rate = hasRate ? row[11] : Number(questionCount) / Number(targetCount);
    if (!major || !middle || !word || typeof questionCount !== 'number'
      || !Number.isInteger(questionCount) || questionCount < 0
      || typeof targetCount !== 'number' || !Number.isInteger(targetCount) || targetCount <= 0
      || questionCount > targetCount || typeof rate !== 'number' || !Number.isFinite(rate)
      || rate < 0 || rate > 1) {
      throw new Error(`「${SHEETS.frequentWords}」シートの${index + 2}行目を読み取れません。`);
    }
    return { major, middle, word, questionCount, targetCount, rate };
  }).filter((entry) => entry.rate >= 0.1)
    .sort((left, right) => right.rate - left.rate || left.word.localeCompare(right.word, 'ja')
      || left.major.localeCompare(right.major, 'ja') || left.middle.localeCompare(right.middle, 'ja'));
}

export function parseExamTrendWorkbook(buffer: ArrayBuffer): ExamTrendWorkbook {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });

  const summaryRows = rowsFor(workbook, SHEETS.summary);
  const summaryHeaders = summaryRows[0] ?? [];
  const summaryRow = summaryRows[1];
  if (!summaryRow) throw new Error('分析概要のデータがありません。');
  const summary: ExamTrendSummary = {
    subject: text(cell(summaryRow, summaryHeaders, '科目', SHEETS.summary)),
    scope: text(cell(summaryRow, summaryHeaders, '分析対象回', SHEETS.summary)),
    topicCount: numberValue(cell(summaryRow, summaryHeaders, '対象中項目数', SHEETS.summary), '対象中項目数'),
    analyzedQuestionCount: numberValue(cell(summaryRow, summaryHeaders, '対象問題数', SHEETS.summary), '対象問題数'),
    allQuestionCount: numberValue(cell(summaryRow, summaryHeaders, '大項目の問題数', SHEETS.summary), '大項目の問題数'),
    coveragePercent: numberValue(cell(summaryRow, summaryHeaders, '大項目内割合(%)', SHEETS.summary), '大項目内割合'),
    examsWithTopics: numberValue(cell(summaryRow, summaryHeaders, '対象が出題された回数', SHEETS.summary), '対象が出題された回数'),
    availableExamCount: numberValue(cell(summaryRow, summaryHeaders, '集計可能回数', SHEETS.summary), '集計可能回数'),
  };

  const topicRows = rowsFor(workbook, SHEETS.topics);
  const topicHeaders = topicRows[0] ?? [];
  const topics = topicRows.slice(1).filter((row) => text(row[0])).map((row): TopicFrequency => ({
    name: text(cell(row, topicHeaders, '中項目', SHEETS.topics)),
    questionCount: numberValue(cell(row, topicHeaders, '対象期間出題数', SHEETS.topics), '対象期間出題数'),
    examCount: numberValue(cell(row, topicHeaders, '出題回数', SHEETS.topics), '出題回数'),
    subjectPercent: numberValue(cell(row, topicHeaders, '大項目内割合(%)', SHEETS.topics), '大項目内割合'),
    scopePercent: numberValue(cell(row, topicHeaders, '分析範囲内割合(%)', SHEETS.topics), '分析範囲内割合'),
  }));
  if (topics.length === 0) throw new Error('中項目別の集計データがありません。');

  const overallRows = rowsFor(workbook, SHEETS.overallTrend);
  const overallHeaders = overallRows[0] ?? [];
  const overallTrend = overallRows.slice(1).filter((row) => text(row[0])).map((row): ExamYearTrend => ({
    exam: numberValue(cell(row, overallHeaders, '回', SHEETS.overallTrend), '回'),
    analyzedQuestionCount: numberValue(cell(row, overallHeaders, '対象中項目の問題数', SHEETS.overallTrend), '対象中項目の問題数'),
    allQuestionCount: numberValue(cell(row, overallHeaders, '大項目の問題数', SHEETS.overallTrend), '大項目の問題数'),
    questionCount: numberValue(cell(row, overallHeaders, '分析範囲の問題数', SHEETS.overallTrend), '分析範囲の問題数'),
  }));

  const trendRows = rowsFor(workbook, SHEETS.topicTrends);
  const trendHeaders = trendRows[0] ?? [];
  const topicTrends = trendRows.slice(1).filter((row) => text(row[0]) && text(row[1])).map((row): TopicExamTrend => ({
    exam: numberValue(cell(row, trendHeaders, '回', SHEETS.topicTrends), '回'),
    topic: text(cell(row, trendHeaders, '中項目', SHEETS.topicTrends)),
    questionCount: numberValue(cell(row, trendHeaders, '問題数', SHEETS.topicTrends), '問題数'),
  }));

  const noteRows = rowsFor(workbook, SHEETS.notes);
  const interpretationNote = text(noteRows[1]?.[0]);
  if (!summary.subject || topics.length !== summary.topicCount || overallTrend.length === 0 || topicTrends.length === 0) {
    throw new Error('Excelの集計内容に不足があります。元の分析ブックを選択してください。');
  }

  const frequentWords = parseFrequentWords(workbook, summary.subject);
  return {
    summary, topics, overallTrend, topicTrends, interpretationNote, frequentWords,
    frequentWordMinimumRate: frequentWords === undefined ? undefined : 0.1,
  };
}
