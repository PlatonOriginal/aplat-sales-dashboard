// Воронки продаж (категории сделок) и их стадии.
// Стадии каждой воронки живут в /statuses с entityId "DEAL_STAGE" (id=0)
// или "DEAL_STAGE_<id>" — иначе названия стадий будут от чужой воронки.
import { portalRequest } from "./portal.js";
import { fixMojibake } from "./text.js";

const DEFAULT_FUNNEL_NAME = "Общая воронка";

export function stageSemantic(row, code) {
  const raw = String(row?.semanticId ?? row?.semantics ?? row?.semantic ?? "").toLowerCase();
  if (raw === "s" || raw === "success" || raw === "won") return "won";
  if (raw === "f" || raw === "fail" || raw === "failed" || raw === "lost" || raw === "lose") return "lost";
  if (code === "WON") return "won";
  if (code === "LOSE" || code === "LOST") return "lost";
  return "process";
}

export function entityIdFor(categoryId) {
  const id = Number(categoryId);
  return id > 0 ? `DEAL_STAGE_${id}` : "DEAL_STAGE";
}

export async function fetchFunnels(session) {
  const items = [];
  let offset = 0;
  for (let page = 0; page < 10; page += 1) {
    const data = await portalRequest(`/deal-categories?limit=100&offset=${offset}`, { session });
    const rows = Array.isArray(data) ? data : data?.items ?? [];
    items.push(...rows);
    if (!data?.meta?.hasMore || rows.length === 0) break;
    offset += rows.length;
  }

  const funnels = items
    .map((row) => ({
      id: Number(row.id),
      name: fixMojibake(String(row.name ?? "")) || `Воронка ${row.id}`,
      sort: Number(row.sort ?? 100),
      isDefault: false,
    }))
    .filter((f) => Number.isFinite(f.id) && f.id > 0)
    .sort((a, b) => a.sort - b.sort || a.id - b.id);

  // Воронка по умолчанию (id=0) в справочник не попадает, но сделки в ней есть всегда.
  funnels.unshift({ id: 0, name: DEFAULT_FUNNEL_NAME, sort: -1, isDefault: true });
  return funnels;
}

export async function fetchStages(categoryId, session) {
  const data = await portalRequest("/statuses/search", {
    method: "POST",
    session,
    body: { filter: { entityId: entityIdFor(categoryId) }, sort: { sort: "asc" }, limit: 200 },
  });
  const rows = Array.isArray(data) ? data : data?.items ?? [];
  return rows
    .map((row) => {
      const code = String(row.statusId ?? row.id ?? "");
      return {
        id: code,
        name: fixMojibake(String(row.name ?? "")) || code,
        semantic: stageSemantic(row, code),
        sort: Number(row.sort ?? 100),
      };
    })
    .filter((s) => s.id)
    .sort((a, b) => a.sort - b.sort);
}

/** Все воронки со стадиями: последовательно, чтобы не устраивать порталу шквал запросов. */
export async function fetchFunnelsWithStages(session) {
  const funnels = await fetchFunnels(session);
  const result = [];
  for (const funnel of funnels) {
    try {
      const stages = await fetchStages(funnel.id, session);
      result.push({ ...funnel, stages });
    } catch (err) {
      // Одна недоступная воронка не должна гасить весь список.
      console.log(`[funnels] stages for ${funnel.id} failed: ${err?.kind || err?.message}`);
      result.push({ ...funnel, stages: [], stagesError: true });
    }
  }
  return result;
}
