// Usage: node scripts/add-idea.mjs <idea.json> <demo.html> [YYYY-MM-DD]
// Validates a new idea + interactive demo and prepends it to data/ideas.json.
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const [ideaPath, demoPath, dateArg] = process.argv.slice(2);
if (!ideaPath || !demoPath) { console.error('usage: node scripts/add-idea.mjs idea.json demo.html [date]'); process.exit(2); }
const fail = m => { console.error('FAIL: ' + m); process.exit(1); };

const date = dateArg || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const idea = JSON.parse(readFileSync(ideaPath, 'utf8'));
// Older iOS Safari: a function declared inside a bare { } block cannot see that block's const/let
// ("Can't find variable"). Run every demo script inside an IIFE instead of a block.
const demo = readFileSync(demoPath, 'utf8').replace(/<script>([\s\S]*?)<\/script>/g, (m, s) => {
  s = s.trim();
  if (/^\(function\s*\(\)\s*\{[\s\S]*\}\)\(\);?$/.test(s)) return `<script>${s}</script>`;
  if (s.startsWith('{') && s.endsWith('}')) s = s.slice(1, -1).trim();
  return `<script>(function(){\n${s}\n})();</script>`;
});

for (const k of ['tag', 'title', 'pitch', 'why', 'try', 'twist']) if (typeof idea[k] !== 'string' || !idea[k].trim()) fail(`missing text field ${k}`);
if (!Array.isArray(idea.how) || idea.how.length < 3 || idea.how.some(s => typeof s !== 'string')) fail('how must be an array of 3+ strings');
if (demo.length > 6000) fail(`demo too long (${demo.length} chars)`);
if (/<(html|head|body|!doctype)/i.test(demo)) fail('demo must be a fragment (no html/head/body/doctype)');
if (/\b(src|href)\s*=\s*["']?https?:/i.test(demo) || /fetch\(|localStorage|alert\(|prompt\(|confirm\(/.test(demo)) fail('demo must be self-contained (no remote resources, fetch, storage or dialogs)');

// The reader's phone runs an older iOS WebKit: these break the whole demo there.
if (/\?\.(?!\d)|\?\?|catch\s*\{|\.replaceAll\(|\.at\(|structuredClone|light-dark\(|color-mix\(/.test(demo)) fail('demo uses syntax older iPhones cannot run (?. ?? catch{} replaceAll at() structuredClone light-dark() color-mix()) — rewrite in ES2017');

const scripts =[...demo.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (!scripts.length) fail('demo needs a <script> so it is interactive');
for (const s of scripts) { try { new vm.Script(s); } catch (e) { fail('demo script syntax: ' + e.message); } }

const file = 'data/ideas.json';
const ideas = JSON.parse(readFileSync(file, 'utf8'));
if (ideas.some(x => x.date === date)) { console.log(`SKIP: idea for ${date} already exists`); process.exit(0); }
if (ideas.some(x => x.title === idea.title)) fail('duplicate title');

ideas.unshift({ date, tag: idea.tag, title: idea.title, pitch: idea.pitch, why: idea.why, try: idea.try, twist: idea.twist, how: idea.how, demo });
ideas.sort((a, b) => b.date.localeCompare(a.date));
writeFileSync(file, '[\n' + ideas.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
JSON.parse(readFileSync(file, 'utf8'));
console.log(`OK: added ${date} 「${idea.title}」 (${ideas.length} ideas total)`);
