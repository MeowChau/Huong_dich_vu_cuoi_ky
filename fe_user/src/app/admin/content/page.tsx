import Link from "next/link";
import { LogoutButton } from "@/components/shell/logout-button";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ACCESS_COOKIE, apiRole, btlEnabled } from "@/lib/api/config";
import { gateway } from "@/lib/api/btl";
import { getApiUser } from "@/lib/api/server";
import { ContentEditor, type Word, type Topic, type Question } from "./content-editor";

export default async function AdminContentPage() {
  if (!btlEnabled) redirect("/admin");
  const user = await getApiUser();
  if (!user) redirect("/login?redirectTo=/admin/content");
  if (apiRole(user) !== "admin") redirect("/games");

  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const [topics, vocabulary, bank, exams] = await Promise.all([
    gateway<{ items: Topic[] }>("/content/v1/topics", { token }),
    gateway<{ items: Word[] }>("/content/v1/vocabulary", { token }),
    gateway<{ items: Question[] }>("/content/v1/question-bank", { token }),
    gateway<{ data: { id: number; title: string; totalQuestions: number }[] }>("/content/v1/exams", { token }),
  ]);

  return <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><p className="text-sm text-slate">Quản trị TriceHSK</p><h1 className="text-3xl font-bold text-ink">Quản lý học liệu</h1></div>
      <div className="flex items-center gap-3">
        <Link className="hsk-button-secondary" href="/exams">Xem trang đề thi</Link>
        <LogoutButton />
      </div>
    </header>
    <ContentEditor topics={topics.items} words={vocabulary.items} questions={bank.items} exams={exams.data} />
  </main>;
}
