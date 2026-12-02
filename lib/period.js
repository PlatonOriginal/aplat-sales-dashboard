// Периоды для фильтра по дате создания сделки.
// Даты считаются в UTC-дне портала (Битрикс24 хранит createdAt в ISO),
// границы возвращаются как YYYY-MM-DD: верхняя — ИСКЛЮЧАЮЩАЯ ($lt).

export const PERIODS = ["today", "month", "last30", "lastQuarter", "lastYear", "all", "custom"];

function pad(n) {
  return String(n).padStart(2, "0");
}

export function toDateOnly(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function addDays(date, days) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateOnly(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && toDateOnly(d) === value;
}

/**
 * @returns {{period:string, from:string|null, to:string|null, label:string}}
 *   from — включительно, to — исключительно (null = без верхней границы)
 * @throws {Error} с кодом BAD_PERIOD при некорректных входных данных
 */
export function resolvePeriod(params = {}, now = new Date()) {
  const period = String(params.period ?? "month");
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  if (period === "all") {
    return { period, from: null, to: null, label: "За всё время" };
  }
  if (period === "today") {
    return {
      period,
      from: toDateOnly(today),
      to: toDateOnly(addDays(today, 1)),
      label: "Сегодня",
    };
  }
  if (period === "month") {
    const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    return {
      period,
      from: toDateOnly(start),
      to: toDateOnly(addDays(today, 1)),
      label: "Текущий месяц",
    };
  }
  if (period === "last30") {
    return {
      period,
      from: toDateOnly(addDays(today, -29)),
      to: toDateOnly(addDays(today, 1)),
      label: "Последние 30 дней",
    };
  }
  if (period === "lastQuarter") {
    // «Последний квартал» — три календарных месяца, включая сегодняшний день.
    return {
      period,
      from: toDateOnly(addDays(today, -89)),
      to: toDateOnly(addDays(today, 1)),
      label: "Последний квартал",
    };
  }
  if (period === "lastYear") {
    return {
      period,
      from: toDateOnly(addDays(today, -364)),
      to: toDateOnly(addDays(today, 1)),
      label: "Последний год",
    };
  }
  if (period === "custom") {
    const from = String(params.from ?? "");
    const to = String(params.to ?? "");
    if (!isValidDateOnly(from) || !isValidDateOnly(to)) {
      throw Object.assign(new Error("Для произвольного периода нужны даты from и to в формате YYYY-MM-DD"), {
        code: "BAD_PERIOD",
      });
    }
    if (from > to) {
      throw Object.assign(new Error("Дата начала периода позже даты окончания"), { code: "BAD_PERIOD" });
    }
    // to включительно для пользователя -> $lt на следующий день
    const endExclusive = addDays(new Date(`${to}T00:00:00Z`), 1);
    return {
      period,
      from,
      to: toDateOnly(endExclusive),
      label: `${from} — ${to}`,
    };
  }
  throw Object.assign(new Error(`Неизвестный период: ${period}`), { code: "BAD_PERIOD" });
}

/** Фильтр createdAt для прокси портала. */
export function periodFilter(resolved) {
  if (!resolved.from && !resolved.to) return null;
  const createdAt = {};
  if (resolved.from) createdAt.$gte = resolved.from;
  if (resolved.to) createdAt.$lt = resolved.to;
  return { createdAt };
}
