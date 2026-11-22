import { useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { downloadPastQuestionPdf, WATERMARK_POSITIONS } from './past-question-pdf';
import { areaMiddleOptions, isAreaEligible, matchesQuestionArea } from './past-question-area';
import { loadProductionBank, loadProductionImage, saveProductionBank } from './school-question-production-data';
import {
  downloadSchoolTemplate, loadSchoolBank, readSchoolImages, readSchoolWorkbook, saveSchoolBank,
} from './school-question-preview-data';
import type { SchoolBank, SchoolImage, SchoolQuestion } from './school-question-preview-data';
import './PastQuestionPrototype.css';
import './SchoolQuestionPreview.css';

type Role = 'teacher' | 'student' | 'admin';
type DisplayQuestion = { question: SchoolQuestion; options: { text: string; sourceIndex: number }[] };
const SCHOOLS = [{ id: 'a', name: 'サンプル学校A' }, { id: 'b', name: 'サンプル学校B' }];
const NOTICE = '学校内でのみ利用してください。問題・画像・PDF・印刷物を外部へ転載・再配布・共有・公開しないでください。';
const normalized = (value: string) => value.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').toLocaleLowerCase('ja');

function shuffle<T>(items: T[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function correctPositions(item: DisplayQuestion) {
  return item.options.flatMap((option, index) => item.question.answer.includes(option.sourceIndex + 1) ? [index + 1] : []);
}

function Figure({ image, client }: { image: SchoolImage; client?: SupabaseClient }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    setUrl('');
    setError('');
    const fetchImage = image.blob ? Promise.resolve(image.blob) : client
      ? loadProductionImage(client, image) : Promise.reject(new Error('画像の保存先を利用できません。'));
    void fetchImage.then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch((failure: unknown) => {
      if (active) setError(`画像を読み込めませんでした。${failure instanceof Error ? failure.message : '接続を確認してください。'}`);
    });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [image, client]);
  return <figure className="question-figure">{url ? <img src={url} alt="問題に付属する図" /> : <p role={error ? 'alert' : 'status'}>{error || '画像を読み込んでいます…'}</p>}</figure>;
}

export interface SchoolQuestionProductionContext {
  client: SupabaseClient;
  schoolId: string;
  schoolName: string;
  role: 'teacher' | 'student';
  loginId: string;
}

export default function SchoolQuestionPreview({ production }: { production?: SchoolQuestionProductionContext } = {}) {
  const [schoolId, setSchoolId] = useState(production?.schoolId ?? 'a');
  const [role, setRole] = useState<Role>(production?.role ?? 'teacher');
  const [bank, setBank] = useState<SchoolBank>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'replace' | 'merge'>('merge');
  const [workbook, setWorkbook] = useState<File>();
  const [images, setImages] = useState<File[]>([]);
  const [searchMode, setSearchMode] = useState<'area' | 'exam'>('area');
  const [subject, setSubject] = useState('');
  const [categoriesSelected, setCategoriesSelected] = useState<string[]>([]);
  const [middlesSelected, setMiddlesSelected] = useState<string[]>([]);
  const [categorySearch, setCategorySearch] = useState('');
  const [questionSearch, setQuestionSearch] = useState('');
  const [exam, setExam] = useState('');
  const [count, setCount] = useState('10');
  const [studentOutputMode, setStudentOutputMode] = useState<'screen' | 'pdf'>('screen');
  const [output, setOutput] = useState<DisplayQuestion[]>([]);
  const [selected, setSelected] = useState<Record<number, number[]>>({});
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const workbookInput = useRef<HTMLInputElement>(null);
  const imagesInput = useRef<HTMLInputElement>(null);
  const schoolName = production?.schoolName ?? SCHOOLS.find((school) => school.id === schoolId)?.name ?? '';
  const watermark = role === 'teacher' ? `学校名: ${schoolName}` : `学校名: ${schoolName} / 利用者ID: ${production?.loginId ?? 'student001'}`;

  useEffect(() => {
    let active = true;
    setBank(undefined);
    setOutput([]);
    setSelected({});
    setChecked({});
    setSubject('');
    setCategoriesSelected([]);
    setMiddlesSelected([]);
    setCategorySearch('');
    setQuestionSearch('');
    setExam('');
    setSearchMode('area');
    setError('');
    setMessage('');
    if (role === 'admin') {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    void (production ? loadProductionBank(production.client, schoolId) : loadSchoolBank(schoolId)).then((result) => {
      if (active) setBank(result ?? { schoolId, questions: [], images: [] });
    }).catch((loadError: unknown) => {
      if (active) setError(`教材を読み込めませんでした。${loadError instanceof Error ? loadError.message : '保存領域を確認してください。'}`);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [schoolId, role, production]);

  const subjects = useMemo(() => [...new Set((bank?.questions ?? []).map((item) => item.subject))], [bank]);
  const areaQuestions = useMemo(() => (bank?.questions ?? []).map((item) => ({
    ...item, majorCategory: item.category, middleCategory: item.middle,
  })), [bank]);
  const categories = useMemo(() => [...new Set(areaQuestions
    .filter((item) => (!subject || item.subject === subject) && isAreaEligible(item, false))
    .map((item) => item.majorCategory))].sort((a, b) => a.localeCompare(b, 'ja')), [areaQuestions, subject]);
  const visibleCategories = categories.filter((item) => normalized(item).includes(normalized(categorySearch)));
  const middleOptions = areaMiddleOptions(areaQuestions, subject, categoriesSelected, false);
  const exams = useMemo(() => [...new Set(areaQuestions.map((item) => item.exam).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => Number(a) - Number(b)), [areaQuestions]);
  const matches = useMemo(() => {
    const terms = questionSearch.split(/[\s　、,，/]+/).map(normalized).filter(Boolean);
    return areaQuestions.filter((item) => {
      if (searchMode === 'area' && !matchesQuestionArea(item, subject, categoriesSelected, middlesSelected, false)) return false;
      if (searchMode === 'exam' && exam && item.exam !== exam) return false;
      const searchable = normalized([item.subject, item.category, item.middle, item.number, item.prompt,
        ...item.options, item.answer.join(' '), item.explanation, item.figure, item.exam ?? ''].join(' '));
      return terms.every((term) => searchable.includes(term));
    });
  }, [areaQuestions, searchMode, subject, categoriesSelected, middlesSelected, exam, questionSearch]);
  const validCount = Number.isInteger(Number(count)) && Number(count) > 0;
  const imageMap = useMemo(() => new Map((bank?.images ?? []).map((image) => [image.name, image])), [bank]);

  const clearUploadSelection = () => {
    setWorkbook(undefined);
    setImages([]);
    if (workbookInput.current) workbookInput.current.value = '';
    if (imagesInput.current) imagesInput.current.value = '';
  };

  const upload = async () => {
    if (role !== 'teacher' || busy) return;
    if (mode === 'replace' && !window.confirm(production
      ? 'この学校の現在の問題と画像を入れ替えます。以前の問題はバックアップからのみ復旧できます。続けますか？'
      : 'この学校の問題と画像をすべて入れ替えます。以前の教材は残りません。続けますか？')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (workbook && !/\.xlsx$/i.test(workbook.name)) throw new Error('Excelは.xlsx形式を選択してください。');
      if (workbook && workbook.size > 10 * 1024 * 1024) throw new Error('Excelは10MB以下にしてください。');
      const questions = workbook ? readSchoolWorkbook(await workbook.arrayBuffer()) : undefined;
      const nextImages = await readSchoolImages(images);
      if (!bank) throw new Error('登録済み教材を読み込んでからお試しください。');
      const updated = production
        ? await saveProductionBank(production.client, bank, questions, nextImages, mode)
        : await saveSchoolBank(schoolId, questions, nextImages, mode);
      setBank(updated);
      setOutput([]);
      setSelected({});
      setChecked({});
      setSubject('');
      setCategoriesSelected([]);
      setMiddlesSelected([]);
      setExam('');
      clearUploadSelection();
      setMessage(`${mode === 'replace' ? '総入れ替え' : '上書き・追加'}しました（問題${updated.questions.length}問、画像${updated.images.length}枚）。`);
    } catch (uploadError) {
      setError(`登録できませんでした。${uploadError instanceof Error ? uploadError.message : 'ファイルを確認してください。'}`);
    } finally {
      setBusy(false);
    }
  };

  const generate = () => {
    if (!validCount || !matches.length) return;
    const next = shuffle(matches).slice(0, Number(count)).map((question) => {
      const options = question.options.map((text, sourceIndex) => ({ text, sourceIndex }));
      const numericFigure = Boolean(question.figure) && question.options.every((option) => /^[1-4]$/.test(option));
      return { question, options: numericFigure ? options : shuffle(options) };
    });
    setOutput(next);
    setSelected({});
    setChecked({});
    setMessage(`${next.length}問を出力しました。`);
    setError('');
    if (role === 'student' && studentOutputMode === 'pdf') void download(next);
  };

  const download = async (items = output) => {
    if (!items.length || busy) return;
    if (role === 'teacher') {
      window.print();
      return;
    }
    setBusy(true);
    setError('');
    try {
      await downloadPastQuestionPdf('学校別オリジナル問題', items.map((item) => ({
        subject: item.question.subject, majorCategory: item.question.category, number: item.question.number,
        prompt: item.question.prompt, options: item.options.map((option) => option.text),
        answer: correctPositions(item).map((position) => `${position}（${item.options[position - 1].text}）`).join('、'),
        explanation: item.question.explanation, figure: item.question.figure,
        multipleAnswers: item.question.answer.length > 1,
      })), async (name) => {
        const image = imageMap.get(name);
        if (!image) throw new Error(`画像「${name}」がありません。`);
        if (image.blob) return image.blob;
        if (!production) throw new Error(`画像「${name}」を読み込めません。`);
        return loadProductionImage(production.client, image);
      }, undefined, NOTICE, watermark);
      setMessage('PDFのダウンロードを開始しました。');
    } catch (downloadError) {
      setError(`PDFを作成できませんでした。${downloadError instanceof Error ? downloadError.message : 'もう一度お試しください。'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={`past-question-prototype school-preview ${role}`}>
      {role !== 'admin' && WATERMARK_POSITIONS.map((position) => (
        <div key={position} className="print-watermark" style={{ top: `${position}%` }} aria-hidden="true">{watermark}</div>
      ))}
      <header className="past-question-header">
        <div>{production && <a className="back-link" href="./past-questions.html">過去問へ戻る</a>}<h1>学校別オリジナル問題</h1><p>{production ? schoolName : `ローカル試作 / ${schoolName}`}</p></div>
        {role === 'teacher' && <button className="secondary-button print-button" onClick={() => void download()} disabled={!output.length || busy}>印刷 / PDF保存</button>}
      </header>
      {!production && <section className="legal-notice school-preview-controls" role="note">
        <strong>画面確認用の試作です。</strong> 本番・Supabaseには接続しません。学校と役割は模擬で、認証・学校間の安全性・暗号化は実装していません。
        教材はこのブラウザーに保存され、同じ端末の利用者から閲覧できるため、実際の機密教材は使用しないでください。
      </section>}
      {!production && <section className="student-mode-panel school-preview-controls">
        <label>学校
          <select aria-label="学校" value={schoolId} disabled={busy} onChange={(event) => {
            clearUploadSelection(); setSchoolId(event.target.value); setBank(undefined); setOutput([]);
          }}>{SCHOOLS.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}</select>
        </label>
        <label>試作の役割
          <select aria-label="試作の役割" value={role} disabled={busy} onChange={(event) => {
            const value = event.target.value;
            if (value === 'teacher' || value === 'student' || value === 'admin') {
              clearUploadSelection(); setRole(value); setBank(undefined); setOutput([]);
            }
          }}>
            <option value="teacher">教員</option><option value="student">学生</option><option value="admin">管理者</option>
          </select>
        </label>
        {role === 'student' && <span>試作の利用者ID: student001</span>}
      </section>}
      {role === 'admin' ? <section className="access-panel">管理者画面では学校の教材を表示・編集しません（画面の模擬表示）。</section> : <>
        <section className="legal-notice"><strong>{NOTICE}</strong></section>
        {role === 'teacher' && <section className="search-panel school-preview-controls">
          <h2>教材を登録</h2>
          <p>Excelは科目ごとのシートで登録します。PNGは「科目名＋問題番号.png」（例: 解剖学2.png）とし、Excelの「図」に同じ名前を入力します。</p>
          <button type="button" className="secondary-button" onClick={downloadSchoolTemplate}>入力説明付きExcelサンプルをダウンロード</button>
          <div className="student-mode-panel school-preview-mode">
            <label><input type="radio" name="upload-mode" checked={mode === 'merge'} onChange={() => setMode('merge')} />上書き・追加</label>
            <label><input type="radio" name="upload-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />新規（総入れ替え）</label>
          </div>
          <p>{mode === 'merge'
            ? '同じ科目＋問題番号を更新し、新しい問題を追加します。同じ名前のPNGは置き換えます。'
            : production
              ? '現在の問題・画像を選択した教材に入れ替えます。以前の画像ファイルはバックアップ管理のためStorageに残ります。'
              : 'この学校の既存の問題・画像をすべて削除し、選択した教材に入れ替えます。'}</p>
          <label className="field-label">問題Excel（.xlsx）
            <input ref={workbookInput} type="file" accept=".xlsx" disabled={busy} onChange={(event) => setWorkbook(event.currentTarget.files?.[0])} />
          </label>
          <label className="field-label">画像（PNG、複数選択可）
            <input ref={imagesInput} type="file" accept=".png,image/png" multiple disabled={busy} onChange={(event) => setImages(Array.from(event.currentTarget.files ?? []))} />
          </label>
          <button type="button" className="primary-button" disabled={busy || loading || !bank || (!workbook && !images.length)} onClick={() => void upload()}>この学校に登録</button>
        </section>}
        {loading && <p role="status">教材を読み込んでいます…</p>}
        {message && <p className="status-message school-preview-controls" role="status">{message}</p>}
        {error && <p className="warning-message school-preview-controls" role="alert">{error}</p>}
        {role === 'student' && <section className="student-mode-panel school-preview-controls">
          <span className="panel-label">出力方法</span>
          <label><input type="radio" name="student-output" checked={studentOutputMode === 'screen'} onChange={() => setStudentOutputMode('screen')} />画面で解く</label>
          <label><input type="radio" name="student-output" checked={studentOutputMode === 'pdf'} onChange={() => setStudentOutputMode('pdf')} />PDFをダウンロード</label>
        </section>}
        {!loading && bank && <section className="search-panel school-preview-controls">
          <h2>問題を検索</h2>
          <p>登録済み: {bank.questions.length}問 / 画像 {bank.images.length}枚</p>
          <div className="search-mode-tabs" role="group" aria-label="検索方法">
            <button type="button" className={searchMode === 'area' ? 'active' : ''} onClick={() => setSearchMode('area')}>科目・大項目から探す</button>
            <button type="button" className={searchMode === 'exam' ? 'active' : ''} onClick={() => setSearchMode('exam')}>オリジナル出題回から探す</button>
          </div>
          {searchMode === 'area' ? <>
            <label className="field-label">科目
              <select value={subject} onChange={(event) => { setSubject(event.target.value); setCategoriesSelected([]); setMiddlesSelected([]); }}>
                <option value="">科目を選択</option>{subjects.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="field-label">大項目を文字検索
              <input value={categorySearch} onChange={(event) => setCategorySearch(event.target.value)} placeholder="大項目名で絞り込み" />
            </label>
            <div className="category-heading">
              <span>大項目（{categoriesSelected.length}件選択 / {visibleCategories.length}件表示）</span>
              <div>
                <button type="button" className="text-button" onClick={() => setCategoriesSelected([...new Set([...categoriesSelected, ...visibleCategories])])}>表示分を選択</button>
                <button type="button" className="text-button" onClick={() => setCategoriesSelected([])}>選択解除</button>
              </div>
            </div>
            <div className="category-list" role="group" aria-label="大項目">
              {visibleCategories.length === 0 ? <span className="muted">科目を選ぶと大項目が表示されます。</span>
                : visibleCategories.map((item) => <label key={item}>
                  <input type="checkbox" checked={categoriesSelected.includes(item)} onChange={(event) => setCategoriesSelected(event.target.checked
                    ? [...categoriesSelected, item] : categoriesSelected.filter((value) => value !== item))} />{item}
                </label>)}
            </div>
            {middleOptions.map((group) => <div key={group.category} className="middle-category-group">
              <div className="category-heading">
                <span>{group.category}の中項目（未選択なら全て対象）</span>
                <button type="button" className="text-button" onClick={() => setMiddlesSelected(middlesSelected.filter((key) => !key.startsWith(`${group.category}\u0000`)))}>選択解除</button>
              </div>
              <div className="category-list" role="group" aria-label={`${group.category}の中項目`}>
                {group.items.map((item) => {
                  const key = `${group.category}\u0000${item}`;
                  return <label key={key}><input type="checkbox" checked={middlesSelected.includes(key)} onChange={(event) =>
                    setMiddlesSelected(event.target.checked ? [...middlesSelected, key] : middlesSelected.filter((value) => value !== key))} />{item}</label>;
                })}
              </div>
            </div>)}
          </> : <label className="field-label">オリジナル出題回
            <select value={exam} onChange={(event) => setExam(event.target.value)}>
              <option value="">出題回を選択（すべて）</option>
              {exams.map((item) => <option key={item} value={item}>第{item}回</option>)}
            </select>
          </label>}
          <label className="field-label">問題文・大項目・選択肢のキーワード検索（複数語は空白区切り）
            <input value={questionSearch} onChange={(event) => setQuestionSearch(event.target.value)} placeholder="例: 骨 関節" />
          </label>
          <div className="output-controls">
            <label className="field-label count-field">出力問題数
              <input type="number" min="1" step="1" value={count} onChange={(event) => setCount(event.target.value)} />
            </label>
            {searchMode === 'exam' && <button type="button" className="secondary-button" disabled={!matches.length} onClick={() => setCount(String(matches.length))}>全問を指定</button>}
            <p className="match-count">該当 {matches.length}問。指定数が該当数より多い場合は、該当する問題をすべて出力します。</p>
            <button className="primary-button generate-button" disabled={!validCount || !matches.length || busy} onClick={generate}>
              {role === 'student' && studentOutputMode === 'pdf' ? '問題を作成してPDFをダウンロード' : '問題を出力'}
            </button>
          </div>
          {!validCount && <p role="alert" className="warning-message">問題数は1以上の整数を指定してください。</p>}
          {searchMode === 'area' && categoriesSelected.length === 0 && <p className="muted">大項目を1つ以上選択してください。</p>}
        </section>}
        {output.length > 0 && <section className="output-panel">
          <div className="output-heading"><div><h2>{role === 'teacher' ? '出力問題' : 'オリジナル問題'}</h2>
            <p>{output.length}問 / {searchMode === 'exam' && exam ? `第${exam}回` : `${subject || '全科目'}・選択した大項目`}</p></div>
            {role === 'student' && studentOutputMode === 'screen' && <p className="score-summary">正解 {Object.values(checked).filter(Boolean).length} / 解答済み {Object.keys(checked).length}</p>}
          </div>
          <ol className="question-list">
            {output.map((item, index) => {
              const answer = correctPositions(item);
              const image = item.question.figure ? imageMap.get(item.question.figure) : undefined;
              return <li className="question-card" key={`${item.question.subject}:${item.question.number}`}>
                <div className="question-meta">{index + 1}. {item.question.subject} / {item.question.category} / 問題番号 {item.question.number}</div>
                <p className="question-prompt">{item.question.prompt}</p>
                {image && <Figure image={image} client={production?.client} />}
                {role === 'student' && item.question.answer.length > 1 && <p className="multiple-answer-hint">複数選択</p>}
                <ol className="option-list">{item.options.map((option, optionIndex) => {
                  const position = optionIndex + 1;
                  return <li key={option.sourceIndex}>{role === 'student' && studentOutputMode === 'screen'
                    ? <button className={`option-button${selected[index]?.includes(position) ? ' selected' : ''}${index in checked && answer.includes(position) ? ' correct' : ''}${index in checked && selected[index]?.includes(position) && !answer.includes(position) ? ' incorrect' : ''}`} aria-pressed={selected[index]?.includes(position) ?? false} onClick={() => {
                      setSelected((current) => ({ ...current, [index]: item.question.answer.length > 1
                        ? current[index]?.includes(position) ? current[index].filter((value) => value !== position) : [...(current[index] ?? []), position]
                        : current[index]?.includes(position) ? [] : [position] }));
                      setChecked((current) => { const next = { ...current }; delete next[index]; return next; });
                    }}>{position}. {option.text}</button>
                    : <div className="option-print">{position}. {option.text}</div>}</li>;
                })}</ol>
                {(role === 'teacher' || index in checked) && item.question.explanation && <div className="question-explanation"><strong>解説:</strong><p>{item.question.explanation}</p></div>}
                {role === 'student' && studentOutputMode === 'screen' && <div className="answer-controls">
                  <button className="secondary-button" disabled={!selected[index]?.length} onClick={() => setChecked((current) => ({
                    ...current, [index]: answer.length === selected[index].length && answer.every((value) => selected[index].includes(value)),
                  }))}>解答を確認</button>
                  {index in checked && <span className={checked[index] ? 'correct-text' : 'incorrect-text'}>{checked[index] ? '正解' : 'もう一度考えてみましょう'}</span>}
                </div>}
                {(role === 'teacher' || index in checked) && <details className="answer-reveal">
                  <summary>模範解答・出題回を見る</summary><div className="answer-body">
                    <p><strong>模範解答:</strong> {answer.map((position) => `${position}（${item.options[position - 1].text}）`).join('、')}</p>
                    <p><strong>オリジナル出題回:</strong> {item.question.exam ? `第${item.question.exam}回` : '記録なし'}</p>
                  </div>
                </details>}
              </li>;
            })}
          </ol>
          <section className={`answer-key ${role}-answer-key`} aria-label="模範解答"><h2>模範解答</h2><ol>
            {output.map((item, index) => <li key={`${item.question.subject}:${item.question.number}`}><strong>{index + 1}問:</strong> {correctPositions(item).map((position) => `${position}（${item.options[position - 1].text}）`).join('、')}
              {item.question.explanation && <span className="answer-key-explanation">（解説: {item.question.explanation}）</span>}
              {role === 'teacher' && <span className="answer-key-meta">（オリジナル出題回: {item.question.exam ? `第${item.question.exam}回` : '記録なし'}）</span>}
            </li>)}
          </ol></section>
          <button type="button" className="secondary-button bottom-print-button" disabled={busy} onClick={() => void download()}>{role === 'teacher' ? '印刷 / PDF保存' : 'PDFをダウンロード'}</button>
        </section>}
      </>}
    </main>
  );
}
