// Usage: node scripts/add-news.mjs <news.json> [YYYY-MM-DD]
// news.json: { "categories": [ { "name": "台灣", "items": [ { "title", "summary", "source", "url", "published" (M/D) } ] } ] }
// Optional per item: "video" — a YouTube url (verbatim from search) of a TV news clip on that same story.
// Optional per item: "imageFrom" — https url (verbatim from search) of another report or YouTube video on the same story,
// used for the photo when the article's own site blocks automated requests (e.g. 遊戲大亂鬥).
// Exactly 3 items across all categories carry "top": true and "why" (one line: why it matters to the reader).
// Validates and writes data/news/<date>.json, then adds the date to data/news/index.json.
import { readFileSync, writeFileSync } from 'node:fs';

const [newsPath, dateArg] = process.argv.slice(2);
if (!newsPath) { console.error('usage: node scripts/add-news.mjs news.json [date]'); process.exit(2); }
const fail = m => { console.error('FAIL: ' + m); process.exit(1); };

const date = dateArg || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const news = JSON.parse(readFileSync(newsPath, 'utf8'));
const cats = news.categories;
if (!Array.isArray(cats) || cats.length < 3 || cats.length > 10) fail('need 3-10 categories');

// Freshness: published (M/D) must be the briefing date or up to 2 days before it.
const day = new Date(date + 'T00:00:00Z');
const age = pub => {
  const m = /^(\d{1,2})\/(\d{1,2})(\s+\d{1,2}:\d{2})?$/.exec(pub.trim()); if (!m) return NaN;
  let d = Date.UTC(day.getUTCFullYear(), m[1] - 1, m[2]);
  if (d > day.getTime() + 864e5) d = Date.UTC(day.getUTCFullYear() - 1, m[1] - 1, m[2]);
  return (day.getTime() - d) / 864e5;
};

const YT = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/;
const seen = new Set();
for (const c of cats) {
  if (typeof c.name !== 'string' || !c.name.trim()) fail('category without name');
  if (!Array.isArray(c.items) || c.items.length < 1 || c.items.length > 5) fail(`category ${c.name}: need 1-5 items`);
  for (const it of c.items) {
    for (const k of ['title', 'summary', 'source', 'url', 'published']) if (typeof it[k] !== 'string' || !it[k].trim()) fail(`${c.name}: item missing ${k}`);
    if (!/^https:\/\/[^\s"'<>]+$/.test(it.url)) fail(`${c.name}: bad url ${it.url}`);
    if (/[<>]/.test(it.title + it.summary)) fail(`${c.name}: no HTML in text`);
    if (it.summary.length > 160) fail(`${c.name}: summary too long (${it.summary.length})`);
    const a = age(it.published);
    if (!(a >= -1 && a <= 2)) fail(`${c.name}: 「${it.title}」 published ${it.published} is not within 2 days of ${date} (use M/D, drop stale items)`);
    if (it.top && (typeof it.why !== 'string' || !it.why.trim() || it.why.length > 60 || /[<>\n]/.test(it.why))) fail(`${c.name}: top item needs why (one line, max 60 chars)`);
    if (it.video != null && !YT.test(it.video)) fail(`${c.name}: 「${it.title}」 video must be a YouTube video url from the search result, got ${it.video}`);
    if (it.imageFrom != null && !/^https:\/\/[^\s"'<>]+$/.test(it.imageFrom)) fail(`${c.name}: 「${it.title}」 imageFrom must be an https url from the search result`);
    if (seen.has(it.url)) fail(`duplicate url ${it.url}`);
    seen.add(it.url);
  }
}

const tops = cats.flatMap(c => c.items.filter(it => it.top));
if (tops.length !== 3) fail(`mark exactly 3 items "top": true (today's three most important), got ${tops.length}`);
if (cats.some(c => c.name.trim() === '八卦' && c.items.some(it => it.top))) fail('八卦 items cannot be top stories');

// Optional "videos": 0-5 YouTube clips for the 今日影片 strip, each { title, source (channel), url } — url verbatim from search.
const vlist = news.videos == null ? [] : news.videos;
if (!Array.isArray(vlist) || vlist.length > 5) fail('videos must be an array of at most 5');
const videos = vlist.map(v => {
  if (!v || [v.title, v.source].some(t => typeof t !== 'string' || !t.trim() || /[<>\n]/.test(t))) fail('video needs title and source (one line, no HTML)');
  const m = YT.exec(v.url || ''); if (!m) fail(`video 「${v.title}」: url must be a YouTube video link from the search result, got ${v.url}`);
  return { title: v.title.trim(), source: v.source.trim(), yt: m[1] };
});
if (new Set(videos.map(v => v.yt)).size !== videos.length) fail('duplicate video');

// Source diversity: many outlets, none dominating.
const all = cats.flatMap(c => c.items.map(it => it.source.trim()));
const tally = {};
for (const s of all) tally[s] = (tally[s] || 0) + 1;
const outlets = Object.keys(tally);
if (outlets.length < 5) fail(`need at least 5 different sources, got ${outlets.length}: ${outlets.join('、')}`);
const capAll = Math.ceil(all.length * 0.25);
for (const [s, n] of Object.entries(tally)) if (n > capAll) fail(`source ${s} has ${n} items; max ${capAll} (25%) — use other outlets`);
for (const c of cats) {
  const per = {};
  for (const it of c.items) if ((per[it.source.trim()] = (per[it.source.trim()] || 0) + 1) > 2) fail(`${c.name}: more than 2 items from ${it.source}`);
}

const out = { date, generated: new Date().toISOString(), categories: cats.map(c => ({ name: c.name.trim(), items: c.items.map(({ title, summary, source, url, published, top, why, video, imageFrom }) => Object.assign({ title, summary, source, url, published }, top ? { top: true, why } : {}, video ? { yt: YT.exec(video)[1] } : {}, imageFrom ? { imageFrom } : {})) })) };
if (videos.length) out.videos = videos;
writeFileSync(`data/news/${date}.json`, JSON.stringify(out, null, 1) + '\n');

const idxFile = 'data/news/index.json';
const idx = JSON.parse(readFileSync(idxFile, 'utf8')).filter(d => d !== date);
idx.unshift(date);
idx.sort((a, b) => b.localeCompare(a));
writeFileSync(idxFile, JSON.stringify(idx) + '\n');
console.log(`OK: news for ${date}: ${out.categories.map(c => c.name + ' ' + c.items.length).join('、')}${videos.length ? `、影片 ${videos.length}` : ''}`);
