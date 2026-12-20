"use client";

import { useState } from "react";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { PageHeading } from "@/components/ui/catalog";
import { SpeakingRecorder } from "@/components/learning/speaking-recorder";
import { btlEnabled } from "@/lib/api/config";
import type { PronunciationAssessment } from "@/lib/api/types";

export type SpeakingPrompt = {
  id: number;
  hskLevel: number;
  title: string;
  hanzi: string;
  pinyin: string | null;
  meaning: string | null;
};

export function SpeakingPractice({ prompts, initialLevel, catalogUnavailable }: {
  prompts: SpeakingPrompt[];
  initialLevel: number;
  catalogUnavailable?: boolean;
}) {
  const levels = Array.from(new Set(prompts.map(prompt => prompt.hskLevel)));
  const [level, setLevel] = useState(levels.includes(initialLevel) ? initialLevel : levels[0] ?? 1);
  const [selected, setSelected] = useState<number>();
  const [custom, setCustom] = useState(prompts.length === 0);
  const [typed, setTyped] = useState("");
  const [assessment, setAssessment] = useState<PronunciationAssessment | null>(null);
  const [busy, setBusy] = useState(false);

  const available = prompts.filter(prompt => prompt.hskLevel === level);
  const prompt = custom ? undefined : available.find(item => item.id === selected) ?? available[0];
  const reference = custom ? typed : prompt?.hanzi ?? "";

  return <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
    <PageHeading title="Luyện phát âm" description="Chọn một câu luyện, đọc vào micro và xem kết quả phát âm.">
      {btlEnabled && <Link href="/practice/speaking/history" className="hsk-button-secondary">Lịch sử phát âm</Link>}
    </PageHeading>
    <section className="hsk-panel flex flex-col gap-4">
      {catalogUnavailable && <p className="hsk-notice" role="status">Chưa tải được kho câu luyện. Bạn vẫn có thể tự nhập nội dung để đọc.</p>}
      {levels.length > 0 && <>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={custom ? "hsk-button-secondary" : "hsk-button"} aria-pressed={!custom} disabled={busy}
            onClick={() => { setCustom(false); setAssessment(null); }}>Chọn bài luyện</button>
          <button type="button" className={custom ? "hsk-button" : "hsk-button-secondary"} aria-pressed={custom} disabled={busy}
            onClick={() => { setCustom(true); setAssessment(null); }}>Tự nhập câu</button>
        </div>
        {!custom && <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <label className="hsk-label">Cấp HSK
            <select className="hsk-input" value={level} disabled={busy}
              onChange={event => { setLevel(Number(event.target.value)); setSelected(undefined); setAssessment(null); }}>
              {levels.map(value => <option key={value} value={value}>HSK {value}</option>)}
            </select>
          </label>
          <label className="hsk-label">Nội dung luyện nói
            <select className="hsk-input" value={prompt?.id ?? ""} disabled={busy}
              onChange={event => { setSelected(Number(event.target.value)); setAssessment(null); }}>
              {available.map(item => <option key={item.id} value={item.id}>{item.hanzi}{item.pinyin ? " · " + item.pinyin : ""}</option>)}
            </select>
          </label>
        </div>}
      </>}
      {prompt && <div className="space-y-1 rounded-lg border border-mist bg-paper p-4">
        <p lang="zh-CN" className="break-words text-2xl font-semibold text-ink">{prompt.hanzi}</p>
        {prompt.pinyin && <p className="text-sm font-medium text-brand">{prompt.pinyin}</p>}
        {prompt.meaning && <p className="text-sm text-slate">{prompt.meaning}</p>}
        <p className="text-xs text-slate">{prompt.title}</p>
      </div>}
      {custom && <label className="hsk-label">
        Câu cần đọc
        <input className="hsk-input" lang="zh-CN" value={typed} maxLength={500} placeholder="Nhập tiếng Trung"
          disabled={busy} onChange={event => { setAssessment(null); setTyped(event.target.value); }} />
      </label>}
      <SpeakingRecorder key={prompt ? "prompt-" + prompt.id : "custom-" + typed} questionId={prompt ? String(prompt.id) : undefined}
        referenceText={reference} assessment={assessment} disabled={false} locked={false}
        onAssessmentChange={setAssessment} onBusyChange={setBusy} onRecordingChange={() => {}} />
    </section>
  </div>;
}
