"use strict";

// ---------- small helpers ----------
const $ = (sel) => document.querySelector(sel);
const view = $("#view");

// Build an element: h("p", {class: "x", onclick: fn}, "text", childNode, ...)
function h(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
  return node;
}
const link = (text, url, cls) => h("a", { href: /^https?:\/\//.test(url) ? url : "#", target: "_blank", rel: "noopener", class: cls }, text);

// Everything the app remembers lives in this browser only (localStorage).
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem("stocktalks." + key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem("stocktalks." + key, JSON.stringify(value)); } catch { /* private mode */ }
  },
};
const KEYS = ["seen", "follow", "notes", "rate", "scen", "journal"];

// Language: English or Spanish. Every piece of interface text is written as L("English", "Español").
const lang = store.get("lang", null) || ((navigator.language || "en").toLowerCase().startsWith("es") ? "es" : "en");
const L = (en, es) => (lang === "es" ? es : en);
document.documentElement.lang = lang;
const seen = new Set(store.get("seen", []));
const follow = new Set(store.get("follow", []));

function money(v) {
  if (v == null) return "–";
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  if (a >= 1e12) return sign + "$" + (a / 1e12).toFixed(2) + "T";
  if (a >= 1e9) return sign + "$" + (a / 1e9).toFixed(a >= 1e10 ? 0 : 1) + "B";
  if (a >= 1e6) return sign + "$" + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + "M";
  return sign + "$" + Math.round(a / 1e3) + "K";
}
const pct = (v, plus) => v == null ? "–" : (v < 0 ? "−" : plus ? "+" : "") + Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0) + "%";
const num = (v, d = 1) => v == null ? "–" : v.toFixed(d);
const growthOf = (c) => c.g_q ?? c.g_fy;

// ---------- data ----------
let DB = { companies: [], industries: [] }, WEEK = { discover: [], focus: [], n: 0 }, LES = { modules: [], cases: [] };
let byT = {}, byInd = {};
let tab = "today";
const screen = { ind: "", q: "", sort: "score", only: "" };

const TABS = [["today", L("📅 Today", "📅 Hoy")], ["learn", L("🎓 Learn", "🎓 Aprender")], ["industries", L("🏭 Industries", "🏭 Industrias")], ["screener", L("🔎 Screener", "🔎 Filtro")], ["mine", L("⭐ My list", "⭐ Mi lista")]];
const ROUTINE = [
  { name: L("Sun", "Dom"), title: L("Review your week", "Repasa tu semana"), min: 15, text: L("Look back at what you studied, test yourself, and check how your earlier predictions are doing.", "Repasa lo que estudiaste, ponte a prueba y revisa cómo van tus predicciones anteriores.") },
  { name: L("Mon", "Lun"), title: L("Discover five unfamiliar companies", "Descubre cinco empresas desconocidas"), min: 20, text: L("Five companies you probably have not heard of. Three were found by searching this year's SEC filings for industry keywords. Read what each one does and follow the ones that make you curious.", "Cinco empresas de las que probablemente no has oído hablar. Tres se encontraron buscando palabras clave de cada industria en los documentos presentados este año ante la SEC (el regulador de valores de EE. UU.). Lee qué hace cada una y sigue las que te den curiosidad.") },
  { name: L("Tue", "Mar"), title: L("Study one company's business model", "Estudia el modelo de negocio de una empresa"), min: 30, text: L("Answer the ten questions about this week's company in your own words. Its annual report (10-K) has a section called “Business” that answers most of them.", "Responde con tus propias palabras las diez preguntas sobre la empresa de esta semana. Su informe anual (10-K) tiene una sección llamada “Business” que responde la mayoría.") },
  { name: L("Wed", "Mié"), title: L("Analyze its financial statements", "Analiza sus estados financieros"), min: 30, text: L("Read five years of figures: is revenue growing, are margins improving, does it generate cash, and is the share count rising?", "Lee cinco años de cifras: ¿crecen los ingresos?, ¿mejoran los márgenes?, ¿genera efectivo?, ¿aumenta el número de acciones?") },
  { name: L("Thu", "Jue"), title: L("Study competitors and industry trends", "Estudia a los competidores y las tendencias de la industria"), min: 30, text: L("Compare the company with others in its industry and read this week's industry headlines.", "Compara la empresa con otras de su industria y lee los titulares de la semana.") },
  { name: L("Fri", "Vie"), title: L("Evaluate its potential and risks", "Evalúa su potencial y sus riesgos"), min: 30, text: L("Go through the twelve factors, write bull, base and bear scenarios, and record your verdict in the journal.", "Recorre los doce factores, arma los escenarios optimista, base y pesimista, y anota tu veredicto en el diario.") },
  { name: L("Sat", "Sáb"), title: L("Study a historical investment", "Estudia una inversión histórica"), min: 60, text: L("One famous success or failure, and what its numbers were showing at the time.", "Un éxito o fracaso famoso, y lo que mostraban sus números en ese momento.") },
];
const TEN = [
  L("What does the company sell?", "¿Qué vende la empresa?"), L("What problem does it solve?", "¿Qué problema resuelve?"),
  L("Who are its customers?", "¿Quiénes son sus clientes?"), L("How does it generate revenue?", "¿Cómo genera ingresos?"),
  L("Who are its competitors?", "¿Quiénes son sus competidores?"), L("Why would customers choose its products?", "¿Por qué los clientes elegirían sus productos?"),
  L("How large is its potential market?", "¿Qué tan grande es su mercado potencial?"),
  L("Can the business expand without proportionally increasing its costs?", "¿Puede el negocio crecer sin aumentar sus costos en la misma proporción?"),
  L("What could cause the business to fail?", "¿Qué podría hacer fracasar al negocio?"),
  L("Where could the company be in five years?", "¿Dónde podría estar la empresa en cinco años?"),
];
const PARTS = [["growth", L("Revenue growth", "Crecimiento de ingresos")], ["profit", L("Profitability", "Rentabilidad")], ["health", L("Financial health", "Salud financiera")], ["dilution", L("Share dilution", "Dilución de acciones")], ["value", L("Valuation", "Valoración")]];

// ---------- lesson cards ----------
function shuffled(list, seedText) {
  // Same order every time for the same card, so answers do not jump around.
  let seed = [...seedText].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function quizBox(card) {
  const right = card.quiz.answers[0];
  const box = h("div", { class: "quiz" }, h("div", { class: "q" }, "❓ " + card.quiz.q));
  for (const answer of shuffled(card.quiz.answers, card.id)) {
    const b = h("button", { onclick: () => {
      b.classList.add(answer === right ? "right" : "wrong");
      b.textContent = (answer === right ? "✅ " : "❌ ") + answer;
      if (answer === right) markSeen(card.id);
    } }, answer);
    box.append(b);
  }
  return box;
}

function markSeen(id) {
  if (seen.has(id)) return;
  seen.add(id);
  store.set("seen", [...seen]);
  updateCount();
}

function lessonCard(card, label, withButton) {
  const node = h("article", { class: "card" }, h("div", { class: "tag" }, label), h("h3", {}, card.title));
  if (card.sides) {
    for (const s of card.sides) node.append(h("div", { class: "side" }, h("h4", {}, s.name), h("p", {}, s.text)));
    if (card.sum) node.append(h("div", { class: "sum" }, card.sum));
  } else {
    node.append(h("p", {}, card.text));
    if (card.example) node.append(h("p", { class: "example" }, card.example));
    if (card.key) node.append(h("p", { class: "key" }, card.key));
  }
  if (card.quiz) node.append(quizBox(card));
  if (withButton) {
    const b = h("button", { class: "pill" + (seen.has(card.id) ? " on" : ""), onclick: () => {
      markSeen(card.id);
      b.className = "pill on";
      b.textContent = L("✅ Learned", "✅ Aprendida");
    } }, seen.has(card.id) ? L("✅ Learned", "✅ Aprendida") : L("Got it", "Entendido"));
    node.append(h("div", { class: "actions" }, b));
  }
  return node;
}

const allLessons = () => LES.modules.flatMap((m, i) => m.cards.map((card) => ({ card, label: `${m.emoji} ${L("Module", "Módulo")} ${i + 1} · ${m.title}` })));

function updateCount() {
  const total = allLessons().length;
  $("#streak").textContent = total ? `🎓 ${allLessons().filter((l) => seen.has(l.card.id)).length}/${total}` : "";
}

// ---------- company pieces ----------
function scorePill(c) {
  const s = c.score.total;
  return h("span", { class: "score" + (s == null ? "" : s >= 70 ? " hi" : s < 40 ? " lo" : ""), title: L("Score from 0 to 100, from the company's reported figures", "Puntuación de 0 a 100, según las cifras que publicó la empresa") }, s == null ? L("n/a", "s/d") : String(s));
}

function sparkline(c) {
  const v = c.spark || [];
  if (v.length < 5) return null;
  const lo = Math.min(...v), hi = Math.max(...v), W = 300, H = 44;
  const pts = v.map((p, i) => `${(i / (v.length - 1) * W).toFixed(1)},${(H - 3 - (p - lo) / (hi - lo || 1) * (H - 6)).toFixed(1)}`).join(" ");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", "spark");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", L(`Share price over the last year, from $${lo.toFixed(2)} to $${hi.toFixed(2)}`, `Precio de la acción en el último año, de $${lo.toFixed(2)} a $${hi.toFixed(2)}`));
  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.setAttribute("points", pts);
  line.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(line);
  return svg;
}

const stat = (label, value, title) => h("div", { class: "stat", title }, h("b", {}, value), h("span", {}, label));

function statRow(c) {
  return h("div", { class: "stats" },
    stat(L("Growth", "Crecimiento"), pct(growthOf(c), true), L("Revenue, latest quarter against the same quarter a year earlier", "Ingresos del último trimestre frente al mismo trimestre del año anterior")),
    stat(L("Gross margin", "Margen bruto"), pct(c.gm), L("Share of sales left after the direct cost of the product", "Parte de las ventas que queda después del costo directo del producto")),
    stat(L("Price ÷ sales", "Precio ÷ ventas"), c.ps == null ? "–" : num(c.ps) + "×", L("Market value divided by the last twelve months of sales", "Valor de mercado dividido entre las ventas de los últimos doce meses")),
    stat(L("Market value", "Valor de mercado"), money(c.mcap)),
    stat(L("1 year", "1 año"), pct(c.r1y, true), L("Share price change over one year", "Cambio del precio de la acción en un año")));
}

function flagList(c, limit) {
  const items = [...c.score.bad.map((t) => ["bad", t]), ...c.score.good.map((t) => ["good", t])].slice(0, limit || 99);
  return items.length ? h("ul", { class: "flags" }, items.map(([k, t]) => h("li", { class: k }, t))) : null;
}

function followButton(c) {
  const b = h("button", { class: "pill" + (follow.has(c.t) ? " on" : ""), onclick: () => {
    follow.has(c.t) ? follow.delete(c.t) : follow.add(c.t);
    store.set("follow", [...follow]);
    b.className = "pill" + (follow.has(c.t) ? " on" : "");
    b.textContent = follow.has(c.t) ? L("⭐ Following", "⭐ Siguiendo") : L("☆ Follow", "☆ Seguir");
  } }, follow.has(c.t) ? L("⭐ Following", "⭐ Siguiendo") : L("☆ Follow", "☆ Seguir"));
  return b;
}

function companyHead(c) {
  const ind = byInd[c.ind];
  return h("div", {},
    h("div", { class: "tag" }, `${ind.emoji} ${ind.name}`),
    h("div", { class: "co-head" }, h("h3", {}, c.name), h("span", { class: "ticker" }, c.t), scorePill(c),
      c.new && h("span", { class: "badge", title: L(`Found in SEC filings mentioning “${c.new}”`, `Encontrada en documentos de la SEC que mencionan “${c.new}”`) }, L("NEW FIND", "NUEVO HALLAZGO"))));
}

function companyCard(c) {
  return h("article", { class: "card" }, companyHead(c),
    h("p", {}, c.desc + (c.new || c.found ? L(` · Mentions “${c.new || c.found}” in its SEC filings.`, ` · Menciona “${c.new || c.found}” en sus documentos ante la SEC.`) : "")),
    statRow(c), flagList(c, 3),
    h("div", { class: "actions" }, h("button", { class: "pill primary", onclick: () => openCompany(c.t) }, L("Open study sheet", "Abrir ficha de estudio")), followButton(c)));
}

const EVENT_ICON = { contract: "🤝", results: "📊", dilution: "🧮", people: "👤", alert: "🚨", report: "📄", holder: "🏦", deal: "🔀" };
function eventList(events, withTicker) {
  if (!events.length) return h("p", { class: "muted" }, L("No notable filings in the last 45 days.", "Sin documentos destacados en los últimos 45 días."));
  return h("ul", { class: "events" }, events.map((e) => h("li", {},
    h("time", {}, e.d.slice(5)), (EVENT_ICON[e.k] || "•") + " ",
    withTicker && h("b", {}, e.t + " "), link(e.x, e.u))));
}

function headlineList(items) {
  if (!items || !items.length) return h("p", { class: "muted" }, L("No headlines found this week.", "No se encontraron titulares esta semana."));
  return h("ul", { class: "events" }, items.map((n) => h("li", {}, h("time", {}, n.date.slice(5)), link(n.title, n.url), h("span", { class: "muted" }, " · " + n.source))));
}

// --- Overview
function secOverview(c) {
  const name = encodeURIComponent(c.name);
  const node = h("article", { class: "card" }, companyHead(c), h("p", {}, c.desc),
    h("div", { class: "muted" }, L(`Share price $${num(c.price, 2)} · ${pct(c.off_high)} from its 1-year high`, `Precio de la acción $${num(c.price, 2)} · ${pct(c.off_high)} desde su máximo de 1 año`)), sparkline(c), statRow(c));
  if (c.holders) {
    const change = c.holders.prev ? (c.holders.now / c.holders.prev - 1) * 100 : null;
    node.append(h("p", { class: "muted" }, L(`🏦 About ${c.holders.now.toLocaleString()} funds reported holding it as of ${c.holders.asof} (${pct(change, true)} from the previous quarter). Estimate from a name search of 13F filings.`, `🏦 Unos ${c.holders.now.toLocaleString()} fondos informaron tenerla al ${c.holders.asof} (${pct(change, true)} frente al trimestre anterior). Estimación a partir de una búsqueda por nombre en los informes 13F.`)));
  }
  node.append(h("h4", {}, L("Recent filings", "Documentos recientes")), eventList(c.events));
  if (c.headlines) node.append(h("h4", {}, L("In the news", "En las noticias")), headlineList(c.headlines));
  node.append(h("div", { class: "links" },
    link(L("SEC filings", "Documentos SEC"), `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${c.cik}&type=10-K&dateb=&owner=include&count=40`, "pill small"),
    link("Finviz", `https://finviz.com/quote.ashx?t=${c.t}`, "pill small"),
    link("Stock Analysis", `https://stockanalysis.com/stocks/${c.t.toLowerCase()}/`, "pill small"),
    link("TradingView", `https://www.tradingview.com/symbols/${c.t}/`, "pill small"),
    link(L("Investor relations", "Relación con inversionistas"), `https://www.google.com/search?q=${name}+investor+relations`, "pill small"),
    link(L("Patents", "Patentes"), `https://patents.google.com/?assignee=${name}`, "pill small"),
    link(L("Fund holders (13F)", "Fondos que la tienen (13F)"), `https://www.sec.gov/edgar/search/#/q=%22${name}%22&forms=13F-HR`, "pill small")));
  node.append(h("div", { class: "actions" }, followButton(c)));
  return node;
}

// --- Tuesday: business model
function secBusiness(c) {
  const notes = store.get("notes", {});
  const mine = notes[c.t] || {};
  const peers = DB.companies.filter((p) => p.ind === c.ind && p.t !== c.t).sort((a, b) => (b.mcap || 0) - (a.mcap || 0)).slice(0, 5).map((p) => p.name).join(", ");
  const hints = { 0: c.desc, 4: peers && L("Others in this industry: ", "Otras en esta industria: ") + peers, 6: byInd[c.ind].why, 8: c.score.bad.join(". ") };
  const node = h("article", { class: "card" }, h("div", { class: "tag" }, L("Business model · ", "Modelo de negocio · ") + c.t), h("h3", {}, L("The ten questions", "Las diez preguntas")),
    h("p", { class: "muted" }, L("Write short answers in your own words. They are saved on this device.", "Escribe respuestas cortas con tus propias palabras. Se guardan en este dispositivo.")));
  TEN.forEach((q, i) => {
    const box = h("textarea", { "aria-label": q, placeholder: L("Your answer", "Tu respuesta") });
    box.value = mine[i] || "";
    box.addEventListener("change", () => {
      const all = store.get("notes", {});
      (all[c.t] = all[c.t] || {})[i] = box.value;
      store.set("notes", all);
    });
    node.append(h("div", { class: "factor" }, h("div", { class: "q" }, `${i + 1}. ${q}`), hints[i] && h("div", { class: "ev" }, L("Hint: ", "Pista: ") + hints[i]), box));
  });
  if (c.research) node.append(h("h4", {}, L("Research notes", "Notas de investigación")), ...c.research.split(/\n{2,}/).map((p) => p.startsWith("#") ? h("h4", {}, p.replace(/^#+\s*/, "")) : h("p", {}, p)));
  return node;
}

// --- Wednesday: financial statements
function secFinancials(c) {
  const rows = c.annual.filter((r) => r.rev != null || r.ni != null);
  const node = h("article", { class: "card" }, h("div", { class: "tag" }, L("Financial statements · ", "Estados financieros · ") + c.t), h("h3", {}, L("Five years of figures", "Cinco años de cifras")));
  const revs = rows.filter((r) => r.rev != null && r.rev > 0);
  if (revs.length) {
    const max = Math.max(...revs.map((r) => r.rev));
    node.append(h("div", { class: "muted" }, L("Revenue by fiscal year", "Ingresos por año fiscal")),
      h("div", { class: "bars", role: "img", "aria-label": L("Revenue by fiscal year: ", "Ingresos por año fiscal: ") + revs.map((r) => `${r.fy} ${money(r.rev)}`).join(", ") },
        revs.map((r) => h("div", { class: "b", title: `${r.fy}: ${money(r.rev)}` }, h("span", {}, money(r.rev)), h("i", { style: `height:${Math.max(r.rev / max * 78, 1)}%` })))),
      h("div", { class: "bars-x" }, revs.map((r) => h("span", {}, r.fy.slice(0, 4)))));
  }
  const cell = (v, f) => h("td", { class: v != null && v < 0 ? "neg" : "" }, f ? f(v) : money(v));
  const line = (label, f) => h("tr", {}, h("td", {}, label), rows.map(f));
  node.append(h("div", { class: "scroll" }, h("table", { class: "fin" },
    h("thead", {}, h("tr", {}, h("th", {}, L("Fiscal year ending", "Año fiscal terminado")), rows.map((r) => h("th", {}, r.fy)))),
    h("tbody", {},
      line(L("Revenue", "Ingresos"), (r) => cell(r.rev)),
      line(L("Gross margin", "Margen bruto"), (r) => cell(r.gp != null && r.rev ? r.gp / r.rev * 100 : null, pct)),
      line(L("Operating income", "Ganancia operativa"), (r) => cell(r.op)),
      line(L("Net income", "Ganancia neta"), (r) => cell(r.ni)),
      line(L("Free cash flow", "Flujo de caja libre"), (r) => cell(r.fcf)),
      line(L("Shares (millions)", "Acciones (millones)"), (r) => cell(r.shares, (v) => v == null ? "–" : Math.round(v / 1e6).toLocaleString()))))));
  node.append(h("h4", {}, L(`Last twelve months (to ${c.asof})`, `Últimos doce meses (hasta ${c.asof})`)),
    h("div", { class: "stats" },
      stat(L("Revenue", "Ingresos"), money(c.rev_ttm)), stat(L("Operating margin", "Margen operativo"), pct(c.opm)), stat(L("Free cash flow", "Flujo de caja libre"), money(c.fcf_ttm)),
      stat(L("Cash and investments", "Efectivo e inversiones"), money(c.cash)), stat(L("Debt", "Deuda"), money(c.debt)),
      c.runway != null ? stat(L("Cash runway", "Efectivo para"), c.runway > 120 ? L("10+ yrs", "10+ años") : Math.round(c.runway) + L(" mo", " meses"), L("Cash divided by monthly cash burn", "Efectivo dividido entre el gasto mensual de efectivo")) : stat(L("3-year growth", "Crecimiento 3 años"), pct(c.cagr3, true), L("Compound annual revenue growth over three fiscal years", "Crecimiento anual compuesto de los ingresos en tres años fiscales")),
      stat(L("Share count", "Número de acciones"), pct(c.dilution, true), L("Change in the number of shares over one year", "Cambio en el número de acciones en un año"))),
    h("h4", {}, L("What to notice", "En qué fijarte")), flagList(c) || h("p", { class: "muted" }, L("Nothing unusual in the figures.", "Nada fuera de lo común en las cifras.")));
  if (c.cur !== "USD") node.append(h("p", { class: "muted" }, L(`Reported in ${c.cur}, converted to US dollars at today's rate.`, `Informado en ${c.cur}, convertido a dólares al tipo de cambio de hoy.`)));
  return node;
}

// --- Thursday: competitors and industry
function peerTable(list, me) {
  return h("div", { class: "list" },
    h("div", { class: "lrow head" }, h("span", {}, L("Company", "Empresa")), h("span", {}, L("Score", "Puntos")), h("span", {}, L("Growth", "Crec.")), h("span", {}, L("Margin", "Margen")), h("span", {}, "P/S"), h("span", {}, L("Value", "Valor"))),
    list.map((p) => h("button", { class: "lrow" + (p.t === me ? " me" : ""), onclick: () => openCompany(p.t) },
      h("span", {}, h("b", {}, p.t), h("small", {}, p.name)), h("span", {}, scorePill(p)), h("span", {}, pct(growthOf(p), true)),
      h("span", {}, pct(p.gm)), h("span", {}, p.ps == null ? "–" : num(p.ps, p.ps >= 100 ? 0 : 1)), h("span", {}, money(p.mcap)))));
}

function secPeers(c) {
  const ind = byInd[c.ind];
  const peers = DB.companies.filter((p) => p.ind === c.ind).sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1));
  const top = peers.slice(0, 8);
  if (!top.includes(c)) top.push(c);
  return h("article", { class: "card" }, h("div", { class: "tag" }, L("Competitors and industry · ", "Competidores e industria · ") + c.t), h("h3", {}, `${ind.emoji} ${ind.name}`),
    h("p", {}, ind.why), h("p", { class: "key" }, L("Number to watch: ", "Número a vigilar: ") + ind.metric), h("p", { class: "example" }, L("Main risk: ", "Riesgo principal: ") + ind.risk),
    h("h4", {}, L(`How ${c.t} compares`, `Cómo se compara ${c.t}`)), peerTable(top, c.t),
    h("p", { class: "muted" }, L(`${c.t} ranks ${peers.indexOf(c) + 1} of ${peers.length} by score in this industry. Tap a row to open that company.`, `${c.t} ocupa el puesto ${peers.indexOf(c) + 1} de ${peers.length} por puntuación en esta industria. Toca una fila para abrir esa empresa.`)),
    h("h4", {}, L("This week's industry headlines", "Titulares de la industria esta semana")), headlineList(ind.headlines));
}

// --- Friday: evaluation
function factors(c) {
  const g = growthOf(c), contracts = c.events.filter((e) => e.k === "contract").length;
  return [
    [L("Innovation", "Innovación"), L("Is the company solving an important problem?", "¿La empresa resuelve un problema importante?"), c.desc],
    [L("Market size", "Tamaño del mercado"), L("How big could the demand for its products become?", "¿Qué tan grande podría llegar a ser la demanda de sus productos?"),
      L("Industry: " + byInd[c.ind].name + ". Build your own estimate: customers × yearly spending.", "Industria: " + byInd[c.ind].name + ". Haz tu propia estimación: clientes × gasto anual.")],
    [L("Revenue growth", "Crecimiento de ingresos"), L("Are more customers buying its products every year?", "¿Cada año más clientes compran sus productos?"),
      L(`Latest quarter ${pct(c.g_q, true)}, last fiscal year ${pct(c.g_fy, true)}, three-year average ${pct(c.cagr3, true)}.`, `Último trimestre ${pct(c.g_q, true)}, último año fiscal ${pct(c.g_fy, true)}, promedio de tres años ${pct(c.cagr3, true)}.`)],
    [L("Competitive advantage", "Ventaja competitiva"), L("Why can't another company easily replicate its technology?", "¿Por qué otra empresa no puede copiar fácilmente su tecnología?"),
      L(`Gross margin ${pct(c.gm)}. A high margin that holds for years suggests customers cannot easily switch.`, `Margen bruto ${pct(c.gm)}. Un margen alto que se mantiene durante años sugiere que a los clientes no les resulta fácil cambiarse.`)],
    [L("Management", "Directivos"), L("Can its leadership execute its business plan?", "¿Pueden sus directivos cumplir el plan de negocio?"),
      c.events.some((e) => e.k === "people") ? L("There was an executive or director change in the last 45 days.", "Hubo un cambio de ejecutivo o director en los últimos 45 días.") : L("Compare what management promised a year ago with what happened.", "Compara lo que los directivos prometieron hace un año con lo que pasó.")],
    [L("Financial health", "Salud financiera"), L("Does it have enough money to survive and expand?", "¿Tiene suficiente dinero para sobrevivir y crecer?"),
      L(`Cash ${money(c.cash)}, debt ${money(c.debt)}, free cash flow ${money(c.fcf_ttm)} a year`, `Efectivo ${money(c.cash)}, deuda ${money(c.debt)}, flujo de caja libre ${money(c.fcf_ttm)} al año`) + (c.runway != null ? L(`, about ${Math.round(Math.min(c.runway, 120))} months of cash.`, `, efectivo para unos ${Math.round(Math.min(c.runway, 120))} meses.`) : ".")],
    [L("Profitability", "Rentabilidad"), L("Is there a credible path toward making money?", "¿Hay un camino creíble para llegar a ganar dinero?"),
      L(`Operating margin ${pct(c.opm)}`, `Margen operativo ${pct(c.opm)}`) + (c.opm_change != null ? L(`, ${c.opm_change >= 0 ? "up" : "down"} ${Math.abs(c.opm_change).toFixed(0)} points in the last fiscal year.`, `, ${c.opm_change >= 0 ? "subió" : "bajó"} ${Math.abs(c.opm_change).toFixed(0)} puntos en el último año fiscal.`) : ".")],
    [L("Institutional ownership", "Inversionistas institucionales"), L("Which professional investors are investing in it?", "¿Qué inversionistas profesionales están invirtiendo en ella?"),
      c.holders ? L(`About ${c.holders.now.toLocaleString()} funds report holding it, against ${c.holders.prev.toLocaleString()} a quarter earlier (estimate).`, `Unos ${c.holders.now.toLocaleString()} fondos informan tenerla, frente a ${c.holders.prev.toLocaleString()} un trimestre antes (estimación).`) : L("Search the 13F filings for its name.", "Busca su nombre en los informes 13F.")],
    [L("Customer adoption", "Adopción por clientes"), L("Are major companies becoming customers?", "¿Empresas grandes se están volviendo clientes?"),
      contracts ? L(`${contracts} material agreement${contracts > 1 ? "s" : ""} filed in the last 45 days. Open the filing to see with whom.`, `${contracts} acuerdo${contracts > 1 ? "s" : ""} importante${contracts > 1 ? "s" : ""} en los últimos 45 días. Abre el documento para ver con quién.`) : L("No material agreements filed in the last 45 days. Check the customer list in its annual report.", "Sin acuerdos importantes en los últimos 45 días. Revisa la lista de clientes en su informe anual.")],
    [L("Valuation", "Valoración"), L("Is the current price already reflecting years of expected growth?", "¿El precio actual ya refleja años de crecimiento esperado?"),
      c.ps == null ? L("No price-to-sales figure available.", "No hay cifra de precio sobre ventas.") : L(`It is priced at ${num(c.ps)} times yearly sales while growing ${pct(g)}.`, `Cotiza a ${num(c.ps)} veces sus ventas anuales mientras crece ${pct(g)}.`)],
    [L("Share dilution", "Dilución de acciones"), L("Is the company continuously issuing new shares?", "¿La empresa emite acciones nuevas continuamente?"),
      c.dilution == null ? L("Check the share count in the table above.", "Revisa el número de acciones en la tabla de arriba.") : L(`The share count changed ${pct(c.dilution, true)} over one year.`, `El número de acciones cambió ${pct(c.dilution, true)} en un año.`)],
    [L("Catalysts", "Catalizadores"), L("What developments could significantly change the business?", "¿Qué acontecimientos podrían cambiar el negocio de forma importante?"),
      L(`${c.events.length} notable filing${c.events.length === 1 ? "" : "s"} in the last 45 days. Think about product launches, approvals and contract decisions due in the next year.`, `${c.events.length} documento${c.events.length === 1 ? "" : "s"} destacado${c.events.length === 1 ? "" : "s"} en los últimos 45 días. Piensa en lanzamientos de productos, aprobaciones y decisiones de contratos previstas para el próximo año.`)],
  ];
}

function scenarioBox(c) {
  if (!c.ps || !c.rev_ttm || !c.mcap) return h("p", { class: "muted" }, L("A scenario needs revenue and a market value, which this company does not have yet.", "Un escenario necesita ingresos y un valor de mercado, que esta empresa todavía no tiene."));
  const g = Math.max(0, Math.min(growthOf(c) ?? 10, 60));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const all = store.get("scen", {});
  const s = all[c.t] || {
    bear: [Math.round(g * 0.2), +clamp(c.ps * 0.25, 1, 5).toFixed(1)],
    base: [Math.round(Math.max(g * 0.5, 5)), +clamp(c.ps * 0.5, 2, 10).toFixed(1)],
    bull: [Math.round(Math.max(g * 0.8, 10)), +clamp(c.ps * 0.75, 3, 15).toFixed(1)],
    dil: Math.round(clamp(c.dilution ?? 2, 0, 15)),
  };
  const grid = h("div", { class: "scen" }, h("span", {}), h("span", { class: "hd" }, L("Growth % / yr", "Crec. % / año")), h("span", { class: "hd" }, L("Price ÷ sales then", "Precio ÷ ventas final")), h("span", { class: "hd", style: "text-align:right" }, L("In 5 years", "En 5 años")));
  const outs = {};
  const recalc = () => {
    for (const k of ["bear", "base", "bull"]) {
      const [growth, multiple] = s[k];
      const x = c.rev_ttm * (1 + growth / 100) ** 5 * multiple / c.mcap / (1 + s.dil / 100) ** 5;
      outs[k].textContent = `×${x.toFixed(1)} (${pct((x ** 0.2 - 1) * 100, true)}/${L("yr", "año")})`;
    }
    all[c.t] = s;
    store.set("scen", all);
  };
  const input = (get, set, label) => {
    const el = h("input", { class: "num", type: "number", step: "any", "aria-label": label });
    el.value = get();
    el.addEventListener("input", () => { set(parseFloat(el.value) || 0); recalc(); });
    return el;
  };
  for (const [k, label] of [["bear", L("🐻 Bear", "🐻 Pesimista")], ["base", "⚖️ Base"], ["bull", L("🐂 Bull", "🐂 Optimista")]]) {
    outs[k] = h("span", { class: "out" });
    grid.append(h("b", {}, label), input(() => s[k][0], (v) => { s[k][0] = v; }, label + L(" growth", " crecimiento")), input(() => s[k][1], (v) => { s[k][1] = v; }, label + L(" multiple", " múltiplo")), outs[k]);
  }
  const dil = input(() => s.dil, (v) => { s.dil = v; }, L("New shares per year, percent", "Acciones nuevas por año, porcentaje"));
  dil.style.maxWidth = "80px";
  const box = h("div", {}, grid, h("p", { class: "muted row", style: "margin-top:8px" }, L("New shares issued per year, %: ", "Acciones nuevas emitidas por año, %: "), dil),
    h("p", { class: "muted" }, L(`How to read it: today's sales of ${money(c.rev_ttm)} grow at your rate for five years, the market then pays your multiple of sales, and the result is divided among more shares. “×2.0” means the share price doubles. Change the numbers to test your own assumptions.`, `Cómo leerlo: las ventas de hoy, ${money(c.rev_ttm)}, crecen a tu ritmo durante cinco años, luego el mercado paga tu múltiplo de ventas y el resultado se reparte entre más acciones. “×2.0” significa que el precio de la acción se duplica. Cambia los números para probar tus propios supuestos.`)));
  setTimeout(recalc);
  return box;
}

function secEvaluate(c) {
  const node = h("article", { class: "card" }, h("div", { class: "tag" }, L("Potential and risks · ", "Potencial y riesgos · ") + c.t), h("h3", {}, L("Score from the figures: ", "Puntuación según las cifras: "), scorePill(c)));
  node.append(h("div", { class: "parts" }, PARTS.flatMap(([k, label]) => {
    const v = c.score.parts[k];
    return [h("span", {}, label), h("div", { class: "meter", title: v == null ? L("not available", "no disponible") : v + L(" out of 10", " de 10") }, h("i", { style: `width:${(v || 0) * 10}%` })), h("b", {}, v == null ? "–" : v.toFixed(0))];
  })), h("p", { class: "muted" }, L("Each part is scored from 0 to 10 from the reported figures. The score cannot judge the product, the competitive advantage or the people. That part is yours:", "Cada parte se puntúa de 0 a 10 según las cifras publicadas. La puntuación no puede juzgar el producto, la ventaja competitiva ni a las personas. Esa parte te toca a ti:")));

  const rate = store.get("rate", {});
  const mine = rate[c.t] || {};
  const tally = h("p", { class: "key" });
  const showTally = () => {
    const v = Object.values(mine);
    tally.textContent = `${L("Your view so far:", "Tu opinión hasta ahora:")} ${v.filter((x) => x === 1).length} 👍 · ${v.filter((x) => x === 0).length} 🤔 · ${v.filter((x) => x === -1).length} 👎 ${L("of 12 factors.", "de 12 factores.")}`;
  };
  node.append(h("h4", {}, L("The twelve factors", "Los doce factores")));
  factors(c).forEach(([name, q, evidence], i) => {
    const buttons = [[1, "👍"], [0, "🤔"], [-1, "👎"]].map(([val, icon]) => {
      const b = h("button", { "aria-pressed": String(mine[i] === val), "aria-label": `${name}: ${val === 1 ? L("good", "bien") : val === 0 ? L("unsure", "no sé") : L("bad", "mal")}`, onclick: () => {
        mine[i] = val;
        rate[c.t] = mine;
        store.set("rate", rate);
        buttons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        showTally();
      } }, icon);
      return b;
    });
    node.append(h("div", { class: "factor" }, h("div", { class: "q" }, `${i + 1}. ${name}`), h("div", {}, q), h("div", { class: "ev" }, evidence), h("div", { class: "rate" }, buttons)));
  });
  showTally();
  node.append(tally, h("h4", {}, L("Bull, base and bear", "Optimista, base y pesimista")), scenarioBox(c));

  const note = h("textarea", { placeholder: L("Why? What would have to happen for you to change your mind?", "¿Por qué? ¿Qué tendría que pasar para que cambies de opinión?"), "aria-label": L("Reason for your verdict", "Razón de tu veredicto") });
  const verdict = (label, text) => h("button", { class: "pill", onclick: (e) => {
    const journal = store.get("journal", []);
    journal.unshift({ t: c.t, name: c.name, date: new Date().toISOString().slice(0, 10), price: c.price, score: c.score.total, verdict: text, note: note.value });
    store.set("journal", journal);
    e.target.textContent = L("✅ Saved to your journal", "✅ Guardado en tu diario");
  } }, label);
  node.append(h("h4", {}, L("Your verdict", "Tu veredicto")), note,
    h("div", { class: "actions" }, verdict(L("📈 Promising", "📈 Prometedora"), "Promising"), verdict(L("👀 Keep watching", "👀 Seguir observando"), "Keep watching"), verdict(L("🚫 Not for me", "🚫 No es para mí"), "Not for me")),
    h("p", { class: "muted" }, L("The journal keeps today's price next to your verdict, so you can check later how it turned out.", "El diario guarda el precio de hoy junto a tu veredicto, para que después puedas revisar cómo resultó.")));
  return node;
}

function openCompany(t) {
  const c = byT[t];
  if (!c) return;
  const sheet = $("#sheet");
  sheet.replaceChildren(
    h("div", { class: "sheet-top" }, h("b", {}, `${c.name} (${c.t})`), h("button", { class: "pill small", onclick: () => sheet.close() }, L("✕ Close", "✕ Cerrar"))),
    h("div", { class: "sheet-body" }, secOverview(c), secBusiness(c), secFinancials(c), secPeers(c), secEvaluate(c)));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

// ---------- Today ----------
let dayShown = new Date().getDay();

function focusDay(build) {
  const focus = WEEK.focus.map((t) => byT[t]).filter(Boolean);
  if (!focus.length) return [h("p", { class: "empty" }, L("No company selected for this week yet. Run the update.", "Todavía no hay empresa elegida para esta semana. Ejecuta la actualización."))];
  const out = [h("article", { class: "card" }, h("div", { class: "tag" }, L("This week's company", "La empresa de esta semana")), companyHead(focus[0]), h("p", {}, focus[0].desc),
    h("div", { class: "actions" }, h("button", { class: "pill", onclick: () => openCompany(focus[0].t) }, L("Open full study sheet", "Abrir ficha completa")), followButton(focus[0]))), build(focus[0])];
  for (const c of focus.slice(1)) out.push(h("details", { class: "card" }, h("summary", {}, `${L("Second company this week:", "Segunda empresa de la semana:")} ${c.name} (${c.t})`), build(c)));
  return out;
}

function renderToday() {
  const today = new Date().getDay();
  const r = ROUTINE[dayShown];
  const out = [
    h("div", { class: "days" }, [1, 2, 3, 4, 5, 6, 0].map((d) => h("button", { class: "day" + (d === today ? " today" : ""), "aria-pressed": String(d === dayShown), onclick: () => { dayShown = d; render(); } }, ROUTINE[d].name, h("small", {}, ["🔁", "🔎", "🏪", "📑", "🏭", "⚖️", "📜"][d])))),
    h("article", { class: "card hero" }, h("div", { class: "tag" }, `${d2name(dayShown)}${dayShown === today ? L(" · today", " · hoy") : ""} · ${L("about", "unos")} ${r.min} ${L("minutes", "minutos")}`), h("h3", {}, r.title), h("p", {}, r.text)),
  ];

  if (dayShown === 1) {
    const picks = WEEK.discover.map((t) => byT[t]).filter(Boolean);
    out.push(...(picks.length ? picks.map(companyCard) : [h("p", { class: "empty" }, L("No discoveries yet. Run the update.", "Todavía no hay hallazgos. Ejecuta la actualización."))]));
  } else if (dayShown === 2) out.push(...focusDay(secBusiness));
  else if (dayShown === 3) out.push(...focusDay(secFinancials));
  else if (dayShown === 4) out.push(...focusDay(secPeers));
  else if (dayShown === 5) out.push(...focusDay(secEvaluate));
  else if (dayShown === 6 && LES.cases.length) {
    const cs = LES.cases[WEEK.n % LES.cases.length];
    cs.cards.forEach((card) => out.push(lessonCard(card, `${cs.emoji} ${cs.title} · ${kindName(cs.kind)} · ${cs.years}`)));
  } else if (dayShown === 0) {
    const quizzes = allLessons().filter((l) => l.card.quiz && seen.has(l.card.id));
    shuffled(quizzes, WEEK.week || "w").slice(0, 4).forEach((l) => out.push(h("article", { class: "card" }, h("div", { class: "tag" }, l.label), quizBox(l.card))));
    if (!quizzes.length) out.push(h("p", { class: "empty" }, L("Learn a few lesson cards first and their questions will appear here.", "Aprende primero algunas tarjetas y sus preguntas aparecerán aquí.")));
    out.push(h("h2", { class: "section" }, L("Your predictions", "Tus predicciones")), journalList());
  }

  const next = allLessons().filter((l) => !seen.has(l.card.id)).slice(0, 3);
  out.push(h("h2", { class: "section" }, L("Today's lesson cards", "Tarjetas de hoy")));
  out.push(...(next.length ? next.map((l) => lessonCard(l.card, l.label, true)) : [h("p", { class: "empty" }, L("🎉 You have learned every card. Open Learn to review them.", "🎉 Ya aprendiste todas las tarjetas. Abre Aprender para repasarlas."))]));

  const watch = new Set([...follow, ...WEEK.focus]);
  let events = DB.companies.filter((c) => watch.has(c.t)).flatMap((c) => c.events.map((e) => ({ ...e, t: c.t })));
  let title = L("What changed at companies you follow", "Qué cambió en las empresas que sigues");
  if (!events.length) {
    events = DB.companies.flatMap((c) => c.events.filter((e) => e.k === "contract").map((e) => ({ ...e, t: c.t })));
    title = L("New agreements filed this month", "Nuevos acuerdos de este mes");
  }
  events.sort((a, b) => b.d.localeCompare(a.d));
  out.push(h("h2", { class: "section" }, title), h("article", { class: "card" }, eventList(events.slice(0, 12), true)));
  view.replaceChildren(...out);
}
const d2name = (d) => (lang === "es" ? ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"] : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"])[d];
const kindName = (k) => (lang === "es" ? { success: "éxito", failure: "fracaso" }[k] || k : k);

// ---------- Learn ----------
let openModule = null;
function renderLearn() {
  const out = [];
  if (openModule != null) {
    const group = openModule.kind === "case" ? LES.cases[openModule.i] : LES.modules[openModule.i];
    const label = openModule.kind === "case" ? `${group.emoji} ${group.title} · ${kindName(group.kind)} · ${group.years}` : `${group.emoji} ${L("Module", "Módulo")} ${openModule.i + 1} · ${group.title}`;
    out.push(h("button", { class: "pill", style: "margin-bottom:12px", onclick: () => { openModule = null; render(); } }, L("← All modules", "← Todos los módulos")));
    out.push(...group.cards.map((card) => lessonCard(card, label, openModule.kind !== "case")));
    view.replaceChildren(...out);
    return;
  }
  out.push(h("h2", { class: "section" }, L("Fundamental analysis in 12 modules", "Análisis fundamental en 12 módulos")));
  LES.modules.forEach((m, i) => {
    const done = m.cards.filter((c) => seen.has(c.id)).length;
    out.push(h("button", { class: "card mod", onclick: () => { openModule = { kind: "module", i }; render(); scrollTo(0, 0); } },
      h("div", { class: "tag" }, `${L("Module", "Módulo")} ${i + 1} · ${done}/${m.cards.length} ${L("cards", "tarjetas")}`), h("h3", {}, `${m.emoji} ${m.title}`), h("div", { class: "muted" }, m.goal),
      h("div", { class: "progress" }, h("i", { style: `width:${done / m.cards.length * 100}%` }))));
  });
  out.push(h("h2", { class: "section" }, L("Case studies", "Casos de estudio")));
  LES.cases.forEach((cs, i) => out.push(h("button", { class: "card mod", onclick: () => { openModule = { kind: "case", i }; render(); scrollTo(0, 0); } },
    h("div", { class: "tag" }, `${kindName(cs.kind)} · ${cs.years}`), h("h3", {}, `${cs.emoji} ${cs.title}`))));
  view.replaceChildren(...out);
}

// ---------- Industries ----------
function renderIndustries() {
  view.replaceChildren(h("h2", { class: "section" }, L("15 industries that could grow over the next decade", "15 industrias que podrían crecer en la próxima década")), ...DB.industries.map((ind) => {
    const list = DB.companies.filter((c) => c.ind === ind.id).sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1));
    return h("article", { class: "card" }, h("div", { class: "tag" }, ind.what), h("h3", {}, `${ind.emoji} ${ind.name}`),
      h("p", {}, ind.why), h("p", {}, h("b", {}, L("How they make money: ", "Cómo ganan dinero: ")), ind.money),
      h("p", { class: "key" }, L("Number to watch: ", "Número a vigilar: ") + ind.metric), h("p", { class: "example" }, L("Main risk: ", "Riesgo principal: ") + ind.risk),
      h("details", {}, h("summary", {}, L("This week's headlines", "Titulares de esta semana")), headlineList(ind.headlines)),
      h("div", { class: "actions" }, h("button", { class: "pill primary", onclick: () => { screen.ind = ind.id; tab = "screener"; render(); scrollTo(0, 0); } }, L(`See ${list.length} companies`, `Ver ${list.length} empresas`)),
        h("span", { class: "muted" }, L("Top scores: ", "Mejores puntuaciones: ") + list.slice(0, 3).map((c) => c.t).join(", "))));
  }));
}

// ---------- Screener ----------
const SORTS = {
  score: [L("Best score", "Mejor puntuación"), (c) => -(c.score.total ?? -1)],
  growth: [L("Fastest growth", "Mayor crecimiento"), (c) => -(growthOf(c) ?? -999)],
  margin: [L("Highest gross margin", "Mayor margen bruto"), (c) => -(c.gm ?? -999)],
  cheap: [L("Lowest price ÷ sales", "Menor precio ÷ ventas"), (c) => c.ps ?? 1e9],
  small: [L("Smallest companies", "Empresas más pequeñas"), (c) => c.mcap ?? 1e15],
  year: [L("Best 1-year return", "Mejor rendimiento en 1 año"), (c) => -(c.r1y ?? -999)],
};
const ONLY = {
  "": [L("All companies", "Todas las empresas"), () => true],
  small: [L("Under $10 billion", "Menos de $10 mil millones"), (c) => c.mcap && c.mcap < 1e10],
  quality: [L("Growth 25%+, margin 40%+, low dilution", "Crecimiento 25%+, margen 40%+, poca dilución"), (c) => growthOf(c) >= 25 && c.gm >= 40 && (c.dilution ?? 0) < 5],
  cash: [L("Generates cash", "Genera efectivo"), (c) => c.fcf_ttm > 0],
  contract: [L("New agreement this month", "Nuevo acuerdo este mes"), (c) => c.events.some((e) => e.k === "contract")],
  follow: [L("Companies I follow", "Empresas que sigo"), (c) => follow.has(c.t)],
};

function renderScreener() {
  const listBox = h("div", {});
  const draw = () => {
    const q = screen.q.trim().toLowerCase();
    const list = DB.companies.filter((c) => (!screen.ind || c.ind === screen.ind) && ONLY[screen.only][1](c)
      && (!q || c.t.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q)))
      .sort((a, b) => SORTS[screen.sort][1](a) - SORTS[screen.sort][1](b));
    listBox.replaceChildren(h("p", { class: "muted" }, L(`${list.length} companies. Tap one to open its study sheet.`, `${list.length} empresas. Toca una para abrir su ficha de estudio.`)),
      list.length ? peerTable(list) : h("p", { class: "empty" }, L("No company matches these filters.", "Ninguna empresa coincide con estos filtros.")));
  };
  const select = (key, options, label) => {
    const el = h("select", { "aria-label": label }, options.map(([v, text]) => h("option", { value: v }, text)));
    el.value = screen[key];
    el.addEventListener("change", () => { screen[key] = el.value; draw(); });
    return el;
  };
  const search = h("input", { class: "wide", type: "search", placeholder: L("Search by name, ticker or product", "Busca por nombre, símbolo o producto"), "aria-label": L("Search", "Buscar") });
  search.value = screen.q;
  search.addEventListener("input", () => { screen.q = search.value; draw(); });
  view.replaceChildren(
    h("div", { class: "controls" }, search,
      select("ind", [["", L("All industries", "Todas las industrias")], ...DB.industries.map((i) => [i.id, `${i.emoji} ${i.name}`])], L("Industry", "Industria")),
      select("sort", Object.entries(SORTS).map(([k, v]) => [k, v[0]]), L("Sort by", "Ordenar por")),
      Object.assign(select("only", Object.entries(ONLY).map(([k, v]) => [k, v[0]]), L("Filter", "Filtro")), { className: "wide" })),
    listBox,
    h("p", { class: "muted", style: "margin-top:14px" }, L("Score: 0 to 100 from reported figures (growth 30%, profitability 20%, financial health 20%, valuation 20%, dilution 10%). Growth is the latest quarter against a year earlier. P/S is market value divided by twelve months of sales. Banks and lenders are not well described by these measures.", "Puntuación: de 0 a 100 según las cifras publicadas (crecimiento 30%, rentabilidad 20%, salud financiera 20%, valoración 20%, dilución 10%). El crecimiento compara el último trimestre con el de un año antes. P/S es el valor de mercado dividido entre las ventas de doce meses. Estas medidas no describen bien a los bancos y prestamistas.")));
  draw();
}

// ---------- My list ----------
function journalList() {
  const journal = store.get("journal", []);
  if (!journal.length) return h("p", { class: "empty" }, L("No predictions yet. On Friday, record a verdict at the end of a company's study sheet.", "Todavía no hay predicciones. El viernes, anota un veredicto al final de la ficha de estudio de una empresa."));
  return h("div", {}, journal.map((j, i) => {
    const now = byT[j.t]?.price;
    const change = now && j.price ? (now / j.price - 1) * 100 : null;
    return h("article", { class: "card" }, h("div", { class: "tag" }, j.date), h("div", { class: "co-head" }, h("h3", {}, j.name), h("span", { class: "ticker" }, j.t)),
      h("p", {}, h("b", {}, L(j.verdict, { "Promising": "Prometedora", "Keep watching": "Seguir observando", "Not for me": "No es para mí" }[j.verdict] || j.verdict)), j.note ? " · " + j.note : ""),
      h("p", { class: "muted" }, L(`Price then $${num(j.price, 2)} · now ${now ? "$" + num(now, 2) : "–"} · ${pct(change, true)} since your verdict`, `Precio entonces $${num(j.price, 2)} · ahora ${now ? "$" + num(now, 2) : "–"} · ${pct(change, true)} desde tu veredicto`)),
      h("div", { class: "actions" }, h("button", { class: "pill small", onclick: () => openCompany(j.t) }, L("Open", "Abrir")),
        h("button", { class: "pill small", onclick: () => { journal.splice(i, 1); store.set("journal", journal); render(); } }, L("Delete", "Borrar"))));
  }));
}

function renderMine() {
  const mine = DB.companies.filter((c) => follow.has(c.t)).sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1));
  const events = mine.flatMap((c) => c.events.map((e) => ({ ...e, t: c.t }))).sort((a, b) => b.d.localeCompare(a.d));
  view.replaceChildren(
    h("h2", { class: "section" }, L(`Companies I follow (${mine.length})`, `Empresas que sigo (${mine.length})`)),
    mine.length ? peerTable(mine) : h("p", { class: "empty" }, L("Tap “☆ Follow” on any company to build your list. Aim for about 30 worth following.", "Toca “☆ Seguir” en cualquier empresa para armar tu lista. Apunta a unas 30 que valga la pena seguir.")),
    mine.length ? h("h2", { class: "section" }, L("Their latest filings", "Sus documentos más recientes")) : null,
    mine.length ? h("article", { class: "card" }, eventList(events.slice(0, 15), true)) : null,
    h("h2", { class: "section" }, L("Prediction journal", "Diario de predicciones")), journalList());
}

// ---------- shell ----------
function render() {
  $("#tabs").replaceChildren(...TABS.map(([id, label]) => h("button", { class: "chip", "aria-pressed": String(tab === id), onclick: () => { tab = id; openModule = null; render(); scrollTo(0, 0); } }, label)));
  ({ today: renderToday, learn: renderLearn, industries: renderIndustries, screener: renderScreener, mine: renderMine })[tab]();
  updateCount();
}

$("#aboutBtn").addEventListener("click", () => $("#about").showModal());
$("#langBtn").textContent = lang === "es" ? "EN" : "ES";
$("#langBtn").setAttribute("aria-label", lang === "es" ? "Switch to English" : "Cambiar a español");
$("#langBtn").addEventListener("click", () => { store.set("lang", lang === "es" ? "en" : "es"); location.reload(); });
$("#exportBtn").addEventListener("click", () => {
  const data = Object.fromEntries(KEYS.map((k) => [k, store.get(k, null)]));
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })), download: "stock-talks-backup.json" });
  a.click();
});
$("#importBtn").addEventListener("click", () => $("#importFile").click());
$("#importFile").addEventListener("change", async (e) => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    KEYS.forEach((k) => { if (data[k] != null) store.set(k, data[k]); });
    location.reload();
  } catch { $("#dataDate").textContent = L("That file could not be read as a backup.", "Ese archivo no se pudo leer como copia de seguridad."); }
});

async function start() {
  const get = (name) => fetch("data/" + name, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(name); return r.json(); });
  try {
    [LES, DB, WEEK] = await Promise.all([get(lang === "es" ? "lessons.es.json" : "lessons.json").catch(() => get("lessons.json")), get("companies.json"), get("week.json")]);
  } catch {
    view.replaceChildren(h("p", { class: "empty" }, L("The data could not be loaded. Check your connection, or run the update: python tools/update.py", "No se pudieron cargar los datos. Revisa tu conexión o ejecuta la actualización: python tools/update.py")));
    return;
  }
  if (lang === "es") {
    // Use the Spanish text wherever the data has it.
    for (const c of DB.companies) {
      c.desc = c.desc_es || c.desc;
      c.research = c.research_es || c.research;
      c.score.good = c.score.good_es || c.score.good;
      c.score.bad = c.score.bad_es || c.score.bad;
      for (const e of c.events) e.x = e.xe || e.x;
    }
    for (const ind of DB.industries) Object.assign(ind, ind.es || {});
  }
  byT = Object.fromEntries(DB.companies.map((c) => [c.t, c]));
  byInd = Object.fromEntries(DB.industries.map((i) => [i.id, i]));
  $("#dataDate").textContent = L(`Data updated ${DB.updated} · ${DB.companies.length} companies · week ${WEEK.week}`, `Datos actualizados ${DB.updated} · ${DB.companies.length} empresas · semana ${WEEK.week}`);
  const wanted = new URLSearchParams(location.search).get("c");
  render();
  if (wanted) openCompany(wanted.toUpperCase());
}
start();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
