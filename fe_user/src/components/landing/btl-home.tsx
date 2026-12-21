import Image from "next/image";
import { Suspense } from "react";
import { ArrowRight, BookOpen, ChevronRight, FileText, Layers } from "lucide-react";
import { NavigationLink as Link } from "@/components/shell/navigation-protection";
import { gateway, getBtlCatalogTopics } from "@/lib/api/btl";
import styles from "./btl-home.module.css";

const art = "/brand/btl-home";

const destinations = [
  { href: "/learning", title: "Bài học", detail: "Học từ vựng theo chủ đề và ôn tập.", image: "lessons.webp" },
  { href: "/exams", title: "Đề thi", detail: "Làm đề luyện HSK và xem kết quả.", image: "exams.webp" },
  { href: "/games", title: "Game PK", detail: "Thi đấu với học viên cùng cấp HSK.", image: "pk.webp" },
  { href: "/practice/speaking", title: "Luyện phát âm", detail: "Ghi âm để nhận điểm và phản hồi.", image: "speaking.webp" },
];

const metrics = [
  { label: "Chủ đề bài học", icon: Layers },
  { label: "Từ vựng", icon: BookOpen },
  { label: "Đề thi", icon: FileText },
];

function CatalogMetrics({ counts }: { counts?: Array<number | null | undefined> }) {
  return (
    <dl className={styles.metrics} aria-busy={!counts}>
      {metrics.map(({ label, icon: Icon }, index) => {
        const count = counts?.[index];
        return (
          <div key={label} className={styles.metric}>
            <span className={styles.metricIcon}><Icon size={22} aria-hidden="true" /></span>
            <div className={styles.metricText}>
              <dt>{label}</dt>
              <dd>
                {typeof count === "number" && Number.isFinite(count)
                  ? count.toLocaleString("vi-VN")
                  : <span aria-label={counts ? "Chưa có số liệu" : "Đang tải"}>—</span>}
              </dd>
            </div>
          </div>
        );
      })}
    </dl>
  );
}

async function CatalogStats() {
  const [topics, words, exams] = await Promise.allSettled([
    getBtlCatalogTopics(),
    gateway<{ total: number }>("/content/v1/vocabulary?limit=1"),
    gateway<{ total: number }>("/content/v1/exams?limit=1"),
  ]);

  const counts = [
    topics.status === "fulfilled" && Array.isArray(topics.value) ? topics.value.length : null,
    words.status === "fulfilled" ? words.value?.total : null,
    exams.status === "fulfilled" ? exams.value?.total : null,
  ];

  if (counts.every(count => !Number.isFinite(count))) {
    return <p className={styles.catalogUnavailable} role="status">Chưa tải được số liệu học liệu. Bạn vẫn có thể mở các hoạt động bên dưới.</p>;
  }

  return <CatalogMetrics counts={counts} />;
}

export function BtlHome({ signedIn, admin }: { signedIn: boolean; admin: boolean }) {
  const start = admin ? "/admin/content" : signedIn ? "/learning" : "/login";
  const startLabel = admin ? "Quản lý học liệu" : signedIn ? "Vào bài học" : "Đăng nhập để học";

  return (
    <div className={styles.page}>
      <div className={styles.content}>
        <section className={styles.hero} aria-labelledby="btl-home-title">
          <div className={styles.scene} aria-hidden="true" />
          <div className={styles.heroCopy}>
            <h1 id="btl-home-title">Học và luyện<br /> thi <em>HSK</em></h1>
            <p>Ôn từ vựng, làm đề luyện, luyện phát âm và thi đấu với học viên cùng trình độ.</p>
            <Link href={start} className={styles.start}>
              {startLabel}<ArrowRight size={19} aria-hidden="true" />
            </Link>
          </div>
          <picture className={styles.mascot}>
            <source media="(prefers-reduced-motion: reduce)" srcSet={art + "/cuu-vi-ho-still.webp"} />
            <Image src={art + "/cuu-vi-ho-rare-idle.webp"} width={384} height={384}
              alt="Cửu Vĩ Hồ" unoptimized loading="eager" fetchPriority="high" />
          </picture>
        </section>

        <section id="hoc-lieu" className={styles.catalog} aria-labelledby="btl-catalog-title">
          <h2 id="btl-catalog-title">Kho học liệu</h2>
          <Suspense fallback={<CatalogMetrics />}>
            <CatalogStats />
          </Suspense>
        </section>

        <section id="chuc-nang" className={styles.activities} aria-labelledby="btl-functions-title">
          <h2 id="btl-functions-title">Chọn hoạt động</h2>
          <div className={styles.activityGrid}>
            {destinations.map(({ href, title, detail, image }) => (
              <Link key={href} href={href} className={styles.activity}>
                <div className={styles.activityArt}>
                  <Image src={art + "/" + image} width={572} height={216} alt="" unoptimized />
                </div>
                <div className={styles.activityCopy}>
                  <div>
                    <h3>{title}</h3>
                    <p>{detail}</p>
                  </div>
                  <ChevronRight size={20} aria-hidden="true" />
                </div>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
