import { cookies } from "next/headers";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { WordCards } from "@/components/learning/word-cards";
import { CatalogFilters, CatalogPagination, DataEmpty, PageHeading } from "@/components/ui/catalog";
import { gateway, getBtlCatalogTopics, type BtlWord } from "@/lib/api/btl";
import { ACCESS_COOKIE } from "@/lib/api/config";
import { catalogHref, type CatalogQuery } from "@/lib/catalog-query";
import { getVocabularyTopics, sortTopics } from "@/lib/topic-catalog";

type Words = { items: BtlWord[]; total: number; page: number; limit: number; totalPages: number };

export async function BtlVocabulary({ query }: { query: CatalogQuery }) {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const [topics, progress] = await Promise.all([
    getBtlCatalogTopics(),
    gateway<{ items: { vocabularyId: string; status: string }[] }>("/learning/v1/vocabulary-progress", { token }),
  ]);
  const wordTopics = sortTopics(getVocabularyTopics(topics));
  const topic = wordTopics.find(item => item.topicKey === query.topic || item.id === query.topic);
  const params = new URLSearchParams({
    page: String(query.page),
    limit: String(query.view === "cards" && topic ? 100 : query.limit),
  });
  if (topic) params.set("topicId", topic.id);
  if (query.hskLevel) params.set("hskLevel", query.hskLevel);
  if (query.search) params.set("search", query.search);
  const data = query.topic && !topic
    ? { items: [], total: 0, page: 1, limit: query.limit, totalPages: 0 }
    : await gateway<Words>("/content/v1/vocabulary?" + params);
  const activeQuery = { ...query, page: data.page, limit: data.limit, topic: topic?.topicKey ?? query.topic };

  const ratings = Object.fromEntries(progress.items.map(row => [row.vocabularyId, row.status === "remembered" ? "remembered" : "unknown"]));
  const topicNames = Object.fromEntries(wordTopics.map(item => [item.id, item.titleVi || item.topicKey]));
  return <div className="flex flex-col gap-6">
    <PageHeading title="Từ vựng tiếng Trung" description="Tìm từ theo cấp HSK hoặc bài học, rồi lưu những từ đã nhớ hoặc cần ôn." />
    <nav className="flex gap-2" aria-label="Cách xem từ vựng">
      <Link className={query.view === "cards" ? "hsk-button" : "hsk-button-secondary"} href={catalogHref("/vocabulary", activeQuery, { view: "cards", page: 1 })}>Lật thẻ</Link>
      <Link className={query.view === "list" ? "hsk-button" : "hsk-button-secondary"} href={catalogHref("/vocabulary", activeQuery, { view: "list", page: 1 })}>Danh sách</Link>
    </nav>
    <CatalogFilters path="/vocabulary" query={activeQuery} topics={wordTopics} resetHref={catalogHref("/vocabulary", { view: query.view })} />
    {data.items.length ? <>
      <WordCards key={params.toString()} words={data.items.map(word => ({ ...word, hskLevel: word.hsk, topic: word.topic_id }))}
        topicNames={topicNames} lessonTitle={topic?.titleVi} initialRatings={ratings} view={query.view} />
      <CatalogPagination path="/vocabulary" query={activeQuery} data={data} />
    </> : <DataEmpty title="Chưa có từ vựng phù hợp" />}
  </div>;
}
