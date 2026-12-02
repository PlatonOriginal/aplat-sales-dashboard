// Фронт говорит только со своим BFF (/api/*). Ключ и токен сессии в браузер не попадают.

const state = {
  period: "month",
  from: "",
  to: "",
  categoryId: "all",
  responsibleId: "all",
  currency: "",
  baseCurrency: null,
  multipleCurrencies: false,
  loading: false,
  pendingReload: false,
};

const el = (id) => document.getElementById(id);
const numberFmt = new Intl.NumberFormat("ru-RU");

function fmtMoney(value, { compact = false } = {}) {
  return fmtMoneyWith(value, state.baseCurrency, { compact });
}

function fmtMoneyWith(value, currency, { compact = false } = {}) {
  const n = Number(value) || 0;
  const options = {
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 0,
  };
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat("ru-RU", { ...options, style: "currency", currency }).format(n);
    } catch {
      /* неизвестный код валюты — показываем число */
    }
  }
  return new Intl.NumberFormat("ru-RU", options).format(n);
}

function fmtDays(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const rounded = Math.round(Number(value) * 10) / 10;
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

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function monthStartIso() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
}

function setNotice(text, isError = false) {
  const node = el("notice");
  if (!text) {
    node.hidden = true;
    node.textContent = "";
    return;
  }
  node.hidden = false;
  node.classList.toggle("is-error", Boolean(isError));
  node.textContent = text;
}

const KPI_IDS = ["kpiAmount", "kpiDeals", "kpiAvg", "kpiConversion", "kpiDuration"];

function setLoading(isLoading) {
  state.loading = isLoading;
  el("refreshBtn").classList.toggle("is-busy", isLoading);
  for (const id of KPI_IDS) {
    const node = el(id);
    if (!node) continue;
    if (isLoading && !node.dataset.filled) node.classList.add("skeleton");
    else node.classList.remove("skeleton");
  }
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    cache: "no-store",
    ...options,
    headers: options.headers || {},
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    // Ошибку может вернуть наш сервер ({error:"текст", kind}) или шлюз
    // ({error:{code, message}}) — приводим оба вида к строке, чтобы в интерфейс
    // не попадало «[object Object]».
    const raw = body?.error;
    const message =
      typeof raw === "string"
        ? raw
        : raw?.message || raw?.code || body?.message || `Ошибка ${res.status}`;
    const error = new Error(message);
    error.kind = body?.kind || (typeof raw === "object" ? raw?.code : null) || null;
    error.status = res.status;
    throw error;
  }
  return body;
}

function describeError(err) {
  const kind = err?.kind || "";
  if (kind === "no_session" || kind === "session_invalid" || kind === "BH_LOGIN_REQUIRED" || err?.status === 401) {
    return "Откройте приложение из меню Битрикс24 — сессия сотрудника не найдена или истекла.";
  }
  if (err?.status === 403) {
    return "Недостаточно прав: у вашей учётной записи нет доступа к этим данным. Уточните права у администратора портала.";
  }
  return err?.message || "Не удалось получить данные";
}

function initials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "—";
  const first = parts[0][0] || "";
  const second = parts.length > 1 ? parts[parts.length - 1][0] || "" : "";
  return (first + second).toUpperCase();
}

function stagesWord(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "стадия";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "стадии";
  return "стадий";
}

function renderUser(user) {
  if (!user) return;
  el("userName").textContent = user.name || "Сотрудник";
  el("userInitials").textContent = initials(user.name);
  el("userRole").textContent = user.role === "ADMIN" ? "Администратор портала" : "Сотрудник портала";
  el("userChip").hidden = false;
}

function setPortalLink(domain) {
  if (!domain) return;
  const link = el("portalLink");
  link.href = `https://${domain}/crm/deal/`;
  link.hidden = false;
}

function fillSelect(select, options, current) {
  select.replaceChildren();
  for (const option of options) {
    const node = document.createElement("option");
    node.value = String(option.value);
    node.textContent = option.label;
    select.append(node);
  }
  select.value = options.some((o) => String(o.value) === String(current)) ? String(current) : String(options[0]?.value ?? "");
}

function renderFunnels(funnels) {
  const options = [{ value: "all", label: "Все воронки" }];
  for (const funnel of funnels) {
    const count = funnel.stages?.length ?? 0;
    options.push({
      value: funnel.id,
      label: count ? `${funnel.name} · ${count} ${stagesWord(count)}` : funnel.name,
    });
  }
  fillSelect(el("funnelSelect"), options, state.categoryId);
  state.categoryId = el("funnelSelect").value;
}

function renderUsers(users) {
  const options = [{ value: "all", label: "Все сотрудники" }];
  for (const user of users) options.push({ value: user.id, label: user.name });
  fillSelect(el("responsibleSelect"), options, state.responsibleId);
  state.responsibleId = el("responsibleSelect").value;
}

function renderCurrency(currency) {
  state.baseCurrency = currency?.base || null;
  state.multipleCurrencies = Boolean(currency?.multiple);
  const list = (currency?.list || []).filter((c) => /^[A-Z]{3}$/.test(String(c.id)));
  const block = el("currencyBlock");
  const select = el("currencySelect");
  if (list.length > 1) {
    const options = list.map((c) => ({ value: c.id, label: c.isBase ? `${c.id} · базовая` : c.id }));
    fillSelect(select, options, state.currency || state.baseCurrency || options[0].value);
    state.currency = select.value;
    block.hidden = false;
  } else {
    block.hidden = true;
    state.currency = state.baseCurrency || list[0]?.id || "";
  }
}

function stageRow(stage, maxDeals) {
  const row = document.createElement("div");
  row.className = "stage";
  row.dataset.semantic = stage.semantic;

  const name = document.createElement("span");
  name.className = "stage-name";
  name.textContent = stage.name;
  name.title = stage.name;

  const bar = document.createElement("span");
  bar.className = "stage-bar";
  const fill = document.createElement("span");
  fill.className = "stage-fill";
  const share = maxDeals > 0 ? Math.max((stage.deals / maxDeals) * 100, stage.deals > 0 ? 3 : 0) : 0;
  fill.style.width = `${share}%`;
  bar.append(fill);

  const numbers = document.createElement("span");
  numbers.className = "stage-numbers";
  const deals = document.createElement("b");
  deals.textContent = numberFmt.format(stage.deals);
  const amount = document.createTextNode(` · ${fmtMoney(stage.amount, { compact: true })}`);
  numbers.append(deals, amount);

  row.append(name, bar, numbers);
  return row;
}

function renderStats(payload) {
  const { stats, period, funnel, meta } = payload;
  if (payload.currency) renderCurrency(payload.currency);

  const kpis = {
    kpiAmount: fmtMoney(stats.amount),
    kpiDeals: numberFmt.format(stats.deals),
    kpiAvg: fmtMoney(stats.avgDeal),
    kpiConversion: `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(stats.conversion)} %`,
    kpiDuration: fmtDays(stats.duration?.avgDays),
  };
  for (const [id, value] of Object.entries(kpis)) {
    const node = el(id);
    node.textContent = value;
    node.dataset.filled = "1";
  }

  const activeCurrency = stats.currency || state.baseCurrency;
  const currencyNote = activeCurrency ? ` · ${activeCurrency}` : "";
  el("kpiAmountHint").textContent = `${period.label}${currencyNote}`;
  el("kpiDealsHint").textContent = period.label;
  el("kpiAvgHint").textContent = `сумма / количество${currencyNote}`;
  el("kpiConversionHint").textContent = `успешные ${numberFmt.format(stats.won.deals)} из закрытых ${numberFmt.format(
    stats.won.deals + stats.lost.deals,
  )}`;
  const durationHint = stats.duration?.counted
    ? `по ${numberFmt.format(stats.duration.counted)} ${
        stats.duration.counted % 10 === 1 && stats.duration.counted % 100 !== 11
          ? "закрытой сделке"
          : "закрытым сделкам"
      }`
    : "нет закрытых сделок за период";
  el("kpiDurationHint").textContent = durationHint;

  el("funnelCaption").textContent = funnel.name;
  el("summaryCaption").textContent = state.multipleCurrencies && activeCurrency ? `в ${activeCurrency}` : "";

  const list = el("stageList");
  list.replaceChildren();
  const maxDeals = stats.stages.reduce((max, stage) => Math.max(max, stage.deals), 0);
  for (const stage of stats.stages) list.append(stageRow(stage, maxDeals));
  el("stageEmpty").hidden = stats.stages.length > 0 && stats.deals > 0;

  el("sumWonDeals").textContent = `${numberFmt.format(stats.won.deals)} шт.`;
  el("sumWonAmount").textContent = fmtMoney(stats.won.amount);
  el("sumLostDeals").textContent = `${numberFmt.format(stats.lost.deals)} шт.`;
  el("sumLostAmount").textContent = fmtMoney(stats.lost.amount);
  el("sumOpenDeals").textContent = `${numberFmt.format(stats.open.deals)} шт.`;
  el("sumOpenAmount").textContent = fmtMoney(stats.open.amount);

  // Сделки, чью стадию не удалось классифицировать, показываем отдельно:
  // иначе они молча попадали бы в «В работе».
  const unknown = stats.unknown || { deals: 0, amount: 0 };
  el("sumUnknownRow").hidden = unknown.deals === 0;
  el("sumUnknownDeals").textContent = `${numberFmt.format(unknown.deals)} шт.`;
  el("sumUnknownAmount").textContent = fmtMoney(unknown.amount);

  const durationBlock = el("durationBlock");
  durationBlock.hidden = stats.deals === 0;
  el("durationValue").textContent = fmtDays(stats.duration?.avgDays);
  el("durationHint").textContent = stats.duration?.truncated
    ? `${durationHint} · оценка по последним 500 сделкам периода`
    : durationHint;

  // Неполные данные: помечаем зависимые показатели, а не выдаём их за полные.
  const partial = stats.partial || {
    any: Boolean(stats.truncated),
    aggregate: Boolean(stats.truncated),
    stages: false,
  };
  el("truncatedNote").hidden = !partial.any;
  el("truncatedNote").textContent = partial.stages
    ? "Справочник стадий получен не полностью: часть сделок не классифицирована и показана отдельной строкой. Показатели по стадиям могут быть неполными."
    : "Период слишком широкий: портал посчитал только часть сделок. Сузьте период, чтобы цифры были точными.";
  if (partial.aggregate) {
    el("kpiAmountHint").textContent = `${period.label}${currencyNote} · по частичной выборке`;
    el("kpiAvgHint").textContent = `сумма / количество${currencyNote} · по частичной выборке`;
  }

  const updated = meta?.updatedAt ? new Date(meta.updatedAt) : null;
  el("updatedAt").textContent = updated
    ? `Обновлено ${updated.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`
    : "Данные обновлены";
  el("staleHint").textContent = meta?.stale ? "показаны данные из кэша, обновление идёт" : "";
  if (meta?.portalDomain) setPortalLink(meta.portalDomain);
}

async function loadStats() {
  // Если пользователь меняет фильтр, пока идёт запрос, — запоминаем и повторяем
  // после ответа, иначе последний выбор молча теряется.
  if (state.loading) {
    state.pendingReload = true;
    return;
  }
  state.pendingReload = false;
  setNotice("");
  setLoading(true);

  const params = new URLSearchParams({ period: state.period });
  if (state.period === "custom") {
    params.set("from", state.from);
    params.set("to", state.to);
  }
  if (state.categoryId !== "all") params.set("categoryId", state.categoryId);
  if (state.responsibleId !== "all") params.set("responsibleId", state.responsibleId);
  if (state.currency) params.set("currency", state.currency);
  params.set("_", String(Date.now()));

  try {
    const [stats, recent] = await Promise.all([
      api(`/api/stats?${params.toString()}`),
      api(`/api/recent?${params.toString()}`).catch((err) => ({ error: err })),
    ]);
    renderStats(stats);
    if (recent && !recent.error) renderRecent(recent, stats.meta);
  } catch (err) {
    clearData();
    setNotice(describeError(err), true);
    el("updatedAt").textContent = "Данные не получены";
    el("staleHint").textContent = "";
  } finally {
    setLoading(false);
    if (state.pendingReload) loadStats();
  }
}

// После отказа в доступе прежние цифры показывать нельзя — очищаем экран.
function clearData() {
  for (const id of KPI_IDS) {
    const node = el(id);
    node.textContent = "—";
    node.dataset.filled = "";
  }
  el("stageList").replaceChildren();
  el("recentList").replaceChildren();
  el("stageEmpty").hidden = true;
  el("recentEmpty").hidden = true;
  el("recentCaption").textContent = "";
  for (const id of ["sumWonDeals", "sumWonAmount", "sumLostDeals", "sumLostAmount", "sumOpenDeals", "sumOpenAmount"]) {
    el(id).textContent = "—";
  }
  el("durationBlock").hidden = true;
  el("sumUnknownRow").hidden = true;
  el("truncatedNote").hidden = true;
}

function renderRecent(payload, meta) {
  const list = el("recentList");
  list.replaceChildren();
  const deals = payload.deals || [];
  const domain = meta?.portalDomain || null;

  for (const deal of deals) {
    const row = document.createElement("li");
    row.className = "recent-row";

    const titleCell = document.createElement("span");
    titleCell.className = "recent-title";
    titleCell.title = deal.title;
    if (domain && deal.id) {
      const link = document.createElement("a");
      link.href = `https://${domain}/crm/deal/details/${deal.id}/`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = deal.title;
      titleCell.append(link);
    } else {
      titleCell.textContent = deal.title;
    }
    if (deal.createdAt) {
      const date = new Date(deal.createdAt);
      if (!Number.isNaN(date.getTime())) {
        const dateNode = document.createElement("span");
        dateNode.className = "recent-date";
        dateNode.textContent = date.toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" });
        titleCell.append(dateNode);
      }
    }

    const stage = document.createElement("span");
    stage.className = "recent-stage";
    stage.textContent = deal.stageName;
    stage.title = deal.stageName;

    const owner = document.createElement("span");
    owner.className = "recent-owner";
    owner.textContent = deal.responsibleName || "—";
    owner.title = deal.responsibleName || "";

    const amount = document.createElement("span");
    amount.className = "recent-amount";
    amount.textContent = fmtMoneyWith(deal.amount, deal.currency || state.baseCurrency);

    row.append(titleCell, stage, owner, amount);
    list.append(row);
  }

  el("recentEmpty").hidden = deals.length > 0;
  const caption = payload.meta?.hasMore ? `последние ${deals.length}` : `${deals.length} из ${deals.length}`;
  el("recentCaption").textContent = deals.length ? caption : "";
}

async function loadFilters() {
  try {
    const payload = await api("/api/filters");
    renderUsers(payload.users || []);
    renderCurrency(payload.currency || {});
  } catch (err) {
    setNotice(describeError(err), true);
  }
}

async function loadFunnels() {
  try {
    renderFunnels((await api("/api/funnels")).funnels || []);
  } catch (err) {
    setNotice(describeError(err), true);
  }
}

function selectPeriod(period) {
  state.period = period;
  for (const chip of el("periodChips").querySelectorAll(".chip")) {
    chip.setAttribute("aria-pressed", String(chip.dataset.period === period));
  }
  el("customRange").hidden = period !== "custom";
}

function bindEvents() {
  el("periodChips").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    selectPeriod(chip.dataset.period);
    if (chip.dataset.period === "custom") {
      if (!el("dateFrom").value) el("dateFrom").value = monthStartIso();
      if (!el("dateTo").value) el("dateTo").value = todayIso();
      el("dateFrom").focus();
      return;
    }
    loadStats();
  });

  el("applyRange").addEventListener("click", () => {
    const from = el("dateFrom").value;
    const to = el("dateTo").value;
    if (!from || !to) return setNotice("Укажите обе даты периода", true);
    if (from > to) return setNotice("Дата начала позже даты окончания", true);
    state.from = from;
    state.to = to;
    loadStats();
  });

  el("funnelSelect").addEventListener("change", (event) => {
    state.categoryId = event.target.value;
    loadStats();
  });

  el("responsibleSelect").addEventListener("change", (event) => {
    state.responsibleId = event.target.value;
    loadStats();
  });

  el("currencySelect").addEventListener("change", (event) => {
    state.currency = event.target.value;
    loadStats();
  });

  el("refreshBtn").addEventListener("click", () => {
    loadFunnels();
    loadFilters();
    loadStats();
  });
}

async function boot() {
  bindEvents();
  selectPeriod(state.period);
  el("dateFrom").value = monthStartIso();
  el("dateTo").value = todayIso();

  try {
    const session = await api("/api/session");
    renderUser(session.user);
    setPortalLink(session.portalDomain);
  } catch (err) {
    setNotice(describeError(err), true);
    setLoading(false);
    return;
  }

  await Promise.all([loadFunnels(), loadFilters()]);
  await loadStats();
}

void boot();
