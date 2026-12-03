// Usage: node scripts/add-idea.mjs <idea.json> <demo.html> [YYYY-MM-DD]
// Validates a new idea + demo and inserts it at the top of IDEAS in index.html.
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const [ideaPath, demoPath, dateArg] = process.argv.slice(2);
if (!ideaPath || !demoPath) { console.error('usage: node scripts/add-idea.mjs idea.json demo.html [date]'); process.exit(2); }
const fail = m => { console.error('FAIL: ' + m); process.exit(1); };

const date = dateArg || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const idea = JSON.parse(readFileSync(ideaPath, 'utf8'));
const demo = readFileSync(demoPath, 'utf8');

for (const k of ['tag', 'title', 'pitch', 'why', 'try', 'twist']) if (typeof idea[k] !== 'string' || !idea[k].trim()) fail(`missing text field ${k}`);
if (!Array.isArray(idea.how) || idea.how.length < 3 || idea.how.some(s => typeof s !== 'string')) fail('how must be an array of 3+ strings');
if (demo.length > 6000) fail(`demo too long (${demo.length} chars)`);
if (/<(html|head|body|!doctype)/i.test(demo)) fail('demo must be a fragment (no html/head/body/doctype)');
if (/\b(src|href)\s*=\s*["']?https?:/i.test(demo) || /fetch\(|localStorage|alert\(|prompt\(|confirm\(/.test(demo)) fail('demo must be self-contained (no remote resources, fetch, storage or dialogs)');

// Syntax-check every inline script in the demo.
const scripts = [...demo.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (!scripts.length) fail('demo needs a <script> so it is interactive');
for (const s of scripts) { try { new vm.Script(s); } catch (e) { fail('demo script syntax: ' + e.message); } }

const html = readFileSync('index.html', 'utf8').replace(/\r\n/g, '\n');
const anchor = 'const IDEAS = [\n';
if (html.split(anchor).length !== 2) fail('anchor not found exactly once in index.html');
const block = html.split('/*IDEAS-START*/')[1].split('/*IDEAS-END*/')[0];
const existing = vm.runInNewContext(block.replace('const IDEAS', 'IDEAS') + ';IDEAS', {});
if (existing.some(x => x.date === date)) { console.log(`SKIP: idea for ${date} already exists`); process.exit(0); }
if (existing.some(x => x.title === idea.title)) fail('duplicate title');

const entry = { date, tag: idea.tag, title: idea.title, pitch: idea.pitch, why: idea.why, try: idea.try, twist: idea.twist, how: idea.how, demo };
const line = JSON.stringify(entry).replace(/<\//g, '<\\/') + ',';
const out = html.replace(anchor, anchor + line + '\n');

// Re-parse the whole data block to be sure the page will still load.
const check = vm.runInNewContext(out.split('/*IDEAS-START*/')[1].split('/*IDEAS-END*/')[0].replace('const IDEAS', 'IDEAS') + ';IDEAS', {});
if (check[0].date !== date || check.length !== existing.length + 1) fail('post-insert check failed');
if (out.split('/*IDEAS-START*/')[1].split('/*IDEAS-END*/')[0].includes('</script')) fail('raw </script in data block');

writeFileSync('index.html', out);
console.log(`OK: added ${date} 「${idea.title}」 (${check.length} ideas total)`);
