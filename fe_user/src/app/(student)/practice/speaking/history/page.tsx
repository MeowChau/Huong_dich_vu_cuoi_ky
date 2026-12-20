import { cookies } from "next/headers";
import { ACCESS_COOKIE } from "@/lib/api/config";
import { gateway } from "@/lib/api/btl";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { DataEmpty, PageHeading } from "@/components/ui/catalog";

type Assessment = {
  requestId:string; createdAt:string; referenceText:string|null; status:string;
  result:{provider?:string;score?:number;recognizedText?:string;feedback?:string}|null;
};
const labels:Record<string,string>={PENDING:"Đang chờ",RUNNING:"Đang xử lý",COMPLETED:"Đã chấm",FAILED:"Chấm thất bại",CANCELLED:"Đã hủy"};
export default async function SpeakingHistoryPage(){
  const token=(await cookies()).get(ACCESS_COOKIE)?.value;
  const {items}=await gateway<{items:Assessment[]}>("/learning/v1/assessment-requests",{token});
  return <div className="space-y-5">
    <PageHeading title="Lịch sử phát âm" description="Xem các lần ghi âm và kết quả đã lưu của bạn."><Link href="/practice/speaking" className="hsk-button-secondary">Luyện phát âm</Link></PageHeading>
    {items.length ? items.map(item=><article key={item.requestId} className="hsk-panel space-y-2">
      <h2 className="hsk-section-title" lang="zh-CN">{item.referenceText || item.result?.recognizedText || "Bản ghi âm"}</h2>
      <p className="text-sm text-slate">{new Date(item.createdAt).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})} · {labels[item.status] || item.status}</p>
      {item.result && typeof item.result.score==="number" && <p className="text-sm text-brand">Điểm phát âm: {item.result.score}/100{item.result.provider==="fixture" ? " · Dữ liệu mô phỏng" : ""}</p>}
      {item.result?.feedback && <p className="text-sm text-slate">{item.result.feedback}</p>}
    </article>) : <DataEmpty title="Chưa có bài phát âm đã nộp" />}
  </div>;
}
