// Сотрудники для фильтра «Ответственный».
import { portalRequest } from "./portal.js";
import { fixMojibake } from "./text.js";

export function personLabel(row) {
  const parts = [fixMojibake(row?.lastName), fixMojibake(row?.name), fixMojibake(row?.secondName)]
    .filter((part) => typeof part === "string" && part.trim())
    .map((part) => part.trim());
  return parts.join(" ") || (row?.id ? `Сотрудник ${row.id}` : "");
}

export async function fetchUsers(session) {
  const rows = [];
  let offset = 0;
  for (let page = 0; page < 10; page += 1) {
    const data = await portalRequest(`/users?limit=200&offset=${offset}&select=id,name,lastName,secondName,active`, {
      session,
    });
    const items = Array.isArray(data) ? data : data?.items ?? [];
    rows.push(...items);
    if (!data?.meta?.hasMore || items.length === 0) break;
    offset += items.length;
  }

  return rows
    .filter((row) => row && row.active !== false)
    .map((row) => ({ id: Number(row.id), name: personLabel(row) }))
    .filter((user) => Number.isInteger(user.id) && user.name)
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}
