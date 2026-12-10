import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';
import { buildNationalExamAnalysis } from '../_shared/national-exam-analysis.js';
import {
  buildAnalysisResults,
  getSourceMappingValue,
  resolveAnalysisArea,
  SUBJECT_ORDER
} from '../_shared/national-exam-analysis-data.js';

class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'POSTリクエストが必要です。' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 405
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) throw new RequestError('認証が必要です。', 401);

    const { data: authData, error: authError } = await adminClient.auth.getUser(token);
    if (authError || !authData.user) throw new RequestError('認証が必要です。', 401);

    const { data: operator, error: operatorError } = await adminClient
      .from('app_users')
      .select('id, role, school_id')
      .eq('id', authData.user.id)
      .single();
    if (operatorError || !operator || !['teacher', 'admin'].includes(operator.role)) {
      throw new RequestError('教員または管理者権限が必要です。', 403);
    }
    if (operator.role === 'teacher' && !operator.school_id) {
      throw new RequestError('所属校が設定されていません。', 403);
    }
    if (operator.role === 'admin') {
      const { data: claimsData, error: claimsError } = await adminClient.auth.getClaims(token);
      if (claimsError || claimsData?.claims?.aal !== 'aal2') {
        throw new RequestError('管理者の二段階認証が必要です。', 403);
      }
    }

    let body: Record<string, any>;
    try {
      body = await request.json();
    } catch {
      throw new RequestError('リクエストのJSON形式が不正です。', 400);
    }
    const nationalExamId = body?.nationalExamId;
    const mockExamIds = body?.mockExamIds;
    if (typeof nationalExamId !== 'string' || !Array.isArray(mockExamIds) || mockExamIds.length > 100) {
      throw new RequestError('分析対象の試験が正しく指定されていません。', 400);
    }
    const examIds = [nationalExamId, ...mockExamIds];
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (
      examIds.some((id) => typeof id !== 'string' || !uuidPattern.test(id))
      || new Set(examIds).size !== examIds.length
    ) {
      throw new RequestError('試験IDの形式が不正です。', 400);
    }
    const sourceMapping = body.sourceMapping == null ? {} : body.sourceMapping;
    if (!isRecord(sourceMapping)) {
      throw new RequestError('出典マッピングの形式が不正です。', 400);
    }

    let examsQuery = adminClient
      .from('exams')
      .select(`
        id, school_id, exam_name, question_layout, question_overrides,
        student_exam_results (
          school_id, student_id, student_name, required_score, anatomy_score,
          physiology_score, kinesiology_score, pathology_score, hygiene_score,
          rehabilitation_score, general_clinical_score, surgery_score,
          orthopedics_score, judo_therapy_score, question_details
        )
      `)
      .eq('qualification', 'judo')
      .in('id', examIds);
    if (operator.role === 'teacher') examsQuery = examsQuery.eq('school_id', operator.school_id);

    const { data: exams, error: examsError } = await examsQuery;
    if (examsError) throw examsError;
    if (!exams || exams.length !== examIds.length) {
      throw new RequestError('分析対象の試験が見つからないか、アクセス権がありません。', 404);
    }

    const examsById = new Map(exams.map((exam) => [exam.id, exam]));
    const nationalExam = examsById.get(nationalExamId);
    if (!nationalExam || !String(nationalExam.exam_name || '').includes('国家試験')) {
      throw new RequestError('国家試験の指定が正しくありません。', 400);
    }
    const mockExams = mockExamIds.map((id: string) => {
      const exam = examsById.get(id);
      if (!exam || String(exam.exam_name || '').includes('国家試験')) {
        throw new RequestError('模擬試験の指定が正しくありません。', 400);
      }
      return buildAnalysisResults(exam);
    });
    const nationalAnalysisData = buildAnalysisResults(nationalExam);
    const analysis = buildNationalExamAnalysis({
      nationalExam: nationalAnalysisData.exam,
      nationalResults: nationalAnalysisData.results,
      mockExams,
      sourceMapping,
      getSourceMappingValue,
      resolveAnalysisArea,
      isQuestionCorrect: (question: Record<string, any>) =>
        typeof question?.isCorrect === 'boolean' ? question.isCorrect : null,
      subjectOrder: SUBJECT_ORDER
    });

    return new Response(JSON.stringify(analysis), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200
    });
  } catch (error) {
    if (!(error instanceof RequestError)) console.error('National exam analysis failed:', error);
    return new Response(JSON.stringify({
      error: error instanceof RequestError ? error.message : '国試分析の処理に失敗しました。'
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: error instanceof RequestError ? error.status : 500
    });
  }
});
