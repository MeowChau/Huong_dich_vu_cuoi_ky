import fs from 'fs';

const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
let verificationKey;

async function loadPublicKey() {
  const pem = fs.readFileSync('/run/keys/public.pem', 'utf8');
  const der = pem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '');
  return crypto.subtle.importKey('spki', Buffer.from(der, 'base64'), algorithm, false, ['verify']);
}

function respond(request, status, code, message) {
  request.headersOut['Content-Type'] = 'application/json';
  request.headersOut['Cache-Control'] = 'no-store';
  if (status === 401) request.headersOut['WWW-Authenticate'] = 'Bearer';
  request.return(status, JSON.stringify({ code, message, ...(status === 503 ? { retryable: true } : {}) }));
}

function deny(request) {
  respond(request, 401, 'GATEWAY_UNAUTHENTICATED', 'Yêu cầu JWT hợp lệ để truy cập.');
}

function expectedClaims(claims) {
  if (!claims || typeof claims !== 'object') return false;
  const now = Date.now() / 1000;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  return claims.iss === 'tricehsk-identity' && audience.includes('tricehsk-web')
    && Number.isFinite(claims.exp) && claims.exp > now
    && (claims.nbf === undefined || (Number.isFinite(claims.nbf) && claims.nbf <= now))
    && typeof claims.sub === 'string' && Boolean(claims.sub)
    && typeof claims.sid === 'string' && Boolean(claims.sid);
}

async function authorize(request) {
  if (request.variables.btl_public_request === '1') return;
  const authorizations = request.rawHeadersIn.filter(([name]) => name.toLowerCase() === 'authorization');
  const value = authorizations.length === 1 ? authorizations[0][1] : '';
  const parts = value.match(/^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/i);
  if (!parts) return deny(request);

  const [, headerPart, payloadPart, signaturePart] = parts;
  let claims;
  try {
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    if (header?.alg !== 'RS256' || header.crit !== undefined) return deny(request);
    claims = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return deny(request);
  }
  if (!expectedClaims(claims)) return deny(request);

  try {
    if (!verificationKey) verificationKey = await loadPublicKey();
  } catch {
    request.error('Gateway JWT public key is unavailable');
    return respond(request, 503, 'GATEWAY_AUTH_UNAVAILABLE', 'Xác thực tại Gateway chưa sẵn sàng.');
  }
  try {
    const valid = await crypto.subtle.verify(algorithm, verificationKey,
      Buffer.from(signaturePart, 'base64url'), Buffer.from(headerPart + '.' + payloadPart));
    if (!valid) return deny(request);
  } catch {
    return deny(request);
  }
}

export default { authorize };
