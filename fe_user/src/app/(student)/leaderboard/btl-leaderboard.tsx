import { cookies } from "next/headers";
import { gateway } from "@/lib/api/btl";
import { ACCESS_COOKIE } from "@/lib/api/config";
import { DataEmpty, PageHeading } from "@/components/ui/catalog";

type Rank = { userId: string; name: string; matches: number; wins: number; draws: number; score: number };
export async function BtlLeaderboard() {
  const token=(await cookies()).get(ACCESS_COOKIE)?.value;
  const {items}=await gateway<{items:Rank[]}>("/game/v1/leaderboard",{token});
  return <div className="space-y-5">
    <PageHeading title="Bảng xếp hạng PK" description="Xếp theo số trận thắng và tổng điểm của các trận đã hoàn thành trên bản BTL." />
    {items.length ? <div className="hsk-panel overflow-x-auto">
      <table className="w-full whitespace-nowrap text-left text-sm">
        <thead><tr className="border-b border-mist">{["Hạng","Học viên","Số trận","Thắng","Hòa","Tổng điểm"].map(label=><th scope="col" className="p-3" key={label}>{label}</th>)}</tr></thead>
        <tbody>{items.map((item,index)=><tr className="border-b border-mist" key={item.userId}>
          {[index+1,item.name,item.matches,item.wins,item.draws,item.score].map((value,column)=><td className="p-3" key={column}>{value}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <DataEmpty title="Chưa có trận PK được xếp hạng" description="Hoàn thành một trận trên bản BTL để bắt đầu tích lũy điểm xếp hạng." />}
  </div>;
}
