"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiAction } from "@/lib/api/client";

const levels = Array.from({ length: 9 }, (_, index) => index + 1);

export function BtlProgress({ current, target, initialDays, initialCheckIn }: {
  current: number; target: number; initialDays: number; initialCheckIn: boolean;
}) {
  const router = useRouter();
  const [level, setLevel] = useState(current);
  const [goal, setGoal] = useState(target);
  const [days, setDays] = useState(initialDays);
  const [checked, setChecked] = useState(initialCheckIn);
  const [busy, setBusy] = useState<"profile" | "checkin">();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  async function save(action: "profile" | "checkin") {
    setBusy(action);
    setNotice(undefined);
    try {
      if (action === "profile") {
        const saved = await apiAction<{ currentHskLevel: number; targetHskLevel: number }>("btl/learning/profile",
          { currentHskLevel: level, targetHskLevel: goal }, "PATCH");
        setLevel(saved.currentHskLevel);
        setGoal(saved.targetHskLevel);
        setNotice({ text: "Đã lưu trình độ và mục tiêu HSK." });
      } else {
        const result = await apiAction<{ alreadyCheckedIn: boolean; spiritStonesAwarded: number }>("btl/learning/check-ins", {});
        setChecked(true);
        if (!result.alreadyCheckedIn) setDays(value => value + 1);
        setNotice({ text: result.alreadyCheckedIn ? "Hôm nay bạn đã điểm danh." : "Đã điểm danh. +" + result.spiritStonesAwarded + " Linh Thạch." });
      }
      router.refresh();
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Chưa lưu được thay đổi.", error: true });
    } finally {
      setBusy(undefined);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) void save("profile");
  }

  return <form className="space-y-4 border-t border-mist pt-4" onSubmit={submit}>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="hsk-label">Trình độ HSK hiện tại
        <select className="hsk-input" disabled={Boolean(busy)} value={level}
          onChange={event => {
            const next = Number(event.target.value);
            setLevel(next);
            setGoal(value => Math.max(value, next));
          }}>
          {levels.map(value => <option key={value} value={value}>HSK {value}</option>)}
        </select>
      </label>
      <label className="hsk-label">Mục tiêu HSK
        <select className="hsk-input" disabled={Boolean(busy)} value={goal} onChange={event => setGoal(Number(event.target.value))}>
          {levels.filter(value => value >= level).map(value => <option key={value} value={value}>HSK {value}</option>)}
        </select>
      </label>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <button type="submit" className="hsk-button" disabled={Boolean(busy)}>{busy === "profile" ? "Đang lưu…" : "Lưu trình độ và mục tiêu"}</button>
      <button type="button" className="hsk-button-secondary" disabled={Boolean(busy) || checked}
        onClick={() => void save("checkin")}>{checked ? "Đã điểm danh hôm nay" : "Điểm danh hôm nay"}</button>
    </div>
    <p className="text-sm text-slate">Số ngày đã điểm danh: {days}</p>
    {notice && <p role={notice.error ? "alert" : "status"} className={notice.error ? "text-sm text-danger" : "text-sm text-ink"}>
      {notice.text}
    </p>}
  </form>;
}
