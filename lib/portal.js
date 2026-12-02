// Единственное место, где приложение ходит в прокси портала.
// Ключ живёт только здесь (process.env) и никогда не уезжает в браузер.

const BASE = process.env.BITRIX_API_BASE_URL || "";
const KEY = process.env.BITRIX_API_KEY || "";
// Портал под нагрузкой отвечает десятками секунд — это норма, а не сбой.
export const PORTAL_TIMEOUT_MS = Number(process.env.PORTAL_TIMEOUT_MS || 180_000);

export class PortalError extends Error {
  constructor(kind, message, status, extra = {}) {
    super(message);
    this.name = "PortalError";
    this.kind = kind;
    this.status = status ?? null;
    this.code = extra.code ?? null;
    this.scope = extra.scope ?? null;
    this.userMessage = extra.userMessage ?? null;
    this.switchUrl = extra.switchUrl ?? null;
  }
}

// Код платформы решает, что человеку сказать. Один 403 покрывает четыре разные причины.
const KIND_BY_CODE = new Map([
  ["MISSING_API_KEY", "no_key"],
  ["TOKEN_MISSING", "no_portal_access"],
  ["SCOPE_DENIED", "scope_denied"],
  ["WRITE_BLOCKED_READONLY_KEY", "read_only_key"],
  ["BITRIX_ACCESS_DENIED", "access_denied"],
  ["B24_TARIFF_RESTRICTION", "tariff"],
]);

function missingScope(message, details) {
  if (typeof details.requiredScope === "string") return details.requiredScope;
  const m =
    /(?:'|")([\w:-]+(?:\.[\w:-]+)*)(?:'|")/.exec(message || "") ||
    /\b(vibe:[\w-]+(?:\.[\w-]+)*)/.exec(message || "") ||
    /scope:\s*([\w:-]+(?:\.[\w:-]+)*)/i.exec(message || "");
  return m ? m[1] : null;
}

function toPortalError(status, data) {
  const nested = data && data.error && typeof data.error === "object" ? data.error : {};
  const code = nested.code ?? data?.code ?? null;
  const message =
    nested.message ?? (typeof data?.error === "string" ? data.error : null) ?? `portal_error_${status}`;
  const details = nested.details ?? data?.details ?? {};
  const userMessage =
    [nested.userMessage, data?.userMessage].find((v) => typeof v === "string" && v.trim()) ?? null;
  const kind =
    status === 429
      ? "rate_limited"
      : KIND_BY_CODE.get(code) ?? (status === 401 ? "denied" : status === 403 ? "forbidden" : "portal_error");
  return new PortalError(kind, message, status, {
    code,
    userMessage,
    scope: kind === "scope_denied" ? missingScope(message, details) : null,
    switchUrl: kind === "read_only_key" ? details.switchUrl ?? null : null,
  });
}

export function portalConfigured() {
  return Boolean(BASE && KEY);
}

/**
 * Запрос к прокси портала.
 * @param {string} pathname — путь от /v1, например "/deals/aggregate"
 * @param {{method?:string, body?:object, session?:string|null}} options
 *   session — токен посетителя (Bearer ...) из X-Vibe-Authorization; на сервере
 *   он передаётся порталу как Authorization и в ответ клиенту не возвращается.
 */
export async function portalRequest(pathname, { method = "GET", body, session, raw = false } = {}) {
  if (!portalConfigured()) {
    throw new PortalError("no_key", "BITRIX_API_KEY / BITRIX_API_BASE_URL не заданы");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PORTAL_TIMEOUT_MS);
  const startedAt = Date.now();
  let res;
  try {
    res = await fetch(`${BASE}${pathname}`, {
      method,
      headers: {
        "X-Api-Key": KEY,
        Accept: "application/json",
        ...(session ? { Authorization: session } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
  } catch (err) {
    const kind = err?.name === "AbortError" ? "timeout" : "unreachable";
    throw new PortalError(kind, `${pathname}: ${kind} after ${Date.now() - startedAt}ms`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    // Диагностика: код и статус отказа без секретов — иначе «сессия не найдена»
    // маскирует отказ ключа, и починка идёт не туда.
    const nested = data && data.error && typeof data.error === "object" ? data.error : {};
    const code = nested.code ?? data?.code ?? null;
    const msg = String(nested.message ?? (typeof data?.error === "string" ? data.error : "") ?? "").slice(0, 160);
    console.log(`[portal] ${pathname} ${method} -> ${res.status} code=${code || "-"} msg=${msg || "-"}`);
    throw toPortalError(res.status, data);
  }
  console.log(`[portal] ${pathname} ${method} -> ${res.status} in ${Date.now() - startedAt}ms`);
  // raw нужен там, где важна обёртка целиком (meta.hasMore), а не только data.
  return raw ? data : data?.data ?? data;
}

const HTTP_BY_KIND = {
  no_key: 503,
  timeout: 504,
  unreachable: 504,
  rate_limited: 429,
  portal_error: 502,
  denied: 403,
  no_portal_access: 403,
  scope_denied: 403,
  read_only_key: 403,
  access_denied: 403,
  tariff: 403,
  forbidden: 403,
};

const TEXT_BY_KIND = {
  no_key: "Приложение запущено без ключа приложения — данные портала недоступны.",
  timeout:
    "Портал отвечает дольше обычного, данные ещё не обновились. Он под нагрузкой — попробуйте через несколько минут.",
  unreachable: "Не удалось связаться с порталом. Похоже на временный сбой сети.",
  rate_limited: "Слишком много запросов к порталу. Данные обновятся через несколько минут.",
  denied: "Ключ приложения больше не действует: он отозван, истёк или недействителен.",
  no_portal_access:
    "У ключа приложения нет действующего подключения к порталу Битрикс24. Причина видна на странице ключа в кабинете VibeCode.",
  scope_denied: "Ключу приложения не хватает права на эти данные.",
  read_only_key: "Ключ приложения открыт только на чтение.",
  access_denied: "Битрикс24 отказал в доступе: у сотрудника, от имени которого работает приложение, нет прав на эти данные.",
  tariff: "Тариф портала Битрикс24 не включает эту возможность.",
  forbidden: "Платформа VibeCode отказала в доступе к данным портала.",
  portal_error: "Портал вернул ошибку при запросе данных.",
};

/** Одна фраза для человека из любой ошибки портала. */
export function failureText(error) {
  if (error?.userMessage) return error.userMessage;
  if (error?.kind === "scope_denied" && error.scope) {
    return `Ключу приложения не хватает права «${error.scope}».`;
  }
  return TEXT_BY_KIND[error?.kind] || TEXT_BY_KIND.portal_error;
}

export function httpStatusFor(error) {
  return HTTP_BY_KIND[error?.kind] || 502;
}
