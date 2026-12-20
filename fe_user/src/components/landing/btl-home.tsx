import { Suspense } from "react";
import { ArrowRight, BookOpen, FileText, Mic, Swords } from "lucide-react";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { gateway, getBtlCatalogTopics } from "@/lib/api/btl";

const destinations = [
  { href: "/learning", title: "Bài học", detail: "Học từ vựng theo chủ đề và đánh dấu những từ cần ôn.", icon: BookOpen },
  { href: "/exams", title: "Đề thi", detail: "Làm đề luyện HSK và xem lại kết quả.", icon: FileText },
  { href: "/games", title: "Game PK", detail: "Ghép đối thủ cùng cấp HSK và trả lời luân phiên.", icon: Swords },
  { href: "/practice/speaking", title: "Luyện phát âm", detail: "Ghi âm câu tiếng Trung để nhận điểm và phản hồi.", icon: Mic },
];

async function CatalogStats() {
  const [topics, words, exams] = await Promise.allSettled([
    getBtlCatalogTopics(),
    gateway<{ total: number }>("/content/v1/vocabulary?limit=1"),
    gateway<{ total: number }>("/content/v1/exams?limit=1"),
  ]);
  const values = [
    { label: "Chủ đề bài học", count: topics.status === "fulfilled" && Array.isArray(topics.value) ? topics.value.length : null },
    { label: "Từ vựng", count: words.status === "fulfilled" ? words.value?.total : null },
    { label: "Đề thi", count: exams.status === "fulfilled" ? exams.value?.total : null },
  ];
  if (values.every(({ count }) => !Number.isFinite(count))) {
    return <p className="text-sm leading-6 text-slate">Chưa tải được số liệu học liệu. Bạn vẫn có thể mở các chức năng bên dưới.</p>;
  }

  return <dl className="divide-y divide-mist">
    {values.map(({ label, count }) => (
      <div key={label} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
        <dt className="text-sm text-slate">{label}</dt>
        <dd className="font-display text-2xl font-semibold tabular-nums text-ink">
          {Number.isFinite(count) ? count?.toLocaleString("vi-VN") : "—"}
        </dd>
      </div>
    ))}
  </dl>;
}

export function BtlHome({ signedIn, admin }: { signedIn: boolean; admin: boolean }) {
  const start = admin ? "/admin/content" : signedIn ? "/learning" : "/login";
  const startLabel = admin ? "Quản lý học liệu" : signedIn ? "Vào bài học" : "Đăng nhập để học";

  return <div className="mx-auto max-w-7xl px-4 pb-12 pt-6 sm:px-6 sm:pt-10 lg:px-8">
    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className="flex flex-col items-start justify-center rounded-2xl bg-brand px-6 py-9 text-white sm:px-10 sm:py-12" aria-labelledby="btl-home-title">
        <h1 id="btl-home-title" className="font-display text-3xl font-semibold tracking-tight sm:text-5xl">Học và luyện thi HSK</h1>
        <p className="mt-4 max-w-lg text-base leading-7 text-white/80">Ôn từ vựng, làm đề luyện, luyện phát âm và thi đấu với học viên cùng trình độ.</p>
        <Link href={start} className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-navy hover:bg-slate-100 focus-visible:ring-4 focus-visible:ring-white/40">
          {startLabel}<ArrowRight size={17} aria-hidden="true" />
        </Link>
      </section>
      <section id="hoc-lieu" className="hsk-panel scroll-mt-24" aria-labelledby="btl-catalog-title">
        <h2 id="btl-catalog-title" className="hsk-section-title mb-5">Kho học liệu</h2>
        <Suspense fallback={<p className="text-sm text-slate">Đang tải học liệu…</p>}>
          <CatalogStats />
        </Suspense>
      </section>
    </div>
    <section id="chuc-nang" className="mt-8 scroll-mt-24" aria-labelledby="btl-functions-title">
      <h2 id="btl-functions-title" className="hsk-section-title mb-4">Chọn hoạt động</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {destinations.map(({ href, title, detail, icon: Icon }) => (
          <Link key={href} href={href} className="hsk-panel group flex min-w-0 flex-col gap-3 transition hover:border-brand/40 focus-visible:ring-4 focus-visible:ring-brand/15">
            <span className="flex items-center justify-between gap-4">
              <Icon size={22} className="text-brand" aria-hidden="true" />
              <ArrowRight size={17} className="text-slate group-hover:text-brand" aria-hidden="true" />
            </span>
            <span className="font-semibold text-ink">{title}</span>
            <span className="text-sm leading-6 text-slate">{detail}</span>
          </Link>
        ))}
      </div>
    </section>
  </div>;
}
