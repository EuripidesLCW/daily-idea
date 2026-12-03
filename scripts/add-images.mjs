// Usage: node scripts/add-images.mjs [YYYY-MM-DD]
// Adds each news item's own photo to data/news/<date>.json: the article's og:image, or, when that is missing or a
// site-wide logo, the first photo in the article body (just below the headline).
// Runs on GitHub Actions after every news push (the cloud sandbox can't reach news sites); safe to re-run.
// Sites that answer automated requests with a bot check (403) are skipped; the page shows a category cover instead.
import { readFileSync, writeFileSync } from 'node:fs';

const date = process.argv[2] || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const file = `data/news/${date}.json`;
const news = JSON.parse(readFileSync(file, 'utf8'));
// Site-wide fallback pictures (logos, share cards) say nothing about the story.
const GENERIC = /logo|og-image|og_image|pic_fb|default|placeholder|share|icon|op_visual/i;
// Page furniture that sits near the headline: avatars, share buttons, ads, decorations.
const JUNK = /logo|icon|avatar|user_cover|emoji|sprite|pixel|blank|spacer|banner|google|facebook|line-ad|qrcode|\/ad\/|\.svg|\.gif|slash/i;
const HEADERS = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1', accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'accept-language': 'zh-TW,zh;q=0.9' };

const abs = (src, base) => { try { return new URL(src.replace(/&amp;/g, '&').trim(), base).href; } catch (e) { return ''; } };

const ogImage = (html, base) => {
  for (const key of ['og:image', 'twitter:image']) {
    for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
      if (!new RegExp(`(property|name)\\s*=\\s*["']${key}["']`, 'i').test(tag)) continue;
      const m = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
      if (!m) continue;
      const src = abs(m[1], base);
      return src.startsWith('https://') && !GENERIC.test(new URL(src).pathname) ? src : null;
    }
  }
  return null;
};

// First real photo within the article body: the 8000 characters after the <h1> (related-news lists come later).
// ponytail: text-window heuristic, swap for a DOM parser if a site puts sidebars between headline and photo.
const bodyImage = (html, base) => {
  const at = html.search(/<h1[\s>]/i);
  if (at < 0) return null;
  for (const tag of html.slice(at, at + 8000).match(/<img\b[^>]*>/gi) || []) {
    const m = /\b(?:data-src|data-original|data-lazy-src|src)\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!m) continue;
    let src = m[1];
    const nx = /\/_next\/image\?url=([^&]+)/.exec(src); if (nx) src = decodeURIComponent(nx[1]);
    src = abs(src, base);
    if (src.startsWith('https://') && !JUNK.test(src)) return src;
  }
  return null;
};

const findImage = async url => {
  const r = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  if (!r.ok) return null;
  const html = (await r.text()).slice(0, 400000);
  return ogImage(html, r.url) || bodyImage(html, r.url);
};

// The article's own photo first; else the same story's other report or YouTube video ("imageFrom").
const YT = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/;
const photo = async it => {
  const own = await findImage(it.url).catch(() => null);
  if (own || !it.imageFrom) return own;
  const y = YT.exec(it.imageFrom);
  return y ? `https://i.ytimg.com/vi/${y[1]}/hqdefault.jpg` : findImage(it.imageFrom).catch(() => null);
};
const items = news.categories.flatMap(c => c.items).filter(it => !it.image);
const got = await Promise.all(items.map(photo));
let n = 0;
items.forEach((it, i) => { if (got[i]) { it.image = got[i]; n++; } });
if (n) writeFileSync(file, JSON.stringify(news, null, 1) + '\n');
console.log(`images for ${date}: ${n} added, ${items.length - n} without`);
