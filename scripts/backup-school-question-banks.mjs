import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requestedTarget = process.argv[2] && path.resolve(process.argv[2]);
const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!requestedTarget || !url || !key) {
  throw new Error('保存先ディレクトリと SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY が必要です。');
}
const target = path.join(await realpath(path.dirname(requestedTarget)), path.basename(requestedTarget));
const relative = path.relative(await realpath(root), target);
if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..')) {
  throw new Error('教材バックアップはリポジトリ外に保存してください。');
}
const headers = { apikey: key, Authorization: `Bearer ${key}` };
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const validPath = new RegExp(`^(${uuid})/(${uuid})\\.png$`);
await mkdir(target, { mode: 0o700 });
const rows = [];
for (let offset = 0; ; offset += 1000) {
  const response = await fetch(`${url}/rest/v1/school_question_banks?select=school_id,version,content,updated_at&order=school_id&limit=1000&offset=${offset}`, { headers });
  if (!response.ok) throw new Error(`教材一覧を取得できません (${response.status})。不完全なバックアップは使用しないでください。`);
  const page = await response.json();
  if (!Array.isArray(page)) throw new Error('教材一覧の形式が不正です。');
  rows.push(...page);
  if (page.length < 1000) break;
}
for (const row of rows) {
  if (!row.content || !Array.isArray(row.content.questions) || !Array.isArray(row.content.images)) throw new Error('教材の形式が不正です。');
  const checksums = {};
  for (const image of row.content.images) {
    const match = typeof image.path === 'string' && image.path.match(validPath);
    if (!match || match[1] !== row.school_id) throw new Error('画像保存先の形式が不正です。');
    if (checksums[image.path]) continue;
    await mkdir(path.join(target, row.school_id), { mode: 0o700, recursive: true });
    const response = await fetch(`${url}/storage/v1/object/school-question-images/${image.path}`, { headers });
    if (!response.ok || !response.body) throw new Error(`画像を取得できません (${response.status})。不完全なバックアップは使用しないでください。`);
    const hash = createHash('sha256');
    const digest = new Transform({ transform(chunk, _encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    await pipeline(Readable.fromWeb(response.body), digest, createWriteStream(path.join(target, image.path), { flags: 'wx', mode: 0o600 }));
    checksums[image.path] = hash.digest('hex');
  }
  row.checksums = checksums;
}
await writeFile(path.join(target, 'backup.json'), JSON.stringify({ format: 1, createdAt: new Date().toISOString(), schools: rows }), { flag: 'wx', mode: 0o600 });
console.log(`教材 ${rows.length}校のバックアップが完了しました。`);
