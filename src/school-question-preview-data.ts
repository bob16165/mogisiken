import * as XLSX from '@e965/xlsx';

export interface SchoolQuestion {
  subject: string;
  number: string;
  category: string;
  middle: string;
  prompt: string;
  options: string[];
  answer: number[];
  figure: string;
  explanation: string;
  exam?: string;
}

export type SchoolImage = { name: string; blob: Blob; path?: never } | { name: string; path: string; blob?: never };

export interface SchoolBank {
  schoolId: string;
  questions: SchoolQuestion[];
  images: SchoolImage[];
  version?: number;
}

const LEGACY_HEADERS = [
  '問題番号', '大項目', '中項目', '問題', '選択肢1', '選択肢2', '選択肢3', '選択肢4',
  '模範解答', '図', '解説',
];
const HEADERS = [...LEGACY_HEADERS, '出題回'];
const SUBJECTS = ['必修', '解剖学', '生理学', '運動学', '病理学', '衛生学', 'リハ医学', '一般臨床', '外科学', '整形外科', '柔道整復学'];
const text = (value: unknown) => String(value ?? '').trim();
const identity = (value: string) => value.normalize('NFKC').trim();
const questionKey = (question: SchoolQuestion) => JSON.stringify([identity(question.subject), identity(question.number)]);
export const imageName = (name: string) => {
  const normalized = name.trim().normalize('NFC');
  return normalized && !/\.png$/i.test(normalized) ? `${normalized}.png` : normalized;
};

export function readSchoolWorkbook(buffer: ArrayBuffer): SchoolQuestion[] {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const result: SchoolQuestion[] = [];
  const keys = new Set<string>();
  for (const subject of workbook.SheetNames) {
    if (subject === '入力方法') continue;
    const sheet = workbook.Sheets[subject];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false });
    if (!LEGACY_HEADERS.every((header, index) => text(rows[0]?.[index]) === header)
      || (text(rows[0]?.[LEGACY_HEADERS.length]) && text(rows[0]?.[LEGACY_HEADERS.length]) !== '出題回')) {
      throw new Error(`「${subject}」の見出しが正しくありません。サンプルの列を変更せずに入力してください。`);
    }
    rows.slice(1).forEach((row, index) => {
      if (row.every((value) => !text(value))) return;
      const location = `${subject} ${index + 2}行目`;
      const values = HEADERS.map((_, column) => text(row[column]));
      const [number, category, middle, prompt, ...remaining] = values;
      const options = remaining.slice(0, 4);
      const rawAnswer = remaining[4].normalize('NFKC');
      const answers = rawAnswer.split(/[、,，\s]+/).filter(Boolean);
      if (!number || !category || !prompt || options.some((option) => !option)) {
        throw new Error(`${location}: 問題番号・大項目・問題・選択肢1〜4は必須です。`);
      }
      if (!answers.length || answers.some((answer) => !/^[1-4]$/.test(answer)) || new Set(answers).size !== answers.length) {
        throw new Error(`${location}: 模範解答は1〜4の番号を「1、2」のように入力してください。`);
      }
      const figure = imageName(remaining[5]);
      if (figure && (figure.includes('/') || figure.includes('\\'))) {
        throw new Error(`${location}: 図にはPNGファイル名だけを入力してください。`);
      }
      const examText = remaining[7].normalize('NFKC').trim();
      const examMatch = examText.match(/^(?:第)?(\d+)(?:回)?$/);
      if (examText && (!examMatch || !Number.isSafeInteger(Number(examMatch[1])) || Number(examMatch[1]) < 1)) {
        throw new Error(`${location}: 出題回は1以上の番号（例: 1）を入力してください。`);
      }
      const question: SchoolQuestion = {
        subject: subject.trim(), number, category, middle, prompt, options,
        answer: answers.map(Number), figure, explanation: remaining[6],
        exam: examMatch ? String(Number(examMatch[1])) : '',
      };
      const key = questionKey(question);
      if (keys.has(key)) throw new Error(`${location}: 同じ科目と問題番号が重複しています。`);
      keys.add(key);
      result.push(question);
    });
  }
  if (!result.length) throw new Error('登録する問題がありません。サンプルを使って入力してください。');
  return result;
}

export async function readSchoolImages(files: File[]): Promise<SchoolImage[]> {
  const images: SchoolImage[] = [];
  const names = new Set<string>();
  for (const file of files) {
    const name = imageName(file.name);
    if (!/\.png$/i.test(file.name)) throw new Error(`${file.name}: PNG画像を選択してください。`);
    if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name}: 画像は5MB以下にしてください。`);
    if (names.has(name)) throw new Error(`${file.name}: 同じ画像名が重複しています。`);
    const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => signature[index] === byte)) {
      throw new Error(`${file.name}: PNG画像として読み込めません。`);
    }
    try {
      const bitmap = await createImageBitmap(file);
      bitmap.close();
    } catch {
      throw new Error(`${file.name}: PNG画像を開けません。ファイルが壊れていないか確認してください。`);
    }
    names.add(name);
    images.push({ name, blob: file });
  }
  return images;
}

export function combineSchoolBank(
  schoolId: string, previous: SchoolBank | undefined, questions: SchoolQuestion[] | undefined,
  images: SchoolImage[], mode: 'replace' | 'merge',
): SchoolBank {
  if (mode === 'replace' && !questions?.length) throw new Error('総入れ替えには問題を入力したExcelが必要です。');
  if (!questions && !images.length) throw new Error('ExcelまたはPNG画像を選択してください。');
  const mergedQuestions = new Map((mode === 'merge' ? previous?.questions ?? [] : []).map((item) => [questionKey(item), item]));
  const mergedImages = new Map((mode === 'merge' ? previous?.images ?? [] : []).map((item) => [item.name, item]));
  questions?.forEach((item) => mergedQuestions.set(questionKey(item), item));
  images.forEach((item) => mergedImages.set(item.name, item));
  const missing = [...new Set([...mergedQuestions.values()].map((item) => item.figure)
    .filter((name) => name && !mergedImages.has(name)))];
  if (missing.length) throw new Error(`参照先のPNGがありません: ${missing.join('、')}`);
  return { schoolId, questions: [...mergedQuestions.values()], images: [...mergedImages.values()] };
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mogisiken-school-question-preview', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('schools', { keyPath: 'schoolId' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('試作の保存領域を開けませんでした。'));
  });
}

export async function loadSchoolBank(schoolId: string) {
  const db = await openDatabase();
  return new Promise<SchoolBank | undefined>((resolve, reject) => {
    const transaction = db.transaction('schools', 'readonly');
    const request = transaction.objectStore('schools').get(schoolId);
    request.onsuccess = () => resolve(request.result as SchoolBank | undefined);
    request.onerror = () => reject(request.error ?? new Error('教材を読み込めませんでした。'));
    transaction.oncomplete = () => db.close();
    transaction.onabort = () => db.close();
  });
}

export async function saveSchoolBank(
  schoolId: string, questions: SchoolQuestion[] | undefined, images: SchoolImage[], mode: 'replace' | 'merge',
) {
  const db = await openDatabase();
  return new Promise<SchoolBank>((resolve, reject) => {
    const transaction = db.transaction('schools', 'readwrite');
    const store = transaction.objectStore('schools');
    const request = store.get(schoolId);
    let updated: SchoolBank;
    let validationError: unknown;
    request.onsuccess = () => {
      try {
        updated = combineSchoolBank(schoolId, request.result as SchoolBank | undefined, questions, images, mode);
        store.put(updated);
      } catch (error) {
        validationError = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => { db.close(); resolve(updated); };
    transaction.onabort = () => {
      db.close();
      reject(validationError ?? transaction.error ?? new Error('教材の保存が中断されました。'));
    };
  });
}

export function createSchoolTemplate() {
  const workbook = XLSX.utils.book_new();
  const instructions = XLSX.utils.aoa_to_sheet([
    ['学校別オリジナル問題 Excel入力方法'],
    ['このシートは説明用です。問題は科目名のシートに入力してください。'],
    ['シート名', '科目名にします。科目ごとにシートを複製し、名前を変更できます。'],
    ['問題番号', '必須。出題回が異なっても、同じ科目内で重複しない番号を入力します。上書き時の照合に使います。'],
    ['大項目', '必須。問題を検索するための分類名です。'],
    ['中項目', '任意。問題の詳しい分類名です。'],
    ['問題', '必須。問題文を入力します。'],
    ['選択肢1〜4', '必須。それぞれ1つずつ入力します。'],
    ['模範解答', '必須。正解の番号を入力します。複数の場合は「1、2」と入力します。'],
    ['図', '任意。科目名＋問題番号.png（例: 解剖学2.png）を入力し、同名のPNGを別途アップロードします。'],
    ['解説', '任意。模範解答の解説を入力します。'],
    ['出題回', '任意。1以上の番号を入力します。同じ出題回を各科目に入力すると、回ごとに全科目の問題を出力できます。'],
    ['更新', '上書きは同じ科目＋問題番号を更新し、未登録の問題を追加します。'],
    ['注意', '1行目の見出し・列順は変更しないでください。解剖学の画像なし・画像ありの記入例は登録前に削除してください。'],
  ]);
  instructions['!cols'] = [{ wch: 20 }, { wch: 85 }];
  XLSX.utils.book_append_sheet(workbook, instructions, '入力方法');
  for (const subject of SUBJECTS) {
    const examples = subject === '解剖学' ? [
      ['1', '運動器', '骨', '画像なしの問題例', '選択肢A', '選択肢B', '選択肢C', '選択肢D', '1', '', '解説の例', '1'],
      ['2', '運動器', '骨', '画像ありの問題例', '選択肢A', '選択肢B', '選択肢C', '選択肢D', '2', '解剖学2.png', '解説の例', '1'],
    ] : [];
    const sheet = XLSX.utils.aoa_to_sheet([HEADERS, ...examples]);
    sheet['!cols'] = HEADERS.map(() => ({ wch: 22 }));
    XLSX.utils.book_append_sheet(workbook, sheet, subject);
  }
  return workbook;
}

export function downloadSchoolTemplate() {
  const workbook = createSchoolTemplate();
  XLSX.writeFile(workbook, '学校別オリジナル問題_入力サンプル.xlsx');
}
