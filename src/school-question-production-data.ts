import type { SupabaseClient } from '@supabase/supabase-js';
import { combineSchoolBank } from './school-question-preview-data.ts';
import type { SchoolBank, SchoolImage, SchoolQuestion } from './school-question-preview-data.ts';

const BUCKET = 'school-question-images';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isQuestion(value: unknown): value is SchoolQuestion {
  if (!isRecord(value)) return false;
  return ['subject', 'number', 'category', 'middle', 'prompt', 'figure', 'explanation']
    .every((key) => typeof value[key] === 'string')
    && (value.exam === undefined || typeof value.exam === 'string')
    && Array.isArray(value.options) && value.options.length === 4 && value.options.every((item: unknown) => typeof item === 'string')
    && Array.isArray(value.answer) && value.answer.length > 0
    && value.answer.every((item: unknown) => Number.isInteger(item) && Number(item) >= 1 && Number(item) <= 4);
}

export async function loadProductionBank(client: SupabaseClient, schoolId: string): Promise<SchoolBank> {
  const { data, error } = await client.from('school_question_banks')
    .select('version, content').eq('school_id', schoolId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { schoolId, questions: [], images: [], version: 0 };
  const content: unknown = data.content;
  if (!Number.isSafeInteger(data.version) || data.version < 1 || !isRecord(content)
    || !Array.isArray(content.questions) || !content.questions.every(isQuestion)
    || !Array.isArray(content.images) || !content.images.every((item: unknown) => isRecord(item)
      && typeof item.name === 'string' && typeof item.path === 'string'
      && item.path.startsWith(`${schoolId}/`) && /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/.test(item.path))) {
    throw new Error('保存済み教材の形式が不正です。復旧担当者にお問い合わせください。');
  }
  const images: SchoolImage[] = content.images.map((item: { name: string; path: string }) => ({ name: item.name, path: item.path }));
  return { schoolId, version: data.version, questions: content.questions, images };
}

export async function saveProductionBank(
  client: SupabaseClient, previous: SchoolBank, questions: SchoolQuestion[] | undefined,
  images: SchoolImage[], mode: 'replace' | 'merge',
): Promise<SchoolBank> {
  const merged = combineSchoolBank(previous.schoolId, previous, questions, images, mode);
  const uploaded = new Map<string, SchoolImage>();
  for (const image of images) {
    if (!image.blob) throw new Error(`画像「${image.name}」を読み込めません。`);
    const path = `${previous.schoolId}/${crypto.randomUUID()}.png`;
    const { error } = await client.storage.from(BUCKET).upload(path, image.blob, { contentType: 'image/png', upsert: false });
    if (error) throw new Error(error.message);
    uploaded.set(image.name, { name: image.name, path });
  }
  const nextImages = merged.images.map((image) => uploaded.get(image.name) ?? image);
  const remoteImages = nextImages.map((image) => {
    if (!image.path) throw new Error(`画像「${image.name}」の保存先がありません。`);
    return { name: image.name, path: image.path };
  });
  const { data, error } = await client.rpc('save_school_question_bank', {
    expected_version: previous.version ?? 0,
    new_content: { questions: merged.questions, images: remoteImages },
  });
  if (error) throw new Error(error.message);
  if (!Number.isSafeInteger(data) || data < 1) throw new Error('教材の保存結果を確認できませんでした。');
  return { schoolId: previous.schoolId, version: data, questions: merged.questions, images: remoteImages };
}

export async function loadProductionImage(client: SupabaseClient, image: SchoolImage): Promise<Blob> {
  if (image.blob) return image.blob;
  const { data, error } = await client.storage.from(BUCKET).download(image.path);
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`画像「${image.name}」を取得できませんでした。`);
  return data;
}
