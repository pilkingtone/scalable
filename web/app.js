/* Scalable front end. Reads data/feeds.json (stories) and, when needed, data/sources.json
 * (each source's latest headlines), both built by `python -m scalable`.
 * Routes: #                 home: topic cards + top stories across every topic
 *         #tech             a topic's stories (clusters ranked by coverage and recency)
 *         #tech/columns     a box of latest headlines per source
 *         #tech/list        every headline, newest first
 *         #search?q=words   search across every section
 *         #s/<key>          one story (shareable link)
 *         ...?c=ai          any of the above filtered to a category
 */
(function () {
  "use strict";

  const state = {data: null, boxes: null, stories: [], topic: null, mode: "stories", q: "", cat: null, story: null};
  let CATS = [];   // [{id, name, re}] from data.categories
  const MODES = [["stories", "Stories"], ["columns", "Columns"], ["list", "List"]];
  // Monogram colors from Electable's validated categorical palette (white text on each).
  const BADGES = ["#2a78d6", "#eb6834", "#1baf7a", "#6250d6", "#e34948", "#008300", "#d55181", "#256abf"];
  const SISTER = {name: "Electable", url: "https://pilkingtone.github.io/electable/", blurb: "election forecasts"};
  const view = document.getElementById("view");
  const search = document.getElementById("search");

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const safeHref = (u) => /^https?:\/\//.test(u || "") ? u : null;
  const ago = (iso) => {
    if (!iso) return "";
    const m = Math.round((Date.now() - new Date(iso)) / 6e4);
    return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
  };
  const fmtTime = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString(undefined, {month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"}); };
  const timeEl = (iso, text) => { const t = el("time", null, text || ago(iso)); if (iso) { t.dateTime = iso; t.title = fmtTime(iso); } return t; };
  const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const shareKey = (url) => hash(url).toString(36);
  const monogram = (name) => name.replace(/^The\s+/i, "").split(/[\s·.+&-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const badge = (name, cls) => { const b = el("span", "badge" + (cls ? " " + cls : ""), monogram(name)); b.style.background = BADGES[hash(name) % BADGES.length]; b.setAttribute("aria-hidden", "true"); return b; };
  const out = (a) => { a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
  const plural = (n, w) => `${n} ${n === 1 ? w : w.endsWith("y") ? w.slice(0, -1) + "ies" : w + "s"}`;
  const topicName = (id) => (state.data.topics.find((t) => t.id === id) || {}).name || "";

  // Search words: every word must appear (in any order). Matches are highlighted.
  const words = () => state.q.split(/\s+/).filter(Boolean);
  const hasWords = (text) => { const t = text.toLowerCase(); return words().every((w) => t.includes(w)); };
  function highlighted(text) {
    const ws = words();
    if (!ws.length) return document.createTextNode(text);
    const rx = new RegExp("(" + ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
    const frag = document.createDocumentFragment();
    text.split(rx).forEach((part, i) => frag.appendChild(i % 2 ? el("mark", null, part) : document.createTextNode(part)));
    return frag;
  }
  const link = (title, url, cls) => {
    const a = el("a", cls); a.appendChild(highlighted(title));
    const h = safeHref(url); if (h) a.href = h; return out(a);
  };

  const storyText = (s) => [s.lead.title, s.lead.summary, s.ai && s.ai.summary, ...s.more.map((m) => m.title)].join(" ");
  const catOf = (id) => CATS.find((c) => c.id === id);
  const inCat = (text, id) => { const c = catOf(id); return !c || c.re.test(text); };
  // A story is in a category if its lead headline/summary says so, or at least half its headlines do.
  const storyInCat = (s, c) => c.re.test(`${s.lead.title} ${s.lead.summary || ""} ${(s.ai && s.ai.summary) || ""}`)
    || [s.lead.title, ...s.more.map((m) => m.title)].filter((t) => c.re.test(t)).length * 2 >= s.more.length + 1;
  const itemMatches = (it) => (!state.q || hasWords(`${it.title} ${it.summary || ""}`)) && inCat(`${it.title} ${it.summary || ""}`, state.cat);
  const storyMatches = (s) => (!state.q || hasWords(storyText(s))) && (!catOf(state.cat) || storyInCat(s, catOf(state.cat)));
  const hashFor = (topic, mode, cat) => "#" + (topic || "") + (topic && mode && mode !== "stories" ? "/" + mode : "") + (cat ? "?c=" + cat : "");

  /* ---------------- outlets and hidden sources ---------------- */
  // Readers can hide outlets; the choice stays in this browser.
  const HIDE_KEY = "scalable-hidden";
  let hidden = new Set();
  try { hidden = new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || "[]")); } catch (e) { /* storage unavailable */ }
  const saveHidden = () => { try { localStorage.setItem(HIDE_KEY, JSON.stringify([...hidden])); } catch (e) { /* storage unavailable */ } };
  let outletByName = {};
  const outletOf = (name) => outletByName[name] || name.split(" · ")[0].trim();
  const shownSource = (name) => !hidden.has(outletOf(name));

  // Stories with hidden outlets' headlines taken out (a story led by a hidden outlet is led
  // by its next headline; one with nothing left disappears).
  function visibleStories() {
    const all = state.data.stories;
    if (!hidden.size) return all;
    return all.flatMap((s) => {
      const ms = [s.lead, ...s.more].filter((m) => shownSource(m.source));
      if (!ms.length) return [];
      if (ms.length === s.more.length + 1) return [s];
      const n = new Set(ms.map((m) => m.source)).size;
      const lead = ms[0] === s.lead ? s.lead : {summary: "", ...ms[0]};
      return [{...s, lead, more: ms.filter((m) => m !== lead), n_sources: n, hot: s.hot && n >= 5,
        ai: ms[0] === s.lead ? s.ai : null}];
    });
  }
  const visibleBoxes = () => (state.boxes ? state.boxes.sources : []).filter((s) => shownSource(s.name));
  const directory = () => state.data.directory || state.data.sources || [];
  const sourcesIn = (topic) => directory().filter((s) => s.topic === topic && shownSource(s.name)).length;

  // Per-source headlines live in a second file, fetched the first time they're needed.
  let boxesLoading = null;
  function needBoxes() {
    if (state.boxes) return true;
    if (!boxesLoading) {
      boxesLoading = (state.data.sources ? Promise.resolve({sources: state.data.sources})
        : fetch("data/sources.json", {cache: "no-cache"}).then((r) => r.ok ? r.json() : null).catch(() => null))
        .then((b) => { state.boxes = b || {sources: []}; boxesLoading = null; render(); });
    }
    return false;
  }
  const loading = (what) => el("p", "banner loading", `Loading ${what}…`);

  /* ---------------- hover / focus preview (Columns and List) ---------------- */
  const tip = document.getElementById("preview");
  function preview(evt, item, source) {
    if (!item.summary) return;
    tip.replaceChildren(el("b", null, item.title), el("span", null, item.summary),
      el("small", null, [source, item.published ? fmtTime(item.published) : ""].filter(Boolean).join(" · ")));
    tip.hidden = false;
    const r = evt.currentTarget.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    let x = Math.min(r.left, innerWidth - w - 8), y = r.bottom + 6;
    if (y + h > innerHeight - 8) y = r.top - h - 6;
    tip.style.left = Math.max(8, x) + "px"; tip.style.top = Math.max(8, y) + "px";
  }
  const hide = () => { tip.hidden = true; };
  function withPreview(a, item, source) {
    if (!matchMedia("(hover: hover)").matches) return a;
    a.addEventListener("mouseenter", (e) => preview(e, item, source));
    a.addEventListener("focus", (e) => preview(e, item, source));
    a.addEventListener("mouseleave", hide); a.addEventListener("blur", hide);
    return a;
  }

  /* ---------------- shared pieces ---------------- */
  function kicker(label, note) {
    const k = el("div", "kicker"); k.append(el("b", null, label), el("i", "rule"));
    if (note) k.appendChild(el("span", null, note));
    return k;
  }

  // Share a story: the phone's share sheet where there is one, else copy the link.
  function shareButton(s) {
    const b = el("button", "share", "Share"); b.type = "button";
    b.setAttribute("aria-label", "Share this story");
    b.addEventListener("click", async () => {
      const url = location.href.split("#")[0] + "#s/" + shareKey(s.lead.url);
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        try { await navigator.share({title: s.lead.title, text: s.lead.title + " — via Scalable", url}); } catch (e) { /* cancelled */ }
        return;
      }
      let ok = false;
      try { await navigator.clipboard.writeText(url); ok = true; } catch (e) { /* no clipboard */ }
      if (!ok) { window.prompt("Copy this link:", url); return; }
      b.textContent = "Link copied"; b.classList.add("done");
      setTimeout(() => { b.textContent = "Share"; b.classList.remove("done"); }, 2000);
    });
    return b;
  }

  function storyCard(s, byId, opts) {
    const card = el("article", "story");
    const meta = el("div", "story-meta");
    meta.append(badge(s.lead.source), el("span", "src", s.lead.source), el("span", "dot", "·"));
    meta.appendChild(timeEl(s.updated, "Updated " + ago(s.updated)));
    if (s.n_sources > 1) meta.append(el("span", "dot", "·"), el("span", "mono", plural(s.n_sources, "source")));
    if (opts && opts.section) meta.append(el("span", "dot", "·"), el("span", "section-tag", topicName(s.topics[0])));
    if (s.hot) meta.appendChild(el("span", "hot", "HOT"));
    meta.appendChild(shareButton(s));
    const h = el("h3"); h.appendChild(link(s.lead.title, s.lead.url));
    card.append(meta, h);

    const summary = (s.ai && s.ai.summary) || s.lead.summary;
    if (summary) card.appendChild(el("p", "summary", summary));
    if (s.ai && s.ai.why_it_matters) {
      const w = el("div", "why"); w.append(el("b", null, "Why it matters"), s.ai.why_it_matters); card.appendChild(w);
    }
    if (s.more.length) {
      const row = el("div", "more-row"); row.appendChild(el("b", null, "MORE"));
      const all = (opts && opts.full) ? s.more : s.more.slice(0, 3);
      const add = (m) => { const a = link("", m.url); a.title = m.title; a.append(badge(m.source), m.source); row.insertBefore(a, extra); };
      const extra = s.more.length > all.length ? el("button", null, `+${s.more.length - all.length} more`) : null;
      if (extra) { extra.type = "button"; row.appendChild(extra); extra.addEventListener("click", () => { s.more.slice(3).forEach(add); extra.remove(); }); }
      all.forEach(add);
      card.appendChild(row);
    }
    const rel = (s.related || []).map((id) => byId[id]).filter(Boolean);
    if (rel.length) {
      const box = el("div", "related");
      rel.forEach((r) => {
        const d = el("div");
        if (r.ai && r.ai.label) d.appendChild(el("span", "rel-label", r.ai.label));
        d.appendChild(link(r.lead.title, r.lead.url));
        d.appendChild(el("small", null, [r.lead.source, r.n_sources > 1 ? plural(r.n_sources, "source") : "", ago(r.updated)].filter(Boolean).join(" · ")));
        box.appendChild(d);
      });
      card.appendChild(box);
    }
    return card;
  }

  const byIdMap = () => Object.fromEntries(state.stories.map((s) => [s.id, s]));
  const topicStories = (topic) => state.stories.filter((s) => topic === null || s.topics.includes(topic));

  /* ---------------- views ---------------- */
  function renderStories(topic) {
    const all = topicStories(topic), byId = byIdMap();
    const filtering = Boolean(state.cat);
    const lead = all.filter((s) => !s.related_to && storyMatches(s));
    const top = lead.slice(0, filtering ? 60 : 12);
    const frag = document.createDocumentFragment();
    frag.appendChild(kicker(state.cat ? catOf(state.cat).name : "Top stories",
      filtering ? plural(lead.length, "story") : "Ranked by coverage · refreshed every 30 min"));
    top.forEach((s) => frag.appendChild(storyCard(s, byId)));
    if (!top.length) frag.appendChild(el("p", "banner", "No stories in this category right now."));
    if (filtering || topic === null) return frag;

    // "More in <topic>": the rest, grouped by sub-category.
    const used = new Set(top.flatMap((s) => [s.id, ...s.related]));
    const rest = all.filter((s) => !used.has(s.id));
    if (!rest.length) return frag;
    frag.appendChild(kicker(`More in ${topicName(topic)}`));
    const groups = {};
    rest.forEach((s) => { const g = (s.category && s.category[topic]) || "More"; (groups[g] = groups[g] || []).push(s); });
    Object.keys(groups).sort((a, b) => (a === "More") - (b === "More") || groups[b].length - groups[a].length).forEach((g) => {
      frag.appendChild(el("h3", "section-h", g));
      const ul = el("ul", "rows");
      groups[g].slice(0, 8).forEach((s) => {
        const li = el("li"); li.appendChild(link(s.lead.title, s.lead.url));
        li.appendChild(el("span", "when", [ago(s.updated), s.n_sources > 1 ? `${s.n_sources}s` : s.lead.source].join(" · ")));
        ul.appendChild(li);
      });
      frag.appendChild(ul);
    });
    return frag;
  }

  function renderColumns(topic) {
    const grid = el("div", "grid");
    visibleBoxes().filter((s) => s.topic === topic).forEach((s) => {
      const items = s.items.filter(itemMatches);
      if (state.cat && !items.length) return;
      const card = el("article", "card source"), head = el("div", "source-head");
      const name = el("a", null, s.name); if (safeHref(s.home)) name.href = s.home; out(name);
      head.append(badge(s.name, "lg"), name); card.appendChild(head);
      const ul = el("ul", "heads");
      items.forEach((it) => {
        const li = el("li"); li.appendChild(withPreview(link(it.title, it.url), it, s.name));
        if (it.published) li.appendChild(timeEl(it.published));
        ul.appendChild(li);
      });
      card.appendChild(ul);
      const more = el("a", "more-link", `More from ${s.name} →`); if (safeHref(s.home)) more.href = s.home; card.appendChild(out(more));
      grid.appendChild(card);
    });
    if (!grid.children.length) return el("p", "banner", "No headlines match this filter.");
    return grid;
  }

  const headlineRows = (items, limit) => {
    const ul = el("ul", "rows");
    items.slice(0, limit).forEach((it) => {
      const li = el("li"), left = el("div", "list-item");
      left.append(badge(it.source), " ", withPreview(link(it.title, it.url), it, it.source));
      li.append(left, el("span", "when", [it.source, it.published ? ago(it.published) : ""].filter(Boolean).join(" · ")));
      ul.appendChild(li);
    });
    return ul;
  };
  const allHeadlines = (filter) => visibleBoxes().filter(filter)
    .flatMap((s) => s.items.map((it) => ({...it, source: s.name, topic: s.topic})))
    .sort((a, b) => (b.published || "").localeCompare(a.published || ""));

  function renderList(topic) {
    const items = allHeadlines((s) => s.topic === topic).filter(itemMatches);
    const frag = document.createDocumentFragment();
    frag.appendChild(kicker("Latest headlines", "Newest first"));
    frag.appendChild(items.length ? headlineRows(items) : el("p", "banner", "No headlines match this filter."));
    return frag;
  }

  // Search every section: matching stories first, then other matching headlines.
  function renderSearch() {
    const frag = document.createDocumentFragment(), byId = byIdMap();
    const found = state.stories.filter((s) => !s.related_to && storyMatches(s));
    const head = el("section", "page-head");
    head.append(updatedLine(), el("h1", "page-title", `Search: “${state.q}”`));
    const st = el("div", "stats"); st.append(`${plural(found.length, "story")} across every section`); head.appendChild(st);
    frag.append(head, chipRow(state.stories.filter((s) => !s.related_to && (!state.q || hasWords(storyText(s))))));
    frag.appendChild(kicker("Stories", found.length > 30 ? "Top 30 shown" : null));
    found.slice(0, 30).forEach((s) => frag.appendChild(storyCard(s, byId, {section: true})));
    if (!found.length) frag.appendChild(el("p", "banner", "No stories match. Try fewer or different words."));
    if (!needBoxes()) { frag.appendChild(loading("more headlines")); return frag; }
    const seen = new Set(found.flatMap((s) => [s.lead.url, ...s.more.map((m) => m.url)]));
    const items = allHeadlines(() => true).filter((it) => !seen.has(it.url) && itemMatches(it));
    if (items.length) {
      frag.appendChild(kicker("More headlines", items.length > 60 ? `Newest 60 of ${items.length}` : plural(items.length, "headline")));
      frag.appendChild(headlineRows(items, 60));
    }
    return frag;
  }

  // One shared story. Links survive updates: the key matches any of the story's headlines.
  function renderStory(key) {
    const frag = document.createDocumentFragment(), byId = byIdMap();
    const s = state.stories.find((x) => [x.lead, ...x.more].some((m) => shareKey(m.url) === key));
    const head = el("section", "page-head");
    const c = el("a", "crumb", "← All topics"); c.href = "#"; head.append(c, updatedLine());
    frag.appendChild(head);
    if (!s) {
      const b = el("div", "banner");
      b.append("This story is no longer on Scalable (stories stay for about three days). ");
      const a = el("a", null, "See today's top stories"); a.href = "#"; b.appendChild(a);
      frag.appendChild(b);
      return frag;
    }
    frag.appendChild(kicker(topicName(s.topics[0]) || "Story", plural(s.n_sources, "source")));
    frag.appendChild(storyCard(s, byId, {full: true}));
    const more = el("a", "more-link", `More in ${topicName(s.topics[0])} →`); more.href = hashFor(s.topics[0]);
    frag.appendChild(more);
    return frag;
  }

  // "Last updated Wed, Nov 25, 2026, 5:23 PM EST · 12 min ago", above each page title.
  function updatedLine() {
    const iso = state.data.generated_at, d = new Date(iso);
    const p = el("p", "updated");
    if (isNaN(d)) return p;
    const t = el("time", null, d.toLocaleString(undefined, {weekday: "short", month: "short", day: "numeric", year: "numeric",
      hour: "numeric", minute: "2-digit", timeZoneName: "short"}));
    t.dateTime = iso;
    p.append(el("b", null, "Last updated"), t, el("span", "updated-ago", "· " + ago(iso)));
    return p;
  }
  // Keep "x min ago" current, and pick up new headlines without a reload.
  function tick() {
    document.querySelectorAll(".updated-ago").forEach((e) => { e.textContent = "· " + ago(state.data.generated_at); });
  }
  async function refresh() {
    const data = await fetch("data/feeds.json", {cache: "no-cache"}).then((r) => r.ok ? r.json() : null).catch(() => null);
    if (!data || data.generated_at === state.data.generated_at) return;
    const y = scrollY;
    setData(data);
    if (state.boxes) { state.boxes = null; needBoxes(); }
    renderMeta(); render(); scrollTo(0, y);
  }

  function hiddenNote() {
    if (!hidden.size) return null;
    const p = el("p", "hidden-note");
    p.append(`Hiding ${plural(hidden.size, "outlet")} you chose · `);
    const edit = el("button", null, "Edit"); edit.type = "button";
    edit.addEventListener("click", openSources);
    const all = el("button", null, "Show all"); all.type = "button";
    all.addEventListener("click", () => { hidden.clear(); saveHidden(); setStories(); renderSources(); render(); });
    p.append(edit, " · ", all);
    return p;
  }

  function pageHead(title, statsText, withModes, crumb) {
    const head = el("section", "page-head");
    if (crumb) { const c = el("a", "crumb", "← All topics"); c.href = hashFor(null, null, state.cat); head.appendChild(c); }
    head.appendChild(updatedLine());
    head.appendChild(el("h1", "page-title", title));
    const row = el("div", "title-row");
    const st = el("div", "stats"); st.append(el("i", "live"), statsText); row.appendChild(st);
    head.appendChild(row);
    if (withModes) {
      const v = el("div", "views"); v.setAttribute("role", "group"); v.setAttribute("aria-label", "View");
      MODES.forEach(([id, label]) => {
        const b = el("button", null, label); b.type = "button"; b.setAttribute("aria-pressed", id === state.mode);
        b.addEventListener("click", () => { location.hash = hashFor(state.topic, id, state.cat); });
        v.appendChild(b);
      });
      head.appendChild(v);
    }
    const note = hiddenNote(); if (note) head.appendChild(note);
    return head;
  }

  // Category chips (AI, Wearables, ...): only those with something in view, with counts.
  function chipRow(things) {
    const nav = el("nav", "chips"); nav.setAttribute("aria-label", "Filter by category");
    const base = state.q ? "#search" : null;
    const add = (id, label, n) => {
      const a = el("a", "chip");
      if (base) { const p = new URLSearchParams({q: state.q}); if (id) p.set("c", id); a.href = base + "?" + p; }
      else a.href = hashFor(state.topic, state.mode, id);
      a.append(label); if (n != null) a.appendChild(el("span", null, String(n)));
      if ((state.cat || null) === id) a.setAttribute("aria-current", "true");
      nav.appendChild(a);
    };
    add(null, "All", null);
    CATS.forEach((c) => {
      const n = things.filter((t) => typeof t === "string" ? c.re.test(t) : storyInCat(t, c)).length;
      if (n || c.id === state.cat) add(c.id, c.name, n);
    });
    return nav;
  }

  function renderHome() {
    const d = state.data;
    const frag = document.createDocumentFragment();
    const n = directory().filter((s) => shownSource(s.name)).length;
    frag.appendChild(pageHead("All topics", `${n} sources · ${state.stories.length} stories in the last 3 days`, false, false));
    const cards = el("div", "topics");
    d.topics.forEach((t) => {
      const a = el("a", "card topic-card"); a.href = hashFor(t.id, null, null);
      const leads = topicStories(t.id).filter((s) => !s.related_to);
      a.append(el("h2", null, t.name), el("span", null, `${sourcesIn(t.id)} sources · ${leads.length} stories`));
      const ol = el("ol");
      leads.slice(0, 3).forEach((s) => ol.appendChild(el("li", null, s.lead.title)));
      a.appendChild(ol); cards.appendChild(a);
    });
    frag.appendChild(chipRow(state.stories.filter((s) => !s.related_to)));
    if (!state.cat) frag.appendChild(cards);
    frag.appendChild(renderStories(null));
    return frag;
  }

  function renderTopic() {
    const t = state.data.topics.find((x) => x.id === state.topic);
    const leads = topicStories(t.id).filter((s) => !s.related_to);
    const frag = document.createDocumentFragment();
    frag.appendChild(pageHead(t.name, `${sourcesIn(t.id)} sources · ${leads.length} stories`, true, true));
    if (state.mode === "stories") {
      frag.append(chipRow(leads), renderStories(t.id));
    } else if (!needBoxes()) {
      frag.appendChild(loading("headlines"));
    } else {
      const srcs = visibleBoxes().filter((s) => s.topic === t.id);
      frag.appendChild(chipRow(srcs.flatMap((s) => s.items.map((it) => `${it.title} ${it.summary || ""}`))));
      frag.appendChild(state.mode === "columns" ? renderColumns(t.id) : renderList(t.id));
    }
    return frag;
  }

  function route() {
    const [path, query] = location.hash.replace(/^#/, "").split("?");
    const params = new URLSearchParams(query || ""), [h, m] = path.split("/");
    const c = params.get("c");
    state.cat = catOf(c) ? c : null;
    state.story = h === "s" && m ? m : null;
    state.q = h === "search" ? (params.get("q") || "").trim().toLowerCase() : "";
    if (document.activeElement !== search || h !== "search") search.value = h === "search" ? params.get("q") || "" : "";
    state.topic = state.data.topics.some((t) => t.id === h) ? h : null;
    state.mode = MODES.some(([id]) => id === m) ? m : "stories";
  }

  function render() {
    hide();
    route();
    document.body.classList.toggle("wide", state.topic !== null && state.mode === "columns" && !state.q);
    view.replaceChildren(state.story ? renderStory(state.story) : state.q ? renderSearch() : state.topic ? renderTopic() : renderHome());
    const name = state.topic && topicName(state.topic), catName = state.cat && catOf(state.cat).name;
    document.title = state.q ? `“${state.q}” — Scalable`
      : [catName, name].filter(Boolean).join(" · ") + (name || catName ? " — Scalable" : "Scalable — Top Tech & Business News");
    const cur = view.querySelector('.chips [aria-current="true"]');
    if (cur) cur.scrollIntoView({block: "nearest", inline: "center"});
  }

  function renderMeta() {
    const d = state.data;
    const m = document.getElementById("meta"); m.replaceChildren();
    m.append("Updated ", el("strong", null, fmtTime(d.generated_at)), ` · ${outlets().length} outlets · refreshed about every 30 minutes`);
    renderSources();
    if (d.ai && d.ai.enabled) document.getElementById("ai-note").textContent =
      " Story summaries, “Why it matters” notes and story labels are written by AI from the outlets' own headlines and feed summaries, and may contain mistakes; follow the links for the full reporting.";
  }

  /* ---------------- sources list ---------------- */
  // One entry per outlet: "Reuters · Technology", "Reuters · Business" and "Reuters" become
  // "Reuters" (sources may also name their outlet in config), filed under one section (the
  // feed named just like the outlet, else its most general section) and linked to its homepage.
  const SECTION_RANK = ["news", "business", "markets", "tech", "ideas"];
  function outlets() {
    const by = new Map();
    directory().forEach((s) => {
      const name = outletOf(s.name);
      if (!by.has(name)) by.set(name, []);
      by.get(name).push(s);
    });
    const quiet = new Set((state.data.quiet || []).map((q) => q.name));
    return [...by].map(([name, feeds]) => {
      const allQuiet = feeds.every((f) => quiet.has(f.name));
      if (feeds.length === 1 && feeds[0].name === name) return {name, home: feeds[0].home, topic: feeds[0].topic, feeds: 1, quiet: allQuiet};
      const main = feeds.find((f) => f.name === name)
        || [...feeds].sort((a, b) => SECTION_RANK.indexOf(a.topic) - SECTION_RANK.indexOf(b.topic))[0];
      let home = main.home;
      try { home = new URL(main.home).origin; } catch (e) { /* keep */ }
      return {name, home, topic: main.topic, feeds: feeds.length, quiet: allQuiet};
    });
  }

  function openSources() {
    const det = document.querySelector("details.sources");
    if (!det) return;
    det.open = true; det.classList.add("editing");
    const b = det.querySelector(".sources-tools button"); if (b) b.textContent = "Done";
    det.scrollIntoView({behavior: "smooth", block: "start"});
  }

  function renderSources() {
    const d = state.data, box = document.getElementById("sources-note");
    const wasOpen = box.querySelector("details.sources[open]"), wasEditing = box.querySelector("details.sources.editing");
    box.replaceChildren();
    const all = outlets(), key = (n) => n.replace(/^the\s+/i, "").toLowerCase();
    const det = el("details", "sources"); det.open = Boolean(wasOpen);
    if (wasEditing) det.classList.add("editing");
    det.appendChild(el("summary", null, `Sources · ${all.length} outlets` + (hidden.size ? ` (${hidden.size} hidden)` : "")));
    const tools = el("div", "sources-tools");
    const edit = el("button", null, "Choose sources"); edit.type = "button";
    edit.addEventListener("click", () => { det.classList.toggle("editing"); edit.textContent = det.classList.contains("editing") ? "Done" : "Choose sources"; });
    if (wasEditing) edit.textContent = "Done";
    tools.append(edit, el("span", null, "Untick an outlet to hide its headlines. Saved in this browser only."));
    det.appendChild(tools);
    const grid = el("div", "sources-grid");
    d.topics.forEach((t) => {
      const list = all.filter((o) => o.topic === t.id).sort((a, b) => key(a.name).localeCompare(key(b.name)));
      if (!list.length) return;
      const col = el("section", list.length > 20 ? "big" : null);
      col.appendChild(el("h4", null, `${t.name} (${list.length})`));
      const ul = el("ul");
      list.forEach((o) => {
        const li = el("li"), cb = el("input");
        cb.type = "checkbox"; cb.checked = !hidden.has(o.name); cb.setAttribute("aria-label", `Show ${o.name}`);
        cb.addEventListener("change", () => {
          if (cb.checked) hidden.delete(o.name); else hidden.add(o.name);
          saveHidden(); setStories(); li.classList.toggle("off", !cb.checked);
          det.querySelector("summary").textContent = `Sources · ${all.length} outlets` + (hidden.size ? ` (${hidden.size} hidden)` : "");
          render();
        });
        const a = link(o.name, o.home);
        if (o.feeds > 1) a.title = `${o.feeds} feeds across Scalable's sections`;
        li.append(cb, a);
        if (o.quiet) { const q = el("span", "quiet", "quiet"); q.title = "No new headlines for 2+ days"; li.appendChild(q); }
        if (hidden.has(o.name)) li.classList.add("off");
        ul.appendChild(li);
      });
      col.appendChild(ul); grid.appendChild(col);
    });
    det.append(grid, el("p", "sources-foot", "Outlets that feed several sections are listed once, under their main one."));
    box.appendChild(det);
  }

  /* ---------------- theme ---------------- */
  // Light / Dark switch. Until someone picks, the page follows the device setting.
  const themeButtons = document.querySelectorAll("[data-theme-choice]");
  const darkQuery = matchMedia("(prefers-color-scheme: dark)");
  function showTheme() {
    const t = document.documentElement.dataset.theme || (darkQuery.matches ? "dark" : "light");
    themeButtons.forEach((b) => b.setAttribute("aria-pressed", b.dataset.themeChoice === t));
  }
  themeButtons.forEach((b) => b.addEventListener("click", () => {
    document.documentElement.dataset.theme = b.dataset.themeChoice;
    try { localStorage.setItem("scalable-theme", b.dataset.themeChoice); } catch (e) { /* storage unavailable */ }
    showTheme();
  }));
  darkQuery.addEventListener("change", showTheme);
  showTheme();

  /* ---------------- search box ---------------- */
  // Typing searches every section as you go; the address (#search?q=...) can be shared.
  let before = "#", typing;
  search.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      const q = search.value.trim();
      if (!location.hash.startsWith("#search")) before = location.hash || "#";
      history.replaceState(null, "", q ? "#search?q=" + encodeURIComponent(q) : before);
      render();
    }, 150);
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { search.value = ""; search.dispatchEvent(new Event("input")); search.blur(); }
  });
  addEventListener("keydown", (e) => {
    if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); search.focus(); }
  });

  function setStories() { state.stories = visibleStories(); }
  function setData(data) {
    data.stories = data.stories || [];
    state.data = data;
    outletByName = Object.fromEntries((data.directory || []).map((s) => [s.name, s.outlet || s.name.split(" · ")[0].trim()]));
    setStories();
  }

  function sisterLink() {
    const p = document.getElementById("sister");
    if (!p) return;
    const a = out(el("a", null, SISTER.name)); a.href = SISTER.url;
    p.append("Also from us: ", a, ` — ${SISTER.blurb}.`);
  }

  async function load() {
    sisterLink();
    const data = await fetch("data/feeds.json", {cache: "no-cache"}).then((r) => r.ok ? r.json() : null).catch(() => null);
    if (!data) {
      const e = document.getElementById("empty"); e.hidden = false;
      e.textContent = "Headlines haven't been compiled yet. Run: python -m scalable";
      return;
    }
    CATS = (data.categories || []).flatMap((c) => {
      try { return [{id: c.id, name: c.name, re: new RegExp(c.pattern, "i")}]; } catch (e) { return []; }
    });
    setData(data);
    renderMeta(); render();
    addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
    addEventListener("scroll", hide, {passive: true});
    setInterval(tick, 60e3);
    setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60e3);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { tick(); refresh(); } });
  }
  load();
})();
