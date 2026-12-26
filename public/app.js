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

const TABS = [["today", "📅 Today"], ["learn", "🎓 Learn"], ["industries", "🏭 Industries"], ["screener", "🔎 Screener"], ["mine", "⭐ My list"]];
const ROUTINE = [
  { name: "Sun", title: "Review your week", min: 15, text: "Look back at what you studied, test yourself, and check how your earlier predictions are doing." },
  { name: "Mon", title: "Discover five unfamiliar companies", min: 20, text: "Five companies you probably have not heard of. Three were found by searching this year's SEC filings for industry keywords. Read what each one does and follow the ones that make you curious." },
  { name: "Tue", title: "Study one company's business model", min: 30, text: "Answer the ten questions about this week's company in your own words. Its annual report (10-K) has a section called “Business” that answers most of them." },
  { name: "Wed", title: "Analyze its financial statements", min: 30, text: "Read five years of figures: is revenue growing, are margins improving, does it generate cash, and is the share count rising?" },
  { name: "Thu", title: "Study competitors and industry trends", min: 30, text: "Compare the company with others in its industry and read this week's industry headlines." },
  { name: "Fri", title: "Evaluate its potential and risks", min: 30, text: "Go through the twelve factors, write bull, base and bear scenarios, and record your verdict in the journal." },
  { name: "Sat", title: "Study a historical investment", min: 60, text: "One famous success or failure, and what its numbers were showing at the time." },
];
const TEN = [
  "What does the company sell?", "What problem does it solve?", "Who are its customers?", "How does it generate revenue?",
  "Who are its competitors?", "Why would customers choose its products?", "How large is its potential market?",
  "Can the business expand without proportionally increasing its costs?", "What could cause the business to fail?",
  "Where could the company be in five years?",
];
const PARTS = [["growth", "Revenue growth"], ["profit", "Profitability"], ["health", "Financial health"], ["dilution", "Share dilution"], ["value", "Valuation"]];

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
      b.textContent = "✅ Learned";
    } }, seen.has(card.id) ? "✅ Learned" : "Got it");
    node.append(h("div", { class: "actions" }, b));
  }
  return node;
}

const allLessons = () => LES.modules.flatMap((m, i) => m.cards.map((card) => ({ card, label: `${m.emoji} Module ${i + 1} · ${m.title}` })));

function updateCount() {
  const total = allLessons().length;
  $("#streak").textContent = total ? `🎓 ${allLessons().filter((l) => seen.has(l.card.id)).length}/${total}` : "";
}

// ---------- company pieces ----------
function scorePill(c) {
  const s = c.score.total;
  return h("span", { class: "score" + (s == null ? "" : s >= 70 ? " hi" : s < 40 ? " lo" : ""), title: "Score from 0 to 100, from the company's reported figures" }, s == null ? "n/a" : String(s));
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
  svg.setAttribute("aria-label", `Share price over the last year, from $${lo.toFixed(2)} to $${hi.toFixed(2)}`);
  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.setAttribute("points", pts);
  line.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(line);
  return svg;
}

const stat = (label, value, title) => h("div", { class: "stat", title }, h("b", {}, value), h("span", {}, label));

function statRow(c) {
  return h("div", { class: "stats" },
    stat("Growth", pct(growthOf(c), true), "Revenue, latest quarter against the same quarter a year earlier"),
    stat("Gross margin", pct(c.gm), "Share of sales left after the direct cost of the product"),
    stat("Price ÷ sales", c.ps == null ? "–" : num(c.ps) + "×", "Market value divided by the last twelve months of sales"),
    stat("Market value", money(c.mcap)),
    stat("1 year", pct(c.r1y, true), "Share price change over one year"));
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
    b.textContent = follow.has(c.t) ? "⭐ Following" : "☆ Follow";
  } }, follow.has(c.t) ? "⭐ Following" : "☆ Follow");
  return b;
}

function companyHead(c) {
  const ind = byInd[c.ind];
  return h("div", {},
    h("div", { class: "tag" }, `${ind.emoji} ${ind.name}`),
    h("div", { class: "co-head" }, h("h3", {}, c.name), h("span", { class: "ticker" }, c.t), scorePill(c),
      c.new && h("span", { class: "badge", title: `Found in SEC filings mentioning “${c.new}”` }, "NEW FIND")));
}

function companyCard(c) {
  return h("article", { class: "card" }, companyHead(c),
    h("p", {}, c.desc + (c.new ? ` · Mentions “${c.new}” in its SEC filings.` : "")),
    statRow(c), flagList(c, 3),
    h("div", { class: "actions" }, h("button", { class: "pill primary", onclick: () => openCompany(c.t) }, "Open study sheet"), followButton(c)));
}

const EVENT_ICON = { contract: "🤝", results: "📊", dilution: "🧮", people: "👤", alert: "🚨", report: "📄", holder: "🏦", deal: "🔀" };
function eventList(events, withTicker) {
  if (!events.length) return h("p", { class: "muted" }, "No notable filings in the last 45 days.");
  return h("ul", { class: "events" }, events.map((e) => h("li", {},
    h("time", {}, e.d.slice(5)), (EVENT_ICON[e.k] || "•") + " ",
    withTicker && h("b", {}, e.t + " "), link(e.x, e.u))));
}

function headlineList(items) {
  if (!items || !items.length) return h("p", { class: "muted" }, "No headlines found this week.");
  return h("ul", { class: "events" }, items.map((n) => h("li", {}, h("time", {}, n.date.slice(5)), link(n.title, n.url), h("span", { class: "muted" }, " · " + n.source))));
}

// --- Overview
function secOverview(c) {
  const name = encodeURIComponent(c.name);
  const node = h("article", { class: "card" }, companyHead(c), h("p", {}, c.desc),
    h("div", { class: "muted" }, `Share price $${num(c.price, 2)} · ${pct(c.off_high)} from its 1-year high`), sparkline(c), statRow(c));
  if (c.holders) {
    const change = c.holders.prev ? (c.holders.now / c.holders.prev - 1) * 100 : null;
    node.append(h("p", { class: "muted" }, `🏦 About ${c.holders.now.toLocaleString()} funds reported holding it as of ${c.holders.asof} (${pct(change, true)} from the previous quarter). Estimate from a name search of 13F filings.`));
  }
  node.append(h("h4", {}, "Recent filings"), eventList(c.events));
  if (c.headlines) node.append(h("h4", {}, "In the news"), headlineList(c.headlines));
  node.append(h("div", { class: "links" },
    link("SEC filings", `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${c.cik}&type=10-K&dateb=&owner=include&count=40`, "pill small"),
    link("Finviz", `https://finviz.com/quote.ashx?t=${c.t}`, "pill small"),
    link("Stock Analysis", `https://stockanalysis.com/stocks/${c.t.toLowerCase()}/`, "pill small"),
    link("TradingView", `https://www.tradingview.com/symbols/${c.t}/`, "pill small"),
    link("Investor relations", `https://www.google.com/search?q=${name}+investor+relations`, "pill small"),
    link("Patents", `https://patents.google.com/?assignee=${name}`, "pill small"),
    link("Fund holders (13F)", `https://www.sec.gov/edgar/search/#/q=%22${name}%22&forms=13F-HR`, "pill small")));
  node.append(h("div", { class: "actions" }, followButton(c)));
  return node;
}

// --- Tuesday: business model
function secBusiness(c) {
  const notes = store.get("notes", {});
  const mine = notes[c.t] || {};
  const peers = DB.companies.filter((p) => p.ind === c.ind && p.t !== c.t).sort((a, b) => (b.mcap || 0) - (a.mcap || 0)).slice(0, 5).map((p) => p.name).join(", ");
  const hints = { 0: c.desc, 4: peers && "Others in this industry: " + peers, 6: byInd[c.ind].why, 8: c.score.bad.join(". ") };
  const node = h("article", { class: "card" }, h("div", { class: "tag" }, "Business model · " + c.t), h("h3", {}, "The ten questions"),
    h("p", { class: "muted" }, "Write short answers in your own words. They are saved on this device."));
  TEN.forEach((q, i) => {
    const box = h("textarea", { "aria-label": q, placeholder: "Your answer" });
    box.value = mine[i] || "";
    box.addEventListener("change", () => {
      const all = store.get("notes", {});
      (all[c.t] = all[c.t] || {})[i] = box.value;
      store.set("notes", all);
    });
    node.append(h("div", { class: "factor" }, h("div", { class: "q" }, `${i + 1}. ${q}`), hints[i] && h("div", { class: "ev" }, "Hint: " + hints[i]), box));
  });
  if (c.research) node.append(h("h4", {}, "Research notes"), ...c.research.split(/\n{2,}/).map((p) => p.startsWith("#") ? h("h4", {}, p.replace(/^#+\s*/, "")) : h("p", {}, p)));
  return node;
}

// --- Wednesday: financial statements
function secFinancials(c) {
  const rows = c.annual.filter((r) => r.rev != null || r.ni != null);
  const node = h("article", { class: "card" }, h("div", { class: "tag" }, "Financial statements · " + c.t), h("h3", {}, "Five years of figures"));
  const revs = rows.filter((r) => r.rev != null && r.rev > 0);
  if (revs.length) {
    const max = Math.max(...revs.map((r) => r.rev));
    node.append(h("div", { class: "muted" }, "Revenue by fiscal year"),
      h("div", { class: "bars", role: "img", "aria-label": "Revenue by fiscal year: " + revs.map((r) => `${r.fy} ${money(r.rev)}`).join(", ") },
        revs.map((r) => h("div", { class: "b", title: `${r.fy}: ${money(r.rev)}` }, h("span", {}, money(r.rev)), h("i", { style: `height:${Math.max(r.rev / max * 78, 1)}%` })))),
      h("div", { class: "bars-x" }, revs.map((r) => h("span", {}, r.fy.slice(0, 4)))));
  }
  const cell = (v, f) => h("td", { class: v != null && v < 0 ? "neg" : "" }, f ? f(v) : money(v));
  const line = (label, f) => h("tr", {}, h("td", {}, label), rows.map(f));
  node.append(h("div", { class: "scroll" }, h("table", { class: "fin" },
    h("thead", {}, h("tr", {}, h("th", {}, "Fiscal year ending"), rows.map((r) => h("th", {}, r.fy)))),
    h("tbody", {},
      line("Revenue", (r) => cell(r.rev)),
      line("Gross margin", (r) => cell(r.gp != null && r.rev ? r.gp / r.rev * 100 : null, pct)),
      line("Operating income", (r) => cell(r.op)),
      line("Net income", (r) => cell(r.ni)),
      line("Free cash flow", (r) => cell(r.fcf)),
      line("Shares (millions)", (r) => cell(r.shares, (v) => v == null ? "–" : Math.round(v / 1e6).toLocaleString()))))));
  node.append(h("h4", {}, `Last twelve months (to ${c.asof})`),
    h("div", { class: "stats" },
      stat("Revenue", money(c.rev_ttm)), stat("Operating margin", pct(c.opm)), stat("Free cash flow", money(c.fcf_ttm)),
      stat("Cash and investments", money(c.cash)), stat("Debt", money(c.debt)),
      c.runway != null ? stat("Cash runway", c.runway > 120 ? "10+ yrs" : Math.round(c.runway) + " mo", "Cash divided by monthly cash burn") : stat("3-year growth", pct(c.cagr3, true), "Compound annual revenue growth over three fiscal years"),
      stat("Share count", pct(c.dilution, true), "Change in the number of shares over one year")),
    h("h4", {}, "What to notice"), flagList(c) || h("p", { class: "muted" }, "Nothing unusual in the figures."));
  if (c.cur !== "USD") node.append(h("p", { class: "muted" }, `Reported in ${c.cur}, converted to US dollars at today's rate.`));
  return node;
}

// --- Thursday: competitors and industry
function peerTable(list, me) {
  return h("div", { class: "list" },
    h("div", { class: "lrow head" }, h("span", {}, "Company"), h("span", {}, "Score"), h("span", {}, "Growth"), h("span", {}, "Margin"), h("span", {}, "P/S"), h("span", {}, "Value")),
    list.map((p) => h("button", { class: "lrow" + (p.t === me ? " me" : ""), onclick: () => openCompany(p.t) },
      h("span", {}, h("b", {}, p.t), h("small", {}, p.name)), h("span", {}, scorePill(p)), h("span", {}, pct(growthOf(p), true)),
      h("span", {}, pct(p.gm)), h("span", {}, p.ps == null ? "–" : num(p.ps, p.ps >= 100 ? 0 : 1)), h("span", {}, money(p.mcap)))));
}

function secPeers(c) {
  const ind = byInd[c.ind];
  const peers = DB.companies.filter((p) => p.ind === c.ind).sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1));
  const top = peers.slice(0, 8);
  if (!top.includes(c)) top.push(c);
  return h("article", { class: "card" }, h("div", { class: "tag" }, "Competitors and industry · " + c.t), h("h3", {}, `${ind.emoji} ${ind.name}`),
    h("p", {}, ind.why), h("p", { class: "key" }, "Number to watch: " + ind.metric), h("p", { class: "example" }, "Main risk: " + ind.risk),
    h("h4", {}, `How ${c.t} compares`), peerTable(top, c.t),
    h("p", { class: "muted" }, `${c.t} ranks ${peers.indexOf(c) + 1} of ${peers.length} by score in this industry. Tap a row to open that company.`),
    h("h4", {}, "This week's industry headlines"), headlineList(ind.headlines));
}

// --- Friday: evaluation
function factors(c) {
  const g = growthOf(c), contracts = c.events.filter((e) => e.k === "contract").length;
  return [
    ["Innovation", "Is the company solving an important problem?", c.desc],
    ["Market size", "How big could the demand for its products become?", "Industry: " + byInd[c.ind].name + ". Build your own estimate: customers × yearly spending."],
    ["Revenue growth", "Are more customers buying its products every year?", `Latest quarter ${pct(c.g_q, true)}, last fiscal year ${pct(c.g_fy, true)}, three-year average ${pct(c.cagr3, true)}.`],
    ["Competitive advantage", "Why can't another company easily replicate its technology?", `Gross margin ${pct(c.gm)}. A high margin that holds for years suggests customers cannot easily switch.`],
    ["Management", "Can its leadership execute its business plan?", c.events.some((e) => e.k === "people") ? "There was an executive or director change in the last 45 days." : "Compare what management promised a year ago with what happened."],
    ["Financial health", "Does it have enough money to survive and expand?", `Cash ${money(c.cash)}, debt ${money(c.debt)}, free cash flow ${money(c.fcf_ttm)} a year` + (c.runway != null ? `, about ${Math.round(Math.min(c.runway, 120))} months of cash.` : ".")],
    ["Profitability", "Is there a credible path toward making money?", `Operating margin ${pct(c.opm)}` + (c.opm_change != null ? `, ${c.opm_change >= 0 ? "up" : "down"} ${Math.abs(c.opm_change).toFixed(0)} points in the last fiscal year.` : ".")],
    ["Institutional ownership", "Which professional investors are investing in it?", c.holders ? `About ${c.holders.now.toLocaleString()} funds report holding it, against ${c.holders.prev.toLocaleString()} a quarter earlier (estimate).` : "Search the 13F filings for its name."],
    ["Customer adoption", "Are major companies becoming customers?", contracts ? `${contracts} material agreement${contracts > 1 ? "s" : ""} filed in the last 45 days. Open the filing to see with whom.` : "No material agreements filed in the last 45 days. Check the customer list in its annual report."],
    ["Valuation", "Is the current price already reflecting years of expected growth?", c.ps == null ? "No price-to-sales figure available." : `It is priced at ${num(c.ps)} times yearly sales while growing ${pct(g)}.`],
    ["Share dilution", "Is the company continuously issuing new shares?", c.dilution == null ? "Check the share count in the table above." : `The share count changed ${pct(c.dilution, true)} over one year.`],
    ["Catalysts", "What developments could significantly change the business?", `${c.events.length} notable filing${c.events.length === 1 ? "" : "s"} in the last 45 days. Think about product launches, approvals and contract decisions due in the next year.`],
  ];
}

function scenarioBox(c) {
  if (!c.ps || !c.rev_ttm || !c.mcap) return h("p", { class: "muted" }, "A scenario needs revenue and a market value, which this company does not have yet.");
  const g = Math.max(0, Math.min(growthOf(c) ?? 10, 60));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const all = store.get("scen", {});
  const s = all[c.t] || {
    bear: [Math.round(g * 0.2), +clamp(c.ps * 0.25, 1, 5).toFixed(1)],
    base: [Math.round(Math.max(g * 0.5, 5)), +clamp(c.ps * 0.5, 2, 10).toFixed(1)],
    bull: [Math.round(Math.max(g * 0.8, 10)), +clamp(c.ps * 0.75, 3, 15).toFixed(1)],
    dil: Math.round(clamp(c.dilution ?? 2, 0, 15)),
  };
  const grid = h("div", { class: "scen" }, h("span", {}), h("span", { class: "hd" }, "Growth % / yr"), h("span", { class: "hd" }, "Price ÷ sales then"), h("span", { class: "hd", style: "text-align:right" }, "In 5 years"));
  const outs = {};
  const recalc = () => {
    for (const k of ["bear", "base", "bull"]) {
      const [growth, multiple] = s[k];
      const x = c.rev_ttm * (1 + growth / 100) ** 5 * multiple / c.mcap / (1 + s.dil / 100) ** 5;
      outs[k].textContent = `×${x.toFixed(1)} (${pct((x ** 0.2 - 1) * 100, true)}/yr)`;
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
  for (const [k, label] of [["bear", "🐻 Bear"], ["base", "⚖️ Base"], ["bull", "🐂 Bull"]]) {
    outs[k] = h("span", { class: "out" });
    grid.append(h("b", {}, label), input(() => s[k][0], (v) => { s[k][0] = v; }, label + " growth"), input(() => s[k][1], (v) => { s[k][1] = v; }, label + " multiple"), outs[k]);
  }
  const dil = input(() => s.dil, (v) => { s.dil = v; }, "New shares per year, percent");
  dil.style.maxWidth = "80px";
  const box = h("div", {}, grid, h("p", { class: "muted row", style: "margin-top:8px" }, "New shares issued per year, %: ", dil),
    h("p", { class: "muted" }, `How to read it: today's sales of ${money(c.rev_ttm)} grow at your rate for five years, the market then pays your multiple of sales, and the result is divided among more shares. “×2.0” means the share price doubles. Change the numbers to test your own assumptions.`));
  setTimeout(recalc);
  return box;
}

function secEvaluate(c) {
  const node = h("article", { class: "card" }, h("div", { class: "tag" }, "Potential and risks · " + c.t), h("h3", {}, "Score from the figures: ", scorePill(c)));
  node.append(h("div", { class: "parts" }, PARTS.flatMap(([k, label]) => {
    const v = c.score.parts[k];
    return [h("span", {}, label), h("div", { class: "meter", title: v == null ? "not available" : v + " out of 10" }, h("i", { style: `width:${(v || 0) * 10}%` })), h("b", {}, v == null ? "–" : v.toFixed(0))];
  })), h("p", { class: "muted" }, "Each part is scored from 0 to 10 from the reported figures. The score cannot judge the product, the competitive advantage or the people. That part is yours:"));

  const rate = store.get("rate", {});
  const mine = rate[c.t] || {};
  const tally = h("p", { class: "key" });
  const showTally = () => {
    const v = Object.values(mine);
    tally.textContent = `Your view so far: ${v.filter((x) => x === 1).length} 👍 · ${v.filter((x) => x === 0).length} 🤔 · ${v.filter((x) => x === -1).length} 👎 of 12 factors.`;
  };
  node.append(h("h4", {}, "The twelve factors"));
  factors(c).forEach(([name, q, evidence], i) => {
    const buttons = [[1, "👍"], [0, "🤔"], [-1, "👎"]].map(([val, icon]) => {
      const b = h("button", { "aria-pressed": String(mine[i] === val), "aria-label": `${name}: ${val === 1 ? "good" : val === 0 ? "unsure" : "bad"}`, onclick: () => {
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
  node.append(tally, h("h4", {}, "Bull, base and bear"), scenarioBox(c));

  const note = h("textarea", { placeholder: "Why? What would have to happen for you to change your mind?", "aria-label": "Reason for your verdict" });
  const verdict = (label, text) => h("button", { class: "pill", onclick: (e) => {
    const journal = store.get("journal", []);
    journal.unshift({ t: c.t, name: c.name, date: new Date().toISOString().slice(0, 10), price: c.price, score: c.score.total, verdict: text, note: note.value });
    store.set("journal", journal);
    e.target.textContent = "✅ Saved to your journal";
  } }, label);
  node.append(h("h4", {}, "Your verdict"), note,
    h("div", { class: "actions" }, verdict("📈 Promising", "Promising"), verdict("👀 Keep watching", "Keep watching"), verdict("🚫 Not for me", "Not for me")),
    h("p", { class: "muted" }, "The journal keeps today's price next to your verdict, so you can check later how it turned out."));
  return node;
}

function openCompany(t) {
  const c = byT[t];
  if (!c) return;
  const sheet = $("#sheet");
  sheet.replaceChildren(
    h("div", { class: "sheet-top" }, h("b", {}, `${c.name} (${c.t})`), h("button", { class: "pill small", onclick: () => sheet.close() }, "✕ Close")),
    h("div", { class: "sheet-body" }, secOverview(c), secBusiness(c), secFinancials(c), secPeers(c), secEvaluate(c)));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

// ---------- Today ----------
let dayShown = new Date().getDay();

function focusDay(build) {
  const focus = WEEK.focus.map((t) => byT[t]).filter(Boolean);
  if (!focus.length) return [h("p", { class: "empty" }, "No company selected for this week yet. Run the update.")];
  const out = [h("article", { class: "card" }, h("div", { class: "tag" }, "This week's company"), companyHead(focus[0]), h("p", {}, focus[0].desc),
    h("div", { class: "actions" }, h("button", { class: "pill", onclick: () => openCompany(focus[0].t) }, "Open full study sheet"), followButton(focus[0]))), build(focus[0])];
  for (const c of focus.slice(1)) out.push(h("details", { class: "card" }, h("summary", {}, `Second company this week: ${c.name} (${c.t})`), build(c)));
  return out;
}

function renderToday() {
  const today = new Date().getDay();
  const r = ROUTINE[dayShown];
  const out = [
    h("div", { class: "days" }, [1, 2, 3, 4, 5, 6, 0].map((d) => h("button", { class: "day" + (d === today ? " today" : ""), "aria-pressed": String(d === dayShown), onclick: () => { dayShown = d; render(); } }, ROUTINE[d].name, h("small", {}, ["🔁", "🔎", "🏪", "📑", "🏭", "⚖️", "📜"][d])))),
    h("article", { class: "card hero" }, h("div", { class: "tag" }, `${d2name(dayShown)}${dayShown === today ? " · today" : ""} · about ${r.min} minutes`), h("h3", {}, r.title), h("p", {}, r.text)),
  ];

  if (dayShown === 1) {
    const picks = WEEK.discover.map((t) => byT[t]).filter(Boolean);
    out.push(...(picks.length ? picks.map(companyCard) : [h("p", { class: "empty" }, "No discoveries yet. Run the update.")]));
  } else if (dayShown === 2) out.push(...focusDay(secBusiness));
  else if (dayShown === 3) out.push(...focusDay(secFinancials));
  else if (dayShown === 4) out.push(...focusDay(secPeers));
  else if (dayShown === 5) out.push(...focusDay(secEvaluate));
  else if (dayShown === 6 && LES.cases.length) {
    const cs = LES.cases[WEEK.n % LES.cases.length];
    cs.cards.forEach((card) => out.push(lessonCard(card, `${cs.emoji} ${cs.title} · ${cs.kind} · ${cs.years}`)));
  } else if (dayShown === 0) {
    const quizzes = allLessons().filter((l) => l.card.quiz && seen.has(l.card.id));
    shuffled(quizzes, WEEK.week || "w").slice(0, 4).forEach((l) => out.push(h("article", { class: "card" }, h("div", { class: "tag" }, l.label), quizBox(l.card))));
    if (!quizzes.length) out.push(h("p", { class: "empty" }, "Learn a few lesson cards first and their questions will appear here."));
    out.push(h("h2", { class: "section" }, "Your predictions"), journalList());
  }

  const next = allLessons().filter((l) => !seen.has(l.card.id)).slice(0, 3);
  out.push(h("h2", { class: "section" }, "Today's lesson cards"));
  out.push(...(next.length ? next.map((l) => lessonCard(l.card, l.label, true)) : [h("p", { class: "empty" }, "🎉 You have learned every card. Open Learn to review them.")]));

  const watch = new Set([...follow, ...WEEK.focus]);
  let events = DB.companies.filter((c) => watch.has(c.t)).flatMap((c) => c.events.map((e) => ({ ...e, t: c.t })));
  let title = "What changed at companies you follow";
  if (!events.length) {
    events = DB.companies.flatMap((c) => c.events.filter((e) => e.k === "contract").map((e) => ({ ...e, t: c.t })));
    title = "New agreements filed this month";
  }
  events.sort((a, b) => b.d.localeCompare(a.d));
  out.push(h("h2", { class: "section" }, title), h("article", { class: "card" }, eventList(events.slice(0, 12), true)));
  view.replaceChildren(...out);
}
const d2name = (d) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d];

// ---------- Learn ----------
let openModule = null;
function renderLearn() {
  const out = [];
  if (openModule != null) {
    const group = openModule.kind === "case" ? LES.cases[openModule.i] : LES.modules[openModule.i];
    const label = openModule.kind === "case" ? `${group.emoji} ${group.title} · ${group.kind} · ${group.years}` : `${group.emoji} Module ${openModule.i + 1} · ${group.title}`;
    out.push(h("button", { class: "pill", style: "margin-bottom:12px", onclick: () => { openModule = null; render(); } }, "← All modules"));
    out.push(...group.cards.map((card) => lessonCard(card, label, openModule.kind !== "case")));
    view.replaceChildren(...out);
    return;
  }
  out.push(h("h2", { class: "section" }, "Fundamental analysis in 12 modules"));
  LES.modules.forEach((m, i) => {
    const done = m.cards.filter((c) => seen.has(c.id)).length;
    out.push(h("button", { class: "card mod", onclick: () => { openModule = { kind: "module", i }; render(); scrollTo(0, 0); } },
      h("div", { class: "tag" }, `Module ${i + 1} · ${done}/${m.cards.length} cards`), h("h3", {}, `${m.emoji} ${m.title}`), h("div", { class: "muted" }, m.goal),
      h("div", { class: "progress" }, h("i", { style: `width:${done / m.cards.length * 100}%` }))));
  });
  out.push(h("h2", { class: "section" }, "Case studies"));
  LES.cases.forEach((cs, i) => out.push(h("button", { class: "card mod", onclick: () => { openModule = { kind: "case", i }; render(); scrollTo(0, 0); } },
    h("div", { class: "tag" }, `${cs.kind} · ${cs.years}`), h("h3", {}, `${cs.emoji} ${cs.title}`))));
  view.replaceChildren(...out);
}

// ---------- Industries ----------
function renderIndustries() {
  view.replaceChildren(h("h2", { class: "section" }, "15 industries that could grow over the next decade"), ...DB.industries.map((ind) => {
    const list = DB.companies.filter((c) => c.ind === ind.id).sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1));
    return h("article", { class: "card" }, h("div", { class: "tag" }, ind.what), h("h3", {}, `${ind.emoji} ${ind.name}`),
      h("p", {}, ind.why), h("p", {}, h("b", {}, "How they make money: "), ind.money),
      h("p", { class: "key" }, "Number to watch: " + ind.metric), h("p", { class: "example" }, "Main risk: " + ind.risk),
      h("details", {}, h("summary", {}, "This week's headlines"), headlineList(ind.headlines)),
      h("div", { class: "actions" }, h("button", { class: "pill primary", onclick: () => { screen.ind = ind.id; tab = "screener"; render(); scrollTo(0, 0); } }, `See ${list.length} companies`),
        h("span", { class: "muted" }, "Top scores: " + list.slice(0, 3).map((c) => c.t).join(", "))));
  }));
}

// ---------- Screener ----------
const SORTS = {
  score: ["Best score", (c) => -(c.score.total ?? -1)],
  growth: ["Fastest growth", (c) => -(growthOf(c) ?? -999)],
  margin: ["Highest gross margin", (c) => -(c.gm ?? -999)],
  cheap: ["Lowest price ÷ sales", (c) => c.ps ?? 1e9],
  small: ["Smallest companies", (c) => c.mcap ?? 1e15],
  year: ["Best 1-year return", (c) => -(c.r1y ?? -999)],
};
const ONLY = {
  "": ["All companies", () => true],
  small: ["Under $10 billion", (c) => c.mcap && c.mcap < 1e10],
  quality: ["Growth 25%+, margin 40%+, low dilution", (c) => growthOf(c) >= 25 && c.gm >= 40 && (c.dilution ?? 0) < 5],
  cash: ["Generates cash", (c) => c.fcf_ttm > 0],
  contract: ["New agreement this month", (c) => c.events.some((e) => e.k === "contract")],
  follow: ["Companies I follow", (c) => follow.has(c.t)],
};

function renderScreener() {
  const listBox = h("div", {});
  const draw = () => {
    const q = screen.q.trim().toLowerCase();
    const list = DB.companies.filter((c) => (!screen.ind || c.ind === screen.ind) && ONLY[screen.only][1](c)
      && (!q || c.t.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q)))
      .sort((a, b) => SORTS[screen.sort][1](a) - SORTS[screen.sort][1](b));
    listBox.replaceChildren(h("p", { class: "muted" }, `${list.length} companies. Tap one to open its study sheet.`),
      list.length ? peerTable(list) : h("p", { class: "empty" }, "No company matches these filters."));
  };
  const select = (key, options, label) => {
    const el = h("select", { "aria-label": label }, options.map(([v, text]) => h("option", { value: v }, text)));
    el.value = screen[key];
    el.addEventListener("change", () => { screen[key] = el.value; draw(); });
    return el;
  };
  const search = h("input", { class: "wide", type: "search", placeholder: "Search by name, ticker or product", "aria-label": "Search" });
  search.value = screen.q;
  search.addEventListener("input", () => { screen.q = search.value; draw(); });
  view.replaceChildren(
    h("div", { class: "controls" }, search,
      select("ind", [["", "All industries"], ...DB.industries.map((i) => [i.id, `${i.emoji} ${i.name}`])], "Industry"),
      select("sort", Object.entries(SORTS).map(([k, v]) => [k, v[0]]), "Sort by"),
      Object.assign(select("only", Object.entries(ONLY).map(([k, v]) => [k, v[0]]), "Filter"), { className: "wide" })),
    listBox,
    h("p", { class: "muted", style: "margin-top:14px" }, "Score: 0 to 100 from reported figures (growth 30%, profitability 20%, financial health 20%, valuation 20%, dilution 10%). Growth is the latest quarter against a year earlier. P/S is market value divided by twelve months of sales. Banks and lenders are not well described by these measures."));
  draw();
}

// ---------- My list ----------
function journalList() {
  const journal = store.get("journal", []);
  if (!journal.length) return h("p", { class: "empty" }, "No predictions yet. On Friday, record a verdict at the end of a company's study sheet.");
  return h("div", {}, journal.map((j, i) => {
    const now = byT[j.t]?.price;
    const change = now && j.price ? (now / j.price - 1) * 100 : null;
    return h("article", { class: "card" }, h("div", { class: "tag" }, j.date), h("div", { class: "co-head" }, h("h3", {}, j.name), h("span", { class: "ticker" }, j.t)),
      h("p", {}, h("b", {}, j.verdict), j.note ? " · " + j.note : ""),
      h("p", { class: "muted" }, `Price then $${num(j.price, 2)} · now ${now ? "$" + num(now, 2) : "–"} · ${pct(change, true)} since your verdict`),
      h("div", { class: "actions" }, h("button", { class: "pill small", onclick: () => openCompany(j.t) }, "Open"),
        h("button", { class: "pill small", onclick: () => { journal.splice(i, 1); store.set("journal", journal); render(); } }, "Delete")));
  }));
}

function renderMine() {
  const mine = DB.companies.filter((c) => follow.has(c.t)).sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1));
  const events = mine.flatMap((c) => c.events.map((e) => ({ ...e, t: c.t }))).sort((a, b) => b.d.localeCompare(a.d));
  view.replaceChildren(
    h("h2", { class: "section" }, `Companies I follow (${mine.length})`),
    mine.length ? peerTable(mine) : h("p", { class: "empty" }, "Tap “☆ Follow” on any company to build your list. Aim for about 30 worth following."),
    mine.length ? h("h2", { class: "section" }, "Their latest filings") : null,
    mine.length ? h("article", { class: "card" }, eventList(events.slice(0, 15), true)) : null,
    h("h2", { class: "section" }, "Prediction journal"), journalList());
}

// ---------- shell ----------
function render() {
  $("#tabs").replaceChildren(...TABS.map(([id, label]) => h("button", { class: "chip", "aria-pressed": String(tab === id), onclick: () => { tab = id; openModule = null; render(); scrollTo(0, 0); } }, label)));
  ({ today: renderToday, learn: renderLearn, industries: renderIndustries, screener: renderScreener, mine: renderMine })[tab]();
  updateCount();
}

$("#aboutBtn").addEventListener("click", () => $("#about").showModal());
$("#exportBtn").addEventListener("click", () => {
  const data = Object.fromEntries(KEYS.map((k) => [k, store.get(k, null)]));
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })), download: "stock-tales-backup.json" });
  a.click();
});
$("#importBtn").addEventListener("click", () => $("#importFile").click());
$("#importFile").addEventListener("change", async (e) => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    KEYS.forEach((k) => { if (data[k] != null) store.set(k, data[k]); });
    location.reload();
  } catch { $("#dataDate").textContent = "That file could not be read as a backup."; }
});

async function start() {
  const get = (name) => fetch("data/" + name, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(name); return r.json(); });
  try {
    [LES, DB, WEEK] = await Promise.all([get("lessons.json"), get("companies.json"), get("week.json")]);
  } catch {
    view.replaceChildren(h("p", { class: "empty" }, "The data could not be loaded. Check your connection, or run the update: python tools/update.py"));
    return;
  }
  byT = Object.fromEntries(DB.companies.map((c) => [c.t, c]));
  byInd = Object.fromEntries(DB.industries.map((i) => [i.id, i]));
  $("#dataDate").textContent = `Data updated ${DB.updated} · ${DB.companies.length} companies · week ${WEEK.week}`;
  const wanted = new URLSearchParams(location.search).get("c");
  render();
  if (wanted) openCompany(wanted.toUpperCase());
}
start();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
