"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clock3 } from "lucide-react";
import { NavigationLink as Link, useNavigationRouter } from "@/components/shell/navigation-protection";
import { PageHeading, HskBadge } from "@/components/ui/catalog";
import { apiAction } from "@/lib/api/client";
import type { BtlExamDraft } from "@/lib/api/btl-exams";
import { historyResultHref, type AttemptHistorySummary } from "@/lib/learning-history";

function message(error: unknown) {
  return error instanceof Error ? error.message : "Chưa kết nối được với bài làm.";
}

export function BtlExamPaper({ examId }: { examId: string }) {
  const router = useNavigationRouter();
  const [draft, setDraft] = useState<BtlExamDraft | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [remaining, setRemaining] = useState(0);
  const [clockOffset, setClockOffset] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const handledDeadline = useRef(false);

  const start = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const value = await apiAction<BtlExamDraft>("btl/exams/" + examId + "/attempts", {});
      setClockOffset(value.serverNow - Date.now());
      setRemaining(Math.max(0, Math.ceil((Date.parse(value.expiresAt) - value.serverNow) / 1000)));
      setDraft(value);
    } catch (cause) { setError(message(cause)); }
    finally { setLoading(false); }
  }, [examId]);

  useEffect(() => { void start(); }, [start]);

  useEffect(() => {
    if (!draft) return;
    const tick = () => setRemaining(Math.max(0, Math.ceil((Date.parse(draft.expiresAt) - Date.now() - clockOffset) / 1000)));
    tick();
    const timer = window.setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [clockOffset, draft]);

  const submit = useCallback(async () => {
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await apiAction<AttemptHistorySummary>("btl/exam-attempts/" + draft.id + "/submission", {});
      router.replace(historyResultHref(saved.id));
    } catch (cause) {
      setError(message(cause));
      setBusy(false);
    }
  }, [busy, draft, router]);

  useEffect(() => {
    if (draft && !busy && remaining === 0 && !handledDeadline.current) {
      handledDeadline.current = true;
      void submit();
    }
  }, [busy, draft, remaining, submit]);

  async function select(questionId: string, optionId: string) {
    if (!draft || busy || remaining === 0) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiAction<{ answers: Record<string, string> }>("btl/exam-attempts/" + draft.id + "/answers",
        { questionId, optionId }, "PATCH");
      setDraft(previous => previous ? { ...previous, answers: result.answers } : previous);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  if (!draft) return <div className="space-y-4">
    <PageHeading title="Làm đề thi" description="" />
    {loading ? <p role="status">Đang tải lượt làm…</p> : <><p className="hsk-error" role="alert">{error}</p><button type="button" className="hsk-button" onClick={() => void start()}>Thử lại</button></>}
  </div>;

  const answered = Object.keys(draft.answers).length;
  return <div className="flex flex-col gap-5">
    <Link href={"/exams/" + examId} className="w-fit text-sm text-brand">← Chi tiết đề</Link>
    <PageHeading title={draft.title} description="Mỗi lựa chọn được lưu ngay để bạn có thể tiếp tục sau khi tải lại trang.">
      <HskBadge level={draft.hskLevel} />
    </PageHeading>
    <div className="hsk-panel flex items-center justify-between gap-3">
      <p className="text-sm text-slate">Đã trả lời {answered}/{draft.questions.length} câu</p>
      <p className="flex items-center gap-2 font-semibold tabular-nums text-brand"><Clock3 size={16} aria-hidden="true" />
        {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}</p>
    </div>
    {error && <p role="alert" className="hsk-error">{error}</p>}
    {draft.questions.map((question, index) => <fieldset key={question.id} className="hsk-panel" disabled={busy || remaining === 0 || confirming}>
      <legend className="px-2 text-sm font-semibold text-brand">Câu {index + 1}</legend>
      <p className="mb-4 font-medium text-ink">{question.prompt}</p>
      <div className="grid gap-3 sm:grid-cols-2">{question.options.map(option => {
        const selected = draft.answers[question.id] === option.id;
        return <button type="button" key={option.id} aria-pressed={selected}
          onClick={() => void select(question.id, option.id)}
          className={"rounded-lg border p-4 text-left text-sm " + (selected ? "border-brand bg-brand/5 text-brand" : "border-mist text-ink")}>
          {option.id}. {option.text}
        </button>;
      })}</div>
    </fieldset>)}
    <div className="hsk-panel flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate">{confirming ? "Nộp bài với " + answered + " câu đã trả lời?" : "Kiểm tra lại các câu trước khi nộp."}</p>
      {confirming ? <div className="flex gap-2">
        <button type="button" className="hsk-button-secondary" disabled={busy} onClick={() => setConfirming(false)}>Tiếp tục làm</button>
        <button type="button" className="hsk-button" disabled={busy} onClick={() => void submit()}>Xác nhận nộp</button>
      </div> : <button type="button" className="hsk-button" disabled={busy} onClick={() => setConfirming(true)}>Nộp bài</button>}
    </div>
  </div>;
}
