// Usage: node scripts/add-news.mjs <news.json> [YYYY-MM-DD]
// news.json: { "categories": [ { "name": "台灣", "items": [ { "title", "summary", "source", "url", "published" } ] } ] }
// Validates and writes data/news/<date>.json, then adds the date to data/news/index.json.
import { readFileSync, writeFileSync } from 'node:fs';

const [newsPath, dateArg] = process.argv.slice(2);
if (!newsPath) { console.error('usage: node scripts/add-news.mjs news.json [date]'); process.exit(2); }
const fail = m => { console.error('FAIL: ' + m); process.exit(1); };

const date = dateArg || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const news = JSON.parse(readFileSync(newsPath, 'utf8'));
const cats = news.categories;
if (!Array.isArray(cats) || cats.length < 3) fail('need at least 3 categories');

const seen = new Set();
for (const c of cats) {
  if (typeof c.name !== 'string' || !c.name.trim()) fail('category without name');
  if (!Array.isArray(c.items) || c.items.length < 2 || c.items.length > 5) fail(`category ${c.name}: need 2-5 items`);
  for (const it of c.items) {
    for (const k of ['title', 'summary', 'source', 'url', 'published']) if (typeof it[k] !== 'string' || !it[k].trim()) fail(`${c.name}: item missing ${k}`);
    if (!/^https:\/\/[^\s"'<>]+$/.test(it.url)) fail(`${c.name}: bad url ${it.url}`);
    if (/[<>]/.test(it.title + it.summary)) fail(`${c.name}: no HTML in text`);
    if (it.summary.length > 160) fail(`${c.name}: summary too long (${it.summary.length})`);
    if (seen.has(it.url)) fail(`duplicate url ${it.url}`);
    seen.add(it.url);
  }
}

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

const out = { date, generated: new Date().toISOString(), categories: cats.map(c => ({ name: c.name.trim(), items: c.items.map(({ title, summary, source, url, published }) => ({ title, summary, source, url, published })) })) };
writeFileSync(`data/news/${date}.json`, JSON.stringify(out, null, 1) + '\n');

const idxFile = 'data/news/index.json';
const idx = JSON.parse(readFileSync(idxFile, 'utf8')).filter(d => d !== date);
idx.unshift(date);
idx.sort((a, b) => b.localeCompare(a));
writeFileSync(idxFile, JSON.stringify(idx) + '\n');
console.log(`OK: news for ${date}: ${out.categories.map(c => c.name + ' ' + c.items.length).join('、')}`);
