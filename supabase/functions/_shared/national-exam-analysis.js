const NationalExamAnalysis = (() => {
    const REQUIRED_MAX_SCORE = 50;
    const GENERAL_MAX_SCORE = 200;

    function isNationalExam(exam) {
        return String(exam?.examName || '').includes('国家試験');
    }

    function getPassStatus(result) {
        const requiredMaxScore = Number(result?.requiredMaxScore) || 0;
        const generalMaxScore = Number(result?.generalMaxScore) || 0;
        if (requiredMaxScore !== REQUIRED_MAX_SCORE || generalMaxScore !== GENERAL_MAX_SCORE) return null;
        return {
            requiredScore: Number(result.requiredScore) || 0,
            generalScore: Number(result.generalScore) || 0,
            requiredPass: (Number(result.requiredScore) || 0) >= 40,
            generalPass: (Number(result.generalScore) || 0) >= 120,
            passed: (Number(result.requiredScore) || 0) >= 40 && (Number(result.generalScore) || 0) >= 120
        };
    }

    function getScoreRate(result, metric) {
        if (metric === 'total') return result?.totalStats?.scoreRate ?? null;
        if (metric === 'required') return result?.required?.scoreRate ?? null;
        if (metric === 'general') {
            return result?.generalMaxScore > 0
                ? Math.round(result.generalScore / result.generalMaxScore * 1000) / 10
                : null;
        }
        return result?.subjects?.[metric]?.scoreRate ?? null;
    }

    function getMean(values) {
        const validValues = values.filter(Number.isFinite);
        return validValues.length > 0
            ? Math.round(validValues.reduce((sum, value) => sum + value, 0) / validValues.length * 10) / 10
            : null;
    }

    function getQuestionKey(subjectName, questionNumber) {
        return JSON.stringify([subjectName, String(questionNumber)]);
    }

    function getLayoutQuestions(questionLayout) {
        const questions = new Map();
        (questionLayout || []).forEach(range => {
            const start = Number(range.start);
            const end = Number(range.end);
            if (!range.subject || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return;
            const prefix = range.section === '後半' ? 'B' : 'Q';
            for (let number = start; number <= end; number++) {
                const questionNumber = `${prefix}${number}`;
                questions.set(getQuestionKey(range.subject, questionNumber), {
                    questionNumber,
                    subjectName: range.subject,
                    source: null,
                    question: null,
                    inLayout: true,
                    hasRecordedData: false
                });
            }
        });
        return questions;
    }

    function getAreaInfo(question, subjectName, sourceMapping, getSourceMappingValue, resolveAnalysisArea) {
        if (!question?.source) return null;
        const source = String(question.source);
        const questionNumber = String(question.questionNumber || '');
        const mappingKeys = [
            `MIDDLE_SET_${source}`,
            `MIDDLE_${questionNumber}`,
            `MIDDLE_MAJOR_SET_${source}`,
            `MIDDLE_MAJOR_${questionNumber}`
        ];
        const hasMapping = mappingKeys.some(key => getSourceMappingValue(key, subjectName, sourceMapping));
        if (!hasMapping) return null;
        const area = resolveAnalysisArea(question, subjectName, sourceMapping);
        if (!area?.majorName) return null;
        return {
            majorName: String(area.majorName),
            middleName: area.middleName ? String(area.middleName) : null,
            displayName: area.displaySource || String(area.majorName),
            key: JSON.stringify([subjectName, area.majorName, area.middleName || ''])
        };
    }

    function buildExamContext(exam, results, sourceMapping, getSourceMappingValue, resolveAnalysisArea) {
        const questions = getLayoutQuestions(exam?.questionLayout);
        (results || []).forEach(result => {
            Object.entries(result.questionDetails || {}).forEach(([subjectName, subjectQuestions]) => {
                (subjectQuestions || []).forEach(question => {
                    const key = getQuestionKey(subjectName, question.questionNumber);
                    if (!questions.has(key)) {
                        questions.set(key, {
                            questionNumber: String(question.questionNumber),
                            subjectName,
                            source: question.source || null,
                            question: null,
                            inLayout: false,
                            hasRecordedData: false
                        });
                    }
                    const item = questions.get(key);
                    if (!item.source && question.source) item.source = question.source;
                    if (!item.question && question.source) item.question = question;
                    item.hasRecordedData = true;
                });
            });
        });

        const questionList = [...questions.values()].map(item => {
            const question = item.question || {
                questionNumber: item.questionNumber,
                source: item.source
            };
            const override = exam?.questionOverrides?.[item.subjectName]?.[item.questionNumber];
            return {
                ...item,
                question,
                override,
                excluded: override?.mode === 'excluded',
                area: getAreaInfo(question, item.subjectName, sourceMapping, getSourceMappingValue, resolveAnalysisArea)
            };
        });
        const questionByKey = new Map(questionList.map(item => [
            getQuestionKey(item.subjectName, item.questionNumber),
            item
        ]));
        const resultByStudentId = new Map((results || []).map(result => [String(result.studentId), result]));

        return {
            exam,
            results: results || [],
            questionList,
            questionByKey,
            resultByStudentId,
            getOutcome(result, item, isQuestionCorrect) {
                if (!item || item.excluded) return null;
                const question = (result?.questionDetails?.[item.subjectName] || [])
                    .find(candidate => String(candidate.questionNumber) === item.questionNumber);
                if (question) {
                    const outcome = isQuestionCorrect(question, item.override);
                    return typeof outcome === 'boolean' ? outcome : null;
                }
                return item.hasRecordedData ? false : null;
            }
        };
    }

    function pearsonCorrelation(pairs) {
        if (pairs.length < 2) return null;
        const xMean = pairs.reduce((sum, pair) => sum + pair.x, 0) / pairs.length;
        const yMean = pairs.reduce((sum, pair) => sum + pair.y, 0) / pairs.length;
        let numerator = 0;
        let xVariance = 0;
        let yVariance = 0;
        pairs.forEach(pair => {
            const xDelta = pair.x - xMean;
            const yDelta = pair.y - yMean;
            numerator += xDelta * yDelta;
            xVariance += xDelta * xDelta;
            yVariance += yDelta * yDelta;
        });
        if (xVariance === 0 || yVariance === 0) return null;
        return Math.round(numerator / Math.sqrt(xVariance * yVariance) * 1000) / 1000;
    }

    function rankValues(values) {
        const sorted = values.map((value, index) => ({ value, index }))
            .sort((a, b) => a.value - b.value);
        const ranks = new Array(values.length);
        for (let start = 0; start < sorted.length;) {
            let end = start + 1;
            while (end < sorted.length && sorted[end].value === sorted[start].value) end++;
            const averageRank = ((start + 1) + end) / 2;
            for (let index = start; index < end; index++) {
                ranks[sorted[index].index] = averageRank;
            }
            start = end;
        }
        return ranks;
    }

    function spearmanCorrelation(pairs) {
        if (pairs.length < 2) return null;
        const xRanks = rankValues(pairs.map(pair => pair.x));
        const yRanks = rankValues(pairs.map(pair => pair.y));
        return pearsonCorrelation(pairs.map((pair, index) => ({
            x: xRanks[index],
            y: yRanks[index]
        })));
    }

    function fitLinearRegression(pairs) {
        if (pairs.length < 2) return null;
        const xMean = pairs.reduce((sum, pair) => sum + pair.x, 0) / pairs.length;
        const yMean = pairs.reduce((sum, pair) => sum + pair.y, 0) / pairs.length;
        const xVariance = pairs.reduce((sum, pair) => sum + (pair.x - xMean) ** 2, 0);
        if (xVariance === 0) return null;
        const covariance = pairs.reduce((sum, pair) => sum + (pair.x - xMean) * (pair.y - yMean), 0);
        const slope = covariance / xVariance;
        return { slope, intercept: yMean - slope * xMean };
    }

    function getRegressionSummary(pairs) {
        const model = fitLinearRegression(pairs);
        const validationErrors = pairs.flatMap((pair, index) => {
            const trainingPairs = pairs.filter((_, trainingIndex) => trainingIndex !== index);
            const validationModel = fitLinearRegression(trainingPairs);
            return validationModel
                ? [pair.y - (validationModel.slope * pair.x + validationModel.intercept)]
                : [];
        });
        return {
            slope: model?.slope ?? null,
            intercept: model?.intercept ?? null,
            errorCount: validationErrors.length,
            mae: validationErrors.length > 0
                ? Math.round(validationErrors.reduce((sum, error) => sum + Math.abs(error), 0) / validationErrors.length * 100) / 100
                : null,
            rmse: validationErrors.length > 0
                ? Math.round(Math.sqrt(validationErrors.reduce((sum, error) => sum + error ** 2, 0) / validationErrors.length) * 100) / 100
                : null
        };
    }

    function buildComposition(context) {
        const areas = new Map();
        const subjects = new Map();
        context.questionList.forEach(item => {
            if (item.excluded) return;
            if (!subjects.has(item.subjectName)) {
                subjects.set(item.subjectName, { subjectName: item.subjectName, questionCount: 0, incompleteCount: 0 });
            }
            const subject = subjects.get(item.subjectName);
            subject.questionCount++;
            if (!item.inLayout || !item.hasRecordedData || !item.area || !item.area.middleName) subject.incompleteCount++;
            if (!item.hasRecordedData || !item.area) return;
            if (!areas.has(item.area.key)) {
                areas.set(item.area.key, {
                    key: item.area.key,
                    subjectName: item.subjectName,
                    majorName: item.area.majorName,
                    middleName: item.area.middleName,
                    displayName: item.area.displayName,
                    questionNumbers: new Set()
                });
            }
            areas.get(item.area.key).questionNumbers.add(item.questionNumber);
        });
        return {
            subjectCounts: [...subjects.values()],
            areas: [...areas.values()].map(area => ({ ...area, questionCount: area.questionNumbers.size }))
        };
    }

    function compareSubjectNames(a, b, subjectOrder) {
        const aIndex = subjectOrder.indexOf(a);
        const bIndex = subjectOrder.indexOf(b);
        if (aIndex !== -1 || bIndex !== -1) {
            if (aIndex === -1) return 1;
            if (bIndex === -1) return -1;
            if (aIndex !== bIndex) return aIndex - bIndex;
        }
        return a.localeCompare(b, 'ja');
    }

    function sortWeaknessAreas(areas, key, direction) {
        if (!key) return [...areas];
        const sign = direction === 'asc' ? 1 : -1;
        return [...areas].sort((a, b) => {
            if (!Number.isFinite(a[key])) return Number.isFinite(b[key]) ? 1 : 0;
            if (!Number.isFinite(b[key])) return -1;
            return sign * (a[key] - b[key]);
        });
    }

    function compareSetNumbers(a, b) {
        const aParts = a.split('-').map(Number);
        const bParts = b.split('-').map(Number);
        return aParts[0] - bParts[0] || aParts[1] - bParts[1] || a.localeCompare(b, 'ja');
    }

    function buildAreaOrder(contexts, sourceMapping, getSourceMappingValue, resolveAnalysisArea, subjectOrder) {
        const subjects = new Set(contexts.flatMap(context => context.questionList.map(item => item.subjectName)));
        const setNumbersByArea = new Map();
        subjects.forEach(subjectName => {
            const keys = [
                ...Object.keys(sourceMapping?.[subjectName] || {}),
                ...Object.keys(sourceMapping?.['全科目共通'] || {}),
                ...Object.keys(sourceMapping?.all || {})
            ];
            const setNumbers = new Set(keys.flatMap(key => {
                const match = /^MIDDLE_(?:MAJOR_)?SET_(\d+-\d+)$/.exec(key);
                return match ? [match[1]] : [];
            }));
            setNumbers.forEach(setNumber => {
                const area = getAreaInfo({ source: setNumber }, subjectName, sourceMapping, getSourceMappingValue, resolveAnalysisArea);
                if (!area?.middleName) return;
                if (!setNumbersByArea.has(area.key)) setNumbersByArea.set(area.key, []);
                setNumbersByArea.get(area.key).push(setNumber);
            });
        });
        setNumbersByArea.forEach(numbers => numbers.sort(compareSetNumbers));
        return {
            setNumbers: area => setNumbersByArea.get(area.key) || [],
            compare(a, b) {
                const subjectComparison = compareSubjectNames(a.subjectName, b.subjectName, subjectOrder);
                if (subjectComparison) return subjectComparison;
                const aSet = setNumbersByArea.get(a.key)?.[0];
                const bSet = setNumbersByArea.get(b.key)?.[0];
                if (aSet && bSet) {
                    const setComparison = compareSetNumbers(aSet, bSet);
                    if (setComparison) return setComparison;
                } else if (aSet || bSet) {
                    return aSet ? -1 : 1;
                }
                return a.displayName.localeCompare(b.displayName, 'ja');
            }
        };
    }

    function buildCompositionMatrix(contexts, areaOrder) {
        const compositions = contexts.map(buildComposition);
        const areas = new Map();
        compositions.forEach(composition => composition.areas.forEach(area => areas.set(area.key, area)));
        const subjects = new Map();
        [...areas.values()].sort(areaOrder.compare).forEach(area => {
            if (!subjects.has(area.subjectName)) subjects.set(area.subjectName, []);
            const nationalAreaPresent = compositions[0].areas.some(item => item.key === area.key);
            const coveredMockCount = compositions.slice(1)
                .filter(composition => composition.areas.some(item => item.key === area.key)).length;
            const mockCoverageRate = nationalAreaPresent && contexts.length > 1
                ? Math.round(coveredMockCount / (contexts.length - 1) * 1000) / 10
                : null;
            subjects.get(area.subjectName).push({
                key: area.key,
                majorName: area.majorName,
                middleName: area.middleName,
                setNumbers: areaOrder.setNumbers(area),
                counts: compositions.map(composition => {
                    const subject = composition.subjectCounts.find(item => item.subjectName === area.subjectName);
                    return {
                        count: subject ? composition.areas.find(item => item.key === area.key)?.questionCount || 0 : null,
                        incomplete: !!subject?.incompleteCount
                    };
                }),
                mockCoverageRate,
                mockCoverageLevel: mockCoverageRate === null
                    ? null
                    : mockCoverageRate >= 50 ? '高'
                        : mockCoverageRate >= 30 ? '中'
                            : mockCoverageRate > 0 ? '低' : '未出題'
            });
        });
        return {
            exams: contexts.map(context => context.exam.examName),
            subjects: [...subjects.entries()].map(([subjectName, rows]) => {
                const nationalAreas = rows.filter(area => area.counts[0]?.count > 0);
                const coveredAreaCount = nationalAreas.filter(area => area.mockCoverageRate > 0).length;
                return {
                    subjectName,
                    rows,
                    mockCoverage: {
                        coveredAreaCount,
                        totalAreaCount: nationalAreas.length,
                        rate: nationalAreas.length > 0
                            ? Math.round(coveredAreaCount / nationalAreas.length * 1000) / 10
                            : null
                    }
                };
            })
        };
    }

    function buildQuestionRates(context, participants, isQuestionCorrect) {
        const results = participants
            .map(({ result }) => context.resultByStudentId.get(String(result.studentId)))
            .filter(Boolean);
        return new Map(context.questionList.filter(item => !item.excluded && item.hasRecordedData).map(item => {
            const outcomes = results.map(result => context.getOutcome(result, item, isQuestionCorrect))
                .filter(outcome => outcome !== null);
            const correct = outcomes.filter(Boolean).length;
            return [getQuestionKey(item.subjectName, item.questionNumber), {
                correctRate: outcomes.length ? Math.round(correct / outcomes.length * 1000) / 10 : null,
                respondentCount: outcomes.length
            }];
        }));
    }

    function getQuestionHistory(studentId, areaKey, mockContexts, questionRates, isQuestionCorrect) {
        const history = [];
        mockContexts.forEach(context => {
            const result = context.resultByStudentId.get(String(studentId));
            if (!result) return;
            const matchedQuestions = context.questionList
                .filter(item => !item.excluded && item.hasRecordedData && item.area?.key === areaKey)
                .map(item => ({
                    questionNumber: item.questionNumber,
                    outcome: context.getOutcome(result, item, isQuestionCorrect),
                    ...questionRates.get(context).get(getQuestionKey(item.subjectName, item.questionNumber))
                }))
                .filter(item => item.outcome !== null);
            if (matchedQuestions.length > 0) {
                history.push({
                    examName: context.exam.examName,
                    questions: matchedQuestions,
                    correctCount: matchedQuestions.filter(item => item.outcome).length,
                    incorrectCount: matchedQuestions.filter(item => !item.outcome).length
                });
            }
        });
        return history;
    }

    function classifyQuestionHistory(history) {
        const total = history.reduce((sum, group) => sum + group.questions.length, 0);
        const correct = history.reduce((sum, group) => sum + group.correctCount, 0);
        const recent = history.slice(-3);
        const lastTwo = history.slice(-2);
        const earlier = history.slice(0, -3);
        const recentTotal = recent.reduce((sum, group) => sum + group.questions.length, 0);
        const recentCorrect = recent.reduce((sum, group) => sum + group.correctCount, 0);
        const earlierTotal = earlier.reduce((sum, group) => sum + group.questions.length, 0);
        const earlierCorrect = earlier.reduce((sum, group) => sum + group.correctCount, 0);
        const lastTwoTotal = lastTwo.reduce((sum, group) => sum + group.questions.length, 0);
        const lastTwoCorrect = lastTwo.reduce((sum, group) => sum + group.correctCount, 0);
        const rate = (count, questionCount) => questionCount > 0
            ? Math.round(count / questionCount * 1000) / 10
            : null;
        const hasLastTwo = lastTwo.length === 2;
        const hasRecent = recent.length === 3;
        const lastTwoStrong = hasLastTwo && lastTwoCorrect * 4 >= lastTwoTotal * 3;
        const recentStrong = hasRecent && recentCorrect * 3 >= recentTotal * 2;
        const improved = hasRecent && earlier.length >= 3 && earlierCorrect * 2 <= earlierTotal
            && recentStrong && lastTwoStrong
            && 4 * (recentCorrect * earlierTotal - earlierCorrect * recentTotal) >= recentTotal * earlierTotal;
        const weak = correct * 2 < total
            || (hasRecent && recentCorrect * 2 < recentTotal)
            || (hasLastTwo && lastTwoCorrect * 2 < lastTwoTotal);
        const mockCorrect = correct * 5 >= total * 3 && recentStrong && lastTwoStrong;
        let status;
        if (!hasLastTwo) {
            status = '問題数不足';
        } else if (improved) {
            status = '改善後に国試で失点';
        } else if (weak) {
            status = '弱点一致';
        } else if (!hasRecent) {
            status = '問題数不足';
        } else if (mockCorrect) {
            status = '模試ではおおむね正答・国試で失点';
        } else {
            status = '要確認（判定保留）';
        }
        return {
            status,
            priorQuestionCount: total,
            priorIncorrectCount: total - correct,
            priorCorrectRate: rate(correct, total),
            recentExamCount: recent.length,
            recentCorrectRate: rate(recentCorrect, recentTotal),
            recentCorrectCount: recentCorrect,
            recentQuestionCount: recentTotal,
            lastTwoCorrectRate: rate(lastTwoCorrect, lastTwoTotal),
            lastTwoCorrectCount: lastTwoCorrect,
            lastTwoQuestionCount: lastTwoTotal,
            earlierExamCount: earlier.length,
            earlierCorrectRate: rate(earlierCorrect, earlierTotal),
            earlierCorrectCount: earlierCorrect,
            earlierQuestionCount: earlierTotal
        };
    }

    function buildPassFailPerformance(mockContexts, participants, isQuestionCorrect, subjectOrder) {
        const examTrends = mockContexts.map(context => {
            const records = participants.flatMap(({ result, passStatus }) => {
                const mockResult = context.resultByStudentId.get(String(result.studentId));
                return mockResult ? [{ mockResult, passed: passStatus.passed }] : [];
            });
            const summarize = passed => {
                const groupResults = records.filter(item => item.passed === passed).map(item => item.mockResult);
                return {
                    studentCount: groupResults.length,
                    meanTotalScore: getMean(groupResults.map(result => result.totalScore)),
                    meanTotalScoreRate: getMean(groupResults.map(result => getScoreRate(result, 'total'))),
                    meanRequiredScoreRate: getMean(groupResults.map(result => getScoreRate(result, 'required'))),
                    meanGeneralScoreRate: getMean(groupResults.map(result => getScoreRate(result, 'general')))
                };
            };
            return {
                examName: context.exam.examName,
                passed: summarize(true),
                failed: summarize(false)
            };
        });
        const firstTotalRates = { passed: null, failed: null };
        const examTrendsWithChange = examTrends.map(trend => {
            const getChange = group => {
                const currentRate = trend[group].meanTotalScoreRate;
                if (currentRate === null) return null;
                if (firstTotalRates[group] === null) {
                    firstTotalRates[group] = currentRate;
                    return null;
                }
                return Math.round((currentRate - firstTotalRates[group]) * 10) / 10;
            };
            return {
                ...trend,
                passed: { ...trend.passed, changeFromFirstRate: getChange('passed') },
                failed: { ...trend.failed, changeFromFirstRate: getChange('failed') }
            };
        });

        const subjectRatesByName = new Map();
        mockContexts.forEach(context => {
            participants.forEach(({ result, passStatus }) => {
                const mockResult = context.resultByStudentId.get(String(result.studentId));
                if (!mockResult) return;
                Object.keys(mockResult.subjects || {}).forEach(subjectName => {
                    const scoreRate = getScoreRate(mockResult, subjectName);
                    if (!Number.isFinite(scoreRate)) return;
                    if (!subjectRatesByName.has(subjectName)) {
                        subjectRatesByName.set(subjectName, { passed: [], failed: [] });
                    }
                    subjectRatesByName.get(subjectName)[passStatus.passed ? 'passed' : 'failed'].push(scoreRate);
                });
            });
        });
        const subjectRates = [...subjectRatesByName.entries()]
            .map(([subjectName, groups]) => ({
                subjectName,
                passed: {
                    studentExamCount: groups.passed.length,
                    meanScoreRate: getMean(groups.passed)
                },
                failed: {
                    studentExamCount: groups.failed.length,
                    meanScoreRate: getMean(groups.failed)
                }
            }))
            .sort((a, b) => compareSubjectNames(a.subjectName, b.subjectName, subjectOrder));

        const majorRates = new Map();
        const middleRates = new Map();
        const addAreaOutcome = (rates, key, area, group, outcome) => {
            if (!rates.has(key)) {
                rates.set(key, {
                    key,
                    ...area,
                    passed: { correctCount: 0, questionCount: 0 },
                    failed: { correctCount: 0, questionCount: 0 }
                });
            }
            const summary = rates.get(key)[group];
            summary.questionCount++;
            if (outcome) summary.correctCount++;
        };
        mockContexts.forEach(context => {
            participants.forEach(({ result, passStatus }) => {
                const mockResult = context.resultByStudentId.get(String(result.studentId));
                if (!mockResult) return;
                context.questionList.forEach(item => {
                    if (item.excluded || !item.area) return;
                    const outcome = context.getOutcome(mockResult, item, isQuestionCorrect);
                    if (outcome === null) return;
                    const group = passStatus.passed ? 'passed' : 'failed';
                    addAreaOutcome(majorRates, JSON.stringify([item.subjectName, item.area.majorName]), {
                        subjectName: item.subjectName,
                        majorName: item.area.majorName,
                        middleName: null
                    }, group, outcome);
                    addAreaOutcome(middleRates, item.area.key, {
                        subjectName: item.subjectName,
                        majorName: item.area.majorName,
                        middleName: item.area.middleName
                    }, group, outcome);
                });
            });
        });
        const finishAreaRates = rates => [...rates.values()].map(({ passed, failed, ...area }) => {
            const summarize = group => ({
                ...group,
                correctRate: group.questionCount > 0
                    ? Math.round(group.correctCount / group.questionCount * 1000) / 10
                    : null
            });
            return { ...area, passed: summarize(passed), failed: summarize(failed) };
        }).sort((a, b) =>
            compareSubjectNames(a.subjectName, b.subjectName, subjectOrder)
                || a.majorName.localeCompare(b.majorName, 'ja')
                || String(a.middleName || '').localeCompare(String(b.middleName || ''), 'ja')
        );

        return {
            examTrends: examTrendsWithChange,
            subjectRates,
            majorRates: finishAreaRates(majorRates),
            middleRates: finishAreaRates(middleRates)
        };
    }

    function buildNationalExamAnalysis({
        nationalExam,
        nationalResults,
        mockExams,
        sourceMapping,
        getSourceMappingValue,
        resolveAnalysisArea,
        isQuestionCorrect,
        subjectOrder = []
    }) {
        const nationalContext = buildExamContext(
            nationalExam,
            nationalResults,
            sourceMapping,
            getSourceMappingValue,
            resolveAnalysisArea
        );
        const mockContexts = (mockExams || []).map(({ exam, results }) =>
            buildExamContext(exam, results, sourceMapping, getSourceMappingValue, resolveAnalysisArea)
        );
        const areaOrder = buildAreaOrder(
            [...mockContexts, nationalContext], sourceMapping, getSourceMappingValue, resolveAnalysisArea, subjectOrder
        );
        const passResults = (nationalResults || []).map(result => ({
            result,
            passStatus: getPassStatus(result)
        }));
        const participants = passResults.filter(item => item.passStatus);
        const nationalQuestionRates = buildQuestionRates(nationalContext, participants, isQuestionCorrect);
        const mockQuestionRates = new Map(mockContexts.map(context => [
            context, buildQuestionRates(context, participants, isQuestionCorrect)
        ]));
        const passCount = participants.filter(item => item.passStatus.passed).length;
        const missCount = participants.length - passCount;
        const reverseLookup = [];
        const weaknessByArea = new Map();

        participants.forEach(({ result, passStatus }) => {
            const missedQuestions = nationalContext.questionList.filter(item =>
                !item.excluded && item.area && nationalContext.getOutcome(result, item, isQuestionCorrect) === false
            );
            missedQuestions.forEach(item => {
                const history = getQuestionHistory(result.studentId, item.area.key, mockContexts, mockQuestionRates, isQuestionCorrect);
                const classification = classifyQuestionHistory(history);
                reverseLookup.push({
                    studentId: result.studentId,
                    studentName: result.studentName,
                    nationalQuestionNumber: item.questionNumber,
                    nationalQuestionRate: nationalQuestionRates.get(getQuestionKey(item.subjectName, item.questionNumber)),
                    subjectName: item.subjectName,
                    area: item.area,
                    history,
                    ...classification,
                    passed: passStatus.passed
                });

                if (!weaknessByArea.has(item.area.key)) {
                    weaknessByArea.set(item.area.key, {
                        key: item.area.key,
                        subjectName: item.subjectName,
                        majorName: item.area.majorName,
                        middleName: item.area.middleName,
                        displayName: item.area.displayName,
                        nationalMisses: 0,
                        studentIds: new Set(),
                        mockRates: [],
                        weakAgreement: 0,
                        weakMismatch: 0,
                        weakImproved: 0,
                        insufficientQuestions: 0,
                        needsReview: 0,
                        priorQuestions: 0,
                        priorIncorrect: 0
                    });
                }
                const summary = weaknessByArea.get(item.area.key);
                summary.nationalMisses++;
                if (!summary.studentIds.has(String(result.studentId)) && classification.priorQuestionCount > 0) {
                    summary.mockRates.push(
                        (classification.priorQuestionCount - classification.priorIncorrectCount)
                        / classification.priorQuestionCount * 100
                    );
                }
                summary.studentIds.add(String(result.studentId));
                summary.priorQuestions += classification.priorQuestionCount;
                summary.priorIncorrect += classification.priorIncorrectCount;
                if (classification.status === '弱点一致') summary.weakAgreement++;
                else if (classification.status === '模試ではおおむね正答・国試で失点') summary.weakMismatch++;
                else if (classification.status === '改善後に国試で失点') summary.weakImproved++;
                else if (classification.status === '問題数不足') summary.insufficientQuestions++;
                else summary.needsReview++;
            });
        });

        const studentSummaries = participants.map(({ result, passStatus }) => {
            const mockResults = mockContexts.map(context => {
                const mockResult = context.resultByStudentId.get(String(result.studentId));
                if (!mockResult) return {
                    examName: context.exam.examName,
                    result: null,
                    prediction: null,
                    matchesOutcome: null
                };
                const requiredPass = mockResult.requiredMaxScore > 0
                    && mockResult.requiredScore >= Math.ceil(mockResult.requiredMaxScore * 0.8);
                const generalPass = mockResult.generalMaxScore > 0
                    && mockResult.generalScore >= Math.ceil(mockResult.generalMaxScore * 0.6);
                const prediction = mockResult.requiredMaxScore > 0 && mockResult.generalMaxScore > 0
                    ? requiredPass && generalPass
                    : null;
                return {
                    examName: context.exam.examName,
                    result: mockResult,
                    prediction,
                    matchesOutcome: prediction === null ? null : prediction === passStatus.passed
                };
            });
            const comparisons = mockResults.filter(item => item.matchesOutcome !== null);
            const matchedCount = comparisons.filter(item => item.matchesOutcome).length;
            return {
                studentId: result.studentId,
                studentName: result.studentName,
                nationalResult: result,
                passStatus,
                mockResults,
                predictionAccuracy: comparisons.length > 0
                    ? Math.round(matchedCount / comparisons.length * 100)
                    : null
            };
        });

        const passFailPerformance = buildPassFailPerformance(
            mockContexts, participants, isQuestionCorrect, subjectOrder
        );
        const examComparisons = mockContexts.map(context => {
            const pairs = participants.flatMap(({ result: nationalResult, passStatus }) => {
                const mockResult = context.resultByStudentId.get(String(nationalResult.studentId));
                if (!mockResult) return [];
                const mockPrediction = mockResult.requiredMaxScore > 0 && mockResult.generalMaxScore > 0
                    ? mockResult.requiredScore >= Math.ceil(mockResult.requiredMaxScore * 0.8)
                        && mockResult.generalScore >= Math.ceil(mockResult.generalMaxScore * 0.6)
                    : null;
                return [{
                    nationalResult,
                    passStatus,
                    mockResult,
                    mockPrediction,
                    totalCorrelation: [getScoreRate(mockResult, 'total'), getScoreRate(nationalResult, 'total')],
                    requiredCorrelation: [getScoreRate(mockResult, 'required'), getScoreRate(nationalResult, 'required')],
                    generalCorrelation: [getScoreRate(mockResult, 'general'), getScoreRate(nationalResult, 'general')]
                }];
            });
            const predictionPairs = pairs.filter(pair => pair.mockPrediction !== null);
            const correctPredictions = predictionPairs.filter(pair => pair.mockPrediction === pair.passStatus.passed).length;
            const confusionStudents = {
                truePositive: [],
                falsePositive: [],
                falseNegative: [],
                trueNegative: []
            };
            const confusionScores = {
                truePositive: [],
                falsePositive: [],
                falseNegative: [],
                trueNegative: []
            };
            const confusion = predictionPairs.reduce((summary, pair) => {
                const key = pair.mockPrediction
                    ? pair.passStatus.passed ? 'truePositive' : 'falsePositive'
                    : pair.passStatus.passed ? 'falseNegative' : 'trueNegative';
                summary[key]++;
                if (Number.isFinite(pair.mockResult.totalScore)) {
                    confusionScores[key].push(pair.mockResult.totalScore);
                }
                confusionStudents[key].push({
                    studentId: pair.nationalResult.studentId,
                    studentName: pair.nationalResult.studentName || String(pair.nationalResult.studentId)
                });
                return summary;
            }, { truePositive: 0, falsePositive: 0, falseNegative: 0, trueNegative: 0 });
            const confusionScoreStats = Object.fromEntries(Object.entries(confusionScores).map(([key, scores]) => {
                const mean = scores.length > 0
                    ? scores.reduce((sum, score) => sum + score, 0) / scores.length
                    : null;
                return [key, {
                    count: scores.length,
                    mean: mean === null ? null : Math.round(mean * 10) / 10,
                    standardDeviation: mean === null
                        ? null
                        : Math.round(Math.sqrt(scores.reduce((sum, score) => sum + (score - mean) ** 2, 0) / scores.length) * 10) / 10
                }];
            }));
            const subjectNames = [...new Set(pairs.flatMap(pair => [
                ...Object.keys(pair.mockResult.subjects || {}),
                ...Object.keys(pair.nationalResult.subjects || {})
            ]))];
            const subjectRates = subjectNames.map(subjectName => {
                const subjectPairs = pairs.map(pair => ({
                    x: getScoreRate(pair.mockResult, subjectName),
                    y: getScoreRate(pair.nationalResult, subjectName)
                })).filter(pair => Number.isFinite(pair.x) && Number.isFinite(pair.y));
                const mean = metric => subjectPairs.length > 0
                    ? Math.round(subjectPairs.reduce((sum, pair) => sum + pair[metric], 0) / subjectPairs.length * 10) / 10
                    : null;
                return {
                    subjectName,
                    mockMeanScoreRate: mean('x'),
                    nationalMeanScoreRate: mean('y'),
                    correlation: pearsonCorrelation(subjectPairs)
                };
            }).filter(item => item.mockMeanScoreRate !== null || item.nationalMeanScoreRate !== null);
            const totalPairs = pairs.map(pair => ({ x: pair.totalCorrelation[0], y: pair.totalCorrelation[1] }))
                .filter(pair => Number.isFinite(pair.x) && Number.isFinite(pair.y));
            const passPairs = pairs.map(pair => ({
                x: getScoreRate(pair.mockResult, 'total'),
                y: pair.passStatus.passed ? 1 : 0
            })).filter(pair => Number.isFinite(pair.x));
            const scatterPairs = pairs.map(pair => ({
                studentId: pair.nationalResult.studentId,
                studentName: pair.nationalResult.studentName || String(pair.nationalResult.studentId),
                nationalPassed: pair.passStatus.passed,
                x: pair.totalCorrelation[0],
                y: pair.totalCorrelation[1]
            })).filter(pair => Number.isFinite(pair.x) && Number.isFinite(pair.y));
            const composition = buildComposition(context);
            const nationalComposition = buildComposition(nationalContext);
            const subjectCompositionByName = new Map(nationalComposition.subjectCounts.map(subject => [subject.subjectName, {
                subjectName: subject.subjectName,
                nationalQuestionCount: subject.questionCount,
                mockQuestionCount: 0
            }]));
            composition.subjectCounts.forEach(subject => {
                if (!subjectCompositionByName.has(subject.subjectName)) {
                    subjectCompositionByName.set(subject.subjectName, {
                        subjectName: subject.subjectName,
                        nationalQuestionCount: 0,
                        mockQuestionCount: 0
                    });
                }
                subjectCompositionByName.get(subject.subjectName).mockQuestionCount = subject.questionCount;
            });
            const compositionByArea = new Map(nationalComposition.areas.map(area => [area.key, {
                ...area,
                nationalQuestionCount: area.questionCount,
                mockQuestionCount: 0
            }]));
            composition.areas.forEach(area => {
                if (!compositionByArea.has(area.key)) {
                    compositionByArea.set(area.key, {
                        ...area,
                        nationalQuestionCount: 0,
                        mockQuestionCount: 0
                    });
                }
                compositionByArea.get(area.key).mockQuestionCount = area.questionCount;
            });
            return {
                examName: context.exam.examName,
                matchedCount: pairs.length,
                meanTotalRate: pairs.length > 0
                    ? Math.round(pairs.reduce((sum, pair) => sum + getScoreRate(pair.mockResult, 'total'), 0) / pairs.length * 10) / 10
                    : null,
                meanNationalTotalRate: pairs.length > 0
                    ? Math.round(pairs.reduce((sum, pair) => sum + getScoreRate(pair.nationalResult, 'total'), 0) / pairs.length * 10) / 10
                    : null,
                totalCorrelation: pearsonCorrelation(totalPairs),
                requiredCorrelation: pearsonCorrelation(pairs.map(pair => ({ x: pair.requiredCorrelation[0], y: pair.requiredCorrelation[1] }))
                    .filter(pair => Number.isFinite(pair.x) && Number.isFinite(pair.y))),
                generalCorrelation: pearsonCorrelation(pairs.map(pair => ({ x: pair.generalCorrelation[0], y: pair.generalCorrelation[1] }))
                    .filter(pair => Number.isFinite(pair.x) && Number.isFinite(pair.y))),
                passCorrelation: pearsonCorrelation(passPairs),
                predictionCount: predictionPairs.length,
                predictionAccuracy: predictionPairs.length > 0
                    ? Math.round(correctPredictions / predictionPairs.length * 100)
                    : null,
                studentHiddenExam: !!context.exam.hideCorrectAnswer,
                confusion,
                confusionStudents,
                confusionScoreStats,
                subjectRates,
                scatterPairs,
                regression: getRegressionSummary(scatterPairs),
                rankCorrelation: spearmanCorrelation(scatterPairs.map(pair => ({ x: pair.x, y: pair.y }))),
                subjectComposition: [...subjectCompositionByName.values()].sort((a, b) =>
                    a.subjectName.localeCompare(b.subjectName, 'ja')
                ),
                composition: [...compositionByArea.values()].sort((a, b) =>
                    a.subjectName.localeCompare(b.subjectName, 'ja')
                        || a.displayName.localeCompare(b.displayName, 'ja')
                )
            };
        });

        return {
            weaknessRuleVersion: 2,
            isValidOfficialLayout: (nationalResults || []).length === participants.length,
            participantCount: participants.length,
            passCount,
            failCount: missCount,
            questionCoverage: {
                total: nationalContext.questionList.filter(item => !item.excluded).length,
                recorded: nationalContext.questionList.filter(item => !item.excluded && item.hasRecordedData).length,
                mapped: nationalContext.questionList.filter(item => !item.excluded && item.hasRecordedData && item.area).length
            },
            mockExamCount: mockContexts.length,
            examComparisons,
            passFailPerformance,
            compositionMatrix: buildCompositionMatrix([nationalContext, ...mockContexts], areaOrder),
            studentSummaries,
            weaknessByArea: [...weaknessByArea.values()].map(({ studentIds, mockRates, ...area }) => ({
                ...area,
                nationalMissStudents: studentIds.size,
                mockMeanCorrectRate: getMean(mockRates),
                mockRateStudentCount: mockRates.length,
                setNumbers: areaOrder.setNumbers(area)
            })).sort(areaOrder.compare),
            reverseLookup
        };
    }

    return Object.freeze({
        isNationalExam,
        getPassStatus,
        compareSubjectNames,
        sortWeaknessAreas,
        buildNationalExamAnalysis
    });
})();

export const {
    isNationalExam,
    getPassStatus,
    compareSubjectNames,
    sortWeaknessAreas,
    buildNationalExamAnalysis
} = NationalExamAnalysis;
