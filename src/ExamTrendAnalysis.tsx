import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  compareExamTrendSubjects,
  isExamTrendLedger,
  isExamTrendMajorLedger,
  isHighFrequencyWord,
  frequentWordsForSelection,
  judoRegionCategory,
  parseExamTrendWorkbook,
  resolveExamTrendWorkbook,
  splitJudoRegionMajors,
  summarizeTopicPeriod as summarizeLedgerTopicPeriod,
} from './examTrendWorkbook';
import type {
  ExamTrendLedger,
  ExamTrendMajorLedger,
  ExamTrendMajorSubject,
  ExamTrendMajorTopic,
  ExamTrendWorkbook,
  FrequentWord,
} from './examTrendWorkbook';
import './ExamTrendAnalysis.css';

interface UploadStatus {
  kind: 'success' | 'error';
  message: string;
}

type PeriodId = 'preRevision' | 'postRevision' | 'beforeRecent10' | 'recent10' | 'all';
interface Period {
  id: PeriodId;
  label: string;
  start: number;
  end: number;
}

function periodsForJudoTrend() {
  const revisionStart = 29;
  const preRevisionEnd = revisionStart - 1;
  return {
    preRevision: {
      id: 'preRevision',
      label: `第1〜${preRevisionEnd}回（基準刷新前）`,
      start: 1,
      end: preRevisionEnd,
    },
    postRevision: {
      id: 'postRevision',
      label: `第${revisionStart}〜34回（基準刷新後）`,
      start: revisionStart,
      end: 34,
    },
    beforeRecent10: { id: 'beforeRecent10', label: '第1〜24回（直近10回より前）', start: 1, end: 24 },
    recent10: { id: 'recent10', label: '第25〜34回（直近10回）', start: 25, end: 34 },
    all: { id: 'all', label: '第1〜34回（全期間）', start: 1, end: 34 },
  } satisfies Record<PeriodId, Period>;
}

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

interface RankedHierarchyTopic extends PeriodSummary {
  name: string;
  majorName: string;
  trendCounts: number[];
}

interface RankedHierarchyMajor extends PeriodSummary {
  name: string;
  middleItems: RankedHierarchyTopic[];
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

function subjectQuestionCountsByExam(subject: ExamTrendMajorSubject) {
  return Array.from({ length: 34 }, (_, index) =>
    subject.majors.reduce((sum, major) => sum + major.trendCounts[index], 0));
}

function summarizeHierarchyTrend(
  trendCounts: number[],
  subject: ExamTrendMajorSubject,
  period: Period,
): PeriodSummary {
  const subjectCounts = subjectQuestionCountsByExam(subject);
  const exams = subjectCounts
    .map((questionCount, index) => ({ exam: index + 1, questionCount }))
    .filter((entry) => entry.exam >= period.start && entry.exam <= period.end && entry.questionCount > 0);
  const questionCount = exams.reduce((sum, entry) => sum + (trendCounts[entry.exam - 1] ?? 0), 0);
  const examAppearances = exams.filter((entry) => (trendCounts[entry.exam - 1] ?? 0) > 0).length;
  const totalQuestionCount = exams.reduce((sum, entry) => sum + entry.questionCount, 0);
  return {
    questionCount,
    examAppearances,
    examCount: exams.length,
    examRate: exams.length > 0 ? (examAppearances / exams.length) * 100 : 0,
    questionShare: totalQuestionCount > 0 ? (questionCount / totalQuestionCount) * 100 : 0,
  };
}

function rankHierarchyMajors(subject: ExamTrendMajorSubject, period: Period): RankedHierarchyMajor[] {
  return subject.majors.map((major) => ({
    name: major.name,
    ...summarizeHierarchyTrend(major.trendCounts, subject, period),
    middleItems: major.middleItems.map((middle) => ({
      name: middle.name,
      majorName: major.name,
      trendCounts: middle.trendCounts,
      ...summarizeHierarchyTrend(middle.trendCounts, subject, period),
    })).sort((left, right) => right.questionCount - left.questionCount || left.name.localeCompare(right.name, 'ja')),
  })).sort((left, right) => right.questionCount - left.questionCount || left.name.localeCompare(right.name, 'ja'));
}

function findHierarchySelection(
  subject: ExamTrendMajorSubject,
  requestedMajor: string,
  requestedTopic: string,
) {
  const postRevisionPeriod = periodsForJudoTrend().postRevision;
  const candidates = subject.majors.flatMap((major) =>
    major.middleItems.map((middle) => ({ majorName: major.name, topic: middle })));
  return candidates.find(({ majorName, topic }) =>
    topic.name === requestedTopic && (!requestedMajor || majorName === requestedMajor
      || (subject.subject === '柔道整復学' && ['上肢', '下肢', '頭部・体幹'].includes(requestedMajor)
        && majorName === `${requestedMajor}${judoRegionCategory(topic.name)}`)))
    ?? candidates
      .map(({ majorName, topic }) => ({
        majorName,
        topic,
        summary: summarizeHierarchyTrend(topic.trendCounts, subject, postRevisionPeriod),
      }))
      .sort((left, right) =>
        right.summary.questionCount - left.summary.questionCount
        || left.majorName.localeCompare(right.majorName, 'ja')
        || left.topic.name.localeCompare(right.topic.name, 'ja'))[0]
      ?? null;
}

function findHierarchyTopic(
  subject: ExamTrendMajorSubject | undefined,
  majorName: string,
  topicName: string,
): ExamTrendMajorTopic | null {
  const major = subject?.majors.find((item) => item.name === majorName);
  return major?.middleItems.find((item) => item.name === topicName) ?? null;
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

function MiddleItemsTable({
  majorName, middleItems, selectedMajor, selectedTopic, onSelect,
}: {
  majorName: string;
  middleItems: RankedHierarchyTopic[];
  selectedMajor: string;
  selectedTopic: string;
  onSelect: (major: string, middle: string) => void;
}) {
  return (
    <div className="topic-table-scroll major-middle-table">
      <table>
        <thead>
          <tr>
            <th scope="col">中項目</th>
            <th scope="col">期間内出題数</th>
            <th scope="col">出題回/対象回</th>
            <th scope="col">全分類問題に占める割合</th>
          </tr>
        </thead>
        <tbody>
          {middleItems.map((middle) => {
            const selected = middle.name === selectedTopic && majorName === selectedMajor;
            return (
              <tr className={selected ? 'selected-topic' : ''} key={middle.name}>
                <th scope="row">
                  <button type="button" className="topic-select" aria-pressed={selected}
                    onClick={() => onSelect(majorName, middle.name)}>
                    {middle.name}
                  </button>
                </th>
                <td>{formatNumber(middle.questionCount)}</td>
                <td>{middle.examAppearances}/{middle.examCount}回 ({middle.examRate.toFixed(1)}%)</td>
                <td>{middle.questionShare.toFixed(2)}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FrequentWordsTable({ words }: { words: FrequentWord[] }) {
  return (
    <div className="topic-table-scroll frequent-words-table">
      <table>
        <thead><tr><th scope="col">頻出語</th><th scope="col">大項目 / 中項目（分析帳簿）</th><th scope="col">出現問題数 / 対象問題数</th><th scope="col">出題割合</th></tr></thead>
        <tbody>
          {words.map((entry, index) => (
            <tr className={isHighFrequencyWord(entry.rate) ? 'high-frequency' : ''} key={`${entry.major}::${entry.middle}::${entry.word}::${index}`}>
              <th scope="row">{entry.word} {isHighFrequencyWord(entry.rate) && <span className="high-frequency-badge">高頻出</span>}</th>
              <td>{entry.major} / {entry.middle}</td>
              <td>{formatNumber(entry.questionCount)} / {formatNumber(entry.targetCount)}問</td>
              <td>{(entry.rate * 100).toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ExamTrendAnalysis() {
  const [analysis, setAnalysis] = useState<ExamTrendWorkbook | null>(null);
  const [ledger, setLedger] = useState<ExamTrendLedger>({});
  const [majorLedger, setMajorLedger] = useState<ExamTrendMajorLedger>({});
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedMajor, setSelectedMajor] = useState('');
  const [selectedTopic, setSelectedTopic] = useState<string>('');
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [frequencyPeriod, setFrequencyPeriod] = useState<PeriodId>('postRevision');
  const [uploadedAnalysis, setUploadedAnalysis] = useState(false);
  const [status, setStatus] = useState<UploadStatus | null>(null);
  const [accessStatus, setAccessStatus] = useState<'loading' | 'signedOut' | 'ready' | 'error'>('loading');
  const [accessError, setAccessError] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    let loadGeneration = 0;
    const supabaseUrl = window.localStorage.getItem('mogisiken_supabase_url');
    const supabaseAnonKey = window.localStorage.getItem('mogisiken_supabase_anon_key');
    const supabase = supabaseUrl && supabaseAnonKey
      ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
      : undefined;
    const loadLedger = async () => {
      const currentGeneration = ++loadGeneration;
      setAccessStatus('loading');
      try {
        if (!supabase) {
          if (active && currentGeneration === loadGeneration) {
            setAccessError('システムのSupabase接続設定がありません。システム画面からログインしてください。');
            setAccessStatus('signedOut');
          }
          return;
        }
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session) {
          if (active && currentGeneration === loadGeneration) setAccessStatus('signedOut');
          return;
        }
        const { data: profile, error: profileError } = await supabase.from('app_users')
          .select('role')
          .eq('id', sessionData.session.user.id)
          .maybeSingle();
        if (profileError) throw profileError;
        if (!profile) throw new Error('利用者プロフィールが登録されていません。');
        const { data, error } = await supabase.from('exam_trend_data')
          .select('trend_ledger, major_ledger')
          .eq('id', 'global')
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('Supabaseに出題傾向データが登録されていません。管理者に登録を依頼してください。');
        const loaded: unknown = data.trend_ledger;
        const loadedMajor: unknown = data.major_ledger;
        if (!isExamTrendLedger(loaded)) throw new Error('出題傾向データの形式が正しくありません。');
        if (!isExamTrendMajorLedger(loadedMajor)) throw new Error('大項目データの形式が正しくありません。');
        if (Object.keys(loaded).length !== Object.keys(loadedMajor).length ||
          Object.keys(loaded).some((subject) => !loadedMajor[subject])) {
          throw new Error('分析帳簿と大項目データの科目が一致しません。');
        }
        if (!active || currentGeneration !== loadGeneration) return;
        const displayMajorLedger = Object.fromEntries(
          Object.entries(loadedMajor).map(([subject, hierarchy]) => [subject, splitJudoRegionMajors(hierarchy)]),
        );
        setLedger(loaded);
        setMajorLedger(displayMajorLedger);
        const requestedSubject = new URLSearchParams(window.location.search).get('subject') ?? '柔道整復学';
        const initial = resolveExamTrendWorkbook(loaded, requestedSubject) ?? Object.values(loaded)[0];
        if (!initial) throw new Error('利用できる出題傾向データがありません。');
        const initialHierarchy = displayMajorLedger[initial.summary.subject];
        if (!initialHierarchy) throw new Error(`${initial.summary.subject}の大項目データがありません。`);
        setAnalysis(initial);
        setSelectedSubject(initial.summary.subject);
        setIsAdmin(profile.role === 'admin');
        const requestedMajor = new URLSearchParams(window.location.search).get('major') ?? '';
        const requestedTopic = new URLSearchParams(window.location.search).get('topic') ?? '';
        const selection = findHierarchySelection(initialHierarchy, requestedMajor, requestedTopic);
        setSelectedMajor(selection?.majorName ?? '');
        setSelectedTopic(selection?.topic.name ?? initial.topics[0]?.name ?? '');
        setAccessStatus('ready');
      } catch (error) {
        if (!active || currentGeneration !== loadGeneration) return;
        setAccessError(error instanceof Error ? error.message : '出題傾向データを読み込めませんでした。');
        setAccessStatus('error');
      }
    };
    const { data: authListener } = supabase?.auth.onAuthStateChange((event) => {
      if (!active) return;
      if (event === 'SIGNED_OUT') {
        loadGeneration += 1;
        setAnalysis(null);
        setLedger({});
        setMajorLedger({});
        setIsAdmin(false);
        setAccessError('');
        setAccessStatus('signedOut');
      } else if (event === 'SIGNED_IN') {
        window.setTimeout(() => {
          if (active) void loadLedger();
        }, 0);
      }
    }) ?? { data: undefined };
    void loadLedger();
    return () => {
      active = false;
      loadGeneration += 1;
      authListener?.subscription.unsubscribe();
    };
  }, []);

  const periods = useMemo(() => periodsForJudoTrend(), []);
  const frequencyPeriods = useMemo(
    () => [
      periods.postRevision,
      periods.recent10,
      periods.preRevision,
      periods.beforeRecent10,
      periods.all,
    ],
    [periods],
  );
  const activePeriod = periods[frequencyPeriod];
  const activeHierarchy = !uploadedAnalysis ? majorLedger[selectedSubject] : undefined;
  const rankedTopics = useMemo(
    () => analysis ? rankTopicsForPeriod(analysis, activePeriod) : [],
    [analysis, activePeriod],
  );
  const visibleTopics = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('ja');
    const matching = rankedTopics.filter((topic) => topic.name.toLocaleLowerCase('ja').includes(term));
    return showAll || term ? matching : matching.slice(0, 20);
  }, [rankedTopics, search, showAll]);
  const rankedMajors = useMemo(
    () => activeHierarchy ? rankHierarchyMajors(activeHierarchy, activePeriod) : [],
    [activeHierarchy, activePeriod],
  );
  const visibleMajors = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('ja');
    return rankedMajors.map((major) => {
      if (!term || major.name.toLocaleLowerCase('ja').includes(term)) return major;
      return {
        ...major,
        middleItems: major.middleItems.filter((middle) =>
          middle.name.toLocaleLowerCase('ja').includes(term)),
      };
    }).filter((major) =>
      !term || major.name.toLocaleLowerCase('ja').includes(term) || major.middleItems.length > 0);
  }, [rankedMajors, search]);
  const selectedHierarchyTopic = useMemo(
    () => !uploadedAnalysis
      ? findHierarchyTopic(activeHierarchy, selectedMajor, selectedTopic)
      : null,
    [activeHierarchy, selectedMajor, selectedTopic, uploadedAnalysis],
  );
  const selectedFrequentWords = useMemo(
    () => analysis?.frequentWords
      ? frequentWordsForSelection(analysis.frequentWords, analysis.summary.subject, selectedMajor, selectedTopic)
      : [],
    [analysis, selectedMajor, selectedTopic],
  );
  const primaryWords = selectedFrequentWords.filter((entry) => entry.rate >= 0.2);
  const referenceWords = selectedFrequentWords.filter((entry) => entry.rate >= 0.1 && entry.rate < 0.2);

  const selectedTopicTrend = useMemo(() => {
    if (selectedHierarchyTopic) {
      return selectedHierarchyTopic.trendCounts.map((questionCount, index) => ({
        exam: index + 1,
        questionCount,
      }));
    }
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
  }, [analysis, selectedHierarchyTopic, selectedTopic]);

  const selectedTopicPeriods = useMemo(
    () => {
      if (!analysis || !selectedTopic) return [];
      if (selectedHierarchyTopic && activeHierarchy) {
        return [
          periods.preRevision,
          periods.postRevision,
          periods.beforeRecent10,
          periods.recent10,
        ].map((period) => ({
          period,
          summary: summarizeHierarchyTrend(selectedHierarchyTopic.trendCounts, activeHierarchy, period),
        }));
      }
      return [
        periods.preRevision,
        periods.postRevision,
        periods.beforeRecent10,
        periods.recent10,
      ].map((period) => ({
        period,
        summary: summarizeTopicPeriod(analysis, selectedTopic, period),
      }));
    },
    [activeHierarchy, analysis, periods, selectedHierarchyTopic, selectedTopic],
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
      setSelectedMajor('');
      setUploadedAnalysis(true);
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

  const selectedTopicLabel = selectedMajor && selectedHierarchyTopic
    ? `${selectedMajor} ＞ ${selectedTopic}`
    : selectedTopic;

  if (accessStatus !== 'ready') {
    return (
      <main className="exam-trend-page">
        <header className="trend-header">
          <p className="trend-eyebrow">PRIVATE SYSTEM DATA</p>
          <h1>国家試験過去問の出題傾向分析</h1>
        </header>
        <section className="trend-access-status panel" role={accessStatus === 'error' ? 'alert' : 'status'}>
          {accessStatus === 'loading'
            ? 'システムのログイン状態と非公開データを確認しています…'
            : accessStatus === 'signedOut'
              ? accessError || 'この分析はシステムにログインしたユーザーのみ利用できます。'
              : accessError}
          {accessStatus === 'signedOut' && <p><a className="report-navigation-link" href="./app/">システムにログイン</a></p>}
        </section>
      </main>
    );
  }

  return (
    <main className="exam-trend-page">
      <header className="trend-header">
        <p className="trend-eyebrow">NATIONAL EXAM TREND REFERENCE</p>
        <h1>国家試験過去問の出題傾向分析</h1>
        <p className="trend-disclaimer">本データはMEAが分析を行ったものであり、将来の出題を予測するものではありません。</p>
        <p>大項目を入口に、中項目ごとの過去の出題数と回別推移を確認できます。</p>
        <a className="report-navigation-link" href="./app/past-questions.html">柔整過去問ページへ</a>
      </header>

      <section className="trend-upload panel">
        <div>
          <h2>分析帳簿から科目を選択</h2>
          <p>科目別の集計済みデータを表示します。</p>
        </div>
        {Object.keys(ledger).length > 0 && (
          <label className="trend-subject-select">
            科目
            <select
              value={selectedSubject}
              onChange={(event) => {
                const next = ledger[event.target.value];
                if (!next) return;
                const nextHierarchy = majorLedger[next.summary.subject];
                if (!nextHierarchy) {
                  setStatus({ kind: 'error', message: `${next.summary.subject}の大項目データがありません。` });
                  return;
                }
                const selection = findHierarchySelection(nextHierarchy, '', '');
                setSelectedSubject(event.target.value);
                setAnalysis(next);
                setSelectedMajor(selection?.majorName ?? '');
                setSelectedTopic(selection?.topic.name ?? next.topics[0]?.name ?? '');
                setUploadedAnalysis(false);
                setSearch('');
                setShowAll(false);
                setFrequencyPeriod('postRevision');
              }}
            >
              <option value="">帳簿から科目を選択</option>
              {Object.values(ledger)
                .sort((left, right) => compareExamTrendSubjects(left.summary.subject, right.summary.subject))
                .map((report) => (
                <option key={report.summary.subject} value={report.summary.subject}>{report.summary.subject}</option>
                ))}
            </select>
          </label>
        )}
        {isAdmin && (
          <>
            <label className="upload-button">
              Excelを追加で読み込む
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleUpload} />
            </label>
            {status && <p className={`upload-status ${status.kind}`} role="status">{status.message}</p>}
          </>
        )}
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

          {activeHierarchy && !uploadedAnalysis ? (
          <section className="topic-panel panel">
            <div className="section-heading topic-heading">
              <div>
                <p className="trend-eyebrow">MAJOR / MIDDLE ITEM FREQUENCY</p>
                <h2>大項目別の出題頻度</h2>
              </div>
              <label className="topic-search">
                <span className="visually-hidden">大項目・中項目を検索</span>
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="大項目・中項目を検索" />
              </label>
            </div>
            <div className="period-tabs" role="group" aria-label="ランキング期間">
              {frequencyPeriods.map((period) => (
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
              {activePeriod.label}の大項目別出題数順です。大項目を開くと中項目が表示されます。中項目を選ぶと下の推移と期間比較が切り替わります。
            </p>
            <div className="major-item-list">
              {visibleMajors.map((major, index) => (
                <details className="major-item-group" key={major.name} open={!!search}>
                  <summary className="major-item-summary">
                    <span><strong>{index + 1}. {major.name}</strong></span>
                    <span>
                      {formatNumber(major.questionCount)}問 · 出題回 {major.examAppearances}/{major.examCount}回
                      ({major.examRate.toFixed(1)}%)
                    </span>
                  </summary>
                  <MiddleItemsTable majorName={major.name} middleItems={major.middleItems}
                    selectedMajor={selectedMajor} selectedTopic={selectedTopic}
                    onSelect={(nextMajor, nextTopic) => { setSelectedMajor(nextMajor); setSelectedTopic(nextTopic); }} />
                </details>
              ))}
              {visibleMajors.length === 0 && <p className="empty-search">一致する大項目・中項目はありません。</p>}
            </div>
            <p className="period-caveat">
              大項目・中項目別の回別件数は出題基準Excelの分類集計です。上の分析概要は分析帳簿の集計のため、対象問題数やカバー率と一致しない場合があります。
            </p>
          </section>
          ) : (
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
              {frequencyPeriods.map((period) => (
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
              {activePeriod.label}の出題数順です。中項目を選ぶと下の推移と期間比較が切り替わります。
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
          )}

          <section className="trend-chart-panel panel">
            <div className="section-heading chart-heading">
              <div>
                <p className="trend-eyebrow">YEAR-BY-YEAR TREND</p>
                <h2>{selectedTopicLabel || '対象中項目全体'}の出題推移</h2>
              </div>
              <span className="chart-unit">問題数</span>
            </div>
            <TrendChart values={selectedTopicTrend} label={selectedTopicLabel || '対象中項目全体'} />
            <p className="chart-caption">横軸は国家試験の回、縦軸は該当する問題数です。棒にカーソルを合わせると回ごとの数を確認できます。</p>
          </section>

          <section className="period-comparison panel">
            <div className="section-heading">
              <div>
                <p className="trend-eyebrow">PERIOD COMPARISON</p>
                <h2>{selectedTopicLabel}の期間別比較</h2>
              </div>
            </div>
            <p className="table-hint">出題回率は1問以上出た試験回の割合、問題割合はその期間の科目全問題数に占める割合です。</p>
            <div className="period-comparison-grid">
              {selectedTopicPeriods.map(({ period, summary }) => (
                <article className={`period-card ${period.id === 'postRevision' ? 'period-card-focus' : ''}`} key={period.id}>
                  <h3>{period.label}</h3>
                  <strong className="period-question-count">{formatNumber(summary.questionCount)}<small>問</small></strong>
                  <p>出題回 {summary.examAppearances}/{summary.examCount}回 · 出題回率 {summary.examRate.toFixed(1)}%</p>
                  <p>科目全問題に占める割合 {summary.questionShare.toFixed(2)}%</p>
                </article>
              ))}
            </div>
            <p className="period-caveat">柔整版では全科目とも第29回以降を出題基準の刷新後として分けています。中項目の分類や基準の変更も影響しうるため、刷新前後の単純な同条件比較ではなく参考指標としてご覧ください。</p>
          </section>

          <section className="frequent-words panel">
            <div className="section-heading">
              <div>
                <p className="trend-eyebrow">FREQUENT TERMS</p>
                <h2>{selectedTopicLabel ? `${selectedTopicLabel}の頻出語` : '頻出語'}</h2>
              </div>
            </div>
            <p className="table-hint">選択した中項目の対象問題における出題割合が20%以上の語を表示し、10%以上20%未満の語を参考として補足します。それぞれ割合順で、40%を超える語は高頻出です。上の期間選択には連動しません。</p>
            {analysis.frequentWords === undefined ? (
              <p className="empty-search">頻出語データがありません。管理者に分析帳簿の更新を依頼してください。</p>
            ) : (
              <>
                <h3 className="frequent-words-heading">頻出語（20%以上）</h3>
                {primaryWords.length > 0
                  ? <FrequentWordsTable words={primaryWords} />
                  : <p className="empty-search">選択した中項目に20%以上の頻出語はありません。</p>}
                <h3 className="frequent-words-heading">参考（10%以上20%未満）</h3>
                {analysis.frequentWordMinimumRate !== 0.1
                  ? <p className="empty-search">参考語はまだ登録されていません。管理者に分析帳簿の更新を依頼してください。</p>
                  : referenceWords.length > 0
                    ? <FrequentWordsTable words={referenceWords} />
                    : <p className="empty-search">選択した中項目に参考語はありません。</p>}
                <p className="period-caveat">分類Excelと分析帳簿の項目が異なる場合、対応する語を表示できないことがあります。</p>
              </>
            )}
          </section>

        </>
      ) : (
        <section className="trend-empty panel">
          <div className="empty-icon" aria-hidden="true">↗</div>
          <h2>出題傾向データを読み込んでいます</h2>
          <p>{isAdmin ? '帳簿データの読み込みに失敗した場合は、分析Excelを選択してください。' : 'データが表示されない場合は、管理者にお問い合わせください。'}</p>
        </section>
      )}
    </main>
  );
}
