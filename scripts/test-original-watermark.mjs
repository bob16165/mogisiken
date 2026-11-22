import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import { downloadPastQuestionPdf } from '../src/past-question-pdf.ts';

const pages = [];
let drawn = [];
let savedState;
const context = {
  globalAlpha: 1,
  fillRect() {},
  save() {
    savedState = {
      globalAlpha: this.globalAlpha, fillStyle: this.fillStyle, font: this.font,
      textAlign: this.textAlign, textBaseline: this.textBaseline, position: this.position,
    };
  },
  restore() { Object.assign(this, savedState); },
  translate(x, y) { this.position = [x, y]; },
  rotate() {},
  measureText(text) { return { width: text.length * 20 }; },
  fillText(text) { drawn.push({ text, alpha: this.globalAlpha, position: this.position }); },
};
globalThis.document = {
  createElement() {
    return {
      getContext: () => context,
      toDataURL: () => {
        pages.push(drawn);
        drawn = [];
        return 'data:image/jpeg;base64,';
      },
    };
  },
};
jsPDF.API.addImage = () => {};
jsPDF.API.save = () => {};

const questions = Array.from({ length: 30 }, (_, index) => ({
  subject: '解剖学', majorCategory: '分類', number: String(index + 1),
  prompt: '問題', options: ['a', 'b', 'c', 'd'], answer: 'a',
  explanation: '', figure: '', multipleAnswers: false,
}));
const watermark = '学校名: 試験学校 / 利用者ID: student123';
await downloadPastQuestionPdf('オリジナル', questions, async () => { throw new Error('unexpected figure'); },
  undefined, '転載禁止', watermark);
assert.ok(pages.length > 2, '問題と解答の複数ページを作成する');
for (const page of pages) {
  assert.deepEqual(page.filter(item => item.text === watermark), [
    { text: watermark, alpha: 0.22, position: [620, 438.5] },
    { text: watermark, alpha: 0.22, position: [620, 877] },
    { text: watermark, alpha: 0.22, position: [620, 1315.5] },
  ]);
}

pages.length = 0;
drawn = [];
await downloadPastQuestionPdf('過去問', questions, async () => { throw new Error('unexpected figure'); }, '試験財団');
assert.ok(pages.length > 2);
assert.ok(pages.every(page => page.every(item => item.text !== watermark)), '過去問には透かしを追加しない');
console.log('Original question PDF watermark tests passed.');
