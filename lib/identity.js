// Сессия посетителя: шлюз платформы кладёт её в X-Vibe-Authorization,
// входящие копии от клиента он срезает. Токен не попадает ни в логи, ни в браузер.
import { createHash } from "node:crypto";
import { portalRequest, PortalError } from "./portal.js";
import { fixMojibake, nameFromHeaders, personName } from "./text.js";

const TOKEN_PATTERN = /^Bearer\s+([A-Za-z0-9._~+/-]{16,4096})$/i;
const TTL_MS = 10 * 60_000;
const cache = new Map(); // hash -> { identity, at }

function cookieValue(cookieHeader, name) {
  if (typeof cookieHeader !== "string" || !cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

export function normalizeSession(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const m = TOKEN_PATTERN.exec(trimmed);
  if (m) return `Bearer ${m[1]}`;
  // Голый токен без префикса тоже принимаем (шлюз и кука могут отдать его так).
  const bare = /^([A-Za-z0-9._~+/-]{16,4096})$/.exec(trimmed);
  return bare ? `Bearer ${bare[1]}` : null;
}

/**
 * Токен посетителя приходит одним из каналов: заголовок от шлюза, тот же заголовок,
 * который страница отправила сама из window.__VIBE_AUTH__, или кука, поставленная
 * при первой загрузке страницы.
 */
export function sessionFromRequest(req) {
  const candidates = [
    req.get("x-vibe-authorization"),
    req.get("authorization"),
    cookieValue(req.headers.cookie, "vibe_auth"),
  ];
  for (const candidate of candidates) {
    const session = normalizeSession(candidate);
    if (session) return session;
  }
  return null;
}

export function tokenHash(session) {
  return createHash("sha256").update(String(session)).digest("hex").slice(0, 32);
}

function digitsOnly(value) {
  return typeof value === "string" && /^\d+$/.test(value) ? value : null;
}

function identityFromMe(me, req) {
  const current = me?.currentUser || {};
  // Во встроенной сессии карточка ключа может вернуть currentUser без bitrixUserId —
  // тогда берём сотрудника из заголовка шлюза (входящие копии от клиента он срезает).
  const bitrixUserId =
    digitsOnly(String(current.bitrixUserId ?? "")) || digitsOnly(String(req.get("x-vibe-user-id") ?? "").trim());
  const portalName = personName({
    name: current.name,
    lastName: current.lastName,
    secondName: current.secondName,
  });
  const headerName = nameFromHeaders({ "x-vibe-user-name-encoded": req.get("x-vibe-user-name-encoded") || "", "x-vibe-user-name": req.get("x-vibe-user-name") || "" });
  return {
    // ФИО: имя из портала приоритетнее (оно уже в нужной кодировке), затем заголовки шлюза.
    name: portalName || headerName || "Сотрудник",
    bitrixUserId,
    portal: me?.portal ? fixMojibake(String(me.portal)) : null,
    isAdmin: current.isAdmin === true,
    role: (req.get("x-vibe-user-role") || "").toUpperCase() === "ADMIN" ? "ADMIN" : "MEMBER",
  };
}

/**
 * Возвращает личность посетителя по токену сессии, кэширует по хэшу токена.
 * @throws {PortalError} kind: "no_session" | "session_invalid" | портальные виды
 */
export async function resolveIdentity(req, session) {
  if (!session) {
    throw Object.assign(new PortalError("no_session", "no visitor session header"), { kind: "no_session" });
  }
  const hash = tokenHash(session);
  const hit = cache.get(hash);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.identity;

  let me;
  try {
    me = await portalRequest("/me", { session });
  } catch (err) {
    // 401 на /me — это либо отказ ключа приложения, либо непринятая сессия.
    // Различаем по машинному коду: иначе сотрудника отправляют переоткрывать приложение
    // из-за проблемы с ключом.
    const keyCodes = new Set(["MISSING_API_KEY", "INVALID_API_KEY", "KEY_INACTIVE", "KEY_EXPIRED", "TOKEN_MISSING"]);
    if (err?.status === 401 && !keyCodes.has(err?.code)) {
      throw Object.assign(new PortalError("session_invalid", "visitor session rejected"), { status: 401 });
    }
    throw err;
  }

  const identity = identityFromMe(me, req);
  if (!identity.bitrixUserId) {
    throw Object.assign(new PortalError("no_portal_user", "visitor has no Bitrix24 user id"), { status: 403 });
  }

  if (cache.size > 500) cache.clear();
  cache.set(hash, { identity, at: Date.now() });
  return identity;
}
