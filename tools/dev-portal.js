// Локальная заглушка прокси портала — только для проверки приложения без живого ключа.
// Запуск: node tools/dev-portal.js 4001
import http from "node:http";

const PORT = Number(process.argv[2] || 4001);
const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
};

const stages = {
  0: [
    { statusId: "NEW", name: "Новая", sort: 10, semanticId: "P" },
    { statusId: "PREPARATION", name: "Подготовка документов", sort: 20, semanticId: "P" },
    { statusId: "PREPAYMENT_INVOICE", name: "Выставлен счёт", sort: 30, semanticId: "P" },
    { statusId: "WON", name: "Сделка успешна", sort: 40, semanticId: "S" },
    { statusId: "LOSE", name: "Сделка провалена", sort: 50, semanticId: "F" },
  ],
  7: [
    { statusId: "C7:NEW", name: "Заявка", sort: 10, semanticId: "P" },
    { statusId: "C7:WON", name: "Клиент согласован", sort: 20, semanticId: "S" },
    { statusId: "C7:LOSE", name: "Отказ", sort: 30, semanticId: "F" },
  ],
};

const aggregateByFunnel = {
  all: [
    { stageId: "NEW", count: 18, sum: 1_240_000 },
    { stageId: "PREPARATION", count: 11, sum: 980_000 },
    { stageId: "PREPAYMENT_INVOICE", count: 6, sum: 640_000 },
    { stageId: "WON", count: 14, sum: 3_120_000 },
    { stageId: "LOSE", count: 9, sum: 410_000 },
    { stageId: "C7:NEW", count: 7, sum: 320_000 },
    { stageId: "C7:WON", count: 5, sum: 870_000 },
    { stageId: "C7:LOSE", count: 3, sum: 90_000 },
  ],
  0: [
    { stageId: "NEW", count: 18, sum: 1_240_000 },
    { stageId: "PREPARATION", count: 11, sum: 980_000 },
    { stageId: "PREPAYMENT_INVOICE", count: 6, sum: 640_000 },
    { stageId: "WON", count: 14, sum: 3_120_000 },
    { stageId: "LOSE", count: 9, sum: 410_000 },
  ],
  7: [
    { stageId: "C7:NEW", count: 7, sum: 320_000 },
    { stageId: "C7:WON", count: 5, sum: 870_000 },
    { stageId: "C7:LOSE", count: 3, sum: 90_000 },
  ],
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname.replace(/^\/v1/, "");
  if (!req.headers["x-api-key"]) return json(res, 401, { success: false, error: { code: "MISSING_API_KEY", message: "no key" } });

  if (path === "/me") {
    return json(res, 200, {
      success: true,
      data: { type: "vibe_app_", portal: "example.bitrix24.ru", currentUser: { bitrixUserId: "17", name: "Олеся", lastName: "Старжинская", secondName: "Викторовна", isAdmin: false } },
    });
  }
  if (path === "/deal-categories") {
    return json(res, 200, {
      success: true,
      data: [{ id: 7, name: "Воронка «Партнёры»", sort: 200, isLocked: false }],
      meta: { hasMore: false },
    });
  }
  if (path === "/currencies") {
    return json(res, 200, {
      success: true,
      data: [
        { id: "BYN", base: true, fullName: "Белорусский рубль", decimals: 2 },
        { id: "USD", base: false, fullName: "Доллар США", decimals: 2 },
      ],
      meta: { hasMore: false },
    });
  }
  if (path === "/users") {
    return json(res, 200, {
      success: true,
      data: [
        { id: 17, name: "Олеся", lastName: "Старжинская", secondName: "Викторовна", active: true },
        { id: 1, name: "Платон", lastName: "Демизюк", secondName: "", active: true },
      ],
      meta: { hasMore: false },
    });
  }
  if (path === "/deals/search") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      json(res, 200, {
        success: true,
        data: [
          { id: 1, createdAt: "2026-01-01T00:00:00Z", closedAt: "2026-01-11T00:00:00Z" },
          { id: 2, createdAt: "2026-02-01T00:00:00Z", closedAt: "2026-02-05T00:00:00Z" },
        ],
        meta: { hasMore: false },
      });
    });
    return;
  }
  if (path === "/statuses/search") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const filter = JSON.parse(body || "{}").filter || {};
      const entityId = String(filter.entityId || "DEAL_STAGE");
      const id = entityId.split("_")[2];
      json(res, 200, { success: true, data: stages[id ?? "0"] || [] });
    });
    return;
  }
  if (path === "/deals/aggregate") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const filter = JSON.parse(body || "{}").filter || {};
      const groups = aggregateByFunnel[filter.categoryId ?? "all"] || [];
      json(res, 200, {
        success: true,
        data: {
          count: groups.reduce((a, g) => a + g.count, 0),
          sum: groups.reduce((a, g) => a + g.sum, 0),
          currency: "RUB",
          groups,
          meta: { recordsProcessed: groups.reduce((a, g) => a + g.count, 0), truncated: false },
        },
      });
    });
    return;
  }
  return json(res, 404, { success: false, error: { code: "ROUTE_NOT_FOUND", message: path } });
});

server.listen(PORT, () => console.log(`dev portal stub on ${PORT}`));
