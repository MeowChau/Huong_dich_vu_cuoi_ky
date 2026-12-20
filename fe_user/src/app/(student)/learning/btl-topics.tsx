import { getBtlCatalogTopics } from "@/lib/api/btl";
import { getApiUser } from "@/lib/api/server";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { CatalogFilters, CatalogPagination, DataEmpty, HskBadge, PageHeading } from "@/components/ui/catalog";
import { catalogHref, prioritizeCatalog, type CatalogQuery } from "@/lib/catalog-query";
import { filterTopics, getTextbookTopics, getVocabularyTopics, paginateTopics, sortTopics, vocabularyForLesson } from "@/lib/topic-catalog";

export async function BtlTopics({ query }: { query: CatalogQuery }) {
  const [topics, user] = await Promise.all([getBtlCatalogTopics(), getApiUser()]);
  const textbook = getTextbookTopics(topics);
  const wordTopics = getVocabularyTopics(topics);
  const lessonKeys = new Set(textbook.map(lesson => vocabularyForLesson(lesson, wordTopics)?.topicKey));
  const all = [...textbook, ...wordTopics.filter(topic => !lessonKeys.has(topic.topicKey))];
  const filtered = all.filter(topic => !query.hskLevel || topic.hskLevel === Number(query.hskLevel));
  const ordered = prioritizeCatalog(sortTopics(filtered), user?.currentHskLevel);
  const page = paginateTopics(filterTopics(ordered, query.search), query.page, query.limit);
  const activeQuery = { ...query, page: page.page };

  return <div className="space-y-5">
    <PageHeading title="Chủ đề bài học" description="Chọn bài trong giáo trình HSK để học từ vựng theo chủ đề." />
    <CatalogFilters path="/learning" query={activeQuery} topicFilter={false} />
    {page.data.length ? <>
      <p className="text-sm text-slate">{page.total} chủ đề</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{page.data.map(topic => {
        const wordTopic = vocabularyForLesson(topic, wordTopics) || wordTopics.find(item => item.id === topic.id);
        return <article className="hsk-panel flex flex-col gap-3" key={topic.id}>
          <div className="w-fit"><HskBadge level={topic.hskLevel} /></div>
          <h2 className="hsk-section-title">{topic.titleVi}</h2>
          {topic.titleCn && topic.titleCn !== topic.titleVi && <p lang="zh-CN" className="text-lg">{topic.titleCn}</p>}
          {topic.pinyin && <p className="text-sm text-slate">{topic.pinyin}</p>}
          {wordTopic ? <Link className="hsk-button mt-auto w-fit" href={catalogHref("/vocabulary", {
            topic: wordTopic.topicKey, hskLevel: String(wordTopic.hskLevel), view: "cards",
          })}>Học {wordTopic.vocabularyCount} từ</Link> : <p className="mt-auto text-sm text-slate">Bài này chưa có từ vựng.</p>}
        </article>;
      })}</div>
      <CatalogPagination path="/learning" query={activeQuery} data={page} />
    </> : <DataEmpty title="Chưa tìm thấy chủ đề phù hợp" />}
  </div>;
}
