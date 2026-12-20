import { btlEnabled } from "@/lib/api/config";
import { gateway } from "@/lib/api/btl";
import { getApiUser } from "@/lib/api/server";
import { SpeakingPractice, type SpeakingPrompt } from "./speaking-practice";

export default async function SpeakingPage() {
  if (!btlEnabled) return <SpeakingPractice prompts={[]} initialLevel={1} />;
  const [catalog, user] = await Promise.all([
    gateway<{ items: SpeakingPrompt[] }>("/content/v1/speaking-prompts").catch(() => null),
    getApiUser(),
  ]);
  return <SpeakingPractice prompts={catalog?.items ?? []} initialLevel={user?.currentHskLevel ?? 1} catalogUnavailable={!catalog} />;
}
