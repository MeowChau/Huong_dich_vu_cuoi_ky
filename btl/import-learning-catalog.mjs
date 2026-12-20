import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

const api = 'https://api.tricehsk.id.vn/api/v1';
const limit = 100;

async function read(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(api + path, { signal: AbortSignal.timeout(12000), redirect: 'error' });
    if (response.ok) return response.json();
    if (response.status !== 429 && response.status < 500) throw new Error('API học liệu trả HTTP ' + response.status);
    if (attempt < 2) await wait(1200 * (attempt + 1));
  }
  throw new Error('API học liệu tạm thời không sẵn sàng: ' + path);
}

const originalTopics = await read('/practice-sets/topics');
if (!Array.isArray(originalTopics)) throw new Error('Danh sách bài học sai định dạng');
const topics = new Map();
for (const topic of originalTopics) {
  if (typeof topic.topicKey !== 'string' || !topic.topicKey.trim()) throw new Error('Mã bài học sai định dạng');
  topics.set(topic.topicKey, {
    key: topic.topicKey,
    titleVi: topic.titleVi || topic.topicKey,
    titleCn: topic.titleCn || '',
    pinyin: topic.pinyin || '',
    hskLevel: topic.hskLevel,
    totalSets: topic.totalSets || 0,
  });
}

const first = await read('/vocabulary?page=1&limit=' + limit);
if (!Array.isArray(first.data) || !Number.isSafeInteger(first.total) || first.total < 1) throw new Error('Danh sách từ vựng sai định dạng');
const vocabulary = new Map();
const totalPages = Math.ceil(first.total / limit);
for (let page = 1; page <= totalPages; page++) {
  if (page > 1) await wait(350);
  const response = page === 1 ? first : await read('/vocabulary?page=' + page + '&limit=' + limit);
  if (!Array.isArray(response.data) || response.total !== first.total) throw new Error('Nguồn từ vựng thay đổi trong lúc tải');
  for (const word of response.data) {
    if (!Number.isSafeInteger(word.id) || !Number.isInteger(word.hskLevel) || word.hskLevel < 1 || word.hskLevel > 9 ||
      typeof word.hanzi !== 'string' || !word.hanzi.trim()) throw new Error('Từ vựng sai định dạng');
    const topic = typeof word.topic === 'string' && word.topic.trim() ? word.topic : null;
    if (topic && !topics.has(topic)) {
      topics.set(topic, { key: topic, titleVi: topic, titleCn: '', pinyin: '', hskLevel: word.hskLevel, totalSets: 0 });
    }
    vocabulary.set(word.id, {
      id: word.id,
      hanzi: word.hanzi,
      pinyin: typeof word.pinyin === 'string' ? word.pinyin : '',
      meaning: typeof word.meaning === 'string' ? word.meaning : '',
      hskLevel: word.hskLevel,
      topic,
    });
  }
}
if (vocabulary.size !== first.total) throw new Error('Chưa tải đủ số từ vựng từ bản gốc');
const snapshot = { source: api, topics: [...topics.values()], vocabulary: [...vocabulary.values()] };
await writeFile(new URL('../services/content-service/learning-catalog.json', import.meta.url), JSON.stringify(snapshot, null, 2) + '\n');
console.log('Đã nhập ' + snapshot.topics.length + ' chủ đề và ' + snapshot.vocabulary.length + ' từ từ API gốc.');
