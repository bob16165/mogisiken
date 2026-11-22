import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const school = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const originalPath = `${school}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png`;
const objects = new Map([[originalPath, Buffer.from('synthetic image')]]);
let row = { school_id: school, version: 1, content: { questions: [{ prompt: 'test' }], images: [{ name: 'test.png', path: originalPath }] }, updated_at: '2026-01-01' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/rest/v1/school_question_banks') {
    if (req.method === 'GET') return res.end(JSON.stringify(url.searchParams.has('school_id') ? [{ version: row.version }] : [row]));
    let text = '';
    for await (const chunk of req) text += chunk;
    if (req.method === 'PATCH' && url.searchParams.get('version') !== `eq.${row.version}`) return res.end('[]');
    row = JSON.parse(text);
    return res.end(JSON.stringify([row]));
  }
  const prefix = '/storage/v1/object/school-question-images/';
  if (url.pathname.startsWith(prefix)) {
    const name = url.pathname.slice(prefix.length);
    if (req.method === 'GET') {
      if (!objects.has(name)) { res.statusCode = 404; return res.end(); }
      return res.end(objects.get(name));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    objects.set(name, Buffer.concat(chunks));
    return res.end('{}');
  }
  res.statusCode = 404;
  return res.end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const directory = await mkdtemp(path.join(os.tmpdir(), 'school-question-backup-test-'));
const backup = path.join(directory, 'backup');
const env = { ...process.env, SUPABASE_URL: `http://127.0.0.1:${server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'test-only' };
async function run(script, args) {
  const child = spawn(process.execPath, [script, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const [code] = await once(child, 'close');
  return { code, output };
}
try {
  assert.equal((await run('scripts/backup-school-question-banks.mjs', [backup])).code, 0);
  const image = await readFile(path.join(backup, originalPath));
  assert.equal(image.toString(), 'synthetic image');
  row = { ...row, version: 2, content: { questions: [{ prompt: 'changed' }], images: [] } };
  const restored = await run('scripts/restore-school-question-bank.mjs', [backup, school, '--confirm-overwrite']);
  assert.equal(restored.code, 0, restored.output);
  assert.equal(row.version, 3);
  assert.equal(row.content.questions[0].prompt, 'test');
  assert.notEqual(row.content.images[0].path, originalPath);
  assert.equal(objects.get(row.content.images[0].path).toString(), 'synthetic image');
  await writeFile(path.join(backup, originalPath), 'corrupted');
  const rejected = await run('scripts/restore-school-question-bank.mjs', [backup, school, '--confirm-overwrite']);
  assert.notEqual(rejected.code, 0);
  assert.equal(row.version, 3);
  console.log('School question backup and restore tests passed.');
} finally {
  server.close();
  await rm(directory, { recursive: true, force: true });
}
