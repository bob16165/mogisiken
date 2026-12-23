import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildNationalExamAnalysis,
  compareSubjectNames,
  sortWeaknessAreas,
  getPassStatus,
  isNationalExam
} from '../supabase/functions/_shared/national-exam-analysis.js';
import { buildAnalysisResults } from '../supabase/functions/_shared/national-exam-analysis-data.js';
import { compareExamTrendSubjects } from '../src/examTrendWorkbook.ts';

const appHtml = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
assert.ok(!appHtml.includes('national-exam-analysis.js'), 'The browser must not load the analysis implementation.');
assert.ok(!appHtml.includes('buildNationalExamAnalysis'), 'The browser must not run the analysis implementation.');
assert.ok(appHtml.includes("supabase.functions.invoke('national-exam-analysis'"));
assert.ok(appHtml.includes('nationalExamId: currentExam.id'));
assert.ok(appHtml.includes('mockExamIds'));
const nationalExamInfoHelperStart = appHtml.indexOf('        function getNationalExamOfficialInfo(');
const nationalExamInfoHelperEnd = appHtml.indexOf('        function getParentSubjectEntries(', nationalExamInfoHelperStart);
assert.ok(nationalExamInfoHelperStart >= 0 && nationalExamInfoHelperEnd > nationalExamInfoHelperStart);
const nationalExamInfoHelpers = new Function(
  'isNationalExam',
  `${appHtml.slice(nationalExamInfoHelperStart, nationalExamInfoHelperEnd)}\nreturn { getNationalExamOfficialInfo, getOfficialNationalExamAnnouncement };`
)(isNationalExam);
const { getNationalExamOfficialInfo, getOfficialNationalExamAnnouncement } = nationalExamInfoHelpers;
const officialNationalExamTypes = [
  ['第35回柔道整復師国家試験', '柔道整復師国家試験', 'https://www.mhlw.go.jp/kouseiroudoushou/shikaku_shiken/judouseihukushi/'],
  ['第35回はり師国家試験', 'はり師国家試験', 'https://www.mhlw.go.jp/kouseiroudoushou/shikaku_shiken/harishi/'],
  ['第35回きゅう師国家試験', 'きゅう師国家試験', 'https://www.mhlw.go.jp/kouseiroudoushou/shikaku_shiken/kyushi/'],
  ['第35回あん摩マッサージ指圧師国家試験', 'あん摩マッサージ指圧師国家試験', 'https://www.mhlw.go.jp/kouseiroudoushou/shikaku_shiken/anma/']
];
for (const [examName, label, url] of officialNationalExamTypes) {
  assert.deepEqual(getNationalExamOfficialInfo({ examName }), { label, url });
}
assert.equal(getNationalExamOfficialInfo({ examName: '第35回国家試験' }), null);
const nationalExamSchedule = JSON.parse(readFileSync(new URL('../app/national-exam-date.json', import.meta.url), 'utf8'));
assert.deepEqual(
  getOfficialNationalExamAnnouncement({ examName: `第${nationalExamSchedule.examNumber}回柔道整復師国家試験` }, nationalExamSchedule),
  { examNumber: nationalExamSchedule.examNumber, announcementText: nationalExamSchedule.resultAnnouncementText }
);
assert.equal(
  getOfficialNationalExamAnnouncement({ examName: '第34回柔道整復師国家試験' }, nationalExamSchedule),
  null
);
assert.equal(
  getOfficialNationalExamAnnouncement({ examName: '第35回模擬試験' }, nationalExamSchedule),
  null
);
const parentViewStart = appHtml.indexOf('        function ParentView(');
const parentViewEnd = appHtml.indexOf('// 鍼灸・あん摩の学科', parentViewStart);
const parentViewSource = appHtml.slice(parentViewStart, parentViewEnd);
assert.ok(parentViewSource.includes('{isNationalExamSelected && ('));
assert.ok(parentViewSource.includes('{!isNationalExamSelected && ('));
assert.ok(parentViewSource.includes('国家試験の合否（自己採点）'));
assert.ok(parentViewSource.includes('正式な合否を示すものではありません'));
assert.ok(parentViewSource.includes('nationalExamOfficialInfo.url'));

const answerParserStart = appHtml.indexOf('// 模範解答データ読み込み（横形式）');
const answerParserEnd = appHtml.indexOf('// 出題基準データ読み込み（横形式）', answerParserStart);
assert.ok(answerParserStart >= 0 && answerParserEnd > answerParserStart);
const csvParserStart = appHtml.indexOf('        function parseCsvLine(');
const csvParserEnd = appHtml.indexOf('        // ログインコンポーネント', csvParserStart);
assert.ok(csvParserStart >= 0 && csvParserEnd > csvParserStart);
const parseCsvLine = new Function(`${appHtml.slice(csvParserStart, csvParserEnd)}\nreturn parseCsvLine;`)();
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const parseAnswerFile = new AsyncFunction(
  'answersFile', 'readFileAsText', 'parseCsvLine',
  `${appHtml.slice(answerParserStart, answerParserEnd)}\nreturn correctAnswersMap;`
);
const answerHeaders = ['模範解答前半', 'Q1', '模範解答後半', ...Array.from({ length: 122 }, (_, index) => `Q${index + 1}`)];
const answerValues = ['', '4', '', ...Array.from({ length: 122 }, (_, index) => index === 121 ? '3' : '1')];
for (const newline of ['\n', '\r\n']) {
  const parsed = await parseAnswerFile({}, async () => `${answerHeaders.join(',')}${newline}${answerValues.join(',')}${newline}`, parseCsvLine);
  assert.equal(parsed.Q1, 4);
  assert.equal(parsed.B1, 1);
  assert.equal(parsed.B122, 3);
}
const quotedValues = [...answerValues];
quotedValues[3] = '"1,3"';
quotedValues[4] = '4';
const quotedAnswers = await parseAnswerFile({}, async () => `${answerHeaders.join(',')}\r\n${quotedValues.join(',')}\r\n`, parseCsvLine);
assert.deepEqual(quotedAnswers.B1, [1, 3]);
assert.equal(quotedAnswers.B2, 4);
assert.equal(quotedAnswers.B122, 3);

const detailsStart = appHtml.indexOf('                        Object.entries(answersBySubject).forEach(');
const detailsEnd = appHtml.indexOf('                        students.push({', detailsStart);
assert.ok(detailsStart >= 0 && detailsEnd > detailsStart);
const makeQuestionDetails = new Function(
  'answersBySubject', 'correctAnswersMap', 'sourcesMap', 'answersFile',
  `const questionDetails = {}, scores = {};
   const parseUserAnswer = value => Number(value);
   const isAnswerCorrect = (a, b) => a === b;
   ${appHtml.slice(detailsStart, detailsEnd)}
   return { questionDetails, scores };`
);
const lastAnswer = { 柔整理論: [{ answers: ['3'], startQ: 122, prefix: 'B' }] };
const recorded = makeQuestionDetails(lastAnswer, quotedAnswers, { B122: '1-1' }, {});
assert.deepEqual(recorded.questionDetails.柔整理論, [
  { questionNumber: 'B122', userAnswer: 3, correctAnswer: 3, source: '1-1' }
]);
assert.equal(recorded.scores.柔整理論, 1);
assert.throws(() => makeQuestionDetails(lastAnswer, {}, {}, {}), /B122.*模範解答/);
assert.doesNotThrow(() => makeQuestionDetails(lastAnswer, {}, {}, null));
assert.doesNotThrow(() => makeQuestionDetails({ 柔整理論: [{ answers: [''], startQ: 122, prefix: 'B' }] }, {}, {}, {}));

const sourceMapping = {
  必修: {
    MIDDLE_MAJOR_SET_1: '基礎',
    MIDDLE_SET_1: '骨折'
  }
};
const getSourceMappingValue = (source, subject, mapping) =>
  mapping?.[subject]?.[source] || mapping?.['全科目共通']?.[source];
const resolveAnalysisArea = (question) => ({
  majorName: '基礎',
  middleName: '骨折',
  displaySource: '基礎 ＞ 骨折'
});
const isQuestionCorrect = question => typeof question.isCorrect === 'boolean' ? question.isCorrect : null;
const makeResult = (studentId, requiredScore, generalScore, questionDetails = {}, subjects = {}, totalScore = requiredScore + generalScore) => ({
  studentId,
  studentName: studentId,
  requiredScore,
  requiredMaxScore: 50,
  generalScore,
  generalMaxScore: 200,
  totalScore,
  totalStats: { scoreRate: (requiredScore + generalScore) / 2.5 },
  required: { scoreRate: requiredScore * 2 },
  subjects,
  questionDetails
});

assert.equal(isNationalExam({ examName: '第XX回柔道整復師国家試験' }), true);
assert.equal(isNationalExam({ examName: '第XX回模擬試験' }), false);
assert.equal(getPassStatus(makeResult('pass', 40, 120))?.passed, true);
assert.equal(getPassStatus(makeResult('fail', 39, 200))?.passed, false);
assert.equal(getPassStatus({ ...makeResult('invalid', 40, 120), generalMaxScore: 199 }), null);

const preparedExam = buildAnalysisResults({
  id: 'exam-id',
  school_id: 'school-1',
  exam_name: '模擬試験',
  question_layout: [
    { section: '前半', start: 1, end: 2, subject: '必修' },
    { section: '後半', start: 1, end: 2, subject: '解剖学' }
  ],
  question_overrides: {
    必修: { Q2: { mode: 'excluded' } },
    解剖学: { B2: { mode: 'full_credit' } }
  },
  student_exam_results: [
    {
      school_id: 'school-1',
      student_id: 'S1',
      student_name: '生徒1',
      required_score: 1,
      anatomy_score: 1,
      question_details: {
        必修: [
          { questionNumber: 'Q1', source: '1-1', userAnswer: 1, correctAnswer: 1 },
          { questionNumber: 'Q2', source: '1-2', userAnswer: 1, correctAnswer: 2 }
        ],
        解剖学: [
          { questionNumber: 'B1', source: '2-1', userAnswer: 2, correctAnswer: 1 },
          { questionNumber: 'B2', source: '2-2', userAnswer: 2, correctAnswer: 1 }
        ]
      }
    },
    {
      school_id: 'other-school',
      student_id: 'S2',
      student_name: '別校生徒',
      required_score: 50,
      anatomy_score: 30,
      question_details: {}
    }
  ]
});
assert.equal(preparedExam.results.length, 1);
assert.equal(preparedExam.results[0].totalScore, 2);
assert.equal(preparedExam.results[0].totalMaxScore, 3);
assert.equal(preparedExam.results[0].required.scoreRate, 100);
assert.equal(preparedExam.results[0].subjects.解剖学.scoreRate, 50);
assert.equal(preparedExam.results[0].questionDetails.必修[1].isCorrect, null);
assert.equal(preparedExam.results[0].questionDetails.解剖学[1].isCorrect, true);
assert.deepEqual(
  Object.keys(preparedExam.results[0].questionDetails.必修[0]).sort(),
  ['isCorrect', 'questionNumber', 'source']
);

const nationalExam = {
  examName: '第XX回国家試験',
  questionLayout: [
    { section: '前半', start: 1, end: 2, subject: '必修' }
  ],
  questionOverrides: {}
};
const actualResults = [
  makeResult('student-a', 40, 120, {
    必修: [
      { questionNumber: 'Q1', source: '1', isCorrect: false },
      { questionNumber: 'Q2', source: '1', isCorrect: true }
    ]
  }, { 解剖学: { scoreRate: 70 } }),
  makeResult('student-b', 39, 150, {
    必修: [{ questionNumber: 'Q2', source: '1', isCorrect: true }]
  }, { 解剖学: { scoreRate: 50 } })
];
const mockExam = {
  examName: '第3回模擬試験',
  questionLayout: [{ section: '前半', start: 10, end: 10, subject: '必修' }],
  questionOverrides: {}
};
const mockResults = [
  makeResult('student-a', 45, 160, {
    必修: [{ questionNumber: 'Q10', source: '1', isCorrect: true }]
  }, { 解剖学: { scoreRate: 80 } }),
  makeResult('student-b', 35, 100, {}, { 解剖学: { scoreRate: 60 } }),
  makeResult('nonparticipant', 50, 180, {
    必修: [{ questionNumber: 'Q10', source: '1', isCorrect: true }]
  }, { 解剖学: { scoreRate: 90 } })
];

const analysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: actualResults,
  mockExams: [{ exam: mockExam, results: mockResults }],
  sourceMapping,
  getSourceMappingValue,
  resolveAnalysisArea,
  isQuestionCorrect
});

assert.equal(analysis.participantCount, 2);
assert.equal(analysis.weaknessRuleVersion, 2);
assert.equal(analysis.passCount, 1);
assert.equal(analysis.failCount, 1);
assert.equal(analysis.examComparisons[0].matchedCount, 2);
assert.equal(analysis.examComparisons[0].predictionCount, 2);
assert.deepEqual(analysis.examComparisons[0].confusionScoreStats.truePositive, {
  count: 1, mean: 205, standardDeviation: 0
});
assert.deepEqual(analysis.examComparisons[0].confusionScoreStats.trueNegative, {
  count: 1, mean: 135, standardDeviation: 0
});
assert.deepEqual(analysis.examComparisons[0].confusionScoreStats.falsePositive, {
  count: 0, mean: null, standardDeviation: null
});
assert.equal(analysis.questionCoverage.total, 2);
assert.equal(analysis.questionCoverage.recorded, 2);
assert.equal(analysis.questionCoverage.mapped, 2);
assert.equal(analysis.reverseLookup.length, 2);
assert.equal(analysis.reverseLookup.filter(item => item.status === '問題数不足').length, 2);
assert.equal(analysis.weaknessByArea[0].insufficientQuestions, 2);
assert.equal(analysis.weaknessByArea[0].weakAgreement, 0);
assert.equal(analysis.weaknessByArea[0].weakMismatch, 0);
assert.equal(analysis.weaknessByArea[0].nationalMissStudents, 2);
assert.equal(analysis.weaknessByArea[0].mockMeanCorrectRate, 50);
assert.equal(analysis.weaknessByArea[0].mockRateStudentCount, 2);
assert.deepEqual(analysis.reverseLookup[0].nationalQuestionRate, { correctRate: 0, respondentCount: 2 });
assert.deepEqual(analysis.reverseLookup[0].history[0].questions[0], {
  questionNumber: 'Q10', outcome: true, correctRate: 50, respondentCount: 2
});
assert.equal(analysis.examComparisons[0].composition[0].nationalQuestionCount, 2);
assert.equal(analysis.examComparisons[0].subjectComposition[0].nationalQuestionCount, 2);
assert.equal(analysis.examComparisons[0].subjectComposition[0].mockQuestionCount, 1);
assert.equal(analysis.examComparisons[0].subjectRates[0].mockMeanScoreRate, 70);
assert.equal(analysis.examComparisons[0].subjectRates[0].nationalMeanScoreRate, 60);
assert.equal(analysis.examComparisons[0].subjectRates[0].correlation, 1);
assert.deepEqual(analysis.passFailPerformance.examTrends[0].passed, {
  studentCount: 1,
  meanTotalScore: 205,
  meanTotalScoreRate: 82,
  meanRequiredScoreRate: 90,
  meanGeneralScoreRate: 80,
  changeFromFirstRate: null
});
assert.deepEqual(analysis.passFailPerformance.examTrends[0].failed, {
  studentCount: 1,
  meanTotalScore: 135,
  meanTotalScoreRate: 54,
  meanRequiredScoreRate: 70,
  meanGeneralScoreRate: 50,
  changeFromFirstRate: null
});
assert.deepEqual(analysis.passFailPerformance.subjectRates[0], {
  subjectName: '解剖学',
  passed: { studentExamCount: 1, meanScoreRate: 80 },
  failed: { studentExamCount: 1, meanScoreRate: 60 }
});
assert.deepEqual(analysis.passFailPerformance.majorRates[0].passed, {
  correctCount: 1, questionCount: 1, correctRate: 100
});
assert.deepEqual(analysis.passFailPerformance.majorRates[0].failed, {
  correctCount: 0, questionCount: 1, correctRate: 0
});
assert.deepEqual(analysis.passFailPerformance.middleRates[0].passed, {
  correctCount: 1, questionCount: 1, correctRate: 100
});
const trendAnalysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: actualResults,
  mockExams: [
    { exam: mockExam, results: mockResults },
    {
      exam: { ...mockExam, examName: '第4回模擬試験' },
      results: [makeResult('student-a', 50, 170), makeResult('student-b', 40, 110)]
    }
  ],
  sourceMapping, getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
assert.equal(trendAnalysis.passFailPerformance.examTrends[1].passed.changeFromFirstRate, 6);
assert.equal(trendAnalysis.passFailPerformance.examTrends[1].failed.changeFromFirstRate, 6);
assert.deepEqual(analysis.compositionMatrix.exams, ['第XX回国家試験', '第3回模擬試験']);
assert.deepEqual(analysis.compositionMatrix.subjects[0].rows[0].counts, [
  { count: 2, incomplete: false },
  { count: 1, incomplete: false }
]);

const analyzeHistory = history => buildNationalExamAnalysis({
  nationalExam: { ...nationalExam, questionLayout: [{ section: '前半', start: 1, end: 1, subject: '必修' }] },
  nationalResults: [makeResult('history', 40, 120, {
    必修: [{ questionNumber: 'Q1', source: '1', isCorrect: false }]
  })],
  mockExams: history.map((outcomes, index) => ({
    exam: {
      examName: `模試${index + 1}`,
      questionLayout: outcomes.length
        ? [{ section: '前半', start: 10, end: 9 + outcomes.length, subject: '必修' }]
        : []
    },
    results: [makeResult('history', 40, 120, {
      必修: outcomes.map((isCorrect, questionIndex) => ({
        questionNumber: `Q${10 + questionIndex}`, source: '1', isCorrect
      }))
    })]
  })),
  sourceMapping, getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
const classificationCases = [
  { history: [], status: '問題数不足', field: 'insufficientQuestions' },
  { history: [[false, false, false, false]], status: '問題数不足', field: 'insufficientQuestions' },
  { history: [[true], [true]], status: '問題数不足', field: 'insufficientQuestions' },
  { history: [[false], [true]], status: '問題数不足', field: 'insufficientQuestions' },
  { history: [[false], [false]], status: '弱点一致', field: 'weakAgreement' },
  { history: [[true], [true], [true]], status: '模試ではおおむね正答・国試で失点', field: 'weakMismatch' },
  { history: [[true], [true], [false], [true], [true]], status: '模試ではおおむね正答・国試で失点', field: 'weakMismatch' },
  { history: [[false], [false], [true], [true], [true]], status: '模試ではおおむね正答・国試で失点', field: 'weakMismatch' },
  { history: [[false], [false], [false], [false], [false], [true], [true]], status: '改善後に国試で失点', field: 'weakImproved' },
  { history: [[true], [true], [false, false], [false], [true], [true, true]], status: '改善後に国試で失点', field: 'weakImproved' },
  { history: [[true], [true], [false, false], [false], [true, true, true, true], [true, true, true, true, false, false]], status: '模試ではおおむね正答・国試で失点', field: 'weakMismatch' },
  { history: [[false, false, false, false], [false], [false], [true]], status: '弱点一致', field: 'weakAgreement' },
  { history: [[false, false], [true], [true]], status: '要確認（判定保留）', field: 'needsReview' },
  { history: [[true, true, false, false]], status: '問題数不足', field: 'insufficientQuestions' },
  { history: [[true, true, true, true, true, true], [false], [false], [true]], status: '弱点一致', field: 'weakAgreement' },
  { history: [[true, true, true, true, true, true], [true, true, true, true], [false], [false]], status: '弱点一致', field: 'weakAgreement' },
  { history: [[false], [false], [], [false], [false], [true], [true]], status: '改善後に国試で失点', field: 'weakImproved' },
  { history: [[false], [true], [false], [true], [false, true]], status: '要確認（判定保留）', field: 'needsReview' },
  { history: [[false, true], [true, true], [true, false]], status: '模試ではおおむね正答・国試で失点', field: 'weakMismatch' }
];
for (const { history, status, field } of classificationCases) {
  const result = analyzeHistory(history);
  assert.equal(result.reverseLookup[0].status, status);
  const summary = result.weaknessByArea[0];
  assert.equal(summary[field], 1);
  assert.equal(
    summary.weakAgreement + summary.weakImproved + summary.weakMismatch + summary.insufficientQuestions + summary.needsReview,
    summary.nationalMisses
  );
}
const improvedHistory = analyzeHistory([[false], [false], [false], [false], [true], [true]]).reverseLookup[0];
assert.equal(improvedHistory.priorCorrectRate, 33.3);
assert.equal(improvedHistory.recentCorrectRate, 66.7);
assert.equal(improvedHistory.earlierCorrectRate, 0);
assert.equal(improvedHistory.recentExamCount, 3);
assert.equal(improvedHistory.earlierExamCount, 3);
assert.equal(improvedHistory.lastTwoCorrectRate, 100);
assert.deepEqual(
  [improvedHistory.recentCorrectCount, improvedHistory.recentQuestionCount, improvedHistory.earlierCorrectCount, improvedHistory.earlierQuestionCount],
  [2, 3, 0, 3]
);
const noHistory = analyzeHistory([]).reverseLookup[0];
assert.equal(noHistory.priorCorrectRate, null);
assert.equal(noHistory.recentCorrectRate, null);
assert.equal(noHistory.earlierCorrectRate, null);
assert.equal(analyzeHistory([]).weaknessByArea[0].mockMeanCorrectRate, null);
assert.equal(analyzeHistory([]).weaknessByArea[0].mockRateStudentCount, 0);

const meanAnalysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: [
    makeResult('a', 40, 120, { 必修: [
      { questionNumber: 'Q1', source: '1', isCorrect: false },
      { questionNumber: 'Q2', source: '1', isCorrect: false }
    ] }),
    ...['b', 'c'].map(id => makeResult(id, 40, 120, { 必修: [
      { questionNumber: 'Q1', source: '1', isCorrect: false },
      { questionNumber: 'Q2', source: '1', isCorrect: true }
    ] })),
    makeResult('d', 40, 120, { 必修: [
      { questionNumber: 'Q1', source: '1', isCorrect: true },
      { questionNumber: 'Q2', source: '1', isCorrect: true }
    ] })
  ],
  mockExams: [{
    exam: { ...mockExam, questionLayout: [{ section: '前半', start: 10, end: 14, subject: '必修' }] },
    results: [makeResult('a', 40, 120, { 必修: [true, true, true, false, false].map((correct, i) => ({
      questionNumber: `Q${10 + i}`, source: '1', isCorrect: correct
    })) })]
  }, {
    exam: { ...mockExam, questionLayout: [{ section: '前半', start: 20, end: 20, subject: '必修' }] },
    results: ['b', 'd'].map(id => makeResult(id, 40, 120, { 必修: [
      { questionNumber: 'Q20', source: '1', isCorrect: true }
    ] }))
  }],
  sourceMapping, getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
assert.equal(meanAnalysis.weaknessByArea[0].nationalMisses, 4);
assert.equal(meanAnalysis.weaknessByArea[0].nationalMissStudents, 3);
assert.equal(meanAnalysis.weaknessByArea[0].mockRateStudentCount, 2);
assert.equal(meanAnalysis.weaknessByArea[0].mockMeanCorrectRate, 80);

const rateAnalysis = buildNationalExamAnalysis({
  nationalExam: { ...nationalExam, questionLayout: [{ section: '前半', start: 1, end: 1, subject: '必修' }] },
  nationalResults: ['a', 'b', 'c'].map(id => makeResult(id, 40, 120, {
    必修: [{ questionNumber: 'Q1', source: '1', isCorrect: false }]
  })),
  mockExams: [{
    exam: mockExam,
    results: [
      makeResult('a', 40, 120, { 必修: [{ questionNumber: 'Q10', source: '1', isCorrect: true }] }),
      makeResult('b', 40, 120, { 必修: [{ questionNumber: 'Q10', source: '1', isCorrect: null }] }),
      makeResult('c', 40, 120),
      makeResult('nonparticipant', 40, 120, { 必修: [{ questionNumber: 'Q10', source: '1', isCorrect: false }] })
    ]
  }],
  sourceMapping, getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
assert.deepEqual(rateAnalysis.reverseLookup[0].history[0].questions[0], {
  questionNumber: 'Q10', outcome: true, correctRate: 50, respondentCount: 2
});
assert.equal(rateAnalysis.weaknessByArea[0].nationalMissStudents, 3);

const areaMapping = {
  必修: { MIDDLE_SET_1: '骨折', MIDDLE_SET_2: '脱臼' },
  解剖学: { MIDDLE_SET_2: '脱臼' }
};
const matrixAnalysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: actualResults,
  mockExams: [
    { exam: mockExam, results: mockResults },
    {
      exam: {
        examName: mockExam.examName,
        questionLayout: [
          { section: '前半', start: 10, end: 12, subject: '必修' },
          { section: '前半', start: 13, end: 13, subject: '解剖学' }
        ],
        questionOverrides: { 必修: { Q12: { mode: 'excluded' } } }
      },
      results: [makeResult('student-a', 40, 120, {
        必修: [{ questionNumber: 'Q10', source: '2', isCorrect: true }],
        解剖学: [{ questionNumber: 'Q13', source: '2', isCorrect: true }]
      })]
    }
  ],
  sourceMapping: areaMapping,
  getSourceMappingValue,
  resolveAnalysisArea: question => ({
    majorName: '基礎',
    middleName: question.source === '1' ? '骨折' : '脱臼',
    displaySource: `基礎 ＞ ${question.source === '1' ? '骨折' : '脱臼'}`
  }),
  isQuestionCorrect
});
assert.deepEqual(matrixAnalysis.compositionMatrix.exams, ['第XX回国家試験', '第3回模擬試験', '第3回模擬試験']);
const requiredAreas = matrixAnalysis.compositionMatrix.subjects.find(subject => subject.subjectName === '必修').rows;
assert.deepEqual(matrixAnalysis.compositionMatrix.subjects.find(subject => subject.subjectName === '必修').mockCoverage, {
  coveredAreaCount: 1, totalAreaCount: 1, rate: 100
});
assert.deepEqual(requiredAreas.find(area => area.middleName === '骨折').counts, [
  { count: 2, incomplete: false }, { count: 1, incomplete: false }, { count: 0, incomplete: true }
]);
assert.equal(requiredAreas.find(area => area.middleName === '骨折').mockCoverageRate, 50);
assert.equal(requiredAreas.find(area => area.middleName === '骨折').mockCoverageLevel, '高');
assert.deepEqual(requiredAreas.find(area => area.middleName === '脱臼').counts, [
  { count: 0, incomplete: false }, { count: 0, incomplete: false }, { count: 1, incomplete: true }
]);
assert.equal(requiredAreas.find(area => area.middleName === '脱臼').mockCoverageRate, null);
assert.deepEqual(matrixAnalysis.compositionMatrix.subjects.find(subject => subject.subjectName === '解剖学').rows[0].counts, [
  { count: null, incomplete: false }, { count: null, incomplete: false }, { count: 1, incomplete: false }
]);
const coverageAnalysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: [makeResult('coverage', 40, 120, { 必修: [
    { questionNumber: 'Q1', source: '1', isCorrect: true },
    { questionNumber: 'Q2', source: '2', isCorrect: true }
  ] })],
  mockExams: [{
    exam: { ...mockExam, questionLayout: [{ section: '前半', start: 10, end: 10, subject: '必修' }] },
    results: [makeResult('coverage', 40, 120, { 必修: [
      { questionNumber: 'Q10', source: '1', isCorrect: true }
    ] })]
  }],
  sourceMapping: areaMapping,
  getSourceMappingValue,
  resolveAnalysisArea: question => ({
    majorName: '基礎',
    middleName: question.source === '1' ? '骨折' : '脱臼',
    displaySource: `基礎 ＞ ${question.source === '1' ? '骨折' : '脱臼'}`
  }),
  isQuestionCorrect
});
const coverageRows = coverageAnalysis.compositionMatrix.subjects[0].rows;
assert.deepEqual(coverageAnalysis.compositionMatrix.subjects[0].mockCoverage, {
  coveredAreaCount: 1, totalAreaCount: 2, rate: 50
});
assert.equal(coverageRows.find(area => area.middleName === '骨折').mockCoverageRate, 100);
assert.equal(coverageRows.find(area => area.middleName === '骨折').mockCoverageLevel, '高');
assert.equal(coverageRows.find(area => area.middleName === '脱臼').mockCoverageRate, 0);
assert.equal(coverageRows.find(area => area.middleName === '脱臼').mockCoverageLevel, '未出題');
const analyzeCoverageRate = (coveredMockCount, totalMockCount) => buildNationalExamAnalysis({
  nationalExam,
  nationalResults: [makeResult('coverage-rate', 40, 120, { 必修: [
    { questionNumber: 'Q1', source: '1', isCorrect: true }
  ] })],
  mockExams: Array.from({ length: totalMockCount }, (_, index) => {
    const isCovered = index < coveredMockCount;
    return {
      exam: {
        ...mockExam,
        examName: `模試${index + 1}`,
        questionLayout: isCovered ? [{ section: '前半', start: 10, end: 10, subject: '必修' }] : []
      },
      results: isCovered ? [makeResult('coverage-rate', 40, 120, { 必修: [
        { questionNumber: 'Q10', source: '1', isCorrect: true }
      ] })] : []
    };
  }),
  sourceMapping: areaMapping, getSourceMappingValue,
  resolveAnalysisArea: question => ({
    majorName: '基礎',
    middleName: question.source === '1' ? '骨折' : '脱臼',
    displaySource: `基礎 ＞ ${question.source === '1' ? '骨折' : '脱臼'}`
  }),
  isQuestionCorrect
}).compositionMatrix.subjects[0].rows[0];
const mediumCoverage = analyzeCoverageRate(3, 10);
assert.equal(mediumCoverage.mockCoverageRate, 30);
assert.equal(mediumCoverage.mockCoverageLevel, '中');
const lowCoverage = analyzeCoverageRate(1, 4);
assert.equal(lowCoverage.mockCoverageRate, 25);
assert.equal(lowCoverage.mockCoverageLevel, '低');
const nationalOnly = buildNationalExamAnalysis({
  nationalExam, nationalResults: actualResults, mockExams: [], sourceMapping,
  getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
assert.deepEqual(nationalOnly.compositionMatrix.exams, ['第XX回国家試験']);
assert.deepEqual(nationalOnly.compositionMatrix.subjects[0].rows[0].counts, [{ count: 2, incomplete: false }]);
assert.equal(nationalOnly.compositionMatrix.subjects[0].rows[0].mockCoverageRate, null);
assert.deepEqual(nationalOnly.passFailPerformance, {
  examTrends: [], subjectRates: [], majorRates: [], middleRates: []
});
const partialLayout = buildNationalExamAnalysis({
  nationalExam: { ...nationalExam, questionLayout: [] },
  nationalResults: actualResults,
  mockExams: [], sourceMapping, getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
assert.deepEqual(partialLayout.compositionMatrix.subjects[0].rows[0].counts, [{ count: 2, incomplete: true }]);
const majorOnly = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: actualResults,
  mockExams: [], sourceMapping, getSourceMappingValue,
  resolveAnalysisArea: () => ({ majorName: '基礎', displaySource: '基礎' }),
  isQuestionCorrect
});
assert.deepEqual(majorOnly.compositionMatrix.subjects[0].rows[0].counts, [{ count: 2, incomplete: true }]);

const judoMapping = { 柔整理論: { MIDDLE_SET_1: '骨折', MIDDLE_MAJOR_SET_2: '脱臼' } };
const judoNational = {
  examName: '国家試験',
  questionLayout: [{ section: '後半', start: 68, end: 70, subject: '柔整理論' }, { section: '後半', start: 72, end: 72, subject: '柔整理論' }],
  questionOverrides: {}
};
const judoMock = {
  examName: '模試',
  questionLayout: [{ section: '後半', start: 68, end: 68, subject: '柔整理論' }],
  questionOverrides: {}
};
const judoAnalysis = buildNationalExamAnalysis({
  nationalExam: judoNational,
  nationalResults: [makeResult('judo', 40, 120, { 柔整理論: [
    { questionNumber: 'B68', source: '1', isCorrect: true },
    { questionNumber: 'B69', source: '不明', isCorrect: true },
    { questionNumber: 'B70', source: '2', isCorrect: true },
    { questionNumber: 'B71', source: '1', isCorrect: true }
  ] })],
  mockExams: [{ exam: judoMock, results: [makeResult('judo', 40, 120, { 柔整理論: [
    { questionNumber: 'B68', source: '1', isCorrect: true }
  ] })] }],
  sourceMapping: judoMapping, getSourceMappingValue,
  resolveAnalysisArea: question => question.source === '1'
    ? { majorName: '骨折', middleName: '骨折', displaySource: '骨折 ＞ 骨折' }
    : { majorName: '脱臼', middleName: null, displaySource: '脱臼' },
  isQuestionCorrect
});
const judoSubject = judoAnalysis.compositionMatrix.subjects[0];
assert.deepEqual(judoAnalysis.compositionMatrix.exams, ['国家試験', '模試']);
assert.deepEqual(judoSubject.rows.find(area => area.middleName === '骨折').counts, [
  { count: 2, incomplete: true }, { count: 1, incomplete: false }
]);
const weaknessSortData = [
  { id: 'a', nationalMisses: 2, weakAgreement: 1, weakImproved: 3, weakMismatch: 3, insufficientQuestions: 0, needsReview: 2, priorIncorrect: 4 },
  { id: 'b', nationalMisses: 10, weakAgreement: 5, weakImproved: 0, weakMismatch: 1, insufficientQuestions: 4, needsReview: 0, priorIncorrect: 2 },
  { id: 'c', nationalMisses: 2, weakAgreement: 2, weakImproved: 1, weakMismatch: 0, insufficientQuestions: 1, needsReview: 1, priorIncorrect: 7 }
];
for (const key of ['nationalMisses', 'weakAgreement', 'weakImproved', 'weakMismatch', 'insufficientQuestions', 'needsReview', 'priorIncorrect']) {
  const ascending = sortWeaknessAreas(weaknessSortData, key, 'asc');
  const descending = sortWeaknessAreas(weaknessSortData, key, 'desc');
  assert.ok(ascending.every((area, i) => i === 0 || ascending[i - 1][key] <= area[key]));
  assert.ok(descending.every((area, i) => i === 0 || descending[i - 1][key] >= area[key]));
}
assert.deepEqual(sortWeaknessAreas(weaknessSortData, 'nationalMisses', 'asc').map(area => area.id), ['a', 'c', 'b']);
assert.deepEqual(sortWeaknessAreas(weaknessSortData, null, 'desc').map(area => area.id), ['a', 'b', 'c']);
assert.deepEqual(weaknessSortData.map(area => area.id), ['a', 'b', 'c']);
const browserSortStart = appHtml.indexOf('        function sortWeaknessAreas(');
const browserSortEnd = appHtml.indexOf('        function isSupabaseTableMissingError(', browserSortStart);
assert.ok(browserSortStart >= 0 && browserSortEnd > browserSortStart);
const browserSortWeaknessAreas = new Function(
  `${appHtml.slice(browserSortStart, browserSortEnd)}\nreturn sortWeaknessAreas;`
)();
const meanSortData = [
  { id: 'missing', mockMeanCorrectRate: null },
  { id: 'high', mockMeanCorrectRate: 80 },
  { id: 'zero', mockMeanCorrectRate: 0 },
  { id: 'old-response' }
];
for (const sort of [sortWeaknessAreas, browserSortWeaknessAreas]) {
  assert.deepEqual(sort(meanSortData, 'mockMeanCorrectRate', 'asc').map(area => area.id), ['zero', 'high', 'missing', 'old-response']);
  assert.deepEqual(sort(meanSortData, 'mockMeanCorrectRate', 'desc').map(area => area.id), ['high', 'zero', 'missing', 'old-response']);
}

const subjectOrder = ['必修', '解剖学', '生理学', '運動学', '病理学', '衛生学', 'リハビリ医学', '一般臨床', '外科学', '整形外科', '柔整理論'];
assert.deepEqual(
  ['柔道整復学', '外科学', 'リハ医学', '衛生学', '病理学', '運動学', '生理学', '解剖学', '必修', '一般臨床', '整形外科']
    .sort(compareExamTrendSubjects),
  ['必修', '解剖学', '生理学', '運動学', '病理学', '衛生学', 'リハ医学', '一般臨床', '外科学', '整形外科', '柔道整復学']
);
assert.deepEqual(
  ['学校独自', '柔整理論', 'リハビリ医学', '必修'].sort(compareExamTrendSubjects),
  ['必修', 'リハビリ医学', '柔整理論', '学校独自']
);
assert.deepEqual(
  ['学校独自', '柔整理論', 'リハビリ医学', '必修', '解剖学'].sort((a, b) => compareSubjectNames(a, b, subjectOrder)),
  ['必修', '解剖学', 'リハビリ医学', '柔整理論', '学校独自']
);
const individualSubjectsStart = appHtml.indexOf('            const individualSubjectNames = ');
const individualSubjectsEnd = appHtml.indexOf('            const percent = ', individualSubjectsStart);
assert.ok(individualSubjectsStart >= 0 && individualSubjectsEnd > individualSubjectsStart);
const getIndividualSubjectNames = new Function(
  'selectedStudent', 'compareSubjectNames', 'nationalExamSubjectOrder',
  `${appHtml.slice(individualSubjectsStart, individualSubjectsEnd)}\nreturn individualSubjectNames;`
);
const individualStudent = {
  nationalResult: { subjects: Object.fromEntries([...subjectOrder.slice(1)].reverse().map(subject => [subject, {}])) },
  mockResults: [{ result: { subjects: { 解剖学: {}, 学校独自: {} } } }]
};
assert.deepEqual(
  getIndividualSubjectNames(individualStudent, compareSubjectNames, subjectOrder),
  [...subjectOrder.slice(1), '学校独自']
);
assert.deepEqual(getIndividualSubjectNames(null, compareSubjectNames, subjectOrder), []);
assert.ok(appHtml.includes("['試験', '総合得点率', '必修', '一般', ...individualSubjectNames"));
const orderedMapping = {
  必修: {
    'MIDDLE_SET_1-1': '導入', 'MIDDLE_MAJOR_SET_1-1': '第1章',
    'MIDDLE_SET_2-1': '中一', 'MIDDLE_MAJOR_SET_2-1': '第2章',
    'MIDDLE_SET_2-2': '中二', 'MIDDLE_MAJOR_SET_2-2': '第2章',
    'MIDDLE_SET_2-3': '中二', 'MIDDLE_MAJOR_SET_2-3': '第2章',
    'MIDDLE_SET_2-10': '中十', 'MIDDLE_MAJOR_SET_2-10': '第2章',
    'MIDDLE_SET_10-1': '後期', 'MIDDLE_MAJOR_SET_10-1': '第10章',
    MIDDLE_Q6: '独自項目', MIDDLE_MAJOR_Q6: '学校独自'
  },
  解剖学: { 'MIDDLE_SET_1-1': '解剖', 'MIDDLE_MAJOR_SET_1-1': '解剖総論' },
  全科目共通: { 'MIDDLE_SET_8-1': '共通', 'MIDDLE_MAJOR_SET_8-1': '共通領域' }
};
const orderedSubjects = {
  必修: ['10-1', '2-10', '2-2', '1-1', '8-1', '独自', '2-3', '2-1']
    .map((source, index) => ({ questionNumber: `Q${index + 1}`, source, isCorrect: false })),
  解剖学: [{ questionNumber: 'Q1', source: '1-1', isCorrect: false }],
  学校独自: [{ questionNumber: 'Q1', source: '8-1', isCorrect: false }]
};
const resolveOrderedArea = (question, subjectName, mapping) => {
  const middleName = getSourceMappingValue(`MIDDLE_SET_${question.source}`, subjectName, mapping)
    || getSourceMappingValue(`MIDDLE_${question.questionNumber}`, subjectName, mapping);
  const majorName = getSourceMappingValue(`MIDDLE_MAJOR_SET_${question.source}`, subjectName, mapping)
    || getSourceMappingValue(`MIDDLE_MAJOR_${question.questionNumber}`, subjectName, mapping);
  return { majorName, middleName, displaySource: `${majorName} ＞ ${middleName}` };
};
const orderedAnalysis = buildNationalExamAnalysis({
  nationalExam: { ...nationalExam, questionLayout: [
    { section: '前半', start: 1, end: 8, subject: '必修' },
    { section: '前半', start: 1, end: 1, subject: '解剖学' },
    { section: '前半', start: 1, end: 1, subject: '学校独自' }
  ] },
  nationalResults: [makeResult('ordered', 40, 120, orderedSubjects)],
  mockExams: [], sourceMapping: orderedMapping, getSourceMappingValue,
  resolveAnalysisArea: resolveOrderedArea, isQuestionCorrect, subjectOrder
});
assert.deepEqual(orderedAnalysis.compositionMatrix.subjects.map(subject => subject.subjectName), ['必修', '解剖学', '学校独自']);
const requiredOrder = [
  ['導入', ['1-1']], ['中一', ['2-1']], ['中二', ['2-2', '2-3']],
  ['中十', ['2-10']], ['共通', ['8-1']], ['後期', ['10-1']], ['独自項目', []]
];
assert.deepEqual(orderedAnalysis.compositionMatrix.subjects[0].rows.map(area => [area.middleName, area.setNumbers]), requiredOrder);
assert.deepEqual(orderedAnalysis.weaknessByArea.filter(area => area.subjectName === '必修').map(area => [area.middleName, area.setNumbers]), requiredOrder);
assert.equal(orderedAnalysis.weaknessByArea.find(area => area.middleName === '中二').nationalMisses, 2);
assert.equal(orderedAnalysis.weaknessByArea.find(area => area.middleName === '中二').nationalMissStudents, 1);
assert.deepEqual(orderedAnalysis.weaknessByArea.map(area => area.subjectName), [
  ...Array(7).fill('必修'), '解剖学', '学校独自'
]);

const middleRatesHelperStart = appHtml.indexOf('        function sortAreaRates(');
const middleRatesHelperEnd = appHtml.indexOf('        function NationalExamAnalysisView(', middleRatesHelperStart);
assert.ok(middleRatesHelperStart >= 0 && middleRatesHelperEnd > middleRatesHelperStart);
const { selectMiddleRateRows } = new Function(
  `${appHtml.slice(middleRatesHelperStart, middleRatesHelperEnd)}\nreturn { selectMiddleRateRows };`
)();
const compositionSubjects = orderedAnalysis.compositionMatrix.subjects;
const middleRows = compositionSubjects.flatMap(subject => subject.rows.map((row, index) => ({
  ...row, subjectName: subject.subjectName,
  passed: { correctRate: index * 10 }, failed: { correctRate: 0 }
}))).reverse();
assert.deepEqual(
  selectMiddleRateRows(middleRows, compositionSubjects, '必修', 'all', 'set').map(row => row.middleName),
  requiredOrder.map(([name]) => name)
);
assert.deepEqual(
  selectMiddleRateRows(middleRows, compositionSubjects, '必修', '第2章', 'set').map(row => row.middleName),
  ['中一', '中二', '中十']
);
assert.deepEqual(
  selectMiddleRateRows(middleRows, compositionSubjects, '必修', '第2章', 'desc').map(row => row.middleName),
  ['中十', '中二', '中一']
);
assert.deepEqual(
  selectMiddleRateRows(middleRows, compositionSubjects, '必修', '第2章', 'asc').map(row => row.middleName),
  ['中一', '中二', '中十']
);
assert.deepEqual(
  selectMiddleRateRows(middleRows, compositionSubjects, '解剖学', '第2章', 'set'), []
);
assert.ok(appHtml.includes("setMiddleRateMajor('all')"));

const hiddenExam = {
  examName: '卒業判定試験',
  hideCorrectAnswer: true,
  questionLayout: [],
  questionOverrides: {}
};
const hiddenResults = [
  makeResult('tp', 40, 120),
  makeResult('fp', 39, 130),
  makeResult('fn', 40, 130),
  makeResult('tn', 39, 100)
];
const hiddenMockResults = [
  makeResult('tp', 40, 120),
  makeResult('fp', 40, 120),
  makeResult('fn', 39, 100),
  makeResult('tn', 35, 100),
  makeResult('nonparticipant', 50, 180)
];
const hiddenAnalysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: hiddenResults,
  mockExams: [{ exam: hiddenExam, results: hiddenMockResults }],
  sourceMapping,
  getSourceMappingValue,
  resolveAnalysisArea,
  isQuestionCorrect
});
const hiddenComparison = hiddenAnalysis.examComparisons[0];
assert.equal(hiddenComparison.studentHiddenExam, true);
assert.deepEqual(
  Object.fromEntries(Object.entries(hiddenComparison.confusionStudents).map(([key, students]) => [key, students.map(student => student.studentId)])),
  { truePositive: ['tp'], falsePositive: ['fp'], falseNegative: ['fn'], trueNegative: ['tn'] }
);
assert.equal(hiddenComparison.scatterPairs.length, 4);
assert.deepEqual(
  hiddenComparison.scatterPairs.map(({ studentId, nationalPassed }) => ({ studentId, nationalPassed })),
  [
    { studentId: 'tp', nationalPassed: true },
    { studentId: 'fp', nationalPassed: false },
    { studentId: 'fn', nationalPassed: true },
    { studentId: 'tn', nationalPassed: false }
  ]
);
const generalFailAnalysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: [makeResult('general-fail', 40, 119), { ...makeResult('invalid', 40, 120), generalMaxScore: 199 }],
  mockExams: [{ exam: hiddenExam, results: [makeResult('general-fail', 45, 130), makeResult('invalid', 45, 130)] }],
  sourceMapping, getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
assert.deepEqual(
  generalFailAnalysis.examComparisons[0].scatterPairs.map(({ studentId, nationalPassed }) => ({ studentId, nationalPassed })),
  [{ studentId: 'general-fail', nationalPassed: false }]
);
assert.equal(Number.isFinite(hiddenComparison.regression.mae), true);
assert.equal(Number.isFinite(hiddenComparison.regression.rmse), true);
assert.equal(hiddenComparison.regression.errorCount, 4);
assert.equal(Number.isFinite(hiddenComparison.rankCorrelation), true);
const scoreStatsAnalysis = buildNationalExamAnalysis({
  nationalExam,
  nationalResults: [
    makeResult('score-a', 40, 120),
    makeResult('score-b', 45, 130)
  ],
  mockExams: [{
    exam: hiddenExam,
    results: [
      makeResult('score-a', 45, 130, {}, {}, 180),
      makeResult('score-b', 45, 130, {}, {}, 200)
    ]
  }],
  sourceMapping, getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
}).examComparisons[0];
assert.deepEqual(scoreStatsAnalysis.confusionScoreStats.truePositive, {
  count: 2, mean: 190, standardDeviation: 10
});
console.log('National exam cohort-analysis checks passed.');
