import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function fail(status, code, message) {
  throw new ApiError(status, code, message);
}

export function env(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error('Missing setting: ' + name);
  return value;
}

export function text(value, label, maximum = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    fail(422, 'INVALID_INPUT', 'Giá trị không hợp lệ: ' + label);
  }
  return value.trim();
}

export function hsk(value) {
  const level = Number(value);
  if (!Number.isInteger(level) || level < 1 || level > 9) {
    fail(422, 'INVALID_HSK_LEVEL', 'Cấp HSK phải từ 1 đến 9');
  }
  return level;
}

export function identifier(value, label = 'id') {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    fail(422, 'INVALID_ID', 'Mã không hợp lệ: ' + label);
  }
  return value;
}

export function studyDay(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

let publicKey;
export function viewer(req, role) {
  try {
    if (!publicKey) publicKey = readFileSync(env('JWT_PUBLIC_KEY_PATH'));
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const claims = jwt.verify(token, publicKey, {
      algorithms: ['RS256'], issuer: 'tricehsk-identity', audience: 'tricehsk-web'
    });
    if (typeof claims.sub !== 'string' || !claims.sid) throw new Error('Invalid claims');
    if (role && claims.role !== role) fail(403, 'FORBIDDEN', 'Không đủ quyền');
    return { id: claims.sub, role: claims.role, level: claims.level, session: claims.sid, testAccount: claims.testAccount === true, name: typeof claims.name === "string" ? claims.name : undefined };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  }
}

export function internal(req) {
  const expected = Buffer.from('Bearer ' + env('INTERNAL_SERVICE_TOKEN'));
  const actual = Buffer.from(req.headers.authorization ?? '');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    fail(401, 'MISSING_SERVICE_AUTH', 'Yêu cầu xác thực dịch vụ');
  }
}

export async function call(base, path, { method = 'GET', body, headers = {},
  timeout = Number(process.env.HTTP_READ_TIMEOUT_MS ?? 800), attempts = method === 'GET' ? 2 : 1,
  raw = false } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(new URL(path, base), {
        method, headers: { authorization: 'Bearer ' + env('INTERNAL_SERVICE_TOKEN'),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout),
        redirect: 'error'
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new ApiError(response.status, result?.code ?? 'DEPENDENCY_ERROR', result?.message ?? 'Lỗi dịch vụ phụ thuộc');
      }
      if (response.status === 204) return null;
      return raw ? Buffer.from(await response.arrayBuffer()) : await response.json();
    } catch (error) {
      const problem = error instanceof ApiError ? error : new ApiError(
        ['TimeoutError', 'AbortError'].includes(error.name) ? 504 : 503, 'DEPENDENCY_UNAVAILABLE', 'Dịch vụ phụ thuộc chưa sẵn sàng');
      if (attempt === attempts || ![502, 503, 504].includes(problem.status)) throw problem;
    }
  }
}

export const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

class RuntimeModule {}
Module({})(RuntimeModule);

export async function start(name, db, define, { attach, close, health = async () => {} } = {}) {
  const nest = await NestFactory.create(RuntimeModule, { logger: ['error', 'warn'], bodyParser: false });
  const app = nest.getHttpAdapter().getInstance();
  app.disable('x-powered-by');
  const { json } = await import('express');
  app.use(json({ limit: '3mb' }));
  app.get('/health', async (_req, res) => {
    try { await db.query('SELECT 1'); await health(); res.json({ service: name, status: 'UP' }); }
    catch { res.status(503).json({ service: name, status: 'DOWN' }); }
  });
  const route = (method, path, handler) => {
    app[method](path, async (req, res, next) => {
      req.traceId = req.get('x-request-id') || randomUUID();
      try {
        const output = await handler(req, res);
        if (res.headersSent) return;
        const status = output?.status ?? (method === 'post' ? 201 : 200);
        res.status(status);
        if (status === 204) res.end();
        else res.json(output?.data ?? {});
      } catch (error) { next(error); }
    });
  };
  define(route);
  app.use((error, req, res, _next) => {
    const status = error instanceof ApiError ? error.status : Number(error.status) || 500;
    if (status >= 500) console.error(name, req.traceId, error.code ?? error.message);
    res.status(status).json({ code: error instanceof ApiError ? error.code : 'HTTP_ERROR',
      message: error instanceof ApiError ? error.message : status < 500 ? 'Yêu cầu không hợp lệ' : 'Có lỗi xử lý nội bộ',
      traceId: req.traceId });
  });
  if (attach) await attach(nest.getHttpServer());
  await nest.listen(Number(env('PORT', '3000')), '0.0.0.0');
  console.info(name + ' listening');
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try { await close?.(); await nest.close(); await db.end(); }
    finally { process.exit(0); }
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
