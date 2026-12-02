// Последние сделки: узкий select, сортировка по дате создания, ограниченный лимит.
import { portalRequest } from "./portal.js";
import { fixMojibake } from "./text.js";

export const RECENT_LIMIT_DEFAULT = 15;
export const RECENT_LIMIT_MAX = 20;

/** Приводит сделку к плоской строке для таблицы, не выдумывая отсутствующие данные. */
export function mapDealRow(row, { stageNames, userNames, fallbackCurrency } = {}) {
  if (!row) return null;
  const stageId = String(row.stageId ?? "");
  const responsibleRaw = Number(row.assignedById ?? 0);
  const amount = Number(row.amount ?? row.opportunity ?? 0);
  return {
    id: Number(row.id) || null,
    title: fixMojibake(String(row.title ?? "")).trim() || `Сделка ${row.id}`,
    amount: Number.isFinite(amount) ? amount : 0,
    currency: typeof row.currencyId === "string" && row.currencyId ? row.currencyId : fallbackCurrency || null,
    stageId,
    stageName: stageNames?.get(stageId) || stageId || "Без стадии",
    responsibleId: Number.isInteger(responsibleRaw) && responsibleRaw > 0 ? responsibleRaw : null,
    responsibleName: userNames?.get(responsibleRaw) || null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : null,
  };
}

export function mapDealRows(rows = [], context = {}) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => mapDealRow(row, context))
    .filter((row) => row && row.id);
}

export async function fetchRecentDeals(session, { filter, limit = RECENT_LIMIT_DEFAULT } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || RECENT_LIMIT_DEFAULT, 1), RECENT_LIMIT_MAX);
  const raw = await portalRequest("/deals/search", {
    method: "POST",
    session,
    raw: true,
    body: {
      select: ["id", "title", "amount", "currencyId", "stageId", "assignedById", "createdAt"],
      sort: { createdAt: "desc" },
      limit: safeLimit,
      ...(filter && Object.keys(filter).length ? { filter } : {}),
    },
  });
  const rows = Array.isArray(raw?.data) ? raw.data : Array.isArray(raw) ? raw : [];
  return { rows, hasMore: Boolean(raw?.meta?.hasMore) };
}
