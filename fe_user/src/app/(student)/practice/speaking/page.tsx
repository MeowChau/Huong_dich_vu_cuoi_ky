"use client";

import { useState } from "react";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { PageHeading } from "@/components/ui/catalog";
import { SpeakingRecorder } from "@/components/learning/speaking-recorder";
import type { PronunciationAssessment } from "@/lib/api/types";

export default function SpeakingPage() {
  const [reference, setReference] = useState("你好");
  const [assessment, setAssessment] = useState<PronunciationAssessment | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  return <div className="flex flex-col gap-6">
    <PageHeading title="Luyện phát âm" description="Đọc câu mẫu, nghe lại bản ghi và xem kết quả đánh giá."><Link href="/practice/speaking/history" className="hsk-button-secondary">Lịch sử phát âm</Link></PageHeading>
    <section className="hsk-panel flex max-w-3xl flex-col gap-4">
      <label className="grid gap-2 text-sm font-medium text-ink">
        Câu mẫu tiếng Trung
        <input className="hsk-input" lang="zh-CN" value={reference} maxLength={500}
          disabled={busy || recording} onChange={event => { setAssessment(null); setReference(event.target.value); }} />
      </label>
      <SpeakingRecorder referenceText={reference} assessment={assessment} disabled={false} locked={false}
        onAssessmentChange={setAssessment} onBusyChange={setBusy} onRecordingChange={setRecording} />
    </section>
  </div>;
}
