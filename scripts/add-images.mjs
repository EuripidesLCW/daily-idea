// Usage: node scripts/add-images.mjs [YYYY-MM-DD]
// Adds each news item's own photo (the article's og:image) to data/news/<date>.json.
// Runs on GitHub Actions after every news push (the cloud sandbox can't reach news sites); safe to re-run.
import { readFileSync, writeFileSync } from 'node:fs';

const date = process.argv[2] || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const file = `data/news/${date}.json`;
const news = JSON.parse(readFileSync(file, 'utf8'));
// Site-wide fallback pictures (logos, share cards) say nothing about the story.
const GENERIC = /logo|og-image|og_image|pic_fb|default|placeholder|share|icon/i;

const ogImage = async url => {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  if (!r.ok) return null;
  const html = (await r.text()).slice(0, 300000);
  for (const key of ['og:image', 'twitter:image']) {
    for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
      if (!new RegExp(`(property|name)\\s*=\\s*["']${key}["']`, 'i').test(tag)) continue;
      const m = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
      if (!m) continue;
      const src = new URL(m[1].replace(/&amp;/g, '&').trim(), r.url).href;
      return src.startsWith('https://') && !GENERIC.test(new URL(src).pathname) ? src : null;
    }
  }
  return null;
};

const items = news.categories.flatMap(c => c.items).filter(it => !it.image);
const got = await Promise.all(items.map(it => ogImage(it.url).catch(() => null)));
let n = 0;
items.forEach((it, i) => { if (got[i]) { it.image = got[i]; n++; } });
if (n) writeFileSync(file, JSON.stringify(news, null, 1) + '\n');
console.log(`images for ${date}: ${n} added, ${items.length - n} without`);
