import assert from 'node:assert/strict';
import { loadProductionBank, loadProductionImage, saveProductionBank } from '../src/school-question-production-data.ts';

const schoolId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const question = { subject: '解剖学', number: '1', category: '骨', middle: '', prompt: '問題',
  options: ['A', 'B', 'C', 'D'], answer: [1], figure: '解剖学1.png', explanation: '', exam: '1' };
const objects = new Map();
let record;
const client = {
  from() {
    return { select() { return { eq() { return { async maybeSingle() { return { data: record, error: null }; } }; } }; } };
  },
  storage: {
    from() {
      return {
        async upload(path, blob) { objects.set(path, blob); return { error: null }; },
        async download(path) { return { data: objects.get(path), error: null }; },
      };
    },
  },
  async rpc(_name, { expected_version, new_content }) {
    if ((record?.version ?? 0) !== expected_version) return { error: new Error('conflict') };
    record = { version: expected_version + 1, content: new_content };
    return { data: record.version, error: null };
  },
};

const empty = await loadProductionBank(client, schoolId);
const blob = new Blob(['image']);
const saved = await saveProductionBank(client, empty, [question], [{ name: question.figure, blob }], 'replace');
assert.equal(saved.version, 1);
assert.equal(saved.images[0].path.startsWith(`${schoolId}/`), true);
assert.equal(await (await loadProductionImage(client, saved.images[0])).text(), 'image');
const loaded = await loadProductionBank(client, schoolId);
assert.deepEqual(loaded.questions, [question]);
assert.equal(loaded.images[0].blob, undefined);
const changed = await saveProductionBank(client, loaded, [{ ...question, prompt: '更新' }], [], 'merge');
assert.equal(changed.images[0].path, saved.images[0].path);
assert.equal(changed.version, 2);
await assert.rejects(saveProductionBank(client, loaded, [question], [], 'merge'), /conflict/);
record.content.images = [{ name: 'other.png', path: 'other-school/file.png' }];
await assert.rejects(loadProductionBank(client, schoolId), /形式が不正/);
console.log('School question production data tests passed.');
