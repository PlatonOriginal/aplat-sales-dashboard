// Валюта портала: /currencies отдаёт список с флагом base у базовой валюты.

/**
 * @param {Array<{id?:string, base?:boolean, fullName?:string, formatString?:string, decimals?:number}>} rows
 * @returns {{base:string|null, multiple:boolean, currencies:Array<{id:string, isBase:boolean, name:string|null}>}}
 */
export function pickCurrency(rows = []) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row.id === "string" && row.id)
    .map((row) => ({
      id: row.id,
      isBase: row.base === true,
      name: typeof row.fullName === "string" && row.fullName.trim() ? row.fullName.trim() : null,
      decimals: Number.isFinite(Number(row.decimals)) ? Number(row.decimals) : 2,
    }));
  const base = list.find((c) => c.isBase) || null;
  return {
    base: base ? base.id : list[0]?.id ?? null,
    multiple: list.length > 1,
    currencies: list,
  };
}

/** Число с разделителями; символ валюты подставляет Intl по коду. */
export function formatMoney(value, currency, { compact = false } = {}) {
  const n = Number(value) || 0;
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat("ru-RU", {
        style: "currency",
        currency,
        notation: compact ? "compact" : "standard",
        maximumFractionDigits: compact ? 1 : 0,
      }).format(n);
    } catch {
      /* неизвестный код — падаем в число */
    }
  }
  return new Intl.NumberFormat("ru-RU", {
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 0,
  }).format(n);
}
