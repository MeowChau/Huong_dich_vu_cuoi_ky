import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

const source = 'https://api.tricehsk.id.vn/api/v1';
const levels = Array.from({ length: 9 }, (_, index) => index + 1);

async function read(path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(source + path, { signal: AbortSignal.timeout(7000), redirect: 'error' });
      if (response.ok) return await response.json();
      if (response.status < 500 && response.status !== 429) throw new Error('HTTP ' + response.status);
    } catch (error) {
      if (attempt === 1 || /^HTTP 4/.test(error.message)) throw error;
    }
    if (attempt === 0) await wait(500);
  }
  throw new Error('Nguồn học liệu chưa sẵn sàng: ' + path);
}

function prompt(set, link) {
  const question = link?.question;
  const payload = question?.payload ?? {};
  const target = [payload.character, payload.hanzi, payload.source?.sourceWord, payload.sentence, payload.text]
    .find(value => typeof value === 'string' && /^[\p{Script=Han}\s\p{P}]+$/u.test(value) && /\p{Script=Han}/u.test(value));
  if (question?.skill !== 'SPEAKING' || question.hskLevel !== set.hskLevel || payload.templateId !== 'read-aloud' || !target || !Number.isSafeInteger(question.id)) return null;
  return {
    id: question.id,
    hskLevel: set.hskLevel,
    setId: set.id,
    title: String(set.title || '').trim().slice(0, 180),
    hanzi: target.trim().slice(0, 500),
    pinyin: typeof payload.pinyin === 'string' ? payload.pinyin.trim().slice(0, 240) : null,
    meaning: [payload.meaningViShort, payload.meaning].find(value => typeof value === 'string' && value.trim())?.trim().slice(0, 300) ?? null,
  };
}

const items = [];
for (const level of levels) {
  const list = await read('/practice-sets?skill=SPEAKING&hskLevel=' + level + '&limit=4');
  if (!Array.isArray(list.data)) throw new Error('Danh sách bài luyện không đúng định dạng');
  const questions = new Map();
  for (const set of list.data) {
    if (set.hskLevel !== level || !Number.isSafeInteger(set.id)) continue;
    const detail = await read('/practice-sets/' + set.id);
    for (const link of detail.practiceSetQuestions ?? []) {
      const item = prompt(set, link);
      if (item && !questions.has(item.hanzi)) questions.set(item.hanzi, item);
    }
  }
  items.push(...[...questions.values()].sort((a, b) => b.hanzi.length - a.hanzi.length).slice(0, 12));
  console.log('HSK ' + level + ': ' + Math.min(questions.size, 12) + ' câu đọc');
}
if (!items.length) throw new Error('API nguồn không trả câu đọc nào');
await writeFile(new URL('../services/content-service/speaking-prompts.json', import.meta.url), JSON.stringify({ source, items }, null, 2) + '\n');
