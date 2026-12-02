import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  isExamTrendLedger,
  parseExamTrendWorkbook,
  resolveExamTrendWorkbook,
  summarizeTopicPeriod as summarizeLedgerTopicPeriod,
} from './examTrendWorkbook';
import type { ExamTrendLedger, ExamTrendWorkbook } from './examTrendWorkbook';
import './ExamTrendAnalysis.css';

interface UploadStatus {
  kind: 'success' | 'error';
  message: string;
}

const PERIODS = {
  preRevision: { id: 'preRevision', label: '第1〜27回（基準刷新前）', start: 1, end: 27 },
  postRevision: { id: 'postRevision', label: '第28〜34回（基準刷新後）', start: 28, end: 34 },
  beforeRecent10: { id: 'beforeRecent10', label: '第1〜24回（直近10回より前）', start: 1, end: 24 },
  recent10: { id: 'recent10', label: '第25〜34回（直近10回）', start: 25, end: 34 },
  all: { id: 'all', label: '第1〜34回（全期間）', start: 1, end: 34 },
} as const;

type PeriodId = keyof typeof PERIODS;
type Period = (typeof PERIODS)[PeriodId];

const FREQUENCY_PERIODS = [
  PERIODS.postRevision,
  PERIODS.recent10,
  PERIODS.preRevision,
  PERIODS.beforeRecent10,
  PERIODS.all,
];

const COMPARISON_PERIODS = [
  PERIODS.preRevision,
  PERIODS.postRevision,
  PERIODS.beforeRecent10,
  PERIODS.recent10,
];

interface PeriodSummary {
  questionCount: number;
  examAppearances: number;
  examCount: number;
  examRate: number;
  questionShare: number;
}

interface RankedTopic extends PeriodSummary {
  name: string;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('ja-JP').format(value);
}

function periodExams(analysis: ExamTrendWorkbook, period: Period) {
  return analysis.overallTrend.filter((entry) => entry.exam >= period.start && entry.exam <= period.end);
}

function summarizeTopicPeriod(
  analysis: ExamTrendWorkbook,
  topicName: string,
  period: Period,
): PeriodSummary {
  const exams = periodExams(analysis, period);
  const topicSummary = summarizeLedgerTopicPeriod(analysis, topicName, period.start, period.end);
  const questionCount = topicSummary?.questionCount ?? 0;
  const examAppearances = topicSummary?.examAppearances ?? 0;
  const totalQuestionCount = exams.reduce((sum, exam) => sum + exam.questionCount, 0);
  return {
    questionCount,
    examAppearances,
    examCount: topicSummary?.examCount ?? exams.length,
    examRate: exams.length > 0 ? (examAppearances / exams.length) * 100 : 0,
    questionShare: totalQuestionCount > 0 ? (questionCount / totalQuestionCount) * 100 : 0,
  };
}

function rankTopicsForPeriod(analysis: ExamTrendWorkbook, period: Period): RankedTopic[] {
  const exams = periodExams(analysis, period);
  const examNumbers = new Set(exams.map((entry) => entry.exam));
  const countsByTopic = new Map<string, Map<number, number>>();
  if (analysis.topics.every((topic) => topic.trendCounts)) {
    analysis.topics.forEach((topic) => {
      const counts = new Map<number, number>();
      analysis.overallTrend.forEach((entry, index) => {
        if (examNumbers.has(entry.exam)) counts.set(entry.exam, topic.trendCounts?.[index] ?? 0);
      });
      countsByTopic.set(topic.name, counts);
    });
  } else {
    analysis.topicTrends.forEach((entry) => {
      if (!examNumbers.has(entry.exam)) return;
      const counts = countsByTopic.get(entry.topic) ?? new Map<number, number>();
      counts.set(entry.exam, entry.questionCount);
      countsByTopic.set(entry.topic, counts);
    });
  }
  const totalQuestionCount = exams.reduce((sum, entry) => sum + entry.questionCount, 0);

  return analysis.topics.map((topic) => {
    const counts = countsByTopic.get(topic.name) ?? new Map<number, number>();
    const questionCount = exams.reduce((sum, exam) => sum + (counts.get(exam.exam) ?? 0), 0);
    const examAppearances = exams.filter((exam) => (counts.get(exam.exam) ?? 0) > 0).length;
    return {
      name: topic.name,
      questionCount,
      examAppearances,
      examCount: exams.length,
      examRate: exams.length > 0 ? (examAppearances / exams.length) * 100 : 0,
      questionShare: totalQuestionCount > 0 ? (questionCount / totalQuestionCount) * 100 : 0,
    };
  }).sort((left, right) => right.questionCount - left.questionCount || left.name.localeCompare(right.name, 'ja'));
}

function TrendChart({ values, label }: { values: { exam: number; questionCount: number }[]; label: string }) {
  const width = 1000;
  const height = 260;
  const chartTop = 18;
  const chartBottom = 218;
  const chartHeight = chartBottom - chartTop;
  const slot = width / Math.max(values.length, 1);
  const max = Math.max(...values.map((entry) => entry.questionCount), 1);

  return (
    <div className="trend-chart-scroll">
      <svg
        className="trend-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${label}、第1回から第${values.length}回までの問題数の推移`}
      >
        {[0, 0.5, 1].map((fraction) => {
          const y = chartBottom - chartHeight * fraction;
          return (
            <g key={fraction}>
              <line x1="0" x2={width} y1={y} y2={y} className="chart-grid" />
              <text x="0" y={y - 4} className="chart-value">{Math.round(max * fraction)}</text>
            </g>
          );
        })}
        {values.map((entry, index) => {
          const barHeight = (entry.questionCount / max) * chartHeight;
          const x = index * slot + slot * 0.2;
          const barWidth = slot * 0.6;
          return (
            <g key={entry.exam}>
              <title>第{entry.exam}回: {entry.questionCount}問</title>
              <rect
                x={x}
                y={chartBottom - barHeight}
                width={barWidth}
                height={Math.max(barHeight, 1)}
                rx="2"
                className="chart-bar"
              />
              {(entry.exam % 5 === 0 || entry.exam === 1 || entry.exam === values.length) && (
                <text x={index * slot + slot / 2} y="242" textAnchor="middle" className="chart-label">
                  {entry.exam}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function TopicRow({
  topic,
  rank,
  selected,
  onSelect,
}: {
  topic: RankedTopic;
  rank: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <tr className={selected ? 'selected-topic' : ''}>
      <td>{rank}</td>
      <th scope="row">
        <button type="button" className="topic-select" onClick={onSelect} aria-pressed={selected}>
          {topic.name}
        </button>
      </th>
      <td>{formatNumber(topic.questionCount)}</td>
      <td>{topic.examAppearances}/{topic.examCount}回 ({topic.examRate.toFixed(1)}%)</td>
      <td>{topic.questionShare.toFixed(2)}%</td>
    </tr>
  );
}

export default function ExamTrendAnalysis() {
  const [analysis, setAnalysis] = useState<ExamTrendWorkbook | null>(null);
  const [ledger, setLedger] = useState<ExamTrendLedger>({});
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedTopic, setSelectedTopic] = useState<string>('');
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [frequencyPeriod, setFrequencyPeriod] = useState<PeriodId>('postRevision');
  const [status, setStatus] = useState<UploadStatus | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const loadLedger = async () => {
      try {
        const response = await fetch('./app/exam-trend-ledger.json', { signal: controller.signal });
        if (!response.ok) throw new Error(`出題傾向データを読み込めませんでした（${response.status}）。`);
        const loaded: unknown = await response.json();
        if (!isExamTrendLedger(loaded)) throw new Error('出題傾向データの形式が正しくありません。');
        setLedger(loaded);
        const requestedSubject = new URLSearchParams(window.location.search).get('subject') ?? '柔道整復学';
        const initial = resolveExamTrendWorkbook(loaded, requestedSubject) ?? Object.values(loaded)[0];
        if (!initial) throw new Error('利用できる出題傾向データがありません。');
        setAnalysis(initial);
        setSelectedSubject(initial.summary.subject);
        const requestedTopic = new URLSearchParams(window.location.search).get('topic') ?? '';
        setSelectedTopic(initial.topics.some((topic) => topic.name === requestedTopic)
          ? requestedTopic
          : initial.topics[0]?.name ?? '');
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setStatus({
          kind: 'error',
          message: error instanceof Error ? error.message : '出題傾向データを読み込めませんでした。',
        });
      }
    };
    void loadLedger();
    return () => controller.abort();
  }, []);

  const activePeriod = PERIODS[frequencyPeriod];
  const rankedTopics = useMemo(
    () => analysis ? rankTopicsForPeriod(analysis, activePeriod) : [],
    [analysis, activePeriod],
  );
  const visibleTopics = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('ja');
    const matching = rankedTopics.filter((topic) => topic.name.toLocaleLowerCase('ja').includes(term));
    return showAll || term ? matching : matching.slice(0, 20);
  }, [rankedTopics, search, showAll]);

  const selectedTopicTrend = useMemo(() => {
    if (!analysis || !selectedTopic) return [];
    const topic = analysis.topics.find((entry) => entry.name === selectedTopic);
    if (topic?.trendCounts) {
      return analysis.overallTrend.map((entry, index) => ({
        exam: entry.exam,
        questionCount: topic.trendCounts?.[index] ?? 0,
      }));
    }
    const counts = new Map<number, number>();
    analysis.topicTrends
      .filter((entry) => entry.topic === selectedTopic)
      .forEach((entry) => counts.set(entry.exam, entry.questionCount));
    return analysis.overallTrend.map((entry) => ({
      exam: entry.exam,
      questionCount: counts.get(entry.exam) ?? 0,
    }));
  }, [analysis, selectedTopic]);

  const selectedTopicPeriods = useMemo(
    () => analysis && selectedTopic
      ? COMPARISON_PERIODS.map((period) => ({
        period,
        summary: summarizeTopicPeriod(analysis, selectedTopic, period),
      }))
      : [],
    [analysis, selectedTopic],
  );

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!file.name.toLocaleLowerCase().endsWith('.xlsx')) {
      setStatus({ kind: 'error', message: 'Excel（.xlsx）ファイルを選択してください。' });
      return;
    }

    try {
      const parsed = parseExamTrendWorkbook(await file.arrayBuffer());
      setAnalysis(parsed);
      setSelectedSubject(ledger[parsed.summary.subject] ? parsed.summary.subject : '');
      setSelectedTopic(parsed.topics[0]?.name ?? '');
      setSearch('');
      setShowAll(false);
      setFrequencyPeriod('postRevision');
      setStatus({ kind: 'success', message: `${file.name} を読み込みました。` });
    } catch (error) {
      setStatus({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Excelを読み込めませんでした。',
      });
    }
  }

  return (
    <main className="exam-trend-page">
      <header className="trend-header">
        <p className="trend-eyebrow">NATIONAL EXAM TREND REFERENCE</p>
        <h1>国家試験過去問の出題傾向分析</h1>
        <p>全科目の分析帳簿から、過去の出題数と中項目ごとの推移を確認できます。</p>
      </header>

      <section className="trend-privacy" aria-label="データの取り扱い">
        <strong>集計データ</strong>
        <span>科目別の集計済み帳簿を表示します。手元のExcelもこのブラウザー内で処理し、問題文・解答を保存したり、サーバーへ送信したりしません。</span>
      </section>

      <section className="trend-upload panel">
        <div>
          <h2>分析帳簿から科目を選択</h2>
          <p>科目別の集計済みデータを表示します。手元の分析Excelも読み込めます。</p>
        </div>
        {Object.keys(ledger).length > 0 && (
          <label className="trend-subject-select">
            科目
            <select
              value={selectedSubject}
              onChange={(event) => {
                const next = ledger[event.target.value];
                if (!next) return;
                setSelectedSubject(event.target.value);
                setAnalysis(next);
                setSelectedTopic(next.topics[0]?.name ?? '');
                setSearch('');
                setShowAll(false);
                setFrequencyPeriod('postRevision');
              }}
            >
              <option value="">帳簿から科目を選択</option>
              {Object.values(ledger).map((report) => (
                <option key={report.summary.subject} value={report.summary.subject}>{report.summary.subject}</option>
              ))}
            </select>
          </label>
        )}
        <label className="upload-button">
          Excelを追加で読み込む
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleUpload} />
        </label>
        {status && <p className={`upload-status ${status.kind}`} role="status">{status.message}</p>}
      </section>

      {analysis ? (
        <>
          <section className="trend-summary panel" aria-label="分析概要">
            <div className="section-heading">
              <div>
                <p className="trend-eyebrow">ANALYSIS SUMMARY</p>
                <h2>{analysis.summary.subject}</h2>
              </div>
              <span className="scope-badge">{analysis.summary.scope}</span>
            </div>
            <div className="summary-cards">
              <article>
                <span>分析対象の問題</span>
                <strong>{formatNumber(analysis.summary.analyzedQuestionCount)}<small> / {formatNumber(analysis.summary.allQuestionCount)}問</small></strong>
              </article>
              <article>
                <span>分析対象の中項目</span>
                <strong>{formatNumber(analysis.summary.topicCount)}<small>項目</small></strong>
              </article>
              <article>
                <span>分析対象回</span>
                <strong>{analysis.summary.availableExamCount}<small>回</small></strong>
              </article>
              <article>
                <span>対象問題のカバー率</span>
                <strong>{analysis.summary.coveragePercent.toFixed(1)}<small>%</small></strong>
              </article>
            </div>
          </section>

          <section className="trend-chart-panel panel">
            <div className="section-heading chart-heading">
              <div>
                <p className="trend-eyebrow">YEAR-BY-YEAR TREND</p>
                <h2>{selectedTopic ? selectedTopic : '対象中項目全体'}の出題推移</h2>
              </div>
              <span className="chart-unit">問題数</span>
            </div>
            <TrendChart values={selectedTopicTrend} label={selectedTopic || '対象中項目全体'} />
            <p className="chart-caption">横軸は国家試験の回、縦軸は該当する問題数です。棒にカーソルを合わせると回ごとの数を確認できます。</p>
          </section>

          <section className="period-comparison panel">
            <div className="section-heading">
              <div>
                <p className="trend-eyebrow">PERIOD COMPARISON</p>
                <h2>{selectedTopic}の期間別比較</h2>
              </div>
            </div>
            <p className="table-hint">出題回率は1問以上出た試験回の割合、問題割合はその期間の科目全問題数に占める割合です。</p>
            <div className="period-comparison-grid">
              {selectedTopicPeriods.map(({ period, summary }) => (
                <article
                  className={`period-card ${period.id === 'postRevision' ? 'period-card-focus' : ''}`}
                  key={period.id}
                >
                  <h3>{period.label}</h3>
                  <strong className="period-question-count">{formatNumber(summary.questionCount)}<small>問</small></strong>
                  <p>出題回 {summary.examAppearances}/{summary.examCount}回 · 出題回率 {summary.examRate.toFixed(1)}%</p>
                  <p>科目全問題に占める割合 {summary.questionShare.toFixed(2)}%</p>
                </article>
              ))}
            </div>
            <p className="period-caveat">第28回以降は出題基準の刷新後として分けています。中項目の分類や基準の変更も影響しうるため、刷新前後の単純な同条件比較ではなく参考指標としてご覧ください。</p>
          </section>

          <section className="topic-panel panel">
            <div className="section-heading topic-heading">
              <div>
                <p className="trend-eyebrow">TOPIC FREQUENCY</p>
                <h2>中項目別の出題頻度</h2>
              </div>
              <label className="topic-search">
                <span className="visually-hidden">中項目を検索</span>
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="中項目を検索" />
              </label>
            </div>
            <div className="period-tabs" role="group" aria-label="ランキング期間">
              {FREQUENCY_PERIODS.map((period) => (
                <button
                  type="button"
                  className={period.id === frequencyPeriod ? 'period-tab active' : 'period-tab'}
                  aria-pressed={period.id === frequencyPeriod}
                  key={period.id}
                  onClick={() => {
                    setFrequencyPeriod(period.id);
                    setShowAll(false);
                  }}
                >
                  {period.label}
                </button>
              ))}
            </div>
            <p className="table-hint">
              {activePeriod.label}の出題数順です。中項目を選ぶと上の推移と期間比較が切り替わります。出題回数は「該当問題が1問以上ある回」です。
            </p>
            <div className="topic-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">順位</th>
                    <th scope="col">中項目</th>
                    <th scope="col">期間内出題数</th>
                    <th scope="col">出題回/対象回</th>
                    <th scope="col">全問題に占める割合</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTopics.map((topic) => {
                    const rank = rankedTopics.findIndex((entry) => entry.name === topic.name) + 1;
                    return (
                      <TopicRow
                        key={topic.name}
                        topic={topic}
                        rank={rank}
                        selected={topic.name === selectedTopic}
                        onSelect={() => setSelectedTopic(topic.name)}
                      />
                    );
                  })}
                </tbody>
              </table>
              {visibleTopics.length === 0 && <p className="empty-search">一致する中項目はありません。</p>}
            </div>
            {!search && !showAll && rankedTopics.length > 20 && (
              <button type="button" className="show-more" onClick={() => setShowAll(true)}>
                全{rankedTopics.length}項目を表示
              </button>
            )}
          </section>

          <aside className="trend-caveat">
            <strong>データの見方</strong>
            <p>出題数や割合は過去の出題を集計した記述値であり、将来の出題を予測するものではありません。分析対象に含まれない問題がある場合があります（このブックのカバー率: {analysis.summary.coveragePercent.toFixed(1)}%）。</p>
            <p>この帳簿は科目全体の集計で、大項目別の内訳ではありません。同名の中項目が複数の大項目にある場合も区別されません。</p>
            {analysis.interpretationNote && <p>{analysis.interpretationNote}</p>}
          </aside>
        </>
      ) : (
        <section className="trend-empty panel">
          <div className="empty-icon" aria-hidden="true">↗</div>
          <h2>出題傾向データを読み込んでいます</h2>
          <p>帳簿データの読み込みに失敗した場合は、分析Excelを選択してください。</p>
        </section>
      )}
    </main>
  );
}
