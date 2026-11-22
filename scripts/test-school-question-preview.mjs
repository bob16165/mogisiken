import assert from 'node:assert/strict';
import * as XLSX from '@e965/xlsx';
import { combineSchoolBank, createSchoolTemplate, readSchoolImages, readSchoolWorkbook } from '../src/school-question-preview-data.ts';

const headers = ['問題番号', '大項目', '中項目', '問題', '選択肢1', '選択肢2', '選択肢3', '選択肢4', '模範解答', '図', '解説', '出題回'];
const row = (number, prompt, figure = '', exam = '') => [number, '分類', '', prompt, 'A', 'B', 'C', 'D', '1、2', figure, '解説', exam];
function workbook(rows, columns = headers) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['入力方法']]), '入力方法');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([columns, ...rows]), '解剖学');
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' });
}

const original = readSchoolWorkbook(workbook([row('1', '元の問題', '図.png'), row('2', '残す問題')]));
assert.deepEqual(original[0].answer, [1, 2]);
globalThis.createImageBitmap = async () => ({ close() {} });
const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], '図.png', { type: 'image/png' });
const images = await readSchoolImages([png]);
const bank = combineSchoolBank('a', undefined, original, images, 'replace');
const update = readSchoolWorkbook(workbook([row('１', '更新した問題', '図.png'), row('3', '新しい問題')]));
const merged = combineSchoolBank('a', bank, update, [], 'merge');
assert.deepEqual(merged.questions.map((question) => question.prompt), ['更新した問題', '残す問題', '新しい問題']);
assert.equal(merged.images.length, 1);
const replaced = combineSchoolBank('a', bank, readSchoolWorkbook(workbook([row('3', '新しい問題')])), [], 'replace');
assert.deepEqual(replaced.questions.map((question) => question.prompt), ['新しい問題']);
assert.equal(replaced.images.length, 0);
assert.throws(() => combineSchoolBank('a', bank, update, [], 'replace'), /参照先のPNGがありません/);
assert.deepEqual(bank.questions.map((question) => question.prompt), ['元の問題', '残す問題']);
assert.throws(() => readSchoolWorkbook(workbook([row('1', '問題'), row('１', '重複')])), /重複/);
assert.throws(() => readSchoolWorkbook(workbook([['1', '分類', '', '問題', 'A', 'B', 'C', 'D', '5']])), /模範解答/);
assert.equal(readSchoolWorkbook(workbook([row('1', '問題', '', '第０２回')]))[0].exam, '2');
assert.equal(readSchoolWorkbook(workbook([row('1', '旧形式').slice(0, -1)], headers.slice(0, -1)))[0].exam, '');
assert.throws(() => readSchoolWorkbook(workbook([row('1', '問題', '', '第0回')])), /出題回/);
assert.throws(() => readSchoolWorkbook(workbook([row('1', '問題', '', '模試A')])), /出題回/);
const template = createSchoolTemplate();
assert.deepEqual(template.SheetNames, ['入力方法', '必修', '解剖学', '生理学', '運動学', '病理学', '衛生学', 'リハ医学', '一般臨床', '外科学', '整形外科', '柔道整復学']);
const templateQuestions = readSchoolWorkbook(XLSX.write(template, { type: 'array', bookType: 'xlsx' }));
assert.deepEqual(templateQuestions.map((question) => [question.figure, question.exam]), [['', '1'], ['解剖学2.png', '1']]);
assert.throws(() => combineSchoolBank('a', undefined, templateQuestions, [], 'replace'), /解剖学2.png/);
await assert.rejects(readSchoolImages([new File(['not png'], '図.png')]), /PNG画像/);
await assert.rejects(readSchoolImages([png, png]), /重複/);
globalThis.createImageBitmap = async () => { throw new Error('broken image'); };
await assert.rejects(readSchoolImages([png]), /PNG画像を開けません/);
console.log('School question preview tests passed.');
