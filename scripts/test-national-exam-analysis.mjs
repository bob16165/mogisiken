import assert from 'node:assert/strict';
import '../app/national-exam-analysis.js';

const { buildNationalExamAnalysis, getPassStatus, isNationalExam } = globalThis.NationalExamAnalysis;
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
const makeResult = (studentId, requiredScore, generalScore, questionDetails = {}, subjects = {}) => ({
  studentId,
  studentName: studentId,
  requiredScore,
  requiredMaxScore: 50,
  generalScore,
  generalMaxScore: 200,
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
assert.equal(analysis.passCount, 1);
assert.equal(analysis.failCount, 1);
assert.equal(analysis.examComparisons[0].matchedCount, 2);
assert.equal(analysis.examComparisons[0].predictionCount, 2);
assert.equal(analysis.questionCoverage.total, 2);
assert.equal(analysis.questionCoverage.recorded, 2);
assert.equal(analysis.questionCoverage.mapped, 2);
assert.equal(analysis.reverseLookup.length, 2);
assert.equal(analysis.reverseLookup.filter(item => item.status === '弱点一致').length, 1);
assert.equal(analysis.reverseLookup.filter(item => item.status === '模試では正答・国試で失点').length, 1);
assert.equal(analysis.weaknessByArea[0].weakAgreement, 1);
assert.equal(analysis.weaknessByArea[0].weakMismatch, 1);
assert.equal(analysis.examComparisons[0].composition[0].nationalQuestionCount, 2);
assert.equal(analysis.examComparisons[0].subjectComposition[0].nationalQuestionCount, 2);
assert.equal(analysis.examComparisons[0].subjectComposition[0].mockQuestionCount, 1);
assert.equal(analysis.examComparisons[0].subjectRates[0].mockMeanScoreRate, 70);
assert.equal(analysis.examComparisons[0].subjectRates[0].nationalMeanScoreRate, 60);
assert.equal(analysis.examComparisons[0].subjectRates[0].correlation, 1);
assert.deepEqual(analysis.compositionMatrix.exams, ['第3回模擬試験', '第XX回国家試験']);
assert.deepEqual(analysis.compositionMatrix.subjects[0].rows[0].counts, [
  { count: 1, incomplete: false },
  { count: 2, incomplete: false }
]);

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
assert.deepEqual(matrixAnalysis.compositionMatrix.exams, ['第3回模擬試験', '第3回模擬試験', '第XX回国家試験']);
const requiredAreas = matrixAnalysis.compositionMatrix.subjects.find(subject => subject.subjectName === '必修').rows;
assert.deepEqual(requiredAreas.find(area => area.middleName === '骨折').counts, [
  { count: 1, incomplete: false }, { count: 0, incomplete: true }, { count: 2, incomplete: false }
]);
assert.deepEqual(requiredAreas.find(area => area.middleName === '脱臼').counts, [
  { count: 0, incomplete: false }, { count: 1, incomplete: true }, { count: 0, incomplete: false }
]);
assert.deepEqual(matrixAnalysis.compositionMatrix.subjects.find(subject => subject.subjectName === '解剖学').rows[0].counts, [
  { count: null, incomplete: false }, { count: 1, incomplete: false }, { count: null, incomplete: false }
]);
const nationalOnly = buildNationalExamAnalysis({
  nationalExam, nationalResults: actualResults, mockExams: [], sourceMapping,
  getSourceMappingValue, resolveAnalysisArea, isQuestionCorrect
});
assert.deepEqual(nationalOnly.compositionMatrix.exams, ['第XX回国家試験']);
assert.deepEqual(nationalOnly.compositionMatrix.subjects[0].rows[0].counts, [{ count: 2, incomplete: false }]);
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
console.log('National exam cohort-analysis checks passed.');
