import * as XLSX from '@e965/xlsx';

export interface MiddleItemPeriod {
  id: string;
  label: string;
  start: number;
  end: number;
}

export const MIDDLE_ITEM_PERIODS: MiddleItemPeriod[] = [
  { id: 'preRevision', label: '第1〜27回', start: 1, end: 27 },
  { id: 'postRevision', label: '第28〜34回', start: 28, end: 34 },
  { id: 'beforeRecent10', label: '第1〜24回', start: 1, end: 24 },
  { id: 'recent10', label: '第25〜34回', start: 25, end: 34 },
];

export interface MiddleItemBreakdown {
  name: string;
  number: string;
  setNumbers: string[];
  questionRefs: string[];
  unmappedQuestionRefs: string[];
  yearlyCounts: Record<number, number>;
  availableExams: number[];
  missingSetNumbers: string[];
}

export interface MajorItemBreakdown {
  name: string;
  number: string;
  middleItems: MiddleItemBreakdown[];
}

export interface SubjectBreakdown {
  name: string;
  displayName: string;
  majors: MajorItemBreakdown[];
  questionCount: number;
  middleItemCount: number;
}

export interface ParsedMiddleItemWorkbook {
  subjects: SubjectBreakdown[];
  questionCount: number;
  setCount: number;
  unmatchedSetNumbers: string[];
}

interface SourceQuestion {
  section: '前半' | '後半';
  no: number;
  subject: string;
  majorName: string;
  middleName: string;
  setNumber: string;
}

interface SetFrequency {
  majorName: string;
  majorNumber: string;
  middleName: string;
  middleNumber: string;
  yearlyCounts: Record<number, number>;
  availableExams: number[];
}

interface MutableMiddleItem {
  name: string;
  number: string;
  setNumbers: Set<string>;
  questionRefs: string[];
  unmappedQuestionRefs: string[];
}

const SUBJECT_LABELS: Record<string, string> = {
  解剖: '解剖学',
  生理: '生理学',
  運動: '運動学',
  病理: '病理学',
  衛生: '衛生学',
  リハ: 'リハビリ医学',
  一般臨床: '一般臨床',
  外科: '外科学',
  整形: '整形外科',
  柔理: '柔整理論',
  必修: '必修',
};

const text = (value: unknown) => String(value ?? '').trim();

function tableRows(workbook: XLSX.WorkBook, sheetName: string) {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new Error(`「${sheetName}」シートがありません。`);
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false });
}

function findHeader(rows: unknown[][], requiredHeaders: string[], sheetName: string) {
  const rowIndex = rows.findIndex((row) => requiredHeaders.every((name) => row.some((value) => text(value) === name)));
  if (rowIndex < 0) throw new Error(`「${sheetName}」シートの見出し行を確認できません。`);
  const headers = rows[rowIndex].map(text);
  return {
    rowIndex,
    column: (name: string) => {
      const index = headers.indexOf(name);
      if (index < 0) throw new Error(`「${sheetName}」シートに「${name}」列がありません。`);
      return index;
    },
  };
}

function requiredCell(row: unknown[], index: number, label: string, sheetName: string) {
  const value = text(row[index]);
  if (!value) throw new Error(`「${sheetName}」シートの${label}が空欄です。`);
  return value;
}

function nonnegativeCount(value: unknown, label: string, sheetName: string) {
  const raw = text(value);
  if (!raw) return 0;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`「${sheetName}」シートの${label}が数値ではありません。`);
  }
  return parsed;
}

function parseQuestionRows(workbook: XLSX.WorkBook): SourceQuestion[] {
  const result: SourceQuestion[] = [];
  const seen = new Set<string>();

  for (const section of ['前半', '後半'] as const) {
    const sheetName = `${section}入力用`;
    const rows = tableRows(workbook, sheetName);
    const header = findHeader(rows, ['問題No.', '科目', '大項目', '中項目', '出題基準番号'], sheetName);
    const columns = {
      no: header.column('問題No.'),
      subject: header.column('科目'),
      major: header.column('大項目'),
      middle: header.column('中項目'),
      set: header.column('出題基準番号'),
    };

    rows.slice(header.rowIndex + 1).forEach((row) => {
      if (!text(row[columns.no])) return;
      const rawNo = text(row[columns.no]);
      const no = Number(rawNo);
      if (!Number.isInteger(no) || no < 1) {
        throw new Error(`「${sheetName}」シートの問題No.「${rawNo}」が不正です。`);
      }
      const source: SourceQuestion = {
        section,
        no,
        subject: requiredCell(row, columns.subject, '科目', sheetName),
        majorName: requiredCell(row, columns.major, '大項目', sheetName),
        middleName: requiredCell(row, columns.middle, '中項目', sheetName),
        setNumber: requiredCell(row, columns.set, '出題基準番号', sheetName),
      };
      const key = `${source.subject}:${source.section}Q${source.no}`;
      if (seen.has(key)) throw new Error(`問題の対応づけが重複しています: ${key}`);
      seen.add(key);
      result.push(source);
    });
  }

  if (result.length === 0) throw new Error('前半・後半の問題分類が見つかりません。');
  return result;
}

function parseSetFrequencies(workbook: XLSX.WorkBook, subject: string): Map<string, SetFrequency> {
  const rows = tableRows(workbook, subject);
  const header = findHeader(rows, ['大項目', '大項目番号', '中項目', '中項目番号', 'SET番号'], subject);
  const columns = {
    major: header.column('大項目'),
    majorNo: header.column('大項目番号'),
    middle: header.column('中項目'),
    middleNo: header.column('中項目番号'),
    set: header.column('SET番号'),
  };
  const examColumns = rows[header.rowIndex].flatMap((value, index) => {
    const match = /^第(\d+)回$/.exec(text(value));
    return match ? [{ exam: Number(match[1]), index }] : [];
  });
  if (examColumns.length === 0) throw new Error(`「${subject}」シートに国家試験回の列がありません。`);

  const result = new Map<string, SetFrequency>();
  rows.slice(header.rowIndex + 1).forEach((row) => {
    const setNumber = text(row[columns.set]);
    if (!setNumber) return;
    if (result.has(setNumber)) {
      throw new Error(`「${subject}」シートでSET番号「${setNumber}」が重複しています。`);
    }
    const yearlyCounts: Record<number, number> = {};
    examColumns.forEach(({ exam, index }) => {
      yearlyCounts[exam] = nonnegativeCount(row[index], `第${exam}回の出題数`, subject);
    });
    result.set(setNumber, {
      majorName: requiredCell(row, columns.major, '大項目', subject),
      majorNumber: text(row[columns.majorNo]),
      middleName: requiredCell(row, columns.middle, '中項目', subject),
      middleNumber: text(row[columns.middleNo]),
      yearlyCounts,
      availableExams: examColumns.map(({ exam }) => exam),
    });
  });
  return result;
}

function compareNumbers(left: string, right: string) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) return leftNumber - rightNumber;
  return left.localeCompare(right, 'ja');
}

export function parseMiddleItemWorkbook(buffer: ArrayBuffer): ParsedMiddleItemWorkbook {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const questions = parseQuestionRows(workbook);
  const frequenciesBySubject = new Map<string, Map<string, SetFrequency>>();
  const unmatchedSetNumbers = new Set<string>();
  const grouped = new Map<string, {
    subject: string;
    majorName: string;
    majorNumber: string;
    item: MutableMiddleItem;
  }>();
  const setNumbers = new Set<string>();

  questions.forEach((question) => {
    if (!frequenciesBySubject.has(question.subject)) {
      frequenciesBySubject.set(question.subject, parseSetFrequencies(workbook, question.subject));
    }
    const frequencies = frequenciesBySubject.get(question.subject);
    if (!frequencies) throw new Error(`「${question.subject}」のSET情報を読み込めません。`);
    const hasSetNumber = question.setNumber !== '該当なし';
    const frequency = hasSetNumber ? frequencies.get(question.setNumber) : undefined;
    if (hasSetNumber && !frequency) unmatchedSetNumbers.add(`${question.subject}:${question.setNumber}`);
    const majorName = frequency?.majorName ?? question.majorName;
    const majorNumber = frequency?.majorNumber || (hasSetNumber ? question.setNumber.split('-')[0] : '');
    const middleName = frequency?.middleName ?? question.middleName;
    const middleNumber = frequency?.middleNumber || (hasSetNumber ? question.setNumber.split('-')[1] : '') || '';
    const groupKey = JSON.stringify([question.subject, majorName, majorNumber, middleName]);
    const group: { subject: string; majorName: string; majorNumber: string; item: MutableMiddleItem } =
      grouped.get(groupKey) ?? {
        subject: question.subject,
        majorName,
        majorNumber,
        item: {
          name: middleName,
          number: middleNumber,
          setNumbers: new Set<string>(),
          questionRefs: [],
          unmappedQuestionRefs: [],
        },
      };
    if (hasSetNumber) group.item.setNumbers.add(question.setNumber);
    const questionRef = `${question.section}Q${question.no}`;
    group.item.questionRefs.push(questionRef);
    if (!hasSetNumber) group.item.unmappedQuestionRefs.push(questionRef);
    grouped.set(groupKey, group);
    if (hasSetNumber) setNumbers.add(question.setNumber);
  });

  const subjectGroups = new Map<string, Map<string, {
    name: string;
    number: string;
    middleItems: MiddleItemBreakdown[];
  }>>();
  grouped.forEach(({ subject, majorName, majorNumber, item }) => {
    const frequencies = frequenciesBySubject.get(subject);
    const setList = [...item.setNumbers].sort((a, b) => compareNumbers(a, b));
    const availableRecords = setList
      .map((setNumber) => frequencies?.get(setNumber))
      .filter((record): record is SetFrequency => Boolean(record));
    const availableExams = availableRecords.length === setList.length && availableRecords.length > 0
      ? availableRecords[0].availableExams.filter((exam) =>
        availableRecords.every((record) => exam in record.yearlyCounts))
      : [];
    const yearlyCounts: Record<number, number> = {};
    availableExams.forEach((exam) => {
      yearlyCounts[exam] = availableRecords.reduce((sum, record) => sum + record.yearlyCounts[exam], 0);
    });
    const middleItem: MiddleItemBreakdown = {
      name: item.name,
      number: item.number,
      setNumbers: setList,
      questionRefs: [...item.questionRefs].sort((left, right) => left.localeCompare(right, 'ja')),
      unmappedQuestionRefs: [...item.unmappedQuestionRefs],
      yearlyCounts,
      availableExams,
      missingSetNumbers: setList.filter((setNumber) => !frequencies?.has(setNumber)),
    };
    const majors = subjectGroups.get(subject) ?? new Map();
    const majorKey = `${majorNumber}:${majorName}`;
    const major = majors.get(majorKey) ?? {
      name: majorName,
      number: majorNumber,
      middleItems: [],
    };
    major.middleItems.push(middleItem);
    majors.set(majorKey, major);
    subjectGroups.set(subject, majors);
  });

  const subjects: SubjectBreakdown[] = [...subjectGroups.entries()].map(([name, majors]) => {
    const majorItems = [...majors.values()]
      .map((major) => ({
        ...major,
        middleItems: major.middleItems.sort((left, right) =>
          compareNumbers(left.number, right.number) || left.name.localeCompare(right.name, 'ja')),
      }))
      .sort((left, right) => compareNumbers(left.number, right.number) || left.name.localeCompare(right.name, 'ja'));
    return {
      name,
      displayName: SUBJECT_LABELS[name] ?? name,
      majors: majorItems,
      questionCount: majorItems.reduce((sum, major) =>
        sum + major.middleItems.reduce((itemSum, item) => itemSum + item.questionRefs.length, 0), 0),
      middleItemCount: majorItems.reduce((sum, major) => sum + major.middleItems.length, 0),
    };
  }).sort((left, right) => left.displayName.localeCompare(right.displayName, 'ja'));

  return {
    subjects,
    questionCount: questions.length,
    setCount: setNumbers.size,
    unmatchedSetNumbers: [...unmatchedSetNumbers].sort((left, right) => left.localeCompare(right, 'ja')),
  };
}

export function sumPeriodCounts(item: MiddleItemBreakdown, start: number, end: number): number | null {
  if (item.missingSetNumbers.length > 0 || item.unmappedQuestionRefs.length > 0) return null;
  for (let exam = start; exam <= end; exam += 1) {
    if (!item.availableExams.includes(exam)) return null;
  }
  let total = 0;
  for (let exam = start; exam <= end; exam += 1) total += item.yearlyCounts[exam] ?? 0;
  return total;
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

export function buildMiddleItemAnalysisMappingCsv(parsed: ParsedMiddleItemWorkbook) {
  const rows = [['科目名', '番号', '項目名']];
  parsed.subjects.forEach((subject) => {
    subject.majors.forEach((major) => {
      major.middleItems.forEach((item) => {
        item.setNumbers.forEach((setNumber) => {
          rows.push([subject.displayName, `MIDDLE_SET_${setNumber}`, item.name]);
          rows.push([subject.displayName, `MIDDLE_MAJOR_SET_${setNumber}`, major.name]);
        });
        item.questionRefs.forEach((reference) => {
          const match = /^(前半|後半)Q(\d+)$/.exec(reference);
          if (!match) throw new Error(`問題番号「${reference}」を分析用マッピングに変換できません。`);
          const questionNumber = `${match[1] === '後半' ? 'B' : 'Q'}${match[2]}`;
          rows.push([subject.displayName, `MIDDLE_${questionNumber}`, item.name]);
          rows.push([subject.displayName, `MIDDLE_MAJOR_${questionNumber}`, major.name]);
        });
      });
    });
  });
  if (rows.length === 1) throw new Error('中項目の問題対応がありません。');
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}
