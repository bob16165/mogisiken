import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { buildMiddleItemAnalysisMappingCsv, parseMiddleItemWorkbook } from './middleItemSourceWorkbook';
import type { ParsedMiddleItemWorkbook } from './middleItemSourceWorkbook';
import './MiddleItemPreview.css';

interface UploadStatus {
  kind: 'success' | 'error';
  message: string;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('ja-JP').format(value);
}

function downloadMappingSample() {
  const sampleCsv = [
    '\uFEFF"科目名","番号","項目名"',
    '"リハビリ医学","MIDDLE_SET_1-2","リハビリテーションの対象と障害者の実態"',
    '"リハビリ医学","MIDDLE_MAJOR_SET_1-2","概論"',
    '"リハビリ医学","MIDDLE_B13","リハビリテーションの対象と障害者の実態"',
    '"リハビリ医学","MIDDLE_MAJOR_B13","概論"',
  ].join('\r\n');
  const blob = new Blob([sampleCsv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = '中項目分析マッピング_登録用サンプル.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export default function MiddleItemPreview() {
  const [parsed, setParsed] = useState<ParsedMiddleItemWorkbook | null>(null);
  const [fileName, setFileName] = useState('');
  const [status, setStatus] = useState<UploadStatus | null>(null);

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!file.name.toLocaleLowerCase().endsWith('.xlsx')) {
      setStatus({ kind: 'error', message: 'Excel（.xlsx）ファイルを選択してください。' });
      return;
    }
    try {
      const result = parseMiddleItemWorkbook(await file.arrayBuffer());
      setParsed(result);
      setFileName(file.name);
      setStatus({
        kind: 'success',
        message: `${file.name} を読み込みました。${result.questionCount}問を中項目分析用の対応データに変換できます。`,
      });
    } catch (error) {
      setStatus({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Excelを読み込めませんでした。',
      });
    }
  }

  function downloadAnalysisMapping() {
    if (!parsed) return;
    const blob = new Blob([buildMiddleItemAnalysisMappingCsv(parsed)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '中項目分析マッピング.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <main className="middle-preview-page">
      <header className="middle-preview-header">
        <p className="middle-eyebrow">MIDDLE-ITEM ANALYSIS SETUP</p>
        <h1>模試結果の中項目分析を準備</h1>
        <p>分類Excelから、大項目を入口に中項目の誤答内訳を確認するためのマッピングを作成します。</p>
      </header>

      <section className="middle-privacy" aria-label="データの取り扱い">
        <strong>変換はローカル処理</strong>
        <span>元Excelはブラウザー内で処理し、問題文・模範解答はCSVに含めません。出力CSVには科目・設問キーと大項目・中項目の対応を含めます。</span>
      </section>

      <section className="middle-caveat mapping-format-guide">
        <strong>登録用CSVの読み方</strong>
        <p>CSVは「科目名・番号・項目名」の3列です。同じ末尾の番号を持つ中項目キーと大項目キーを組み合わせます。たとえば `MIDDLE_B13` は問題B13の中項目、`MIDDLE_MAJOR_B13` は同じ問題の大項目です。SET番号も同じ仕組みです。</p>
        <div className="mapping-sample-table-wrap">
          <table className="mapping-sample-table">
            <thead><tr><th>科目名</th><th>番号</th><th>項目名</th><th>意味</th></tr></thead>
            <tbody>
              <tr><td>リハビリ医学</td><td>MIDDLE_SET_1-2</td><td>リハビリテーションの対象と障害者の実態</td><td>SET 1-2の中項目</td></tr>
              <tr><td>リハビリ医学</td><td>MIDDLE_MAJOR_SET_1-2</td><td>概論</td><td>SET 1-2の大項目</td></tr>
              <tr><td>リハビリ医学</td><td>MIDDLE_B13</td><td>リハビリテーションの対象と障害者の実態</td><td>問題B13の中項目</td></tr>
              <tr><td>リハビリ医学</td><td>MIDDLE_MAJOR_B13</td><td>概論</td><td>問題B13の大項目</td></tr>
            </tbody>
          </table>
        </div>
        <button type="button" className="mapping-sample-button" onClick={downloadMappingSample}>
          登録用サンプルCSVをダウンロード（4行）
        </button>
        <p>実際の分類Excelから抜粋したデータです。先に登録しても、あとで全件CSVを登録すると同じ4行はスキップされます。</p>
      </section>

      <section className="middle-upload panel">
        <div>
          <h2>中項目分類Excelを読み込む</h2>
          <p>「出題基準、模範解答入力用(J)中項目.xlsx」を選択してください。</p>
        </div>
        <label className="middle-upload-button">
          Excelを選択
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={handleUpload}
          />
        </label>
        {status && <p className={`middle-status ${status.kind}`} role="status">{status.message}</p>}
      </section>

      {parsed ? (
        <>
          <section className="middle-summary panel">
            <div className="summary-title">
              <div>
                <p className="middle-eyebrow">ANALYSIS MAPPING</p>
                <h2>{fileName}</h2>
              </div>
              <span>{formatNumber(parsed.questionCount)}問を対応</span>
            </div>
            <div className="middle-summary-cards">
              <article><span>科目</span><strong>{formatNumber(parsed.subjects.length)}<small>科目</small></strong></article>
              <article><span>中項目</span><strong>{formatNumber(parsed.subjects.reduce((sum, subject) => sum + subject.middleItemCount, 0))}<small>項目</small></strong></article>
              <article><span>問題番号対応</span><strong>{formatNumber(parsed.questionCount)}<small>問</small></strong></article>
              <article><span>SET番号</span><strong>{formatNumber(parsed.setCount)}<small>種</small></strong></article>
            </div>
          </section>
          <aside className="middle-caveat">
            <strong>このデータの用途</strong>
            <p>出力したCSVを分析システムの「出典マッピング」に登録すると、苦手領域・AI学習ナビ・正答率分析で大項目を先に表示し、中項目の内訳へ展開できます。科目別詳細と全問題一覧では出典を大項目・中項目で表示します。CSVには問題本文や解答は含まれません。</p>
          </aside>
          <button type="button" className="mapping-download-button" onClick={downloadAnalysisMapping}>
            分析システム用マッピングCSVをダウンロード
          </button>
        </>
      ) : (
        <section className="middle-empty panel">
          <div className="middle-empty-icon" aria-hidden="true">↧</div>
          <h2>中項目分類Excelを選択してください</h2>
          <p>読み込み後、問題番号を中項目名に対応づけたCSVを出力できます。</p>
        </section>
      )}
    </main>
  );
}
