import { NextRequest, NextResponse } from "next/server";
import { getApiUser } from "@/lib/api/server";
import { ACCESS_COOKIE, apiRole, btlEnabled } from "@/lib/api/config";
import { getBtlStudyProfile, isSameBtlOrigin } from "@/lib/api/btl";
import { ApiError } from "@/lib/api/client";
import { pkEventStream, sendPkCommand } from "@/lib/api/pk-bridge";
import { validHskLevel } from "@/lib/hsk";
import { parsePkCommand, validPkRoom } from "@/types/pk";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Allow the SSE request to span a complete PK match on Vercel Hobby/Pro.
export const maxDuration = 300;
async function identity(request: NextRequest): Promise<{ token: string; currentLevel: number | null } | { response: NextResponse }> {
  try {
    const user = await getApiUser();
    const token = request.cookies.get(ACCESS_COOKIE)?.value;
    if (!user || !token || apiRole(user) !== "student") return { response: NextResponse.json({ message: "Vui lòng đăng nhập tài khoản học viên." }, { status: 401 }) };
    return { token, currentLevel: validHskLevel(user.currentHskLevel) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 504) return { response: pkErrorResponse(error) };
    return { response: pkErrorResponse(new ApiError("Chưa kết nối được hệ thống HSK. Vui lòng thử lại.", 503)) };
  }
}

function pkErrorResponse(error: ApiError) {
  return NextResponse.json({
    message: error.message,
    ...(error.code ? { code: error.code } : {}),
    ...(error.status === 503 || error.status === 504 ? { retryable: true } : {}),
  }, { status: error.status, headers: { "Cache-Control": "no-store" } });
}
function profileLevelError(level: number, currentLevel: number | null) {
  if (currentLevel === null) return NextResponse.json({ message: "Vui lòng cập nhật mức HSK hiện tại trong hồ sơ trước khi ghép trận." }, { status: 422 });
  if (level !== currentLevel) return NextResponse.json({ message: `Bạn chỉ có thể thi đấu PK ở mức HSK ${currentLevel} theo hồ sơ hiện tại. Vui lòng quay lại sảnh PK.` }, { status: 403 });
  return null;
}
function validOrigin(request: NextRequest) {
  return btlEnabled ? isSameBtlOrigin(request) : !request.headers.get("origin") || request.headers.get("origin") === request.nextUrl.origin;
}
export async function GET(request: NextRequest) {
  if (!validOrigin(request)) return NextResponse.json({ message: "Nguồn yêu cầu không hợp lệ." }, { status: 403 });
  const session = await identity(request);
  if ("response" in session) return session.response;
  const token = session.token;
  const level = Number(request.nextUrl.searchParams.get("hskLevel"));
  if (!Number.isInteger(level) || level < 1 || level > 9) return NextResponse.json({ message: "Cấp độ PK không hợp lệ." }, { status: 422 });
  const roomId = validPkRoom(request.nextUrl.searchParams.get("roomId"));
  try {
    if (!btlEnabled || !roomId) {
      const currentLevel = btlEnabled ? validHskLevel((await getBtlStudyProfile(token)).currentHskLevel) : session.currentLevel;
      const levelError = profileLevelError(level, currentLevel);
      if (levelError) return levelError;
    }
    return new Response(await pkEventStream(token, level, request.signal, roomId), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "Connection": "keep-alive", "X-Accel-Buffering": "no" } });
  } catch (cause) {
    return pkErrorResponse(cause instanceof ApiError ? cause : new ApiError("Phòng PK chưa sẵn sàng. Vui lòng thử lại.", 503));
  }
}
export async function POST(request: NextRequest) {
  if (!validOrigin(request)) return NextResponse.json({ message: "Nguồn yêu cầu không hợp lệ." }, { status: 403 });
  const session = await identity(request);
  if ("response" in session) return session.response;
  const token = session.token;
  if (Number(request.headers.get("content-length")) > 2048) return NextResponse.json({ message: "Dữ liệu quá lớn." }, { status: 413 });
  let command: ReturnType<typeof parsePkCommand>;
  try {
    command = parsePkCommand(await request.json());
  } catch (cause) {
    return pkErrorResponse(new ApiError(cause instanceof SyntaxError ? "Dữ liệu PK chưa đúng định dạng JSON."
      : cause instanceof Error ? cause.message : "Dữ liệu PK chưa hợp lệ.", 422));
  }
  try {
    // BTL validates new matchmaking against the study profile. Existing rooms
    // keep their saved level and enforce membership in Realtime Game.
    if (btlEnabled ? command.event === "find_match" && !command.roomId : command.event !== "cancel_match") {
      const currentLevel = btlEnabled ? validHskLevel((await getBtlStudyProfile(token)).currentHskLevel) : session.currentLevel;
      const levelError = profileLevelError(command.hskLevel, currentLevel);
      if (levelError) return levelError;
    }
    const result = await sendPkCommand(token, command);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return pkErrorResponse(cause instanceof ApiError ? cause : new ApiError("Phòng PK chưa sẵn sàng. Vui lòng thử lại.", 503));
  }
}
