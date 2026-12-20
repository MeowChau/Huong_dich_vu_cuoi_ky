"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { apiAction } from "@/lib/api/client";

export type Topic = { id: string; name: string };
export type Word = { id: string; hanzi: string; pinyin: string; meaning: string; hsk: number; topic_id: string | null };
export type Question = { id: string; prompt: string; hsk: number; isGameQuestion: boolean };
type Exam = { id: number; title: string; totalQuestions: number };
type Form = "topics" | "vocabulary" | "questions" | "exams";
const field = "w-full rounded-lg border border-mist bg-surface px-3 py-2 text-ink";
const card = "space-y-4 rounded-2xl border border-mist bg-surface p-5";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1 text-sm font-medium text-ink"><span>{label}</span>{children}</label>;
}

function Level({ value, onChange }: { value?: number; onChange?: (level: number) => void }) {
  return <Field label="Cấp HSK"><select className={field} name="level" defaultValue={value ?? 1} onChange={event => onChange?.(Number(event.target.value))}>
    {Array.from({ length: 9 }, (_, index) => <option value={index + 1} key={index}>HSK {index + 1}</option>)}
  </select></Field>;
}

export function ContentEditor({ topics, words, questions, exams }: { topics: Topic[]; words: Word[]; questions: Question[]; exams: Exam[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Word>();
  const [examLevel, setExamLevel] = useState(1);
  const [busy, setBusy] = useState<Form>();
  const [notice, setNotice] = useState<{ form: Form; message: string; failed?: boolean }>();
  const submit = (resource: Form) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    const hskLevel = Number(value("level"));
    const payload = {
      topics: { name: value("topic") },
      vocabulary: { hanzi: value("hanzi"), pinyin: value("pinyin"), meaning: value("meaning"), hskLevel, topicId: value("topicId") || null },
      questions: { prompt: value("prompt"), options: ["A", "B", "C", "D"].map(value), answer: value("answer"), hskLevel, isGameQuestion: data.has("isGameQuestion") },
      exams: { title: value("title"), description: value("description"), durationMinutes: Number(value("duration")), questionIds: data.getAll("question"), hskLevel },
    }[resource];

    const updating = resource === "vocabulary" && editing;
    setNotice(undefined);
    setBusy(resource);
    try {
      await apiAction("btl/admin/" + resource + (updating ? "/" + editing.id : ""), payload, updating ? "PATCH" : "POST");
      form.reset();
      if (updating) setEditing(undefined);
      if (resource === "exams") setExamLevel(1);
      setNotice({ form: resource, message: "Đã lưu thay đổi." });
      router.refresh();
    } catch (error) {
      setNotice({ form: resource, message: error instanceof Error ? error.message : "Chưa lưu được thay đổi.", failed: true });
    } finally {
      setBusy(undefined);
    }
  };

  async function togglePk(question: Question) {
    if (busy) return;
    setBusy("questions");
    setNotice(undefined);
    try {
      await apiAction("btl/admin/questions/" + question.id + "/pk", { isGameQuestion: !question.isGameQuestion }, "PATCH");
      setNotice({ form: "questions", message: "Đã cập nhật câu hỏi PK." });
      router.refresh();
    } catch (error) {
      setNotice({ form: "questions", message: error instanceof Error ? error.message : "Chưa cập nhật được câu hỏi PK.", failed: true });
    } finally {
      setBusy(undefined);
    }
  }

  const save = (form: Form, label: string) => <>
    <button type="submit" disabled={Boolean(busy)} className="hsk-button">{busy === form ? "Đang lưu…" : label}</button>
    {notice?.form === form && <p role={notice.failed ? "alert" : "status"} className={notice.failed ? "text-sm text-danger" : "text-sm text-ink"}>{notice.message}</p>}
  </>;

  return <div className="grid gap-5 md:grid-cols-2">
    <form className={card} onSubmit={submit("topics")}>
      <h2 className="text-xl font-bold">Chủ đề từ vựng</h2>
      <Field label="Tên chủ đề"><input name="topic" className={field} required maxLength={100}/></Field>
      {save("topics", "Thêm chủ đề")}
      <ul className="flex flex-wrap gap-2" aria-label="Danh sách chủ đề">{topics.map(topic => <li key={topic.id} className="rounded-lg bg-brand/10 px-3 py-1 text-sm">{topic.name}</li>)}</ul>
    </form>

    <form key={editing?.id ?? "new"} className={card} onSubmit={submit("vocabulary")}>
      <h2 className="text-xl font-bold">{editing ? "Sửa từ vựng" : "Thêm từ vựng"}</h2>
      <Field label="Chữ Hán"><input name="hanzi" className={field} defaultValue={editing?.hanzi} required maxLength={180}/></Field>
      <Field label="Pinyin"><input name="pinyin" className={field} defaultValue={editing?.pinyin} required maxLength={180}/></Field>
      <Field label="Nghĩa tiếng Việt"><input name="meaning" className={field} defaultValue={editing?.meaning} required maxLength={180}/></Field>
      <Level value={editing?.hsk}/>
      <Field label="Chủ đề"><select name="topicId" className={field} defaultValue={editing?.topic_id ?? ""}><option value="">Chưa gán chủ đề</option>{topics.map(topic => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</select></Field>
      {save("vocabulary", "Lưu từ vựng")}
      {editing && <button type="button" className="hsk-button-secondary ml-2" onClick={() => setEditing(undefined)}>Hủy sửa</button>}
      <ul className="max-h-44 divide-y divide-mist overflow-auto" aria-label="Danh sách từ vựng">{words.map(word => <li className="flex items-center justify-between gap-3 py-2 text-sm" key={word.id}><span>{word.hanzi} · {word.meaning}</span><button type="button" className="shrink-0 font-semibold text-brand" onClick={() => setEditing(word)}>Sửa</button></li>)}</ul>
    </form>

    <form className={card} onSubmit={submit("questions")}>
      <h2 className="text-xl font-bold">Ngân hàng câu hỏi</h2>
      <Level />
      <Field label="Nội dung câu hỏi"><textarea name="prompt" className={field} required maxLength={500}/></Field>
      <div className="grid gap-3 sm:grid-cols-2">{["A", "B", "C", "D"].map(option => <Field key={option} label={"Phương án " + option}><input name={option} className={field} required maxLength={180}/></Field>)}</div>
      <Field label="Đáp án đúng"><select name="answer" className={field}>{["A", "B", "C", "D"].map(option => <option key={option}>{option}</option>)}</select></Field>
      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" name="isGameQuestion" /> Dùng cho thi đấu PK
      </label>
      {save("questions", "Thêm câu hỏi")}
      <ul className="max-h-52 divide-y divide-mist overflow-auto text-sm" aria-label="Danh sách câu hỏi">
        {questions.map(question => <li key={question.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>HSK {question.hsk} · {question.prompt}</span>
          <button type="button" className={question.isGameQuestion ? "hsk-button" : "hsk-button-secondary"}
            aria-pressed={question.isGameQuestion} disabled={Boolean(busy)} onClick={() => void togglePk(question)}>
            Dùng cho PK
          </button>
        </li>)}
      </ul>
    </form>

    <form className={card} onSubmit={submit("exams")}>
      <h2 className="text-xl font-bold">Đề thi thử</h2>
      <Field label="Tên đề"><input name="title" className={field} required maxLength={150}/></Field>
      <Field label="Mô tả"><textarea name="description" className={field} maxLength={600}/></Field>
      <Level onChange={setExamLevel}/>
      <Field label="Thời gian làm bài (phút)"><input type="number" name="duration" className={field} defaultValue={10} min={1} max={180} required/></Field>
      <fieldset key={examLevel} className="max-h-44 space-y-2 overflow-auto rounded-xl border border-mist p-3">
        <legend className="px-1 text-sm font-semibold">Câu hỏi cùng cấp HSK</legend>
        {questions.filter(question => question.hsk === examLevel).map(question => <label className="flex items-start gap-2 text-sm" key={question.id}>
          <input className="mt-1" type="checkbox" name="question" value={question.id}/>{question.prompt}
        </label>)}
        {!questions.some(question => question.hsk === examLevel) && <p className="text-sm">Cấp này chưa có câu hỏi.</p>}
      </fieldset>
      {save("exams", "Xuất bản đề")}
      <ul className="max-h-36 space-y-1 overflow-auto text-sm" aria-label="Đề đã xuất bản">{exams.map(exam => <li key={exam.id}>{exam.title} · {exam.totalQuestions} câu</li>)}</ul>
    </form>
  </div>;
}
