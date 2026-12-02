// Средняя продолжительность сделки.
// Даты берём у самих сделок: createdAt — создание, closedAt — фактическое закрытие.
// Считаем только по закрытым сделкам с валидными обеими датами; отрицательные
// и «пустые» значения отбрасываем, чтобы не выдумывать цифру.

const MS_PER_DAY = 86_400_000;

function parseDate(value) {
  if (typeof value !== "string" || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/**
 * @param {Array<{createdAt?:string, closedAt?:string}>} rows
 * @returns {{avgDays:number|null, counted:number, skipped:number}}
 */
export function averageDurationDays(rows = []) {
  let sum = 0;
  let counted = 0;
  let skipped = 0;
  for (const row of rows) {
    const created = parseDate(row?.createdAt);
    const closed = parseDate(row?.closedAt);
    if (created == null || closed == null || closed < created) {
      skipped += 1;
      continue;
    }
    sum += (closed - created) / MS_PER_DAY;
    counted += 1;
  }
  return {
    avgDays: counted > 0 ? Math.round((sum / counted) * 10) / 10 : null,
    counted,
    skipped,
  };
}

/** Подпись для KPI: без данных — честное «—», иначе дни с правильным падежом. */
export function formatDays(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  // Дробное значение («4,5») в русском всегда требует «дня», а не «дней».
  if (!Number.isInteger(rounded)) {
    return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(rounded)} дня`;
  }
  const whole = Math.round(rounded);
  const mod10 = whole % 10;
  const mod100 = whole % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? "день"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "дня"
        : "дней";
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(rounded)} ${word}`;
}
