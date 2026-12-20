"use client";

import { useState } from "react";
import { apiAction } from "@/lib/api/client";

export function BtlProgress({ current, target, initialDays, initialCheckIn }: {
  current: number; target: number; initialDays: number; initialCheckIn: boolean;
}) {
  const [goal, setGoal] = useState(target);
  const [days, setDays] = useState(initialDays);
  const [checked, setChecked] = useState(initialCheckIn);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function save(action: "goal" | "checkin") {
    setBusy(true);
    setStatus("");
    try {
      if (action === "goal") {
        await apiAction("btl/learning/goals", {targetHskLevel: goal}, "PATCH");
        setStatus("Đã lưu mục tiêu HSK " + goal + ".");
      } else {
        const result=await apiAction<{alreadyCheckedIn:boolean;spiritStonesAwarded:number}>("btl/learning/check-ins", {});
        setChecked(true);
        if (!result.alreadyCheckedIn) setDays(value=>value+1);
        setStatus(result.alreadyCheckedIn ? "Hôm nay bạn đã điểm danh." : "Đã điểm danh. +" + result.spiritStonesAwarded + " Linh Thạch.");
      }
    } catch(error) { setStatus(error instanceof Error ? error.message : "Chưa lưu được thay đổi."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-4 border-t border-mist pt-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="hsk-label">Mục tiêu HSK
        <select className="hsk-input" value={goal} onChange={event=>setGoal(Number(event.target.value))}>
          {Array.from({length:10-current},(_,index)=>index+current).map(level=><option key={level} value={level}>HSK {level}</option>)}
        </select>
      </label>
      <button type="button" className="hsk-button" disabled={busy} onClick={()=>void save("goal")}>Lưu mục tiêu</button>
      <button type="button" className="hsk-button-secondary" disabled={busy||checked} onClick={()=>void save("checkin")}>{checked ? "Đã điểm danh hôm nay" : "Điểm danh hôm nay"}</button>
    </div>
    <p className="text-sm text-slate">Số ngày đã điểm danh: {days}</p>
    {status && <p role="status" className="text-sm text-ink">{status}</p>}
  </div>;
}
