// Usage: node scripts/github-candidates.mjs
// Writes data/github/candidates.json: today's GitHub Trending (daily + weekly), each with repo, description,
// language, total stars and stars gained. The daily run picks from this list and writes the Chinese write-ups.
// ponytail: parses the Trending page HTML (there is no official Trending API); if GitHub changes the markup,
// the count drops to 0 and the script fails loudly — then switch to the search API (created:>date, sort=stars).
import { mkdirSync, writeFileSync } from 'node:fs';

const num = s => Number(String(s || '0').replace(/[^\d]/g, '')) || 0;
const text = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

const trending = async since => {
  const r = await fetch(`https://github.com/trending?since=${since}`, { headers: { 'user-agent': 'Mozilla/5.0 daily-briefing', 'accept-language': 'en' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`trending ${since}: HTTP ${r.status}`);
  return (await r.text()).split('<article class="Box-row">').slice(1).map(a => {
    const repo = (/<h2[\s\S]*?href="\/([^"/]+\/[^"/]+)"/.exec(a) || [])[1];
    const desc = /<p class="[^"]*color-fg-muted[^"]*">([\s\S]*?)<\/p>/.exec(a);
    const lang = /itemprop="programmingLanguage">([^<]+)</.exec(a);
    const stars = /\/stargazers"[\s\S]*?<\/svg>\s*([\d,]+)/.exec(a);
    const gained = /([\d,]+) stars (?:today|this week)/.exec(a);
    return repo && { repo, description: desc ? text(desc[1]) : '', language: lang ? lang[1].trim() : '', stars: num(stars && stars[1]), gained: num(gained && gained[1]), since };
  }).filter(Boolean);
};

const all = [...await trending('daily'), ...await trending('weekly')];
const seen = new Set(), list = all.filter(x => !seen.has(x.repo) && seen.add(x.repo));
if (list.length < 10) { console.error(`FAIL: only ${list.length} repos parsed — GitHub Trending markup changed?`); process.exit(1); }
// Official demo: the first YouTube video linked in the repo's own README (shown as a "示範影片" button on the card).
// ponytail: first link wins, could be a talk rather than a demo; good enough until a wrong one shows up.
const YTID = /(?:youtube\.com\/(?:watch\?(?:[^"'\s)]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})(?![\w-])/;
await Promise.all(list.map(async x => {
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${x.repo}/HEAD/README.md`, { signal: AbortSignal.timeout(15000) });
    const m = r.ok && YTID.exec(await r.text());
    if (m) x.demo = m[1];
  } catch (e) {}
}));
mkdirSync('data/github', { recursive: true });
writeFileSync('data/github/candidates.json', JSON.stringify({ fetched: new Date().toISOString(), repos: list }, null, 1) + '\n');
console.log(`candidates: ${list.length} repos`);
