export function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const rawAllowed = (env.ALLOWED_ORIGINS || "*").trim();

  let allowOrigin = "*";
  if (rawAllowed !== "*") {
    const allowedList = rawAllowed
      .split(",")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean);
    const normalized = origin.replace(/\/$/, "");
    if (allowedList.includes(normalized)) {
      allowOrigin = origin;
    } else if (allowedList.length > 0) {
      allowOrigin = allowedList[0];
    }
  }

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

export function jsonResponse(data, status = 200, corsHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders,
    },
  });
}

export function errorResponse(message, status = 400, corsHeaders = {}, details = undefined) {
  const payload = { error: message };
  if (details !== undefined) payload.details = details;
  return jsonResponse(payload, status, corsHeaders);
}

// Constant-time comparison using SHA-256 digests so secret length never leaks.
export async function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function extractBearer(request) {
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

export async function isAuthorized(request, expectedSecret) {
  if (!expectedSecret) return false;
  const token = extractBearer(request);
  if (!token) return false;
  return timingSafeEqualStr(token, expectedSecret);
}

export async function isAdmin(request, env) {
  return isAuthorized(request, env.ADMIN_KEY);
}

export async function isSyncClient(request, env) {
  return isAuthorized(request, env.SYNC_SECRET);
}

export function safeHttpUrl(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}
