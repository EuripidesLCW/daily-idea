// Usage: node scripts/github-candidates.mjs
// Writes data/github/candidates.json: GitHub Trending for all languages (daily, weekly, monthly) plus daily and weekly
// for each language in LANGS (about 250-300 repos), each with repo, description, language, total stars and stars
// gained. The daily run picks from this list and writes the Chinese write-ups.
// ponytail: parses the Trending page HTML (there is no official Trending API); if GitHub changes the markup,
// the count drops to 0 and the script fails loudly — then switch to the search API (created:>date, sort=stars).
import { mkdirSync, writeFileSync } from 'node:fs';

const LANGS = ['python', 'typescript', 'javascript', 'go', 'rust', 'swift', 'kotlin', 'html', 'c++', 'java'];
const num = s => Number(String(s || '0').replace(/[^\d]/g, '')) || 0;
const text = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

const trending = async (since, lang) => {
  const r = await fetch(`https://github.com/trending${lang ? '/' + encodeURIComponent(lang) : ''}?since=${since}`, { headers: { 'user-agent': 'Mozilla/5.0 daily-briefing', 'accept-language': 'en' }, signal: AbortSignal.timeout(20000) });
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

// A repo on several pages keeps its first entry, so all-language daily wins over weekly, monthly and per-language.
const pages = [['daily'], ['weekly'], ['monthly']];
for (const l of LANGS) pages.push(['daily', l], ['weekly', l]);
const all = [];
for (const [since, lang] of pages) all.push(...await trending(since, lang));
const seen = new Set(), list = all.filter(x => !seen.has(x.repo) && seen.add(x.repo));
if (list.length < 60) { console.error(`FAIL: only ${list.length} repos parsed — GitHub Trending markup changed?`); process.exit(1); }
// README videos: every YouTube video the repo's own README links (up to 5). The daily run looks at their titles and
// picks the one that is really a demo, if any; add-github.mjs only accepts a demo from this list. Keyword rules alone
// kept picking sample inputs, grants and conference talks.
const YTID = /(?:youtube\.com\/(?:watch\?(?:[^"'\s)]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})(?![\w-])/g;
const videosIn = md => [...new Set([...md.matchAll(YTID)].map(m => m[1]))].slice(0, 5);
for (let i = 0; i < list.length; i += 20) await Promise.all(list.slice(i, i + 20).map(async x => {
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${x.repo}/HEAD/README.md`, { signal: AbortSignal.timeout(15000) });
    const v = r.ok ? videosIn(await r.text()) : [];
    if (v.length) x.readmeVideos = v;
  } catch (e) {}
}));
mkdirSync('data/github', { recursive: true });
writeFileSync('data/github/candidates.json', JSON.stringify({ fetched: new Date().toISOString(), repos: list }, null, 1) + '\n');
console.log(`candidates: ${list.length} repos, ${list.filter(x => x.readmeVideos).length} with README videos`);
