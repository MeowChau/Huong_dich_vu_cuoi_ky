import "server-only";
import { io } from "socket.io-client";
import { btlPkPayload } from "./btl-pk";
import { ApiError } from "./client";
import { backendUrl, btlEnabled } from "./config";
import { parsePkMessage } from "@/types/pk";
import type { PkResult, PkCommand } from "@/types/pk";

type Envelope = { event: string; payload: unknown };
type Reply = { ok: true; result?: PkResult };
type SocketProblem = { status?: unknown; message?: unknown; code?: unknown };

function unavailable(message = "Chưa kết nối được phòng PK. Vui lòng thử lại.") {
  return new ApiError(message, 503, {}, "PK_UNAVAILABLE");
}

function timedOut(message = "Máy chủ PK chưa phản hồi. Vui lòng thử lại.") {
  return new ApiError(message, 504, {}, "PK_TIMEOUT");
}

function rejected(problem: SocketProblem | null, fallbackStatus = 422) {
  const { status, message, code } = problem ?? {};
  const detail = typeof message === "string" ? message : undefined;
  const errorCode = typeof code === "string" ? code : undefined;
  if (status === 504) return new ApiError(detail ?? timedOut().message, 504, {}, errorCode ?? "PK_TIMEOUT");
  if (typeof status === "number" && status >= 500) {
    return new ApiError(detail ?? unavailable().message, 503, {}, errorCode ?? "PK_UNAVAILABLE");
  }
  const businessStatus = typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 500
    ? status : fallbackStatus;
  return new ApiError(detail ?? "Máy chủ chưa chấp nhận thao tác PK.", businessStatus, {}, errorCode);
}

function connectionError(error?: Error & { data?: SocketProblem }) {
  if (error?.data?.status) return rejected(error.data, 503);
  if (error?.message === "timeout") return timedOut();
  if (error?.message === "UNAUTHENTICATED") return new ApiError("Phiên đăng nhập không hợp lệ.", 401);
  return unavailable();
}

const events = new Set(["pk_connected", "online_count_update", "match_found", "player_ready_update", "game_started", "turn_changed", "answer_result", "game_finished", "match_cancelled", "exception"]);

function createSocket(token: string, level: number, roomId?: string) {
  return io(new URL("/game", backendUrl()).toString(), {
    auth: { token },
    query: { hskLevel: level, ...(roomId ? { roomId } : {}) },
    transports: ["websocket"],
    timeout: 10000,
    reconnection: false,
    forceNew: true,
    autoConnect: false,
  });
}

// Vercel may route GET and POST to separate instances. Each HTTP request owns
// its socket instead of depending on another request's process memory.
export function pkEventStream(token: string, level: number, signal: AbortSignal, roomId?: string) {
  const socket = createSocket(token, level, roomId);
  const encoder = new TextEncoder();
  return new Promise<ReadableStream<Uint8Array>>((resolve, reject) => {
    let detach: (error?: ApiError) => void = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let ready = false;
        const abort = () => detach();
        const deadline = setTimeout(() => detach(timedOut()), 20000);
        const heartbeat = setInterval(() => {
          if (!closed) try { controller.enqueue(encoder.encode(": keep-alive\n\n")); } catch { detach(); }
        }, 15000);
        deadline.unref();
        heartbeat.unref();

        detach = (error = unavailable()) => {
          if (closed) return;
          closed = true;
          clearTimeout(deadline);
          clearInterval(heartbeat);
          signal.removeEventListener("abort", abort);
          socket.offAny();
          socket.removeAllListeners();
          socket.disconnect();
          if (!ready) reject(error);
          try { controller.close(); } catch { /* Stream already cancelled. */ }
        };
        const send = (message: Envelope) => {
          if (!closed) try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`)); } catch { detach(); }
        };
        if (signal.aborted) { detach(); return; }
        signal.addEventListener("abort", abort, { once: true });
        socket.onAny((event: string, payload: unknown) => {
          if (events.has(event)) send({ event, payload: btlEnabled ? btlPkPayload(event, payload) : payload });
          if (event === "pk_connected" && !ready && !closed) {
            ready = true;
            clearTimeout(deadline);
            resolve(stream);
          }
        });
        socket.on("disconnect", () => {
          const error = unavailable("Kết nối PK đã đóng. Bạn có thể kết nối lại để tiếp tục.");
          if (ready) send({ event: "connection_closed", payload: { message: error.message } });
          detach(error);
        });
        socket.on("connect_error", error => {
          const problem = connectionError(error);
          if (ready) send({ event: "connection_error", payload: { message: problem.message } });
          detach(problem);
        });
        send({ event: "connecting", payload: null });
      },
      cancel() { detach(); },
    });
    if (!signal.aborted) socket.connect();
  });
}

export function sendPkCommand(token: string, command: PkCommand): Promise<Reply> {
  // The backend already broadcasts committed events to every socket in the
  // authenticated account-room, including the independent SSE connection.
  const socket = createSocket(token, command.hskLevel, command.roomId);
  const payload = btlEnabled && command.event === "find_match"
    ? { hskLevel: command.hskLevel, roomId: command.roomId }
    : command.event === "submit_answer"
    ? { roomId: command.roomId, questionId: command.questionId, optionId: command.optionId }
    : command.event === "player_ready" || (command.event === "cancel_match" && command.roomId) ? { roomId: command.roomId } : {};
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error, reply?: Reply) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      socket.offAny();
      socket.removeAllListeners();
      socket.disconnect();
      if (error) reject(error);
      else resolve(reply!);
    };
    const deadline = setTimeout(() => finish(timedOut()), 20000);
    deadline.unref();
    // Wait for authentication and Redis presence, not just transport connection.
    socket.once("pk_connected", () => {
      void socket.timeout(10000).emitWithAck(command.event, payload).then((value: unknown) => {
        const reply = value as (SocketProblem & { ok?: unknown; result?: unknown }) | null;
        if (!reply || typeof reply.ok !== "boolean") {
          finish(unavailable("Máy chủ PK trả về phản hồi không hợp lệ."));
          return;
        }
        if (!reply.ok) {
          finish(rejected(reply));
          return;
        }
        const result = command.event === "cancel_match" && reply.result
          ? parsePkMessage({ event: "game_finished", payload: btlEnabled ? btlPkPayload("game_finished", reply.result) : reply.result }) : null;
        if (reply.result && command.event === "cancel_match" && result?.event !== "game_finished") {
          finish(unavailable("Kết quả kết thúc trận chưa hợp lệ. Vui lòng kết nối lại."));
          return;
        }
        finish(undefined, { ok: true, ...(result?.event === "game_finished" ? { result: result.payload } : {}) });
      }, () => finish(timedOut("Chưa nhận được xác nhận từ máy chủ PK. Vui lòng thử lại.")))
        .catch(() => finish(unavailable("Máy chủ PK trả về phản hồi không hợp lệ.")));
    });
    socket.once("connect_error", error => finish(connectionError(error)));
    socket.once("disconnect", () => finish(unavailable("Kết nối PK bị gián đoạn. Vui lòng thử lại.")));
    socket.once("exception", (value: SocketProblem | null) => finish(rejected(value)));
    socket.connect();
  });
}
