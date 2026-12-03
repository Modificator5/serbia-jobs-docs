"use strict";
/*
 * Serbia Jobs Mini App.
 * Pure helpers are exported for offline tests; the DOM layer starts only in a browser.
 * No frameworks, no dependencies, no network calls except jobs.json and Telegram SDK.
 */

const CATS = {
  ugostiteljstvo: "Гастрономия",
  turizam: "Туризм",
  trgovina: "Торговля",
  it: "IT",
  gradjevina: "Стройка",
  proizvodnja: "Производство",
  zanat: "Ремесло",
  medicina: "Медицина",
  administracija: "Офис",
  prevoz: "Транспорт",
  dostava: "Доставка",
  poljoprivreda: "Сельское хозяйство",
  obrazovanje: "Образование",
  finansije: "Финансы",
  marketing: "Маркетинг",
  higijena: "Уборка",
  bezbednost: "Охрана",
  fizicki: "Физический труд",
  njega: "Уход",
  drugo: "Другое",
};

const SOURCES = {
  infostud: "Infostud",
  kupujemprodajem: "KupujemProdajem",
  halooglasi: "HaloOglasi",
  helloworld: "HelloWorld",
  klikdoposla: "KlikDoPosla",
  poslovi: "Poslovi.rs",
  jobhunter: "JobHunter.rs",
};

const SHARDS = 8;
const PAGE = 50;
const THEME_KEY = "sj_theme";
const FILTERS_KEY = "sj_filters_v1";
const APP_VERSION = "2026-12-03-4";

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

// Serbian Latin fold: search "prodavac" finds "Prodavac", "č" == "c", "đ" == "dj".
function norm(s) {
  return String(s == null ? "" : s)
    .toLowerCase()
    .replace(/đ/g, "dj")
    .replace(/[čć]/g, "c")
    .replace(/š/g, "s")
    .replace(/ž/g, "z")
    .replace(/\s+/g, " ")
    .trim();
}

function parseQuery(search) {
  const out = {};
  const raw = String(search == null ? "" : search).replace(/^\?/, "");
  if (!raw) return out;
  for (const part of raw.split("&")) {
    if (!part) continue;
    const i = part.indexOf("=");
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? "" : part.slice(i + 1);
    try {
      out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, " "));
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function dayNumber(d) {
  return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86400000);
}

function relativeDate(posted, now) {
  if (!posted) return "";
  const d = new Date(String(posted) + "T12:00:00");
  if (isNaN(d.getTime())) return "";
  const today = now == null ? new Date() : new Date(now);
  const diff = dayNumber(today) - dayNumber(d);
  if (diff <= 0) return "сегодня";
  if (diff === 1) return "вчера";
  if (diff < 7) return `${diff} дн. назад`;
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

function formatSalary(job) {
  if (!job) return "";
  if (job.salary_raw) return job.salary_raw;
  if (job.salary_min == null && job.salary_max == null) return "";
  const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const cur = job.salary_cur || "";
  if (job.salary_min != null && job.salary_max != null && job.salary_min !== job.salary_max) {
    return `${fmt(job.salary_min)} – ${fmt(job.salary_max)} ${cur}`.trim();
  }
  return `${fmt(job.salary_min != null ? job.salary_min : job.salary_max)} ${cur}`.trim();
}

function shardOf(key, shards) {
  const n = shards || SHARDS;
  let h = 5381;
  for (const ch of String(key)) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return h % n;
}

function searchBlob(job) {
  if (!job._blob) {
    job._blob = norm([job.title_ru, job.title_sr, job.company_short, job.city, job.snippet].join(" "));
  }
  return job._blob;
}

function sortJobs(jobs) {
  return jobs.slice().sort((a, b) => {
    const ap = a.posted_at || "";
    const bp = b.posted_at || "";
    if (ap !== bp) {
      if (!ap) return 1;
      if (!bp) return -1;
      return ap < bp ? 1 : -1;
    }
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  });
}

function matchesFilter(job, f, now) {
  const blob = searchBlob(job);
  const q = norm(f.q || "");
  if (q) {
    for (const token of q.split(" ")) {
      if (token && !blob.includes(token)) return false;
    }
  }
  const ex = norm(f.exclude || "");
  if (ex) {
    for (const token of ex.split(" ")) {
      if (token && blob.includes(token)) return false;
    }
  }
  const cats = f.cats || [];
  if (cats.length && !cats.includes(job.category_tag || "drugo")) return false;
  const sources = f.sources || [];
  if (sources.length && !sources.includes(job.source)) return false;
  const city = norm(f.city || "");
  if (city && !norm(job.city || "").includes(city)) return false;
  if (f.salary === "yes" && !(job.salary_raw || job.salary_min != null || job.salary_max != null)) return false;
  if (f.cur && job.salary_cur !== f.cur) return false;
  const days = Number(f.days) || 0;
  if (days > 0) {
    if (!job.posted_at) return false;
    const d = new Date(String(job.posted_at) + "T12:00:00");
    if (isNaN(d.getTime())) return false;
    const diff = dayNumber(now == null ? new Date() : new Date(now)) - dayNumber(d);
    if (diff < 0 || diff >= days) return false;
  }
  const hidden = f.hidden;
  if (hidden && (typeof hidden.has === "function" ? hidden.has(job.id) : Array.isArray(hidden) && hidden.includes(job.id))) {
    return false;
  }
  return true;
}

function filterJobs(jobs, filters, now) {
  const f = filters || {};
  return sortJobs((jobs || []).filter((j) => matchesFilter(j, f, now)));
}

function defaultFilters() {
  return { q: "", exclude: "", cats: [], sources: [], city: "", salary: "any", cur: "", days: 0 };
}

/* ------------------------------------------------------------------ */
/* Browser layer                                                       */
/* ------------------------------------------------------------------ */

const isBrowser = typeof document !== "undefined" && typeof window !== "undefined";

if (isBrowser) {
  const tg = (window.Telegram && window.Telegram.WebApp) || null;
  const S = {
    jobs: [],
    byId: new Map(),
    tab: "feed",
    limit: PAGE,
    filters: defaultFilters(),
    saved: new Map(),
    hidden: new Map(),
    loaded: false,
    error: null,
  };
  const dirty = { saved: new Set(), hidden: new Set() };
  let persistTimer = null;

  const $ = (sel) => document.querySelector(sel);
  const view = $("#view");
  const sheet = $("#sheet");
  const toastEl = $("#toast");
  const statsEl = $("#stats");
  const savedCountEl = $("#savedCount");

  function lsGet(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }
  function lsSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch { /* private mode */ }
  }

  function showToast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  function saveFilters() {
    const f = S.filters;
    lsSet(FILTERS_KEY, JSON.stringify({
      q: f.q, exclude: f.exclude, cats: f.cats, sources: f.sources,
      city: f.city, salary: f.salary, cur: f.cur, days: f.days,
    }));
  }

  function loadFilters() {
    try {
      const raw = lsGet(FILTERS_KEY);
      if (!raw) return;
      const f = JSON.parse(raw);
      Object.assign(S.filters, {
        q: String(f.q || ""),
        exclude: String(f.exclude || ""),
        cats: Array.isArray(f.cats) ? f.cats.filter((c) => CATS[c]) : [],
        sources: Array.isArray(f.sources) ? f.sources.filter((s) => SOURCES[s]) : [],
        city: String(f.city || ""),
        salary: f.salary === "yes" ? "yes" : "any",
        cur: ["RSD", "EUR", "USD"].includes(f.cur) ? f.cur : "",
        days: [1, 7, 30].includes(Number(f.days)) ? Number(f.days) : 0,
      });
    } catch { /* ignore broken state */ }
  }

  function applyTheme(theme) {
    const t = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    lsSet(THEME_KEY, t);
    const btn = $("#themeToggle");
    if (btn) {
      btn.textContent = t === "light" ? "☾" : "◐";
      btn.setAttribute("aria-label", t === "light" ? "Включить тёмную тему" : "Включить светлую тему");
    }
    if (tg && typeof tg.setHeaderColor === "function") {
      try { tg.setHeaderColor(t === "light" ? "#f4f7fa" : "#0e1621"); } catch { /* older clients */ }
    }
    if (tg && typeof tg.setBackgroundColor === "function") {
      try { tg.setBackgroundColor(t === "light" ? "#f4f7fa" : "#0e1621"); } catch { /* older clients */ }
    }
  }

  function cloudAvailable() {
    return Boolean(tg && tg.CloudStorage && typeof tg.CloudStorage.getItems === "function");
  }

  function shardKeys(prefix) {
    const keys = [];
    for (let i = 0; i < SHARDS; i++) keys.push(`sj_${prefix}_${i}`);
    return keys;
  }

  function readLocalMap(prefix) {
    const out = {};
    for (const key of shardKeys(prefix)) {
      try {
        const parsed = JSON.parse(lsGet(key) || "{}");
        for (const [id, ts] of Object.entries(parsed)) {
          const n = Number(ts) || 0;
          if (!out[id] || out[id] < n) out[id] = n;
        }
      } catch { /* ignore a broken shard */ }
    }
    return out;
  }

  function getItems(keys) {
    return new Promise((resolve) => {
      if (!cloudAvailable()) return resolve([]);
      let done = false;
      const finish = (items) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(items);
      };
      // A Telegram client may never call the callback. Never let CloudStorage
      // block the vacancy feed.
      const timer = setTimeout(() => finish([]), 3000);
      try {
        tg.CloudStorage.getItems(keys, (err, items) => finish(err ? [] : items || []));
      } catch { finish([]); }
    });
  }

  async function loadMap(prefix) {
    const local = readLocalMap(prefix);
    const cloud = {};
    for (const item of await getItems(shardKeys(prefix))) {
      try {
        const parsed = JSON.parse(item.value || "{}");
        for (const [id, ts] of Object.entries(parsed)) {
          const n = Number(ts) || 0;
          if (!cloud[id] || cloud[id] < n) cloud[id] = n;
        }
      } catch { /* ignore a broken shard */ }
    }
    const out = new Map();
    for (const src of [local, cloud]) {
      for (const [id, ts] of Object.entries(src)) {
        if (!out.has(id) || out.get(id) < ts) out.set(id, ts);
      }
    }
    return out;
  }

  function persist(prefix, map, dirtyShards) {
    for (const shard of dirtyShards) {
      const obj = {};
      for (const [id, ts] of map) if (shardOf(id) === shard) obj[id] = ts;
      const value = JSON.stringify(obj);
      const key = `sj_${prefix}_${shard}`;
      lsSet(key, value);
      if (value.length > 3500) console.warn(`${key} is ${value.length} chars, close to the 4096 CloudStorage limit`);
      if (cloudAvailable()) {
        try {
          tg.CloudStorage.setItem(key, value, (err) => {
            if (err) showToast("Не удалось сохранить в облако");
          });
        } catch { /* keep the localStorage copy */ }
      }
    }
    dirtyShards.clear();
  }

  function schedulePersist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persist("saved", S.saved, dirty.saved);
      persist("hidden", S.hidden, dirty.hidden);
    }, 400);
  }

  function markDirty(prefix, id) {
    dirty[prefix].add(shardOf(id));
    schedulePersist();
  }

  function pruneMaps() {
    const ids = S.byId;
    for (const map of [S.saved, S.hidden]) {
      for (const id of Array.from(map.keys())) {
        if (!ids.has(id)) map.delete(id);
      }
    }
  }

  function mergeMap(target, source) {
    for (const [id, ts] of source) {
      if (!target.has(id) || target.get(id) < ts) target.set(id, ts);
    }
  }

  function updateCounters() {
    statsEl.textContent = `${S.jobs.length} вакансий · ${S.saved.size} сохранено`;
    savedCountEl.textContent = S.saved.size ? String(S.saved.size) : "";
  }

  // Absolute URL built from the current path. Fixes `/jobs` without a trailing
  // slash, which a WebView may resolve to `/jobs.json` instead of `/jobs/jobs.json`.
  function assetUrl(name) {
    const p = (window.location && window.location.pathname) || "/";
    let dir;
    if (/\/$/.test(p)) dir = p;
    else if (/\.[a-z0-9]+$/i.test(p)) dir = p.replace(/[^/]*$/, "");
    else dir = p + "/";
    return dir + name;
  }

  function fetchJson(url) {
    const bust = url + (url.includes("?") ? "&" : "?") + "v=" + Date.now();
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        fn(value);
      };
      // Hard timeout: some WebViews neither resolve nor reject fetch().
      const timer = setTimeout(() => finish(reject, new Error("таймаут 12 с")), 12000);
      try {
        fetch(bust, { cache: "no-store" })
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
          })
          .then((data) => finish(resolve, data))
          .catch((e) => finish(reject, e));
      } catch (e) {
        finish(reject, e);
      }
    });
  }

  // Fallback for WebViews where fetch() is blocked or unreliable: the exporter
  // writes jobs.js with `window.__JOBS__ = {...}` next to jobs.json.
  function loadViaScript() {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      let done = false;
      const finish = (fn, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        fn(value);
      };
      const timer = setTimeout(() => finish(reject, new Error("таймаут 15 с")), 15000);
      script.src = assetUrl("jobs.js") + "?v=" + Date.now();
      script.async = true;
      script.onload = () => {
        const data = window.__JOBS__;
        if (data && Array.isArray(data.jobs)) finish(resolve, data);
        else finish(reject, new Error("jobs.js загрузился без данных"));
      };
      script.onerror = () => finish(reject, new Error("jobs.js не загрузился"));
      document.head.appendChild(script);
    });
  }

  function categoryLabel(key) { return CATS[key] || CATS.drugo; }
  function sourceLabel(key) { return SOURCES[key] || key || "Источник"; }

  function isNew(job) {
    if (!job.posted_at) return false;
    const d = new Date(String(job.posted_at) + "T12:00:00");
    if (isNaN(d.getTime())) return false;
    const diff = dayNumber(new Date()) - dayNumber(d);
    return diff === 0 || diff === 1;
  }

  function renderCard(job) {
    const title = job.title_ru || job.title_sr || "Без названия";
    const saved = S.saved.has(job.id);
    const meta = [job.company_short, job.city].filter(Boolean).map(esc).join(" · ");
    const salary = formatSalary(job);
    return `<article class="card" data-action="open" data-id="${esc(job.id)}">
      <div class="card-top">
        ${isNew(job) ? '<span class="badge">новое</span>' : ""}
        <span class="src">${esc(sourceLabel(job.source))}</span>
      </div>
      <h2>${esc(title)}</h2>
      ${meta ? `<p class="meta">${meta}</p>` : ""}
      ${salary ? `<p class="salary">${esc(salary)}</p>` : ""}
      <p class="meta">${esc(relativeDate(job.posted_at))}</p>
      ${job.snippet ? `<p class="snippet">${esc(job.snippet)}</p>` : ""}
      <div class="tags">${job.category_tag ? `<span class="tag">${esc(categoryLabel(job.category_tag))}</span>` : ""}</div>
      <div class="card-actions">
        <button type="button" data-action="toggle-save" data-id="${esc(job.id)}" aria-pressed="${saved ? "true" : "false"}">${saved ? "★ Сохранено" : "☆ Сохранить"}</button>
        <button type="button" data-action="toggle-hide" data-id="${esc(job.id)}">Скрыть</button>
      </div>
    </article>`;
  }

  function filtered() {
    const f = Object.assign({}, S.filters, { hidden: S.hidden });
    return filterJobs(S.jobs, f);
  }

  function renderFeed() {
    view.innerHTML = `<div class="toolbar">
        <input type="search" id="feedSearch" placeholder="Поиск: профессия, компания, город" value="${esc(S.filters.q)}" aria-label="Поиск по вакансиям">
        <select id="feedDays" aria-label="Период">
          ${dayOption(0, "Все время")}
          ${dayOption(1, "Сегодня")}
          ${dayOption(7, "7 дней")}
          ${dayOption(30, "30 дней")}
        </select>
      </div>
      <p class="counter" id="counter" aria-live="polite"></p>
      <div id="list"></div>
      <div id="moreWrap"></div>`;
    renderList();
  }

  function dayOption(value, label) {
    return `<option value="${value}"${Number(S.filters.days) === value ? " selected" : ""}>${label}</option>`;
  }

  function renderList() {
    const listEl = $("#list");
    if (!listEl) return;
    const list = filtered();
    const shown = Math.min(S.limit, list.length);
    const counter = $("#counter");
    if (counter) counter.innerHTML = `<b>${shown}</b> из <b>${list.length}</b>`;
    if (!list.length) {
      listEl.innerHTML = `<div class="empty"><p>Ничего не найдено. Ослабьте фильтры.</p><button type="button" class="more" data-action="reset">Сбросить фильтры</button></div>`;
      const moreWrap = $("#moreWrap");
      if (moreWrap) moreWrap.innerHTML = "";
      return;
    }
    listEl.innerHTML = list.slice(0, shown).map(renderCard).join("");
    const moreWrap = $("#moreWrap");
    if (!moreWrap) return;
    moreWrap.innerHTML = shown < list.length
      ? `<button type="button" class="more" data-action="more">Показать ещё 50</button>`
      : "";
  }

  function countBy(jobs, key) {
    const map = new Map();
    for (const j of jobs) {
      const v = j[key] || (key === "category_tag" ? "drugo" : "");
      if (!v) continue;
      map.set(v, (map.get(v) || 0) + 1);
    }
    return map;
  }

  function cityOptions() {
    const counts = countBy(S.jobs, "city");
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 100)
      .map(([city]) => `<option value="${esc(city)}"></option>`)
      .join("");
  }

  function chip(label, count, pressed, action, value) {
    return `<button type="button" class="chip" data-action="${action}" data-value="${esc(value)}" aria-pressed="${pressed ? "true" : "false"}">${esc(label)}${count != null ? ` <small>${count}</small>` : ""}</button>`;
  }

  function renderFilters() {
    const catCounts = countBy(S.jobs, "category_tag");
    const srcCounts = countBy(S.jobs, "source");
    const catChips = Object.entries(CATS).map(([key, label]) =>
      chip(label, catCounts.get(key) || 0, S.filters.cats.includes(key), "toggle-cat", key)).join("");
    const srcChips = Object.entries(SOURCES).map(([key, label]) =>
      chip(label, srcCounts.get(key) || 0, S.filters.sources.includes(key), "toggle-src", key)).join("");
    const sel = (value, current) => value === current ? " selected" : "";
    view.innerHTML = `<section class="panel">
        <h2>Категория</h2>
        <div class="chips">${catChips}</div>
      </section>
      <section class="panel">
        <h2>Источник</h2>
        <div class="chips">${srcChips}</div>
      </section>
      <section class="panel">
        <h2>Город и условия</h2>
        <label class="field"><span>Город</span>
          <input id="fCity" list="cityList" value="${esc(S.filters.city)}" placeholder="Начните вводить город">
          <datalist id="cityList">${cityOptions()}</datalist>
        </label>
        <div class="row-2">
          <label class="field"><span>Зарплата</span>
            <select id="fSalary">
              <option value="any"${sel("any", S.filters.salary)}>Любая</option>
              <option value="yes"${sel("yes", S.filters.salary)}>Только с зарплатой</option>
            </select>
          </label>
          <label class="field"><span>Валюта</span>
            <select id="fCur"${S.filters.salary === "yes" ? "" : " disabled"}>
              <option value=""${sel("", S.filters.cur)}>Любая</option>
              <option value="RSD"${sel("RSD", S.filters.cur)}>RSD</option>
              <option value="EUR"${sel("EUR", S.filters.cur)}>EUR</option>
              <option value="USD"${sel("USD", S.filters.cur)}>USD</option>
            </select>
          </label>
        </div>
        <div class="row-2">
          <label class="field"><span>Период</span>
            <select id="fDays">
              ${dayOption(0, "Все время")}
              ${dayOption(1, "Сегодня")}
              ${dayOption(7, "7 дней")}
              ${dayOption(30, "30 дней")}
            </select>
          </label>
          <label class="field"><span>Исключить слова</span>
            <input id="fExclude" value="${esc(S.filters.exclude)}" placeholder="например: ночь, водитель">
          </label>
        </div>
        <div class="actions">
          <button type="button" data-action="reset">Сбросить</button>
          <button type="button" class="primary" data-action="show-feed">Показать вакансии</button>
        </div>
      </section>`;
  }

  function renderSaved() {
    const list = sortJobs(S.jobs.filter((j) => S.saved.has(j.id) && !S.hidden.has(j.id)));
    view.innerHTML = `<p class="counter" aria-live="polite"><b>${list.length}</b> сохранено</p>
      <div id="savedList">${list.length
        ? list.map(renderCard).join("")
        : '<div class="empty"><p>Пока ничего не сохранено. Нажмите ☆ в карточке вакансии.</p><button type="button" class="more" data-action="show-feed">Перейти в ленту</button></div>'}</div>`;
  }

  function renderAbout() {
    const sources = new Set(S.jobs.map((j) => j.source).filter(Boolean));
    const cities = new Set(S.jobs.map((j) => j.city).filter(Boolean));
    view.innerHTML = `<section class="note">
      <h2>Что это</h2>
      <p>Лента вакансий из открытых источников Сербии. Данные обновляются вместе с базой проекта, фильтры работают на устройстве и не отправляют запросов на сервер.</p>
      <div class="stats">
        <div class="stat"><b>${S.jobs.length}</b><span>вакансий</span></div>
        <div class="stat"><b>${sources.size}</b><span>источников</span></div>
        <div class="stat"><b>${cities.size}</b><span>городов</span></div>
        <div class="stat"><b>${S.saved.size}</b><span>сохранено</span></div>
      </div>
      <h2>Как пользоваться</h2>
      <p>Ищите по профессии, компании или городу. Фильтры по категории и источнику помогают сузить список. ☆ сохраняет вакансию, «Скрыть» убирает её из ленты. Сохранённые синхронизируются через Telegram CloudStorage, если клиент это поддерживает.</p>
      <h2>Откуда берётся карточка</h2>
      <p><b>Заголовок.</b> Основа — <i>title_sr</i> из объявления на сайте-источнике. Русский <i>title_ru</i> не переводится заново для каждой вакансии: он берётся из общего кэша профессий, где каждый уникальный сербский заголовок переведён один раз. Если перевода ещё нет, показывается сербский оригинал.</p>
      <p><b>Остальные поля.</b> Компания, город, зарплата, дата и текст — как в источнике, без пересчёта валют и без домысливания. Категория определяется автоматически по заголовку и тексту. Контакты (телефон, email) показываются только если они были в самом объявлении или в профиле компании.</p>
      <h2>Контакты и первоисточник</h2>
      <p>Отклик всегда происходит на сайте-источнике: приложение не собирает отклики и не хранит личные данные. Новости проекта — в канале <a href="https://t.me/rsjoobs" target="_blank" rel="noopener">@rsjoobs</a>.</p>
      <h2>Ограничения</h2>
      <p>Зарплаты указаны как в объявлении. Валюты не приводятся друг к другу, поэтому фильтр по сумме не используется. Часть объявлений публикуется без зарплаты и без города.</p>
      <p class="note">Версия: ${esc(APP_VERSION)}</p>
    </section>`;
  }

  function render() {
    updateCounters();
    document.querySelectorAll(".tabs button[data-tab]").forEach((b) => {
      if (b.dataset.tab === S.tab) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    if (S.error) {
      view.innerHTML = `<div class="load-error"><p>${esc(S.error)}</p><p class="note">Версия: ${esc(APP_VERSION)}</p><button type="button" data-action="retry">Повторить</button></div>`;
      return;
    }
    if (!S.loaded) {
      view.innerHTML = `<div class="empty"><p>Загрузка вакансий…</p><p class="note">Версия: ${esc(APP_VERSION)}</p></div>`;
      return;
    }
    if (S.tab === "filters") renderFilters();
    else if (S.tab === "saved") renderSaved();
    else if (S.tab === "about") renderAbout();
    else renderFeed();
  }

  function go(tab, push) {
    if (!["feed", "filters", "saved", "about"].includes(tab)) tab = "feed";
    S.tab = tab;
    if (push && window.location.hash !== `#${tab}`) {
      try { window.history.replaceState(null, "", `#${tab}`); } catch { window.location.hash = tab; }
    }
    if (tab !== "feed" && tg && tg.BackButton) {
      try { tg.BackButton.show(); } catch { /* ignore */ }
    } else if (tg && tg.BackButton) {
      try { tg.BackButton.hide(); } catch { /* ignore */ }
    }
    render();
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function route() {
    const fromHash = (window.location.hash || "").replace(/^#/, "");
    if (["feed", "filters", "saved", "about"].includes(fromHash)) S.tab = fromHash;
    else S.tab = "feed";
  }

  function applyDeepLink() {
    const q = parseQuery(window.location.search);
    if (["feed", "filters", "saved", "about"].includes(q.tab)) S.tab = q.tab;
    if (q.cat) {
      const cats = q.cat.split(",").filter((c) => CATS[c]);
      if (cats.length) S.filters.cats = cats;
    }
    if (q.src) {
      const sources = q.src.split(",").filter((s) => SOURCES[s]);
      if (sources.length) S.filters.sources = sources;
    }
    if (q.q) S.filters.q = q.q;
    if ([1, 7, 30].includes(Number(q.days))) S.filters.days = Number(q.days);
    const start = tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param;
    if (start) {
      const m = /^cat_([a-z]+)$/.exec(start);
      if (m && CATS[m[1]]) S.filters.cats = [m[1]];
    }
  }

  function toggleIn(list, value) {
    const i = list.indexOf(value);
    if (i >= 0) list.splice(i, 1);
    else list.push(value);
  }

  function resetFilters() {
    S.filters = defaultFilters();
    S.limit = PAGE;
    saveFilters();
  }

  function setFilter(key, value) {
    S.filters[key] = value;
    S.limit = PAGE;
    saveFilters();
    render();
  }

  function openJob(id) {
    const job = S.byId.get(id);
    if (!job) return;
    const urlOk = /^https:\/\//i.test(job.source_url || "");
    const saved = S.saved.has(job.id);
    const title = job.title_ru || job.title_sr || "Без названия";
    sheet.innerHTML = `<div class="sheet-body">
      <div class="sheet-head">
        <h2 id="sheetTitle">${esc(title)}</h2>
        <button type="button" class="sheet-close" data-action="close-sheet" aria-label="Закрыть">✕</button>
      </div>
      ${job.title_sr && job.title_sr !== title ? `<p class="orig">${esc(job.title_sr)}</p>` : ""}
      <dl>
        ${job.company_short ? `<dt>Компания</dt><dd>${esc(job.company_short)}</dd>` : ""}
        ${job.city ? `<dt>Город</dt><dd>${esc(job.city)}</dd>` : ""}
        ${job.salary_raw ? `<dt>Зарплата</dt><dd>${esc(job.salary_raw)}</dd>` : formatSalary(job) ? `<dt>Зарплата</dt><dd>${esc(formatSalary(job))}</dd>` : ""}
        <dt>Категория</dt><dd>${esc(categoryLabel(job.category_tag))}</dd>
        <dt>Источник</dt><dd>${esc(sourceLabel(job.source))}</dd>
        ${job.posted_at ? `<dt>Опубликовано</dt><dd>${esc(job.posted_at)} (${esc(relativeDate(job.posted_at))})</dd>` : ""}
        ${job.contact_phone ? `<dt>Телефон</dt><dd><a href="tel:${esc(job.contact_phone.replace(/[^\d+]/g, ""))}">${esc(job.contact_phone)}</a></dd>` : ""}
        ${job.contact_email ? `<dt>Email</dt><dd><a href="mailto:${esc(job.contact_email)}">${esc(job.contact_email)}</a></dd>` : ""}
      </dl>
      ${job.snippet ? `<p class="desc">${esc(job.snippet)}</p>` : ""}
      <button type="button" class="go" data-action="apply" data-id="${esc(job.id)}"${urlOk ? "" : ' disabled aria-disabled="true"'}>${urlOk ? "Откликнуться на источнике" : "Ссылка недоступна"}</button>
      <button type="button" class="go secondary" data-action="share" data-id="${esc(job.id)}">Поделиться</button>
      <button type="button" class="go secondary" data-action="toggle-save" data-id="${esc(job.id)}" aria-pressed="${saved ? "true" : "false"}">${saved ? "Убрать из сохранённых" : "Сохранить"}</button>
      <button type="button" class="go secondary" data-action="toggle-hide" data-id="${esc(job.id)}">Скрыть вакансию</button>
    </div>`;
    if (!sheet.open) {
      if (typeof sheet.showModal === "function") sheet.showModal();
      else sheet.setAttribute("open", "");
    }
    if (tg && tg.BackButton) {
      try { tg.BackButton.show(); } catch { /* ignore */ }
    }
    const close = sheet.querySelector(".sheet-close");
    if (close) close.focus();
  }

  function closeSheet() {
    if (sheet.open && typeof sheet.close === "function") sheet.close();
    else sheet.removeAttribute("open");
    if (tg && tg.BackButton) {
      if (S.tab !== "feed") { try { tg.BackButton.show(); } catch { /* ignore */ } }
      else { try { tg.BackButton.hide(); } catch { /* ignore */ } }
    }
  }

  function shareJob(id) {
    const job = S.byId.get(id);
    if (!job || !/^https:\/\//i.test(job.source_url || "")) {
      showToast("Ссылка недоступна");
      return;
    }
    const text = job.title_ru || job.title_sr || "Вакансия";
    const url = `https://t.me/share/url?url=${encodeURIComponent(job.source_url)}&text=${encodeURIComponent(text)}`;
    if (tg && typeof tg.openTelegramLink === "function") tg.openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
  }

  function applyJob(id) {
    const job = S.byId.get(id);
    if (!job || !/^https:\/\//i.test(job.source_url || "")) {
      showToast("Ссылка недоступна");
      return;
    }
    if (tg && typeof tg.openLink === "function") tg.openLink(job.source_url);
    else window.open(job.source_url, "_blank", "noopener");
  }

  function toggleSaved(id) {
    if (S.saved.has(id)) {
      S.saved.delete(id);
      showToast("Убрано из сохранённых");
    } else {
      S.saved.set(id, Date.now());
      showToast("Сохранено");
    }
    markDirty("saved", id);
    updateCounters();
    if (S.tab === "saved") renderSaved();
    else if (sheet.open) openJob(id);
    else renderList();
  }

  function toggleHidden(id) {
    if (S.hidden.has(id)) {
      S.hidden.delete(id);
      showToast("Возвращено в ленту");
    } else {
      S.hidden.set(id, Date.now());
      showToast("Скрыто");
    }
    markDirty("hidden", id);
    if (sheet.open) closeSheet();
    if (S.tab === "saved") renderSaved();
    else {
      const listEl = $("#list");
      if (listEl) renderList();
      else render();
    }
  }

  async function loadData() {
    S.error = null;
    S.loaded = false;
    render();
    const jsonUrl = assetUrl("jobs.json");
    let data = null;
    let fetchError = null;
    try {
      data = await fetchJson(jsonUrl);
    } catch (e) {
      fetchError = e;
    }
    if (!data || !Array.isArray(data.jobs)) {
      try {
        data = await loadViaScript();
      } catch (e) {
        const first = fetchError && fetchError.message ? fetchError.message : "fetch не удался";
        S.error = `Не удалось загрузить вакансии. ${first}; резервный способ: ${e.message}. URL: ${jsonUrl}`;
        render();
        return;
      }
    }
    if (!data || !Array.isArray(data.jobs)) {
      S.error = "Файл данных загрузился, но формат неверный: нет массива jobs.";
      render();
      return;
    }
    try {
      S.jobs = sortJobs(data.jobs.map((j) => Object.assign({}, j, { _blob: undefined })));
      S.byId = new Map(S.jobs.map((j) => [j.id, j]));
      S.loaded = true;
      S.limit = PAGE;
      pruneMaps();
      updateCounters();
      render();
    } catch (e) {
      S.loaded = false;
      S.error = `Ошибка обработки данных: ${e && e.message ? e.message : "неизвестная ошибка"}`;
      render();
    }
  }

  function onClick(e) {
    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    const id = actionEl.dataset.id;
    if (action === "open") openJob(id);
    else if (action === "toggle-save") { e.stopPropagation(); toggleSaved(id); }
    else if (action === "toggle-hide") { e.stopPropagation(); toggleHidden(id); }
    else if (action === "close-sheet") closeSheet();
    else if (action === "apply") { e.preventDefault(); applyJob(id); }
    else if (action === "share") { e.preventDefault(); shareJob(id); }
    else if (action === "toggle-cat") {
      toggleIn(S.filters.cats, actionEl.dataset.value);
      S.limit = PAGE;
      saveFilters();
      renderFilters();
    } else if (action === "toggle-src") {
      toggleIn(S.filters.sources, actionEl.dataset.value);
      S.limit = PAGE;
      saveFilters();
      renderFilters();
    } else if (action === "reset") {
      resetFilters();
      render();
    } else if (action === "show-feed") go("feed", true);
    else if (action === "more") { S.limit += PAGE; renderList(); }
    else if (action === "retry") loadData();
  }

  function onInput(e) {
    const t = e.target;
    if (t.id === "feedSearch") {
      S.filters.q = t.value;
      S.limit = PAGE;
      saveFilters();
      renderList();
    } else if (t.id === "fCity") {
      S.filters.city = t.value;
      S.limit = PAGE;
      saveFilters();
    } else if (t.id === "fExclude") {
      S.filters.exclude = t.value;
      S.limit = PAGE;
      saveFilters();
    }
  }

  function onChange(e) {
    const t = e.target;
    if (t.id === "feedDays") {
      S.filters.days = Number(t.value) || 0;
      S.limit = PAGE;
      saveFilters();
      renderList();
    } else if (t.id === "fDays") setFilter("days", Number(t.value) || 0);
    else if (t.id === "fSalary") {
      S.filters.salary = t.value === "yes" ? "yes" : "any";
      if (S.filters.salary === "any") S.filters.cur = "";
      setFilter("salary", S.filters.salary);
    } else if (t.id === "fCur") setFilter("cur", ["RSD", "EUR", "USD"].includes(t.value) ? t.value : "");
  }

  function onKeydown(e) {
    if (e.key === "Escape" && sheet.open && typeof sheet.close !== "function") closeSheet();
  }

  function wire() {
    view.addEventListener("click", onClick);
    // The detail sheet is a sibling of #view, so it needs its own delegation.
    // Without this every button inside the card did nothing.
    sheet.addEventListener("click", onClick);
    view.addEventListener("input", onInput);
    view.addEventListener("change", onChange);
    document.addEventListener("keydown", onKeydown);
    document.querySelectorAll(".tabs button[data-tab]").forEach((b) => {
      b.addEventListener("click", () => go(b.dataset.tab, true));
    });
    $("#themeToggle").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
      applyTheme(next);
    });
    sheet.addEventListener("click", (e) => { if (e.target === sheet) closeSheet(); });
    sheet.addEventListener("cancel", (e) => { e.preventDefault(); closeSheet(); });
    window.addEventListener("hashchange", () => { route(); render(); });
    if (tg && tg.BackButton && typeof tg.BackButton.onClick === "function") {
      tg.BackButton.onClick(() => {
        if (sheet.open) return closeSheet();
        go("feed", true);
      });
    }
  }

  async function boot() {
    if (tg) {
      try {
        tg.ready();
        tg.expand();
        if (typeof tg.disableVerticalSwipes === "function") tg.disableVerticalSwipes();
      } catch { /* older clients */ }
    }
    applyTheme(lsGet(THEME_KEY));
    loadFilters();
    wire();
    route();
    applyDeepLink();
    if (S.tab !== "feed" && tg && tg.BackButton) {
      try { tg.BackButton.show(); } catch { /* ignore */ }
    }
    render();

    // Data must not wait for CloudStorage: some Telegram clients never fire
    // the getItems callback. Both start together; the feed renders as soon as
    // the data arrives.
    const watchdog = setTimeout(() => {
      if (!S.loaded && !S.error) {
        S.error = "Данные не загрузились за 30 секунд. Проверьте соединение и нажмите «Повторить».";
        render();
      }
    }, 30000);

    const mapsPromise = Promise.all([loadMap("saved"), loadMap("hidden")]);
    const dataPromise = loadData();
    try {
      const [saved, hidden] = await mapsPromise;
      mergeMap(S.saved, saved);
      mergeMap(S.hidden, hidden);
      if (S.loaded) pruneMaps();
      updateCounters();
      if (S.loaded) render();
    } catch { /* CloudStorage is optional */ }
    await dataPromise;
    clearTimeout(watchdog);
  }

  boot().catch((e) => {
    try {
      S.error = `Ошибка запуска: ${e && e.message ? e.message : "неизвестная ошибка"}`;
      render();
    } catch { /* nothing else to do */ }
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CATS, SOURCES, esc, norm, parseQuery, relativeDate, formatSalary,
    shardOf, sortJobs, filterJobs, defaultFilters,
  };
}
