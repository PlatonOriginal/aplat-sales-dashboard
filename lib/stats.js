// Разбор ответа POST /deals/aggregate и сборка чисел для дашборда.
// Ответ прокси не гарантирован по форме, поэтому читаем его терпимо,
// но НИКОГДА не выдаём усечённый агрегат за полный: флаг truncated уезжает в UI.

function num(value) {
  const n = typeof value === "string" ? Number(value.replace(/\s/g, "").replace(",", ".")) : Number(value);
  return Number.isFinite(n) ? n : 0;
}

// Живой прокси отдаёт сумму вложенно: group.aggregates.amount.sum.
// Плоские sum/amount встречались в документации, поэтому поддерживаем обе формы.
function aggregateValue(holder, field = "amount") {
  if (!holder || typeof holder !== "object") return { value: 0, currency: null };
  const nested = holder.aggregates;
  if (nested && typeof nested === "object") {
    const entry = nested[field] ?? nested.sum ?? (typeof nested === "object" ? Object.values(nested)[0] : null);
    if (entry && typeof entry === "object") {
      return {
        value: num(entry.sum ?? entry.total ?? entry.value),
        currency: typeof entry.currency === "string" ? entry.currency : null,
      };
    }
    if (typeof entry === "number") return { value: num(entry), currency: null };
  }
  return {
    value: num(holder.sum ?? holder[field] ?? holder.sumAmount ?? holder.total),
    currency: typeof holder.currency === "string" ? holder.currency : null,
  };
}

/**
 * @param {any} data — payload из /deals/aggregate (data или плоский ответ)
 * @returns {{count:number, total:number, currency:string|null, groups:Array, truncated:boolean, recordsProcessed:number|null}}
 */
export function normalizeAggregate(data) {
  const payload = data && typeof data === "object" && !Array.isArray(data) && data.data ? data.data : data;
  const meta = (payload && typeof payload === "object" && payload.meta) || (data && data.meta) || {};

  let groups = [];
  if (Array.isArray(payload)) {
    groups = payload;
  } else if (payload && Array.isArray(payload.groups)) {
    groups = payload.groups;
  } else if (payload && Array.isArray(payload.items)) {
    groups = payload.items;
  }

  const normalizedGroups = groups.map((group) => {
    const amount = aggregateValue(group);
    return {
      stageId: String(group.stageId ?? group.stage ?? group.group ?? ""),
      count: num(group.count ?? group.count_ ?? group.deals),
      amount: amount.value,
      currency: amount.currency,
    };
  });

  let count = num(payload && !Array.isArray(payload) ? payload.count : undefined);
  let total = payload && !Array.isArray(payload) ? aggregateValue(payload).value : 0;

  if (!count) count = normalizedGroups.reduce((acc, g) => acc + g.count, 0);
  if (!total) total = normalizedGroups.reduce((acc, g) => acc + g.amount, 0);

  const currency =
    (payload && typeof payload === "object" && !Array.isArray(payload) && (payload.currency || payload.currencyId)) ||
    normalizedGroups.find((g) => g.currency)?.currency ||
    null;

  const recordsProcessed = meta.recordsProcessed == null ? null : num(meta.recordsProcessed);
  const truncated = Boolean(meta.truncated) || Boolean(meta.pageErrorSample);

  return { count, total, currency: currency ? String(currency) : null, groups: normalizedGroups, truncated, recordsProcessed };
}

/**
 * @param {ReturnType<typeof normalizeAggregate>} aggregate
 * @param {Array<{id:string,name:string,semantic:string}>} stages — стадии выбранной воронки по порядку
 * @param {{stagesPartial?:boolean}} options — stagesPartial: справочник стадий пришёл не полностью
 */
export function buildStats(aggregate, stages = [], options = {}) {
  const byStage = new Map(aggregate.groups.map((g) => [g.stageId, g]));
  const known = new Set(stages.map((s) => s.id));

  const rows = stages.map((stage) => {
    const found = byStage.get(stage.id);
    return {
      id: stage.id,
      name: stage.name,
      semantic: stage.semantic,
      deals: found ? found.count : 0,
      amount: found ? found.amount : 0,
    };
  });

  // Сделки на стадиях, которых нет в справочнике: их нельзя отнести ни к успешным,
  // ни к проваленным, ни к «в работе» — показываем отдельной категорией.
  const unknownRows = [];
  for (const group of aggregate.groups) {
    if (!known.has(group.stageId)) {
      const row = { id: group.stageId, name: group.stageId || "Без стадии", semantic: "unknown", deals: group.count, amount: group.amount };
      rows.push(row);
      unknownRows.push(row);
    }
  }
  const unknown = unknownRows.reduce(
    (acc, row) => ({ deals: acc.deals + row.deals, amount: acc.amount + row.amount }),
    { deals: 0, amount: 0 },
  );

  const sumBy = (semantic) =>
    rows
      .filter((r) => r.semantic === semantic)
      .reduce((acc, r) => ({ deals: acc.deals + r.deals, amount: acc.amount + r.amount }), { deals: 0, amount: 0 });

  const won = sumBy("won");
  const lost = sumBy("lost");
  // «В работе» — это остаток, из которого вычтены и неизвестные стадии: иначе
  // неклассифицированные сделки раздували бы открытые.
  const open = {
    deals: Math.max(aggregate.count - won.deals - lost.deals - unknown.deals, 0),
    amount: Math.max(aggregate.total - won.amount - lost.amount - unknown.amount, 0),
  };
  const closed = won.deals + lost.deals;
  const stagesPartial = Boolean(options.stagesPartial) || unknown.deals > 0;
  const aggregatePartial = Boolean(aggregate.truncated);

  return {
    deals: aggregate.count,
    amount: aggregate.total,
    currency: aggregate.currency,
    open,
    won,
    lost,
    unknown,
    conversion: closed > 0 ? Math.round((won.deals / closed) * 1000) / 10 : 0,
    avgDeal: aggregate.count > 0 ? Math.round(aggregate.total / aggregate.count) : 0,
    stages: rows.sort((a, b) => {
      const ai = stages.findIndex((s) => s.id === a.id);
      const bi = stages.findIndex((s) => s.id === b.id);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    }),
    truncated: aggregate.truncated,
    recordsProcessed: aggregate.recordsProcessed,
    // Признаки неполноты: интерфейс обязан помечать зависимые показатели,
    // а не выдавать частичные данные за полные.
    partial: {
      aggregate: aggregatePartial,
      stages: stagesPartial,
      any: aggregatePartial || stagesPartial,
    },
  };
}
