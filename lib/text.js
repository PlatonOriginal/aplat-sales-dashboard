// Кириллица приходит двумя путями и ломается по-разному:
//  - X-Vibe-User-Name-Encoded — percent-encoded UTF-8 (декодируем decodeURIComponent);
//  - заголовки/JSON, где UTF-8 байты были прочитаны как Latin-1 (mojibake вида «РРёС‚Р°РЅ»).

const MOJIBAKE = /[\u00C0-\u00FF\u0080-\u00BF]{2,}/;

/** Похоже ли на UTF-8, прочитанный как Latin-1. */
export function looksLikeLatin1Mojibake(value) {
  if (typeof value !== "string" || !value) return false;
  if (!MOJIBAKE.test(value)) return false;
  // Если строка уже содержит нормальную кириллицу — портить её не нужно.
  if (/[\u0400-\u04FF]/.test(value)) return false;
  try {
    const decoded = Buffer.from(value, "latin1").toString("utf8");
    // Замена U+FFFD означает, что байты не были валидным UTF-8 — оставляем как есть.
    return !decoded.includes("\uFFFD") && decoded !== value;
  } catch {
    return false;
  }
}

/** Чинит mojibake, если он есть; иначе возвращает значение без изменений. */
export function fixMojibake(value) {
  if (typeof value !== "string") return value;
  return looksLikeLatin1Mojibake(value) ? Buffer.from(value, "latin1").toString("utf8") : value;
}

/** Безопасно декодирует percent-encoding; при ошибке возвращает исходную строку. */
export function safeDecodeURIComponent(value) {
  if (typeof value !== "string" || !value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Имя сотрудника из заголовков шлюза: Encoded приоритетнее, иначе raw + починка mojibake. */
export function nameFromHeaders(headers = {}) {
  const encoded = headers["x-vibe-user-name-encoded"];
  if (typeof encoded === "string" && encoded.trim()) {
    const decoded = safeDecodeURIComponent(encoded.trim());
    return fixMojibake(decoded).trim();
  }
  const raw = headers["x-vibe-user-name"];
  if (typeof raw === "string" && raw.trim()) {
    return fixMojibake(raw).trim();
  }
  return "";
}

/** Собирает ФИО из полей пользователя портала, починив кодировку в каждом. */
export function personName(person) {
  const { name, lastName, secondName } = person || {};
  return [fixMojibake(lastName), fixMojibake(name), fixMojibake(secondName)]
    .filter((part) => typeof part === "string" && part.trim())
    .join(" ")
    .trim();
}
