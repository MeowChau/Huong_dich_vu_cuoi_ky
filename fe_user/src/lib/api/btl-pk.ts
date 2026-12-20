import type { PkMatch, PkId, PkQuestion } from "@/types/pk";

type GatewayMatch = {
  roomId: string; revision: number; stage: "waiting" | "question" | "reveal" | "finished";
  userIds: string[]; players: PkMatch["players"]; readyUserIds: string[];
  turnIndex: number; activeUserId: string; deadline: number; serverNow: number; questionCount: number;
  scores: PkMatch["scores"]; question: Omit<PkQuestion, "hanzi" | "pinyin"> | null;
  lastAnswer?: { userId: PkId; questionId: PkId; optionId: string | null; correct: boolean; correctOptionId: string };
  winnerId?: PkId | null; reason?: string; durationInSeconds?: number;
  rewards?: { userId: PkId; status: string; spiritStonesAwarded: number }[];
};

export function btlPkPayload(event: string, value: unknown) {
  if (!value || typeof value !== "object" || !("roomId" in value) || event === "match_cancelled") return value;
  const row = value as GatewayMatch;
  if (!Array.isArray(row.userIds)) return value;
  const match: Omit<PkMatch, "questions"> = {
    roomId: row.roomId, users: row.userIds, players: row.players, revision: row.revision,
    stage: row.stage === "question" ? "playing" : row.stage, readyUserIds: row.readyUserIds,
    index: row.turnIndex, turnUserId: row.activeUserId, deadline: row.deadline,
    serverNow: row.serverNow, scores: row.scores, questionCount: row.questionCount,
    currentQuestion: row.question ? { ...row.question, hanzi: "", pinyin: "" } : null,
  };
  if (event === "answer_result") return { ...match, ...row.lastAnswer };
  if (event === "game_finished") return {
    ...match, winnerId: row.winnerId ?? null, reason: row.reason || "completed", durationInSeconds: row.durationInSeconds ?? 0,
    rewards: (row.rewards || []).map(item => ({ ...item, expAwarded: 0 })),
  };
  return match;
}
