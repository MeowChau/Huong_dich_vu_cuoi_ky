import { gateway } from "@/lib/api/btl";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { DataEmpty, PageHeading } from "@/components/ui/catalog";

export async function BtlTopics() {
  const {items}=await gateway<{items:{id:string;name:string}[]}>("/content/v1/topics");
  return <div className="space-y-5">
    <PageHeading title="Chủ đề học tập" description="Chọn chủ đề để học từ vựng theo nhóm." />
    {items.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{items.map(topic=>
      <article className="hsk-panel flex flex-col gap-4" key={topic.id}>
        <h2 className="hsk-section-title">{topic.name}</h2>
        <Link className="hsk-button w-fit" href={"/vocabulary?topic="+topic.id}>Học từ vựng</Link>
      </article>
    )}</div> : <DataEmpty title="Chưa có chủ đề học tập" />}
  </div>;
}
