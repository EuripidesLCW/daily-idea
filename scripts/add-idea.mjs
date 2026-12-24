// Usage: node scripts/add-idea.mjs <idea.json> <demo.html> [YYYY-MM-DD]
// idea.json: tag, title, pitch, why, twist, difficulty (簡單|中等|困難), cost, time,
//   steps [3-5 short strings], how [3+ strings], similar [0-3 {name, what, url}], diff,
//   play [2-4 {feature, do, see}] — the core functions acted out in the demo (checked, not stored)
// Validates a new idea + interactive demo and prepends it to data/ideas.json.
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { testDemo } from './test-demo.mjs';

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

const str = v => typeof v === 'string' && v.trim() !== '' && !/[<>\n]/.test(v);
for (const k of ['tag', 'title', 'pitch', 'why', 'twist', 'diff', 'cost', 'time']) if (!str(idea[k])) fail(`missing or bad text field ${k} (no newlines or HTML)`);
if (!['簡單', '中等', '困難'].includes(idea.difficulty)) fail('difficulty must be 簡單, 中等 or 困難');
if (!Array.isArray(idea.steps) || idea.steps.length < 3 || idea.steps.length > 5 || !idea.steps.every(str)) fail('steps must be 3-5 strings (today-doable actions with real tools)');
if (idea.steps.some(s => s.length > 60)) fail('each step must be at most 60 characters');
if (!Array.isArray(idea.how) || idea.how.length < 3 || !idea.how.every(str)) fail('how must be an array of 3+ strings');
if (!Array.isArray(idea.similar) || idea.similar.length > 3) fail('similar must be an array of 0-3 existing products found by WebSearch');
for (const x of idea.similar) {
  if (!x || !str(x.name) || !str(x.what)) fail('similar item needs name and what');
  if (!/^https:\/\/[^\s"'<>]+$/.test(x.url || '')) fail(`similar ${x.name}: url must be the https address from the search result`);
}
// Optional "video": { title, source (channel), url } — one YouTube clip that shows the idea or a similar product in action.
const YT = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/;
let video = null;
if (idea.video != null) {
  const v = idea.video, m = YT.exec((v && v.url) || '');
  if (!v || !str(v.title) || !str(v.source)) fail('video needs title and source (one line, no HTML)');
  if (!m) fail(`video url must be a YouTube video link from the search result, got ${v.url}`);
  video = { title: v.title.trim(), source: v.source.trim(), yt: m[1] };
}
if (demo.length > 10000) fail(`demo too long (${demo.length} chars)`);
if (demo.length < 1200) fail(`demo too thin (${demo.length} chars): give it a scenario, at least two steps of interaction and an explained result`);
if ((demo.match(/addEventListener\(|\.on(click|input|change)\s*=|\son(click|input|change)=/g) || []).length < 2) fail('demo needs at least two interactions (event handlers)');
if (/<(html|head|body|!doctype)/i.test(demo)) fail('demo must be a fragment (no html/head/body/doctype)');
if (/\b(src|href)\s*=\s*["']?https?:/i.test(demo) || /fetch\(|localStorage|alert\(|prompt\(|confirm\(/.test(demo)) fail('demo must be self-contained (no remote resources, fetch, storage or dialogs)');

// The reader's phone runs an older iOS WebKit: these break the whole demo there.
if (/\?\.(?!\d)|\?\?|catch\s*\{|\.replaceAll\(|\.at\(|structuredClone|light-dark\(|color-mix\(/.test(demo)) fail('demo uses syntax older iPhones cannot run (?. ?? catch{} replaceAll at() structuredClone light-dark() color-mix()) — rewrite in ES2017');

const scripts =[...demo.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (!scripts.length) fail('demo needs a <script> so it is interactive');
for (const s of scripts) { try { new vm.Script(s); } catch (e) { fail('demo script syntax: ' + e.message); } }

if (!Array.isArray(idea.play) || idea.play.length < 2 || idea.play.length > 4) fail('play must list 2-4 core functions of the idea, acted out in the demo');
for (const p of idea.play) if (!p || !str(p.feature) || !str(p.see) || !Array.isArray(p.do) || !p.do.length || !p.do.every(d => str(d) || (Array.isArray(d) && d.length === 2 && d.every(str)))) fail('each play item needs feature, do ["button text" or ["field label","value"]] and see (text that appears)');

const file = 'data/ideas.json';
const ideas = JSON.parse(readFileSync(file, 'utf8'));
if (ideas.some(x => x.date === date)) { console.log(`SKIP: idea for ${date} already exists`); process.exit(0); }
if (ideas.some(x => x.title === idea.title)) fail('duplicate title');

// Operate the demo in a real browser at phone width. Only a missing or crashed browser lets an idea through untested.
let tested = null;
try { tested = await testDemo(demo, idea.play); } catch (e) { console.log('WARN: browser failed: ' + e.message.split('\n')[0]); }
if (!tested) console.log('WARN: demo was NOT tested in a real browser');
else if (tested.bad.length) fail('demo does not work for a reader on a phone:\n   - ' + tested.bad.join('\n   - '));

ideas.unshift(Object.assign({ date, tag: idea.tag, title: idea.title, pitch: idea.pitch, why: idea.why, try: idea.steps.join('；'), twist: idea.twist, how: idea.how,
  difficulty: idea.difficulty, cost: idea.cost, time: idea.time, steps: idea.steps, similar: idea.similar.map(x => ({ name: x.name, what: x.what, url: x.url })), diff: idea.diff, demo }, video ? { video } : {}));
ideas.sort((a, b) => b.date.localeCompare(a.date));
writeFileSync(file, '[\n' + ideas.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
JSON.parse(readFileSync(file, 'utf8'));
console.log(`OK: added ${date} 「${idea.title}」 (${ideas.length} ideas total)`);
