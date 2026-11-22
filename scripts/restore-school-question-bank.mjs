import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const directory = process.argv[2] && path.resolve(process.argv[2]);
const schoolId = process.argv[3];
const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const validSchool = new RegExp(`^${uuid}$`);
const validPath = new RegExp(`^(${uuid})/(${uuid})\\.png$`);
if (!directory || !schoolId || !validSchool.test(schoolId) || process.argv[4] !== '--confirm-overwrite' || !url || !key) {
  throw new Error('保存先、学校UUID、--confirm-overwrite、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY が必要です。');
}
const manifest = JSON.parse(await readFile(path.join(directory, 'backup.json'), 'utf8'));
if (manifest.format !== 1 || !Array.isArray(manifest.schools)) throw new Error('バックアップの形式が不正です。');
const rows = manifest.schools.filter((row) => row.school_id === schoolId);
if (rows.length !== 1) throw new Error('指定した学校のバックアップが見つからないか重複しています。');
const backup = rows[0];
if (!Array.isArray(backup.content?.questions) || !Array.isArray(backup.content?.images) || !backup.checksums) {
  throw new Error('教材バックアップの形式が不正です。');
}
const digest = (data) => createHash('sha256').update(data).digest('hex');
async function verifiedImage(imagePath) {
  const match = typeof imagePath === 'string' && imagePath.match(validPath);
  if (!match || match[1] !== schoolId || !/^[0-9a-f]{64}$/.test(backup.checksums[imagePath] ?? '')) {
    throw new Error('画像の保存先またはチェックサムが不正です。');
  }
  const data = await readFile(path.join(directory, imagePath));
  if (data.length > 5242880 || digest(data) !== backup.checksums[imagePath]) throw new Error('画像が破損しているか、サイズが不正です。');
  return data;
}
for (const image of backup.content.images) await verifiedImage(image.path);
const headers = { apikey: key, Authorization: `Bearer ${key}` };
const base = `${url}/rest/v1/school_question_banks`;
const currentResponse = await fetch(`${base}?school_id=eq.${schoolId}&select=version`, { headers });
if (!currentResponse.ok) throw new Error(`現在の教材を確認できません (${currentResponse.status})。`);
const current = await currentResponse.json();
if (!Array.isArray(current) || current.length > 1 || (current.length && !Number.isSafeInteger(current[0].version))) {
  throw new Error('現在の教材バージョンが不正です。');
}
const paths = new Map();
for (const image of backup.content.images) {
  if (paths.has(image.path)) continue;
  const data = await verifiedImage(image.path);
  const newPath = `${schoolId}/${randomUUID()}.png`;
  const response = await fetch(`${url}/storage/v1/object/school-question-images/${newPath}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'image/png' }, body: data,
  });
  if (!response.ok) throw new Error(`画像を復旧できません (${response.status})。教材本体は更新していません。`);
  paths.set(image.path, newPath);
}
const content = { ...backup.content, images: backup.content.images.map((image) => ({ ...image, path: paths.get(image.path) })) };
const version = current.length ? current[0].version : 0;
const response = await fetch(current.length ? `${base}?school_id=eq.${schoolId}&version=eq.${version}` : base, {
  method: current.length ? 'PATCH' : 'POST',
  headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=representation' },
  body: JSON.stringify({ school_id: schoolId, content, version: version + 1, updated_at: new Date().toISOString() }),
});
if (!response.ok) throw new Error(`教材を復旧できません (${response.status})。同時更新や接続を確認してください。`);
const result = await response.json();
if (!Array.isArray(result) || result.length !== 1) throw new Error('教材が同時更新されたため、復旧を中止しました。');
console.log('指定校の教材を復旧しました。学生・教員で内容を確認してください。');
