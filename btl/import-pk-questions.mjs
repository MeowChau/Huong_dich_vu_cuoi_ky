import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { PK_QUESTION_COUNT } from '../services/common/pk-rules.mjs';

const source = 'https://api.tricehsk.id.vn/api/v1';
const sampleSize = 15;
const supportedOrigins = new Set(['authored-from-source-vocabulary','original-authored-topic-practice']);

async function read(path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(source + path,{signal:AbortSignal.timeout(12000),redirect:'error'});
    if (response.ok) return response.json();
    if (response.status !== 429 && response.status < 500) throw new Error('API gốc trả HTTP ' + response.status);
    if (attempt === 0) await wait(700);
  }
  throw new Error('API học liệu chưa sẵn sàng: ' + path);
}

function normalize(question, set) {
  const payload = question?.payload;
  if (question?.type !== 'MULTIPLE_CHOICE' || question.hskLevel !== set.hskLevel || !Number.isSafeInteger(question.id)
      || payload?.templateId !== 'read-text-choice'
      || (!question.isGameQuestion && !supportedOrigins.has(payload.source?.origin))) return null;
  if (payload.audio || payload.audioUrl || payload.image || payload.imageUrl || payload.optionImages || payload.passageText
      || !Array.isArray(payload.options) || payload.options.length < 2 || payload.options.length > 4) return null;

  const options = payload.options.map((choice,index)=>{
    const fallback = String.fromCharCode(65+index);
    const label = typeof choice === 'string' ? choice : choice?.text ?? choice?.label ?? choice?.value;
    const id = typeof choice === 'string' ? fallback : String(choice?.id ?? choice?.key ?? fallback);
    return { id, text: typeof label === 'string' ? label.trim() : '' };
  });
  if (options.some(choice=>!choice.text || !choice.id || choice.text.length>180)
      || new Set(options.map(choice=>choice.text)).size!==options.length
      || new Set(options.map(choice=>choice.id)).size!==options.length) return null;
  const answer = question.correctAnswer;
  const value = answer?.correctOptionId ?? answer?.optionId ?? answer?.answer ?? answer?.value;
  const index = answer?.correctIndex ?? answer?.index;
  const correct = options.find(choice=>choice.id===String(value) || choice.text===value)
    ?? (typeof value==='string' && /^[A-D]$/i.test(value) ? options[value.toUpperCase().charCodeAt(0)-65] : undefined)
    ?? (Number.isInteger(index) ? options[index] : undefined)
    ?? (Number.isInteger(value) ? options[value] : undefined);
  const prompt = [payload.prompt,payload.question,payload.text,payload.questionText]
    .find(part=>typeof part==='string' && part.trim())?.trim();
  if (!correct || !prompt || prompt.length>500) return null;
  return {
    sourceId: question.id, sourceSetId: set.id, hskLevel: question.hskLevel,
    prompt, options, answer: correct.id,
  };
}

const items=[];
for (const hskLevel of [1,2,3]) {
  const catalog = await read('/practice-sets?skill=READING&hskLevel='+hskLevel+'&limit=12');
  if (!Array.isArray(catalog.data)) throw new Error('Danh sách bài luyện sai định dạng');
  const questions = new Map();
  for (const set of catalog.data) {
    if (!Number.isSafeInteger(set.id) || set.hskLevel!==hskLevel) continue;
    const detail = await read('/practice-sets/'+set.id);
    for (const link of detail.practiceSetQuestions ?? []) {
      const question = normalize(link?.question,set);
      if (question && !questions.has(question.prompt)) questions.set(question.prompt,question);
    }
    if (questions.size>=sampleSize) break;
  }
  if (questions.size<PK_QUESTION_COUNT) throw new Error('Chưa có đủ câu trắc nghiệm chữ từ bản gốc cho HSK '+hskLevel);
  items.push(...[...questions.values()].slice(0,sampleSize));
  console.log('HSK '+hskLevel+': '+Math.min(questions.size,sampleSize)+' câu hỏi từ bài luyện thật');
}
await writeFile(new URL('../services/content-service/pk-questions.json',import.meta.url),JSON.stringify({source,items},null,2)+'\n');
