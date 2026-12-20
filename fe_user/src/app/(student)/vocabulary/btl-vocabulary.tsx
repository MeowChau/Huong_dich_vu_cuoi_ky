import { cookies } from "next/headers";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { WordCards } from "@/components/learning/word-cards";
import { DataEmpty, PageHeading } from "@/components/ui/catalog";
import { gateway, type BtlWord } from "@/lib/api/btl";
import { ACCESS_COOKIE } from "@/lib/api/config";

export async function BtlVocabulary({ view }: { view: "cards" | "list" }) {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const [words, progress] = await Promise.all([
    gateway<{ items: BtlWord[] }>("/content/v1/vocabulary"),
    gateway<{ items: { vocabularyId: string; status: string }[] }>("/learning/v1/vocabulary-progress", { token }),
  ]);
  const ratings = Object.fromEntries(progress.items.map(row => [row.vocabularyId, row.status === "remembered" ? "remembered" : "unknown"]));
  return <div className="flex flex-col gap-6">
    <PageHeading title="Từ vựng tiếng Trung" description="Lật thẻ hoặc xem danh sách, rồi lưu những từ đã nhớ hoặc cần ôn." />
    <nav className="flex gap-2" aria-label="Cách xem từ vựng">
      <Link className={view === "cards" ? "hsk-button" : "hsk-button-secondary"} href="/vocabulary?view=cards">Lật thẻ</Link>
      <Link className={view === "list" ? "hsk-button" : "hsk-button-secondary"} href="/vocabulary">Danh sách</Link>
    </nav>
    {words.items.length
      ? <WordCards words={words.items.map(word => ({ ...word, hskLevel: word.hsk }))} initialRatings={ratings} view={view} />
      : <DataEmpty title="Chưa có từ vựng phù hợp" />}
  </div>;
}
