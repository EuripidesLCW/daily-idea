// Usage: node scripts/add-github.mjs <picks.json> [YYYY-MM-DD] [candidates.json]   (backfill passes that day's archive list)
// picks.json: { "groups": [ { "name": one of CATS, "items": [ { "repo": "owner/name", "does", "forWho", "tryIt", "warn"?, "demo"? } ] } ],
//               "videos"?: [ { "repo", "title", "source", "url" } ] }   (videos introduce one of today's picked repos)
// Every repo must be in data/github/candidates.json (from scripts/github-candidates.mjs): language and star counts
// are copied from there, so the write-up can't invent a repo or its numbers. "demo" (a YouTube link) is optional and
// must be one of that repo's readmeVideos: the run judges which README video is really a demo, it can't bring its own.
// Groups use the fixed CATS names (shown in CATS order, so every day reads the same); a category with fewer than
// 3 good repos that day is left out rather than padded.
// Writes data/github/<date>.json and adds the date to data/github/index.json.
import { readFileSync, writeFileSync } from 'node:fs';

const [picksPath, dateArg, candPath = 'data/github/candidates.json'] = process.argv.slice(2);
if (!picksPath) { console.error('usage: node scripts/add-github.mjs picks.json [date]'); process.exit(2); }
const fail = m => { console.error('FAIL: ' + m); process.exit(1); };
const date = dateArg || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const picks = JSON.parse(readFileSync(picksPath, 'utf8'));
const cand = {};
for (const r of JSON.parse(readFileSync(candPath, 'utf8')).repos) cand[r.repo] = r;
const YT = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/;
const line = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !/[<>\n]/.test(v);

const CATS = ['AI 助理與 Claude 工具', 'AI 模型與研究', '開發者工具', '直接能用的軟體', '影音與創作', '手機 App', '自架與資安', '學習資源'];
const groups = picks.groups;
if (!Array.isArray(groups) || groups.length < 3 || groups.length > CATS.length) fail(`need 3-${CATS.length} groups`);
if (new Set(groups.map(g => g.name)).size !== groups.length) fail('duplicate group');
groups.sort((a, b) => CATS.indexOf(a.name) - CATS.indexOf(b.name));
const seen = new Set();
const out = groups.map(g => {
  if (CATS.indexOf(g.name) < 0) fail(`group 「${g.name}」 must be one of: ${CATS.join('、')}`);
  if (!Array.isArray(g.items) || g.items.length < 3 || g.items.length > 10) fail(`${g.name}: need 3-10 items`);
  return { name: g.name.trim(), items: g.items.map(it => {
    const c = cand[it.repo]; if (!c) fail(`${it.repo} is not in candidates.json`);
    if (seen.has(it.repo)) fail(`duplicate ${it.repo}`); seen.add(it.repo);
    if (!line(it.does, 90)) fail(`${it.repo}: does (one line, max 90) missing`);
    if (!line(it.forWho, 40)) fail(`${it.repo}: forWho (one line, max 40) missing`);
    if (!line(it.tryIt, 90)) fail(`${it.repo}: tryIt (one line, max 90) missing`);
    if (it.warn != null && !line(it.warn, 60)) fail(`${it.repo}: warn must be one line, max 60`);
    const dm = it.demo == null ? null : YT.exec(it.demo);
    if (it.demo != null && !(dm && (c.readmeVideos || []).some(v => v.yt === dm[1]))) fail(`${it.repo}: demo must be a YouTube link from its README (readmeVideos)`);
    return Object.assign({ repo: c.repo, does: it.does.trim(), forWho: it.forWho.trim(), tryIt: it.tryIt.trim() }, it.warn ? { warn: it.warn.trim() } : {},
      { language: c.language, stars: c.stars, gained: c.gained, since: c.since }, dm ? { demo: dm[1] } : {});
  }) };
});
const n = out.reduce((s, g) => s + g.items.length, 0);
if (n < 15 || n > 80) fail(`pick 15-80 repos, got ${n}`);
// No repo or video (intro or demo) shown on any other day may be shown again, earlier or later (backfill writes
// past days after newer ones exist). Trending repeats itself for days, so the run tops up with since 'new' repos.
const idxFile = 'data/github/index.json';
let idx = []; try { idx = JSON.parse(readFileSync(idxFile, 'utf8')); } catch (e) {}
const shown = new Set(), shownYt = new Set();
for (const d of idx.filter(d => d !== date)) {
  try {
    const doc = JSON.parse(readFileSync(`data/github/${d}.json`, 'utf8'));
    doc.groups.forEach(g => g.items.forEach(i => { shown.add(i.repo); if (i.demo) shownYt.add(i.demo); }));
    (doc.videos || []).forEach(v => shownYt.add(v.yt));
  } catch (e) {}
}
const again = out.reduce((s, g) => s.concat(g.items.filter(i => shown.has(i.repo)).map(i => i.repo)), []);
if (again.length) fail(`${again.length} repos were already shown on another day: ${again.join(', ')}`);
out.forEach(g => g.items.forEach(i => { if (i.demo && shownYt.has(i.demo)) fail(`${i.repo}: demo ${i.demo} was already shown on another day`); }));

const vlist = picks.videos == null ? [] : picks.videos;
if (!Array.isArray(vlist) || vlist.length > 8) fail('videos must be an array of at most 8');
const videos = vlist.map(v => {
  if (!v || !line(v.title, 80) || !line(v.source, 40)) fail('video needs title and source (one line)');
  if (!seen.has(v.repo)) fail(`video 「${v.title}」: repo must be one of today's picks`);
  const m = YT.exec(v.url || ''); if (!m) fail(`video 「${v.title}」: url must be a YouTube video link`);
  if (shownYt.has(m[1])) fail(`video 「${v.title}」 (${m[1]}) was already shown on another day: pick another`);
  return { repo: v.repo, title: v.title.trim(), source: v.source.trim(), yt: m[1] };
});

const doc = Object.assign({ date, generated: new Date().toISOString(), groups: out }, videos.length ? { videos } : {});
writeFileSync(`data/github/${date}.json`, JSON.stringify(doc, null, 1) + '\n');
idx = [date, ...idx.filter(d => d !== date)].sort((a, b) => b.localeCompare(a));
writeFileSync(idxFile, JSON.stringify(idx) + '\n');
console.log(`OK: github for ${date}: ${out.map(g => g.name + ' ' + g.items.length).join('、')}${videos.length ? `、影片 ${videos.length}` : ''}`);
