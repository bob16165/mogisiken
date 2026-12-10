const SUBJECTS = [
    ['anatomy_score', '解剖学'],
    ['physiology_score', '生理学'],
    ['kinesiology_score', '運動学'],
    ['pathology_score', '病理学'],
    ['hygiene_score', '衛生学'],
    ['rehabilitation_score', 'リハビリ医学'],
    ['general_clinical_score', '一般臨床'],
    ['surgery_score', '外科学'],
    ['orthopedics_score', '整形外科'],
    ['judo_therapy_score', '柔整理論']
];

export const SUBJECT_ORDER = ['必修', ...SUBJECTS.map(([, subject]) => subject)];

const DEFAULT_QUESTION_LAYOUT = [
    { section: '前半', start: 1, end: 50, subject: '必修' },
    { section: '前半', start: 51, end: 80, subject: '解剖学' },
    { section: '前半', start: 81, end: 105, subject: '生理学' },
    { section: '前半', start: 106, end: 115, subject: '運動学' },
    { section: '前半', start: 116, end: 128, subject: '病理学' },
    { section: '後半', start: 1, end: 12, subject: '衛生学' },
    { section: '後半', start: 13, end: 23, subject: 'リハビリ医学' },
    { section: '後半', start: 24, end: 45, subject: '一般臨床' },
    { section: '後半', start: 46, end: 56, subject: '外科学' },
    { section: '後半', start: 57, end: 67, subject: '整形外科' },
    { section: '後半', start: 68, end: 122, subject: '柔整理論' }
];

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeQuestionLayout(layout) {
    if (!Array.isArray(layout) || layout.length === 0) return DEFAULT_QUESTION_LAYOUT;
    return layout
        .map(item => ({
            section: item?.section === '後半' ? '後半' : '前半',
            start: Number(item?.start),
            end: Number(item?.end),
            subject: item?.subject
        }))
        .filter(item =>
            SUBJECT_ORDER.includes(item.subject)
            && Number.isInteger(item.start)
            && Number.isInteger(item.end)
            && item.start > 0
            && item.end >= item.start
        );
}

function getQuestionCounts(questionLayout, overrides) {
    const counts = Object.fromEntries(SUBJECT_ORDER.map(subject => [subject, 0]));
    questionLayout.forEach(range => {
        const prefix = range.section === '後半' ? 'B' : 'Q';
        for (let questionNumber = range.start; questionNumber <= range.end; questionNumber++) {
            if (overrides?.[range.subject]?.[`${prefix}${questionNumber}`]?.mode !== 'excluded') {
                counts[range.subject] += 1;
            }
        }
    });
    return counts;
}

function isAnswerCorrect(userAnswer, correctAnswer) {
    if (Array.isArray(userAnswer) && Array.isArray(correctAnswer)) {
        const sortedCorrect = [...correctAnswer].sort();
        return userAnswer.length === correctAnswer.length
            && [...userAnswer].sort().every((value, index) => value === sortedCorrect[index]);
    }
    return userAnswer === correctAnswer;
}

function getQuestionCorrectness(question, override) {
    if (override?.mode === 'excluded') return null;
    if (override?.mode === 'full_credit') return true;
    if (override?.mode === 'accepted_answers') {
        if (!Array.isArray(override.answers) && typeof question.isCorrect === 'boolean') return question.isCorrect;
        return (override.answers || []).some(answer => isAnswerCorrect(question.userAnswer, answer));
    }
    return isAnswerCorrect(question.userAnswer, question.correctAnswer);
}

function calculateScoreRate(score, maxScore) {
    return maxScore === 0 ? 0 : Math.round((score / maxScore) * 1000) / 10;
}

export function buildAnalysisResults(exam) {
    const questionLayout = normalizeQuestionLayout(exam.question_layout);
    const questionOverrides = isRecord(exam.question_overrides) ? exam.question_overrides : {};
    const questionCounts = getQuestionCounts(questionLayout, questionOverrides);
    const configuredSubjects = SUBJECT_ORDER.filter(subject => questionCounts[subject] > 0);
    const configuredGeneralSubjects = SUBJECTS
        .map(([, subject]) => subject)
        .filter(subject => questionCounts[subject] > 0);
    const studentRows = (exam.student_exam_results || [])
        .filter(row => row.school_id === exam.school_id);
    const analysisExam = {
        id: exam.id,
        examName: exam.exam_name,
        questionLayout: questionLayout.map(range => ({ ...range })),
        questionOverrides
    };
    const results = studentRows.map(row => {
        const requiredScore = Number(row.required_score || 0);
        const getSubjectScore = subject => {
            if (subject === '必修') return requiredScore;
            const column = SUBJECTS.find(([, name]) => name === subject)?.[0];
            return column ? Number(row[column] || 0) : 0;
        };
        const totalScore = configuredSubjects.reduce((sum, subject) => sum + getSubjectScore(subject), 0);
        const totalMaxScore = configuredSubjects.reduce((sum, subject) => sum + questionCounts[subject], 0);
        const generalScore = configuredGeneralSubjects.reduce((sum, subject) => sum + getSubjectScore(subject), 0);
        const generalMaxScore = configuredGeneralSubjects.reduce((sum, subject) => sum + questionCounts[subject], 0);
        const subjects = Object.fromEntries(configuredGeneralSubjects.map(subject => [
            subject,
            { scoreRate: calculateScoreRate(getSubjectScore(subject), questionCounts[subject]) }
        ]));
        const questionDetails = Object.fromEntries(
            Object.entries(isRecord(row.question_details) ? row.question_details : {}).map(([subject, questions]) => [
                subject,
                Array.isArray(questions)
                    ? questions.map(question => ({
                        questionNumber: String(question.questionNumber),
                        source: question.source ?? null,
                        isCorrect: getQuestionCorrectness(
                            question,
                            questionOverrides?.[subject]?.[String(question.questionNumber)]
                        )
                    }))
                    : []
            ])
        );
        return {
            studentId: row.student_id,
            studentName: row.student_name,
            requiredScore,
            requiredMaxScore: questionCounts['必修'],
            generalScore,
            generalMaxScore,
            totalScore,
            totalMaxScore,
            totalStats: { scoreRate: calculateScoreRate(totalScore, totalMaxScore) },
            required: { scoreRate: calculateScoreRate(requiredScore, questionCounts['必修']) },
            subjects,
            questionDetails
        };
    });
    return { exam: analysisExam, results };
}

export function getSourceMappingValue(source, subjectName, sourceMapping) {
    return sourceMapping?.[subjectName]?.[source]
        || sourceMapping?.['全科目共通']?.[source]
        || sourceMapping?.all?.[source];
}

function parseAnalysisAreaHierarchy(value) {
    if (typeof value !== 'string') return null;
    const separatorIndex = value.indexOf(' ＞ ');
    if (separatorIndex < 0) return null;
    const majorName = value.slice(0, separatorIndex).trim();
    const middleName = value.slice(separatorIndex + 3).trim();
    return majorName && middleName ? { majorName, middleName } : null;
}

export function resolveAnalysisArea(question, subjectName, sourceMapping) {
    const source = question?.source || '出典未設定';
    const questionNumber = String(question?.questionNumber || '');
    const mappedMiddleItem = getSourceMappingValue(`MIDDLE_SET_${source}`, subjectName, sourceMapping)
        || getSourceMappingValue(`MIDDLE_${questionNumber}`, subjectName, sourceMapping);
    const mappedMajorItem = getSourceMappingValue(`MIDDLE_MAJOR_SET_${source}`, subjectName, sourceMapping)
        || getSourceMappingValue(`MIDDLE_MAJOR_${questionNumber}`, subjectName, sourceMapping);
    const hierarchy = parseAnalysisAreaHierarchy(mappedMiddleItem);
    if (hierarchy) {
        return {
            ...hierarchy,
            displaySource: `${hierarchy.majorName} ＞ ${hierarchy.middleName}`
        };
    }
    if (mappedMajorItem && mappedMiddleItem) {
        return {
            majorName: String(mappedMajorItem),
            middleName: String(mappedMiddleItem),
            displaySource: `${mappedMajorItem} ＞ ${mappedMiddleItem}`
        };
    }
    if (mappedMiddleItem) {
        const middleName = String(mappedMiddleItem);
        const majorName = mappedMajorItem ? String(mappedMajorItem) : '大項目未設定';
        return {
            majorName,
            middleName,
            displaySource: `${majorName} ＞ ${middleName}`
        };
    }
    if (mappedMajorItem) {
        const majorName = String(mappedMajorItem);
        return { majorName, middleName: null, displaySource: majorName };
    }
    const majorName = getSourceMappingValue(String(source), subjectName, sourceMapping) || source;
    return { majorName, middleName: null, displaySource: majorName };
}
