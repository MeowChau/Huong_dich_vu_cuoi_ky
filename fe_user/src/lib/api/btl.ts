import "server-only";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { setTimeout as wait } from "node:timers/promises";
import { ACCESS_COOKIE, btlEnabled } from "./config";
import { ApiError } from "./client";
import type { HskTopic, HskUser, PageData, PkHistory } from "./types";
import { GOOGLE_NONCE_COOKIE, googleClientId, matchesGoogleNonce } from "@/lib/auth/google";
import { historyReview, type BtlExamReview } from "./btl-exams";

const userCookie = "hsk_btl_user";
const sessionCookie = "hsk_btl_session";
const cookieOptions = { path: "/", httpOnly: true, sameSite: "lax" as const, maxAge: 1800 };
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

type Student = {
  id: string; email: string; firstName: string; role: string; currentHskLevel: number;
};
type Login = { user: Student; sessionId: string; accessToken: string };
type Dict = Record<string, unknown>;

export function btlOrigin() {
  const endpoint = process.env.HSK_BTL_GATEWAY_URL;
  if (!endpoint) throw new Error("Chưa cấu hình Gateway của bài tập lớn.");
  return new URL(endpoint).origin;
}

export async function gateway<T>(path: string, { method = "GET", token, data, signal }: {
  method?: string; token?: string; data?: unknown; signal?: AbortSignal;
} = {}): Promise<T> {
  const timeout = AbortSignal.timeout(6000);
  const response = await fetch(new URL(path, btlOrigin()), {
    method, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: "no-store",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    redirect: "error",
  }).catch((error: unknown) => {
    const timedOut = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
    throw new ApiError(timedOut ? "Gateway đã hết thời gian chờ." : "Chưa kết nối được Gateway.", timedOut ? 504 : 503);
  });
  if (response.status === 204) return null as T;
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(value?.message || "Gateway trả lỗi " + response.status, response.status);
  if (value === null) throw new ApiError("Gateway trả dữ liệu không hợp lệ.", 502);
  return value as T;
}

function studentView(student: Student): HskUser {
  return {
    id: student.id, email: student.email, username: student.firstName, firstName: student.firstName,
    currentHskLevel: student.currentHskLevel, currentExp: 0, level: 1,
    role: { id: student.role === "admin" ? 1 : student.role === "teacher" ? 3 : 2, name: student.role },
  };
}

export type BtlStudyProfile = {
  currentHskLevel: number;
  targetHskLevel: number;
  spiritStoneBalance: number;
  studyDays: number;
  checkedInToday: boolean;
};

export async function getBtlStudyProfile(token?: string) {
  const access = token ?? (await cookies()).get(ACCESS_COOKIE)?.value;
  return gateway<BtlStudyProfile>("/learning/v1/profiles/me", { token: access });
}

export async function getBtlUser(): Promise<HskUser | null> {
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  const id = jar.get(userCookie)?.value;
  if (!token || !id || !uuid.test(id)) return null;
  try {
    return studentView(await gateway<Student>("/identity/v1/users/" + id, { token }));
  } catch (error) {
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return null;
    throw error;
  }
}

type HistoryMatch = {
  roomId: string; stage: string; hskLevel: number; winnerId: string | null; reason?: string;
  players?: { id: string; name: string }[]; completedAt: string;
  scores: { userId: string; score: number; correctCount?: number; totalQuestions?: number }[];
  rewards: { userId: string; spiritStonesAwarded: number; status?: string }[];
};
export type BtlWord = { id: string; hanzi: string; pinyin: string; meaning: string; hsk: number; topic_id: string | null };
export type BtlTopic = Pick<HskTopic, "id" | "titleVi" | "titleCn" | "topicKey" | "pinyin" | "hskLevel" | "vocabularyCount" | "totalSets">;

export async function getBtlCatalogTopics() {
  return (await gateway<{ items: BtlTopic[] }>("/content/v1/topics")).items;
}

export async function btlServerData<T>(requestPath: string): Promise<T> {
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  const id = jar.get(userCookie)?.value;
  const [path = "", query = ""] = requestPath.split("?", 2);
  if (path === "auth/me") return await getBtlUser() as T;
  if (/^exams(?:\/\d+)?$/.test(path)) return gateway<T>("/content/v1/" + path + (query ? "?" + query : ""), { token });
  if (path === "learning-scores/history") return gateway<T>("/learning/v1/exam-attempts?" + query, { token });
  const examResult = /^learning-scores\/history\/([\da-f-]+)$/i.exec(path);
  if (examResult?.[1] && uuid.test(examResult[1])) {
    const detail = await gateway<BtlExamReview>("/learning/v1/exam-attempts/" + examResult[1] + "/result", { token });
    return historyReview(detail) as T;
  }
  if (path === "game/pk/history") {
    if (!id) throw new ApiError("Vui lòng đăng nhập.", 401);
    const response = await gateway<{ items: HistoryMatch[] }>("/game/v1/matches", { token });
    const matches = response.items.filter(item => item.stage === "finished");
    const params = new URLSearchParams(query);
    const limit = 10;
    const page = Math.max(1, Math.min(Math.max(1, Math.ceil(matches.length / limit)), Number(params.get("page")) || 1));
    const data: PkHistory[] = matches.slice((page - 1) * limit, page * limit).map((item, order) => {
      const score = item.scores.find(value => value.userId === id);
      const reward = item.rewards?.find(value => value.userId === id);
      return {
        id: item.roomId, matchIndex: matches.length - ((page - 1) * limit + order), hskLevel: item.hskLevel,
        opponentName: item.players?.find(value => value.id !== id)?.name || "Đối thủ",
        score: score?.score ?? 0, correctCount: score?.correctCount ?? 0, totalQuestions: score?.totalQuestions ?? 0,
        isWin: item.winnerId === id, isDraw: item.winnerId === null, xpEarned: 0,
        spiritStonesEarned: reward?.spiritStonesAwarded, rewardStatus: reward?.status,
        reason: item.reason || "completed", completedAt: item.completedAt,
      };
    });
    return { data, total: matches.length, page, limit, totalPages: Math.max(1, Math.ceil(matches.length / limit)) } satisfies PageData<PkHistory> as T;
  }
  throw new ApiError("API này chưa có trong phạm vi bài tập lớn.", 404);
}

export function isSameBtlOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("host");
  const protocol = request.headers.get("x-forwarded-proto") || request.nextUrl.protocol.replace(":", "");
  return Boolean(host && origin === protocol + "://" + host);
}

async function pronounce(request: NextRequest, token: string) {
  if (Number(request.headers.get("content-length")) > 2_000_000) throw new ApiError("Bản ghi vượt giới hạn 2 MB.", 413);
  const form = await request.formData();
  const audio = form.get("audio");
  const input = form.get("referenceText");
  const promptId = form.get("questionId");
  if (!(audio instanceof File) || !audio.size || audio.size > 1_950_000 ||
      typeof input !== "string" || !input.trim() || input.trim().length > 500) {
    throw new ApiError("Cần tệp WAV hợp lệ và câu mẫu từ 1 đến 500 ký tự.", 422);
  }
  const signal = request.signal;
  let referenceText = input.trim();
  if (promptId !== null) {
    if (typeof promptId !== "string" || !/^\d+$/.test(promptId)) throw new ApiError("Mã câu luyện nói không hợp lệ.", 422);
    const prompt = await gateway<{ hanzi: string }>("/content/v1/speaking-prompts/" + promptId, { signal });
    if (prompt.hanzi.normalize("NFKC") !== referenceText.normalize("NFKC")) {
      throw new ApiError("Nội dung ghi âm không khớp câu luyện nói. Hãy tải lại bài trước khi chấm.", 422);
    }
    referenceText = prompt.hanzi;
  }
  const stored = await gateway<{ id: string }>("/content/v1/audio-files", {
    method: "POST", token, data: { audioBase64: Buffer.from(await audio.arrayBuffer()).toString("base64") }, signal,
  });
  const job = await gateway<{ requestId: string }>("/learning/v1/assessment-requests", {
    method: "POST", token, data: { audioFileId: stored.id, kind: "pronunciation", referenceText }, signal,
  });
  const until = Date.now() + 42000;
  while (Date.now() < until) {
    const attempt = await gateway<{ status: string; result: Dict }>("/learning/v1/assessment-requests/" + job.requestId, { token, signal });
    if (attempt.status === "COMPLETED") {
      const result = attempt.result;
      if (result.provider === "fixture") return {
        score: result.score, accuracyScore: result.score, fluencyScore: result.score, completenessScore: result.score,
        recognizedText: result.recognizedText, words: [], feedback: "Kết quả mô phỏng để kiểm tra luồng nộp bài.",
        progressSaved: true, progressMessage: "Chế độ dữ liệu mô phỏng",
      };
      return { ...result, progressSaved: true };
    }
    if (attempt.status === "FAILED") {
      if (attempt.result?.code === "SPEECH_CONFIGURATION_ERROR") {
        if (attempt.result.providerStatus === 401) {
          throw new ApiError("Azure Speech chưa được xác thực (401). Kiểm tra khóa và vùng Speech của bản BTL.", 503);
        }
        if (attempt.result.providerStatus === 403) {
          throw new ApiError("Azure Speech từ chối quyền truy cập (403). Kiểm tra quyền và cấu hình mạng của tài nguyên Speech.", 503);
        }
        throw new ApiError("Azure Speech chưa được xác thực. Cần cập nhật cấu hình chấm phát âm.", 503);
      }
      if (attempt.result?.code === "INVALID_AUDIO") {
        throw new ApiError("Chưa nhận diện được lời đọc. Hãy kiểm tra micro và ghi lại.", 422);
      }
      throw new ApiError("Dịch vụ chấm phát âm chưa phản hồi. Bạn có thể thử chấm lại.", 503);
    }
    if (attempt.status === "CANCELLED") throw new ApiError("Yêu cầu chấm phát âm đã hủy.", 409);
    await wait(600, undefined, { signal });
  }
  throw new ApiError("Bài đã được lưu nhưng chưa có kết quả. Mã yêu cầu: " + job.requestId, 504);
}

export async function btlHskRoute(request: NextRequest, path: string) {
  if (!btlEnabled) throw new Error("Chế độ bài tập lớn chưa bật.");
  const json = (data: unknown, status = 200) => NextResponse.json(data, {
    status, headers: { "Cache-Control": "no-store" },
  });
  if (request.method !== "GET" && !isSameBtlOrigin(request)) return json({ message: "Nguồn yêu cầu không hợp lệ." }, 403);
  const route = request.method + " " + path;
  const token = request.cookies.get(ACCESS_COOKIE)?.value;
  const login = (value: Login) => {
    const response = json({ user: studentView(value.user) });
    response.cookies.set(ACCESS_COOKIE, value.accessToken, cookieOptions);
    response.cookies.set(userCookie, value.user.id, cookieOptions);
    response.cookies.set(sessionCookie, value.sessionId, cookieOptions);
    return response;
  };
  try {
    if (route === "POST auth/google/login") {
      if (!googleClientId()) return json({ message: "Đăng nhập Google chưa được bật." }, 503);
      const { idToken } = await request.json();
      if (!matchesGoogleNonce(idToken, request.cookies.get(GOOGLE_NONCE_COOKIE)?.value))
        return json({ message: "Phiên xác thực Google đã hết hạn.", code: "googleChallengeExpired" }, 400);
      const value = await gateway<Login>("/identity/v1/sessions/google", { method: "POST", data: { idToken } });
      const response = login(value);
      response.cookies.set(GOOGLE_NONCE_COOKIE, "", { path: "/", maxAge: 0 });
      return response;
    }
    if (route === "POST auth/forgot/password") {
      const { email } = await request.json();
      return json(await gateway("/identity/v1/password-resets", { method: "POST", data: { email } }), 202);
    }
    if (route === "POST auth/reset/password") {
      const { hash, password } = await request.json();
      await gateway("/identity/v1/password-resets", { method: "PUT", data: { hash, password } });
      return new NextResponse(null, { status: 204 });
    }
    if (route === "POST auth/email/login") {
      const { email, password } = await request.json();
      const value = await gateway<Login>("/identity/v1/sessions", {
        method: "POST", data: { email, password },
      });
      return login(value);
    }
    if (route === "POST auth/email/register") {
      const { username, email, password } = await request.json();
      await gateway("/identity/v1/users", { method: "POST", data: { firstName: username, email, password } });
      return json({ status: "registered" }, 201);
    }
    if (!token) return json({ message: "Vui lòng đăng nhập." }, 401);
    if (route === "POST auth/logout") {
      const session = request.cookies.get(sessionCookie)?.value;
      if (session && uuid.test(session)) await gateway("/identity/v1/sessions/" + session, { method: "DELETE", token });
      const response = new NextResponse(null, { status: 204 });
      for (const name of [ACCESS_COOKIE, userCookie, sessionCookie]) response.cookies.set(name, "", { path: "/", maxAge: 0 });
      return response;
    }
    if (route === "GET auth/me") {
      const user = await getBtlUser();
      return user ? json(user) : json({ message: "Phiên đã hết hạn." }, 401);
    }
    if (request.method === "POST" && /^btl\/exams\/\d+\/attempts$/.test(path)) {
      return json(await gateway("/learning/v1/" + path.slice(4), { method: "POST", token, data: {} }));
    }
    if (request.method === "PATCH" && /^btl\/exam-attempts\/[\da-f-]+\/answers$/i.test(path)) {
      return json(await gateway("/learning/v1/" + path.slice(4), { method: "PATCH", token, data: await request.json() }));
    }
    if (request.method === "POST" && /^btl\/exam-attempts\/[\da-f-]+\/submission$/i.test(path)) {
      return json(await gateway("/learning/v1/" + path.slice(4), { method: "POST", token, data: {} }));
    }
    const adminResource: Record<string, string> = {
      "POST btl/admin/topics": "topics",
      "POST btl/admin/vocabulary": "vocabulary",
      "POST btl/admin/questions": "question-bank",
      "POST btl/admin/exams": "exams",
    };
    if (Object.hasOwn(adminResource, route)) {
      return json(await gateway("/content/v1/" + adminResource[route], { method: "POST", token, data: await request.json() }), 201);
    }
    const question = /^btl\/admin\/questions\/([\da-f-]+)\/pk$/i.exec(path)?.[1];
    if (request.method === "PATCH" && question && uuid.test(question)) {
      return json(await gateway("/content/v1/question-bank/" + question + "/pk", { method: "PATCH", token, data: await request.json() }));
    }
    const word = /^btl\/admin\/vocabulary\/([\da-f-]+)$/i.exec(path)?.[1];
    if (request.method === "PATCH" && word && uuid.test(word)) {
      return json(await gateway("/content/v1/vocabulary/" + word, { method: "PATCH", token, data: await request.json() }));
    }
    if (route === "PATCH btl/learning/profile") {
      return json(await gateway("/learning/v1/profiles/me", { method: "PATCH", token, data: await request.json() }));
    }
    if (route === "PATCH btl/learning/goals") {
      return json(await gateway("/learning/v1/profiles/me/goals", { method: "PATCH", token, data: await request.json() }));
    }
    if (route === "POST btl/learning/check-ins") {
      return json(await gateway("/learning/v1/check-ins", { method: "POST", token }));
    }
    if (route === "POST analytics/vocabulary-progress") {
      const { vocabularyId, action } = await request.json();
      if (action !== "remembered" && action !== "unknown") return json({ message: "Chọn trạng thái ôn tập." }, 422);
      return json(await gateway("/learning/v1/vocabulary-progress", {
        method: "POST", token, data: { vocabularyId, status: action === "remembered" ? "remembered" : "needs_review" },
      }), 201);
    }
    if (route === "POST ai/speaking/pronunciation-assessment") return json(await pronounce(request, token));
    return json({ message: "API này chưa có trong phạm vi bài tập lớn." }, 404);
  } catch (error) {
    return json({ message: error instanceof ApiError ? error.message : "Yêu cầu chưa xử lý được." },
      error instanceof ApiError ? error.status : error instanceof SyntaxError ? 400 : 503);
  }
}
