// Usage: node scripts/github-candidates.mjs                   (live: today's Trending -> data/github/candidates.json)
//        node scripts/github-candidates.mjs <YYYY-MM-DD> <out>  (backfill: that day's Trending from larsbijl/trending_archive)
// Writes data/github/candidates.json: GitHub Trending for all languages (daily, weekly, monthly) plus daily and weekly
// for each language in LANGS (about 250-300 repos), each with repo, description, language, total stars and stars
// gained. The daily run picks from this list and writes the Chinese write-ups.
// ponytail: parses the Trending page HTML (there is no official Trending API); if GitHub changes the markup,
// the count drops to 0 and the script fails loudly — then switch to the search API (created:>date, sort=stars).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const LANGS = ['python', 'typescript', 'javascript', 'go', 'rust', 'swift', 'kotlin', 'html', 'c++', 'java'];
const num = s => Number(String(s || '0').replace(/[^\d]/g, '')) || 0;
const text = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

const trending = async (since, lang) => {
  const r = await fetch(`https://github.com/trending${lang ? '/' + encodeURIComponent(lang) : ''}?since=${since}`, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`trending ${lang || 'all'} ${since}: HTTP ${r.status}`);
  return (await r.text()).split('<article class="Box-row">').slice(1).map(a => {
    const repo = (/<h2[\s\S]*?href="\/([^"/]+\/[^"/]+)"/.exec(a) || [])[1];
    const desc = /<p class="[^"]*color-fg-muted[^"]*">([\s\S]*?)<\/p>/.exec(a);
    const lang = /itemprop="programmingLanguage">([^<]+)</.exec(a);
    const stars = /\/stargazers"[\s\S]*?<\/svg>\s*([\d,]+)/.exec(a);
    const gained = /([\d,]+) stars (?:today|this week|this month)/.exec(a);
    return repo && { repo, description: desc ? text(desc[1]) : '', language: lang ? lang[1].trim() : '', stars: num(stars && stars[1]), gained: num(gained && gained[1]), since };
  }).filter(Boolean);
};

const [date, out = 'data/github/candidates.json'] = process.argv.slice(2);
const ref = date ? new Date(date + 'T00:00:00Z') : new Date();
const UA = { 'user-agent': 'Mozilla/5.0 daily-briefing', 'accept-language': 'en' };

// Backfill: the archive keeps only repo, description and the language header; stars come from the repo page now
// (today's total, not that day's) and stars gained is unknown (0, the page hides it).
const LANG = { cpp: 'C++', go: 'Go', javascript: 'JavaScript', python: 'Python', rust: 'Rust', typescript: 'TypeScript' };
const archive = async d => {
  const r = await fetch(`https://raw.githubusercontent.com/larsbijl/trending_archive/master/${d.slice(0, 7)}/${d}.md`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`archive ${d}: HTTP ${r.status}`);
  let lang = '';
  return (await r.text()).split('\n').map(l => {
    const h = /^#### (.+)/.exec(l); if (h) { lang = LANG[h[1].trim()] || h[1].trim(); return null; }
    const m = /^\* \[([^\]]+\/[^\]]+)\]\([^)]*\):? ?(.*)/.exec(l);
    return m && { repo: m[1], description: m[2].trim(), language: lang, stars: 0, gained: 0, since: 'daily' };
  }).filter(Boolean);
};

// New repos: created in the 7 days up to the reference date, most stars first. When Trending repeats yesterday's
// list, these are the "looks promising right now" picks. since 'new', gained 0 (the page shows 「新專案」).
// Unauthenticated search allows 10 requests a minute; this is one.
const fresh = async () => {
  const day = n => new Date(ref - n * 864e5).toISOString().slice(0, 10);
  const r = await fetch(`https://api.github.com/search/repositories?q=created:${day(7)}..${day(0)}+stars:%3E50&sort=stars&order=desc&per_page=100`, { headers: { ...UA, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`search new repos: HTTP ${r.status}`);
  return (await r.json()).items.map(x => ({ repo: x.full_name, description: x.description || '', language: x.language || '', stars: x.stargazers_count, gained: 0, since: 'new' }));
};

// A repo on several pages keeps its first entry, so all-language daily wins over weekly, monthly and per-language.
const pages = date ? [] : [['daily'], ['weekly'], ['monthly']];
if (!date) for (const l of LANGS) pages.push(['daily', l], ['weekly', l]);
const all = date ? await archive(date) : [];
// One page failing (a 429 or timeout on the Actions runner) must not lose the whole list: skip it and rely on the
// 60-repo floor below to catch a real breakage.
for (const [since, lang] of pages) {
  try { all.push(...await trending(since, lang)); } catch (e) { console.warn('skip: ' + e.message); }
}
try { all.push(...await fresh()); } catch (e) { console.warn('skip: ' + e.message); }
const seen = new Set(), list = all.filter(x => !seen.has(x.repo) && seen.add(x.repo));
if (list.length < 60) { console.error(`FAIL: only ${list.length} repos parsed — GitHub Trending markup changed?`); process.exit(1); }
// From each README (the cloud run may not reach GitHub, so everything it needs is saved here):
// - readmeVideos: every YouTube video the README links (up to 5), with title and channel from oEmbed. The daily run
//   judges which one is really a demo, if any; add-github.mjs only accepts a demo from this list. Keyword rules alone
//   kept picking sample inputs, grants and conference talks.
// - readmeInstall: up to 4 README lines that look like install/download instructions, so 「怎麼試」 isn't guessed.
const YTID = /(?:youtube\.com\/(?:watch\?(?:[^"'\s)]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})(?![\w-])/g;
const videosIn = md => [...new Set([...md.matchAll(YTID)].map(m => m[1]))].slice(0, 5);
const INSTALL = /(npm (i|install)|npx |pip install|uvx? |brew install|docker (run|compose)|cargo install|go install|winget|\/plugin|mcp add|skills add|releases|app store|google play|f-droid|download|curl -|\.dmg|\.exe|apt install)/i;
const installIn = md => md.split('\n').map(l => text(l)).filter(l => INSTALL.test(l) && !/badge|shields\.io/i.test(l)).slice(0, 4).map(l => l.slice(0, 160));
const oembed = async yt => {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${yt}`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null; // 401 no embedding, 404 gone
    const j = await r.json(); return { yt, title: j.title, channel: j.author_name };
  } catch (e) { return null; }
};
for (let i = 0; i < list.length; i += 20) await Promise.all(list.slice(i, i + 20).map(async x => {
  try {
    if (!x.stars) { // archive entries
      const h = await fetch(`https://github.com/${x.repo}`, { headers: UA, signal: AbortSignal.timeout(15000) });
      const m = h.ok && /"stargazerCount":(\d+)/.exec(await h.text());
      if (m) x.stars = Number(m[1]);
    }
    const r = await fetch(`https://raw.githubusercontent.com/${x.repo}/HEAD/README.md`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return;
    const md = await r.text(), inst = installIn(md);
    const v = (await Promise.all(videosIn(md).map(oembed))).filter(Boolean);
    if (inst.length) x.readmeInstall = inst;
    if (v.length) x.readmeVideos = v;
  } catch (e) {}
}));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ fetched: date ? date + 'T00:00:00.000Z' : new Date().toISOString(), repos: list }, null, 1) + '\n');
console.log(`candidates: ${list.length} repos (${list.filter(x => x.since === 'new').length} new), ${list.filter(x => x.readmeVideos).length} with README videos -> ${out}`);
