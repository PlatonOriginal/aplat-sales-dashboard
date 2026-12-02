import express from "express";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

import { portalConfigured, portalRequest, failureText, httpStatusFor, PortalError, PORTAL_TIMEOUT_MS } from "./lib/portal.js";
import { resolveIdentity, sessionFromRequest, tokenHash } from "./lib/identity.js";
import { fetchFunnelsWithStages, fetchStages } from "./lib/funnels.js";
import { resolvePeriod, periodFilter } from "./lib/period.js";
import { normalizeAggregate, buildStats } from "./lib/stats.js";
import { createCache } from "./lib/cache-store.js";
import { pickCurrency } from "./lib/money.js";
import { averageDurationDays } from "./lib/duration.js";
import { fetchUsers } from "./lib/users.js";
import { fetchRecentDeals, mapDealRows, RECENT_LIMIT_DEFAULT, RECENT_LIMIT_MAX } from "./lib/deals.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// .env ищем вверх от файла сервера, а не от рабочей папки: иначе запуск
// из другого каталога молча оставляет приложение без ключа.
function loadEnvUpwards(startDir, maxLevels = 4) {
  const known = new Set(Object.keys(process.env));
  let dir = path.resolve(startDir);
  for (let level = 0; level <= maxLevels; level += 1) {
    const file = path.join(dir, ".env");
    if (existsSync(file)) {
      try {
        for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
          const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
          if (!m || known.has(m[1])) continue;
          process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
        }
      } catch {
        // нечитаемый файл — считаем отсутствующим
      }
      return file;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const KEY_FROM_ENVIRONMENT = Boolean(process.env.BITRIX_API_KEY);
const ENV_FILE = loadEnvUpwards(__dirname);
const PORT = process.env.PORT || 3000;

console.log(
  portalConfigured()
    ? `portal key loaded from ${KEY_FROM_ENVIRONMENT ? "the environment" : ENV_FILE}`
    : `NO portal key: ${ENV_FILE ? `${ENV_FILE} has no BITRIX_API_KEY` : "no .env found and none in the environment"} — /api/* will report the missing key`,
);

const app = express();
app.disable("x-powered-by");
// За шлюзом платформы req.ip и протокол приходят из прокси.
app.set("trust proxy", true);

// Приложение открывается во вкладке карточки Битрикс24, поэтому рамки разрешаем
// только доверенным origin из серверной конфигурации: портал (BITRIX_PORTAL_DOMAIN)
// и обёртка платформы. Значения не берём из запроса.
const PORTAL_ORIGIN = process.env.BITRIX_PORTAL_DOMAIN
  ? `https://${String(process.env.BITRIX_PORTAL_DOMAIN).replace(/[^a-z0-9.-]/gi, "")}`
  : null;
const FRAME_ANCESTORS = ["'self'", ...(PORTAL_ORIGIN ? [PORTAL_ORIGIN] : []), "https://vibecode.bitrix24.tech"];
// Nonce на каждый запрос: без него CSP 'self' блокирует встроенный скрипт,
// который передаёт сессию сотрудника странице.
function contentSecurityPolicy(nonce) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
    `frame-ancestors ${FRAME_ANCESTORS.join(" ")}`,
  ].join("; ");
}

app.use((req, res, next) => {
  req.cspNonce = randomBytes(16).toString("base64");
  res.setHeader("Content-Security-Policy", contentSecurityPolicy(req.cspNonce));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  // X-Frame-Options не ставим: он конфликтует с frame-ancestors и запретил бы встройку
  // в карточку Битрикс24, которую разрешает CSP выше.
  next();
});

// Битрикс24 открывает встройку POST-запросом с параметрами авторизации приложения.
app.use(express.urlencoded({ extended: true, limit: "64kb" }));

// Диагностика каналов авторизации: какие заголовки и параметры реально пришли.
// Значения токенов в лог не попадают — только факт наличия и длина.
const VIBE_HEADERS = ["x-vibe-authorization", "x-vibe-user-id", "x-vibe-user-name", "x-vibe-user-name-encoded", "x-vibe-user-role", "authorization"];
function diagnostics(req) {
  const headerNames = VIBE_HEADERS.filter((name) => Boolean(req.get(name)));
  const session = sessionFromRequest(req);
  const bodyKeys = req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body) ? Object.keys(req.body).slice(0, 20) : [];
  const bitrixAuth = Boolean(
    req.body && typeof req.body === "object" && (req.body.AUTH_ID || req.body.auth || req.body["auth[access_token]"]),
  );
  return {
    method: req.method,
    path: req.path,
    session: session ? `yes(${session.length})` : "no",
    viaHeader: headerNames.length > 0,
    viaCookie: Boolean(req.headers.cookie && req.headers.cookie.includes("vibe_auth=")),
    headers: headerNames.join(",") || "-",
    queryKeys: Object.keys(req.query || {}).slice(0, 12).join(",") || "-",
    bodyKeys: bodyKeys.join(",") || "-",
    bitrixAuth,
  };
}

// Простое ограничение частоты на /api: одно приложение не должно заваливать портал
// запросами (портал общий с рабочим пространством сотрудника).
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 90;
const rateHits = new Map();
function rateLimit(req, res, next) {
  const now = Date.now();
  const bucket = req.cacheKey || req.ip || "anon";
  const hit = rateHits.get(bucket);
  if (!hit || now - hit.at > RATE_WINDOW_MS) {
    rateHits.set(bucket, { at: now, count: 1 });
    if (rateHits.size > 2000) rateHits.clear();
    next();
    return;
  }
  hit.count += 1;
  if (hit.count > RATE_MAX) {
    res.status(429).json({ error: "Слишком много запросов. Подождите минуту.", kind: "rate_limited" });
    return;
  }
  next();
}

const funnelsCache = createCache({ ttlMs: 5 * 60_000 });
const statsCache = createCache({ ttlMs: 60_000, maxEntries: 400 });
const usersCache = createCache({ ttlMs: 10 * 60_000, maxEntries: 100 });
const currencyCache = createCache({ ttlMs: 30 * 60_000, maxEntries: 100 });
const durationCache = createCache({ ttlMs: 60_000, maxEntries: 400 });
const recentCache = createCache({ ttlMs: 60_000, maxEntries: 400 });

function jsonError(res, err) {
  const kind = err?.kind || (err?.code === "BAD_PERIOD" ? "bad_request" : "portal_error");
  const status =
    kind === "bad_request" ? 400 : kind === "no_session" ? 401 : kind === "session_invalid" || kind === "no_portal_user" ? 401 : httpStatusFor(err);
  const text =
    kind === "bad_request"
      ? err.message
      : kind === "no_session" || kind === "session_invalid"
        ? "Откройте приложение из меню Битрикс24 — сессия сотрудника не найдена или истекла."
        : kind === "no_portal_user"
          ? "У вашей учётной записи нет профиля сотрудника в Битрикс24."
          : failureText(err);
  const body = { error: text, kind, code: err?.code ?? null };
  if (kind === "scope_denied" && err?.scope) body.scope = err.scope;
  if (kind === "no_key" || kind === "denied" || kind === "no_portal_access" || kind === "scope_denied" || kind === "read_only_key") {
    body.keyIssue = true; // фронт показывает нейтральную подсказку, а не «переподключите портал»
  }
  res.status(status).json(body);
}

/** middleware: проверяем сессию посетителя и кладём личность в req.identity */
async function requireSession(req, res, next) {
  try {
    const session = sessionFromRequest(req);
    req.session = session;
    console.log(`[api] ${JSON.stringify(diagnostics(req))}`);
    req.identity = await resolveIdentity(req, session);
    req.cacheKey = tokenHash(session);
    next();
  } catch (err) {
    jsonError(res, err);
  }
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    keyPresent: portalConfigured(),
    portalTimeoutMs: PORTAL_TIMEOUT_MS,
    uptimeSec: Math.round(process.uptime()),
  });
});

app.get("/api/session", rateLimit, requireSession, (req, res) => {
  res.json({ user: req.identity, portalDomain: process.env.BITRIX_PORTAL_DOMAIN || null });
});

app.get("/api/funnels", rateLimit, requireSession, async (req, res) => {
  try {
    const cached = await funnelsCache.get(`${req.cacheKey}:funnels`, () => fetchFunnelsWithStages(req.session));
    res.setHeader("Cache-Control", "no-store");
    res.json({
      funnels: cached.value,
      meta: { updatedAt: new Date(cached.at).toISOString(), stale: cached.stale },
    });
  } catch (err) {
    jsonError(res, err);
  }
});

// Списки для фильтров: сотрудники и валюта портала. Оба кэшируются на сервере.
app.get("/api/filters", rateLimit, requireSession, async (req, res) => {
  try {
    const [users, currency] = await Promise.all([
      usersCache.get(`${req.cacheKey}:users`, () => fetchUsers(req.session)),
      currencyCache.get(`${req.cacheKey}:currency`, async () =>
        pickCurrency(await portalRequest("/currencies?limit=100", { session: req.session })),
      ),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      users: users.value || [],
      currency: {
        base: currency.value?.base || null,
        multiple: Boolean(currency.value?.multiple),
        list: (currency.value?.currencies || []).map((c) => ({ id: c.id, name: c.name, isBase: c.isBase })),
      },
    });
  } catch (err) {
    jsonError(res, err);
  }
});

// Последние сделки: название, сумма, стадия, ответственный. Те же фильтры, что у дашборда.
app.get("/api/recent", rateLimit, requireSession, async (req, res) => {
  let period;
  try {
    period = resolvePeriod({ period: req.query.period, from: req.query.from, to: req.query.to });
  } catch (err) {
    jsonError(res, err);
    return;
  }
  const categoryId = resolveCategoryId(req.query.categoryId);
  const responsibleId = resolveResponsibleId(req.query.responsibleId);
  const limit = Math.min(Math.max(Number(req.query.limit) || RECENT_LIMIT_DEFAULT, 1), RECENT_LIMIT_MAX);
  const requestedCurrency = resolveCurrencyCode(req.query.currency);

  try {
    const [funnels, users, currency] = await Promise.all([
      funnelsCache.get(`${req.cacheKey}:funnels`, () => fetchFunnelsWithStages(req.session)),
      usersCache.get(`${req.cacheKey}:users`, () => fetchUsers(req.session)),
      currencyCache.get(`${req.cacheKey}:currency`, async () =>
        pickCurrency(await portalRequest("/currencies?limit=100", { session: req.session })),
      ),
    ]);

    const stageNames = new Map();
    for (const funnel of funnels.value || []) {
      for (const stage of funnel.stages || []) stageNames.set(String(stage.id), stage.name);
    }
    const userNames = new Map((users.value || []).map((user) => [user.id, user.name]));

    const filter = { ...(periodFilter(period) || {}) };
    if (categoryId !== null) filter.categoryId = categoryId;
    if (responsibleId !== null) filter.assignedById = responsibleId;
    const activeCurrency = requestedCurrency || currency.value?.base || null;
    if (activeCurrency) filter.currencyId = activeCurrency;

    const key = `${req.cacheKey}:recent:${period.from || ""}:${period.to || ""}:${categoryId ?? "all"}:${responsibleId ?? "all"}:${activeCurrency ?? "any"}:${limit}`;
    const cached = await recentCache.get(key, () =>
      fetchRecentDeals(req.session, { filter, limit }),
    );
    const deals = mapDealRows(cached.value?.rows, {
      stageNames,
      userNames,
      fallbackCurrency: activeCurrency,
    });

    res.setHeader("Cache-Control", "no-store");
    res.json({
      deals,
      meta: {
        limit,
        hasMore: Boolean(cached.value?.hasMore),
        updatedAt: new Date(cached.at).toISOString(),
        stale: cached.stale,
        portalDomain: process.env.BITRIX_PORTAL_DOMAIN || null,
      },
    });
  } catch (err) {
    purgeOnDenial(err, req.cacheKey, req.session);
    jsonError(res, err);
  }
});

function resolveCategoryId(raw) {
  if (raw == null || raw === "" || String(raw) === "all") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function resolveResponsibleId(raw) {
  if (raw == null || raw === "" || String(raw) === "all") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function resolveCurrencyCode(raw) {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) && code !== "ALL" ? code : null;
}

// Подтверждённый отказ (401/403) означает, что хранить прежние данные нельзя:
// чистим все кэши этого сотрудника и снимаем подтверждение сессии.
function purgeOnDenial(err, tokenKey, session) {
  if (!["denied", "no_portal_access", "access_denied", "forbidden", "session_invalid", "no_session"].includes(err?.kind)) {
    return;
  }
  for (const cache of [funnelsCache, statsCache, recentCache, durationCache, usersCache, currencyCache]) {
    cache.dropPrefix(tokenKey);
  }
  forgetIdentity(session);
  console.log(`[cache] purged after ${err.kind} (${err.code || err.status || "-"})`);
}

app.get("/api/stats", rateLimit, requireSession, async (req, res) => {
  let period;
  try {
    period = resolvePeriod({ period: req.query.period, from: req.query.from, to: req.query.to });
  } catch (err) {
    jsonError(res, err);
    return;
  }
  const categoryId = resolveCategoryId(req.query.categoryId);
  const responsibleId = resolveResponsibleId(req.query.responsibleId);
  const requestedCurrency = resolveCurrencyCode(req.query.currency);

  try {
    const funnels = await funnelsCache.get(`${req.cacheKey}:funnels`, () => fetchFunnelsWithStages(req.session));
    const funnelList = funnels.value;
    const funnel = categoryId === null ? null : funnelList.find((f) => f.id === categoryId) || null;
    if (categoryId !== null && !funnel) {
      res.status(400).json({ error: "Воронка не найдена", kind: "bad_request" });
      return;
    }
    const stages = funnel ? funnel.stages : funnelList.flatMap((f) => f.stages);
    const stagesPartial = Boolean(funnel?.stagesError) || (categoryId === null && funnelList.some((f) => f.stagesError));

    const filter = { ...(periodFilter(period) || {}) };
    if (categoryId !== null) filter.categoryId = categoryId;
    if (responsibleId !== null) filter.assignedById = responsibleId;

    // Валюта портала — отдельный кэшируемый запрос, не на каждом открытии.
    const currency = await currencyCache.get(`${req.cacheKey}:currency`, async () =>
      pickCurrency(await portalRequest("/currencies?limit=100", { session: req.session })),
    );
    const baseCurrency = currency.value?.base || null;
    // Суммы по разным валютам складывать нельзя, поэтому агрегат всегда идёт
    // по одной валюте: выбранной пользователем или базовой валюте портала.
    const activeCurrency = requestedCurrency || baseCurrency;
    if (activeCurrency) filter.currencyId = activeCurrency;

    // Ключ кэша включает все фильтры: иначе смена ответственного вернёт чужие цифры.
    const key = `${req.cacheKey}:stats:${period.from || ""}:${period.to || ""}:${categoryId ?? "all"}:${responsibleId ?? "all"}:${activeCurrency ?? "any"}`;
    const cached = await statsCache.get(key, async () => {
      const raw = await portalRequest("/deals/aggregate", {
        method: "POST",
        session: req.session,
        body: {
          aggregate: [
            { field: "*", function: "count" },
            { field: "amount", function: "sum" },
          ],
          groupBy: "stageId",
          ...(Object.keys(filter).length ? { filter } : {}),
        },
      });
      return normalizeAggregate(raw);
    });

    // Средняя длительность: только закрытые сделки периода, не более 500 строк.
    // В ключ входит воронка и валюта — иначе смена фильтра вернёт чужое значение.
    const durationKey = `${req.cacheKey}:dur:${period.from || ""}:${period.to || ""}:${categoryId ?? "all"}:${responsibleId ?? "all"}:${activeCurrency ?? "any"}`;
    const duration = await durationCache.get(durationKey, async () => {
      const closedFilter = { ...filter, stageSemanticId: { $in: ["S", "F"] } };
      const body = {
        select: ["id", "createdAt", "closedAt"],
        order: { createdAt: "desc" },
        limit: 500,
        filter: closedFilter,
      };
      const raw = await portalRequest("/deals/search", { method: "POST", session: req.session, body, raw: true });
      const rows = Array.isArray(raw?.data) ? raw.data : Array.isArray(raw) ? raw : [];
      const result = averageDurationDays(rows);
      return { ...result, truncated: Boolean(raw?.meta?.hasMore), limit: 500 };
    });

    const stats = buildStats(cached.value, stages, { stagesPartial });
    stats.currency = activeCurrency;
    stats.duration = {
      avgDays: duration.value?.avgDays ?? null,
      counted: duration.value?.counted ?? 0,
      truncated: Boolean(duration.value?.truncated),
    };
    res.setHeader("Cache-Control", "no-store");
    res.json({
      period: { key: period.period, label: period.label, from: period.from, to: period.to },
      funnel: funnel ? { id: funnel.id, name: funnel.name } : { id: "all", name: "Все воронки" },
      responsible: responsibleId,
      stats,
      currency: {
        base: baseCurrency,
        active: activeCurrency,
        multiple: Boolean(currency.value?.multiple),
        list: (currency.value?.currencies || []).map((c) => ({ id: c.id, name: c.name, isBase: c.isBase })),
      },
      meta: {
        updatedAt: new Date(cached.at).toISOString(),
        stale: cached.stale,
        portalDomain: process.env.BITRIX_PORTAL_DOMAIN || null,
      },
    });
  } catch (err) {
    purgeOnDenial(err, req.cacheKey, req.session);
    jsonError(res, err);
  }
});

// Диагностика стадий одной воронки — удобно проверить названия стадий вживую.
app.get("/api/funnels/:id/stages", rateLimit, requireSession, async (req, res) => {
  const id = resolveCategoryId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Некорректный id воронки", kind: "bad_request" });
    return;
  }
  try {
    res.json({ stages: await fetchStages(id, req.session) });
  } catch (err) {
    jsonError(res, err);
  }
});

const PUBLIC_DIR = path.join(__dirname, "public");
const INDEX_FILE = path.join(PUBLIC_DIR, "index.html");

// Страница приложения. Битрикс24 открывает встройку POST-запросом, поэтому
// обрабатываем и POST, и GET: иначе в портале появляется «Ошибка при показе приложения».
// Токен сотрудника в страницу не попадает: он остаётся на сервере, а каждый /api/*
// получает его тем же заголовком X-Vibe-Authorization, который передаёт шлюз.
async function serveAppPage(req, res) {
  console.log(`[req] ${JSON.stringify(diagnostics(req))}`);

  let html;
  try {
    html = await readFile(INDEX_FILE, "utf8");
  } catch {
    res.status(500).send("index.html not found");
    return;
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(html);
}

app.all("/", serveAppPage);
app.all("/index.html", serveAppPage);

app.use(
  express.static(PUBLIC_DIR, {
    index: false,
    dotfiles: "deny",
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-store");
    },
  }),
);

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    res.status(404).json({ error: "NotFound", kind: "bad_request" });
    return;
  }
  res.status(404).send("Not found");
});

// Глобальный обработчик: наружу — только человеческая фраза, стек — в лог.
app.use((err, req, res, _next) => {
  console.error("[unhandled]", err?.stack || err);
  if (res.headersSent) return;
  if (err instanceof PortalError) {
    jsonError(res, err);
    return;
  }
  res.status(500).json({ error: "Внутренняя ошибка приложения", kind: "internal" });
});

app.listen(PORT, () => console.log(`listening on ${PORT}`));
