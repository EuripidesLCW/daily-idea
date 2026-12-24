// Usage: node scripts/test-demo.mjs <demo.html>          test one demo (exit 1 = problems found)
//        node scripts/test-demo.mjs <demo.html> <idea.json>   also act out idea.json's "play" steps
//        node scripts/test-demo.mjs --self                check the tester itself
//        node scripts/test-demo.mjs --all                 test every demo already in data/ideas.json
// Operates a demo the way a reader does: real Chromium, phone width, the site's own sandboxed frame. Every button,
// slider, field and drop-down is used, and the visible result compared before and after. No npm packages needed.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function findChrome() {
  const fixed = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  for (const base of [process.env.PLAYWRIGHT_BROWSERS_PATH, '/opt/pw-browsers', join(process.env.HOME || '/root', '.cache/ms-playwright')]) {
    if (!base || !existsSync(base)) continue;
    for (const d of readdirSync(base).filter(d => /^chromium/.test(d)).sort().reverse())
      for (const s of ['chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-linux/headless_shell', 'chrome-headless-shell-linux64/chrome-headless-shell']) fixed.push(join(base, d, s));
  }
  return fixed.find(p => p && existsSync(p)) || null;
}

// Runs inside the demo's frame, before the demo's own script.
function driver(PLAY) {
  // Same random numbers after every seed(): two runs of a dice/simulation button can then be compared fairly.
  let sd = 1; const seed = () => { sd = 20261; }; Math.random = () => (sd = sd * 16807 % 2147483647) / 2147483647; seed();
  const errors = [], found = {}, note = (kind, what) => { const l = found[kind] = found[kind] || []; if (l.indexOf(what || '') < 0) l.push(what || ''); };
  const report = () => Object.keys(found).map(k => { const l = found[k].filter(Boolean); return k + (l.length ? '：' + l.slice(0, 4).join('、') + (l.length > 4 ? ' 等 ' + l.length + ' 處' : '') : ''); });
  addEventListener('error', e => errors.push(e.message));
  addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const seen = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const name = el => {
    const l = el.labels && el.labels[0];
    return '「' + ((isField(el) ? (l ? l.innerText : '') : el.innerText) || el.getAttribute('aria-label') || el.id || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 24) + '」';
  };
  const isField = el => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName);
  // Buttons, fields, and anything else drawn as tappable (cursor:pointer).
  const taps = e => !e.closest('button,label,input,select,textarea') && getComputedStyle(e).cursor === 'pointer' && getComputedStyle(e.parentNode).cursor !== 'pointer';
  const controls = () => [...document.querySelectorAll('body *')].filter(el => (isField(el) || el.tagName === 'BUTTON' || taps(el)) && seen(el) && !el.disabled);
  const press = el => { if (el.click) el.click(); else el.dispatchEvent(new MouseEvent('click', { bubbles: true })); };
  const val = el => el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value;
  const vals = () => [...document.querySelectorAll('input,select,textarea')].map(val).join('|');
  // What the reader sees, apart from field contents: text, drawings, colours and sizes.
  const drawn = () => [...document.querySelectorAll('body *:not(script):not(style)')].filter(seen).map(e =>
    e.tagName === 'CANVAS' ? e.toDataURL() : (e.getAttribute('style') || '') + '~' + (e.getAttribute('class') || '') + (e.ownerSVGElement ? e.outerHTML : '')).join('|');
  const look = () => document.body.innerText + drawn();
  // The same view without a field's own read-out (a slider's "8 小時" is not a result).
  const sans = v => { const w = document.createTreeWalker(document.body, 4), t = []; while (w.nextNode()) { const e = w.currentNode.parentElement, x = w.currentNode.data.trim(); if (x && seen(e) && !e.closest('script,style,option,label') && x.replace(/[^\d.:]/g, '') !== String(v)) t.push(x); } return t.join('|') + drawn(); };
  const settle = async () => { let a = look(); for (let i = 0; i < 40; i++) { await sleep(150); const b = look(); if (a === b) return b; a = b; } return a; };
  const isReset = el => /重來|重置|清空|清除|重設|再來一次|重新|從頭|換一批/.test(el.innerText || '');
  const isBack = el => isReset(el) || /上一步|返回|回到|換個/.test(el.innerText || '');
  const fire = el => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const set = (el, v) => { if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== v) el.click(); return; } el.value = v; fire(el); };
  const others = el => {
    if (el.tagName === 'SELECT') return [...el.options].map(o => o.value).filter(v => v !== el.value);
    if (el.type === 'checkbox' || el.type === 'radio') return [!el.checked];
    if (el.type === 'number' || el.type === 'range') {
      const v = parseFloat(el.value) || 0, lo = el.min === '' ? 0 : +el.min, hi = el.max === '' ? Math.max(v * 2, 10) : +el.max;
      return [String(hi), String(lo)].filter(x => +x !== v);
    }
    if (el.type === 'time') return ['06:30', '23:15'];
    if (el.type === 'date') return ['2027-01-15', '2026-12-01'];
    return ['測試', '小明王'];
  };
  let sawReset = false;
  const checkView = (when, layout) => {
    if (controls().some(e => !isField(e) && isReset(e))) sawReset = true;
    const t = document.body.innerText, m = /.{0,12}(NaN|undefined|Infinity|\[object)/.exec(t);
    if (m) note('畫面出現壞掉的值', m[0] + '（' + when + '）');
    if (layout === false) return;
    if (document.body.scrollHeight > 1400) note('畫面太長（超過 1400px，網站的框裝不下）', document.body.scrollHeight + 'px（' + when + '）');
    const w = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > w + 1) note('手機寬度會左右超出', '內容 ' + document.documentElement.scrollWidth + 'px，畫面 ' + w + 'px');
    document.querySelectorAll('svg').forEach(s => {
      if (!seen(s)) return;
      const b = s.getBoundingClientRect(), ts = [...s.querySelectorAll('text')].filter(x => x.textContent.trim() && seen(x));
      const rs = ts.map(x => x.getBoundingClientRect());
      ts.forEach((x, i) => {
        const r = rs[i], label = '「' + x.textContent.trim().slice(0, 14) + '」';
        if (r.left < b.left - 2 || r.right > b.right + 2 || r.top < b.top - 3 || r.bottom > b.bottom + 3) note('圖上的字被切掉', label);
        const px = parseFloat(getComputedStyle(x).fontSize) * (x.getScreenCTM() ? x.getScreenCTM().a : 1);
        if (px < 11) note('圖上的字在手機太小（實際不到 11px）', label + ' ' + px.toFixed(1) + 'px');
        for (let j = 0; j < i; j++) {
          const q = rs[j], ox = Math.min(r.right, q.right) - Math.max(r.left, q.left), oy = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
          if (ox > 4 && oy > 5) note('圖上的字疊在一起', label + '和「' + ts[j].textContent.trim().slice(0, 14) + '」');
        }
      });
    });
  };
  // Act out the idea's own script: each core function, step by step, from a fresh page.
  const play = async () => {
    for (const p of PLAY) {
      const before = document.body.innerText;
      for (const d of p.do) {
        const isSet = Array.isArray(d), want = isSet ? d[0] : d;
        const el = controls().find(e => isField(e) === isSet && (e.id === want || name(e).indexOf(want.slice(0, 24)) >= 0));
        if (!el) { note('核心功能演不出來', '「' + p.feature + '」找不到' + (isSet ? '欄位' : '按鈕') + '「' + want + '」'); break; }
        if (isSet) set(el, d[1]); else press(el);
        await settle();
      }
      const now = document.body.innerText;
      if (now.indexOf(p.see) < 0) note('核心功能演不出來', '「' + p.feature + '」做完後畫面沒有出現「' + p.see + '」');
      else if (before.indexOf(p.see) >= 0) note('核心功能演不出來', '「' + p.feature + '」的「' + p.see + '」操作前就在畫面上，證明不了有動作');
    }
    errors.forEach(e => note('程式出錯', e));
    parent.postMessage({ result: { bad: report(), controls: 0, height: 0 } }, '*');
  };
  const run = async () => {
    await sleep(300);
    if (PLAY) return play();
    await settle(); const firstVals = vals();
    checkView('剛打開');
    const all = new Set(), worked = new Set(), dead = new Set(), stale = new Set();
    const buttons = () => controls().filter(e => !isField(e));
    // 1. The main path: press everything, in order, three rounds. The list is re-read each time because demos redraw it.
    for (let round = 0; round < 3; round++) for (let i = 0; i < Math.min(buttons().length, 60); i++) {
      const b = buttons()[i]; if (!b || isReset(b)) continue;
      const n = name(b), pos = b.getBoundingClientRect(), before = await settle();
      const texts = new Map([...document.querySelectorAll('body *')].map(e => [e, e.innerText]));
      all.add(n); press(b); const after = await settle(); checkView('按 ' + n + ' 後');
      if (after === before) continue;
      worked.add(n);
      const ch = [...document.querySelectorAll('body *')].filter(e => seen(e) && !e.querySelector('*') && !/^(SCRIPT|STYLE)$/.test(e.tagName) && texts.get(e) !== e.innerText).map(e => e.getBoundingClientRect());
      if (b.isConnected && seen(b) && ch.length && ch.every(r => r.top > pos.bottom + 450 || r.bottom < pos.top - 450)) note('按下去後，變化離按鈕 450px 以上，手機上會以為沒反應', n);
    }
    // 2. Change every field. It must either change what is on screen, or change what the buttons then produce.
    const mains = async () => {
      const seen1 = []; seed();
      // Follow the demo wherever it goes: a button that only appears in step 2 gets pressed too.
      const done = new Set();
      for (let i = 0; i < 10; i++) { const b = buttons().find(x => !isBack(x) && !done.has(name(x))); if (!b) break; done.add(name(b)); press(b); await sleep(60); seen1.push(look(), results()); }
      await settle(); return seen1;
    };
    // Results = visible blocks with an id that hold numbers or a drawing and no controls.
    const results = () => { const o = {}; document.querySelectorAll('[id]').forEach(e => { if (seen(e) && !isField(e) && !e.closest('label,button') && !e.querySelector('button,input,select,textarea') && (/\d/.test(e.textContent) || e.querySelector('svg *') || e.ownerSVGElement || e.tagName === 'svg')) o[e.id] = e.innerHTML; }); return o; };
    const hints = () => (document.body.innerText.match(/再按|再.{0,6}一次|重新/g) || []).length;
    const keys = () => controls().filter(isField).map(e => e.id || name(e) + e.value);
    for (const key of keys()) {
      const get = () => controls().filter(isField).find(e => (e.id || name(e) + e.value) === key);
      // In a step-by-step demo the field may be on an earlier step: go back until it shows.
      const reveal = async () => { for (let i = 0; i < 4 && !get(); i++) { const b = buttons().find(isBack); if (!b) break; press(b); await sleep(60); } return get(); };
      let el = await reveal(); if (!el || (el.type === 'radio' && el.checked)) continue;
      const n = name(el), keep = val(el); all.add(n); let live = false, late = false; const part = new Set();
      const rest = () => [...document.querySelectorAll('input,select,textarea')].filter(e => e !== el).map(val).join('|');
      const back = async () => { el = await reveal(); if (el && el.type !== 'radio' && val(el) !== keep) set(el, keep); return el; };
      for (const v of others(el)) {
        // Same buttons, same random numbers, old value then new value: any difference is this field's doing.
        await back(); await mains(); if (!await back()) { worked.add(n); break; }
        const old = await mains(), oldRest = rest(); if (!await back()) { worked.add(n); break; }
        const before = await settle(), shown = results(), hints0 = hints(), s0 = sans(val(el)); set(el, v); const after = await settle();
        if (after !== before && sans(val(el)) !== s0) live = true;
        const fresh = results(), hinted = hints() > hints0;
        checkView('把 ' + n + ' 改成 ' + v + ' 後');
        const now = await mains(), nowRest = rest(); checkView('把 ' + n + ' 改成 ' + v + ' 再按按鈕後');
        for (let i = 0; i < Math.min(old.length, now.length); i += 2) if (old[i] !== now[i]) { worked.add(n); if (Object.keys(shown).some(k => k in now[i + 1] && k in old[i + 1] && old[i + 1][k] !== now[i + 1][k])) late = true; }
        // Each result on its own: one that moves must not hide another that stays old. Only the last screen counts,
        // because an earlier button may have shown something else in the same place. A button that fills in other fields
        // itself ("find the best price") explains the difference, so nothing is stale then.
        const a = old[old.length - 1] || {}, b = now[now.length - 1] || {};
        if (!hinted && oldRest === nowRest) Object.keys(shown).forEach(k => { if (fresh[k] === shown[k] && k in a && k in b && a[k] !== b[k]) part.add(k); });
        if (el.type === 'checkbox' || el.type === 'radio') break;
      }
      if (live && part.size) note('改了之後，只有一部分結果更新，其他還是舊的', n + '沒帶動 #' + [...part].join('、#'));
      if (live) worked.add(n); else if (late) { worked.add(n); stale.add(n); }
      await back();
    }
    // Some buttons only have work to do after the fields moved: one more try before calling them dead.
    for (const n of all) if (!worked.has(n)) { const b = buttons().find(x => name(x) === n); if (b) {
      controls().filter(e => isField(e) && e.type !== 'radio').forEach(e => { const o = others(e); if (o.length) set(e, o[o.length - 1]); });
      const before = await settle(); press(b); if (await settle() !== before) worked.add(n); } }
    // "Pick two" demos: one tick alone does nothing, two together must.
    const ticks = () => controls().filter(e => e.type === 'checkbox' && !worked.has(name(e)) && all.has(name(e)));
    if (ticks().length > 1) {
      const rs = buttons().find(isReset); if (rs) { press(rs); await settle(); }
      const names = ticks().map(name); await mains(); if (rs && rs.isConnected) press(rs); const old = await mains(); if (rs && rs.isConnected) press(rs);
      for (let i = 0; i < 2; i++) { const c = ticks()[i]; if (c) c.click(); }
      const now = await mains(); if (now.some((x, i) => i % 2 === 0 && x !== old[i])) names.forEach(n => worked.add(n));
    }
    for (const n of all) if (!worked.has(n)) note('按了或改了都沒有任何反應', n);
    for (const n of stale) note('改了之後，畫面上的舊結果沒更新也沒提示（要再按按鈕才變）', n);
    // 3. Empty and silly input must not produce broken values.
    for (const el of controls().filter(e => e.type === 'number' || e.type === 'text' || e.type === 'time')) for (const v of (el.type === 'number' ? ['', '0', '-5'] : [''])) {
      if (!el.isConnected || !seen(el)) continue;
      const keep = el.value; set(el, v); await mains(); checkView('把 ' + name(el) + ' 填成 ' + (v || '空白') + ' 後', false); set(el, keep);
    }
    // 4. Reset must bring the fields back.
    if (!sawReset) note('沒有可以重來的按鈕');
    else if (buttons().some(isReset)) {
      controls().filter(e => isField(e) && e.type !== 'radio').forEach(e => { const o = others(e); if (o.length) set(e, o[0]); });
      await settle(); const r = buttons().find(isReset);
      if (r) { const n = name(r); press(r); await settle(); if (vals() !== firstVals) note('重來後，欄位沒有回到一開始的值', n); }
    }
    errors.forEach(e => note('程式出錯', e));
    parent.postMessage({ result: { bad: report(), controls: all.size, height: document.body.scrollHeight } }, '*');
  };
  addEventListener('load', () => run().catch(e => parent.postMessage({ result: { bad: report().concat('測試中斷：' + e.message), controls: 0, height: 0 } }, '*')));
}

// Same frame as the site: take frameDoc() straight from index.html so the two can't drift apart.
const src = /function frameDoc\(html\) \{[\s\S]*?\n\}/.exec(readFileSync(join(root, 'index.html'), 'utf8'))[0];
const colours = { ink: 'rgb(20,30,30)', paper: 'rgb(255,255,255)', red: 'rgb(11,93,99)', acc: 'rgb(180,120,0)', mute: 'rgb(90,100,100)', soft: 'rgb(240,245,245)', block: 'rgb(210,220,220)' };
const frameDoc = new Function('tokens', 'isDark', src + ';return frameDoc')(() => colours, () => false);

// play (optional): [{ feature, do: ["button text" | ["field label", "value"], ...], see: "text that must appear" }]
export async function testDemo(demo, play) {
  const chrome = findChrome();
  if (!chrome) return null;
  const [r, p] = await Promise.all([load(demo, null, chrome), play ? load(demo, play, chrome) : null]);
  if (p) r.bad = p.bad.concat(r.bad.filter(b => p.bad.indexOf(b) < 0));
  return r;
}

async function load(demo, play, chrome) {
  const dir = mkdtempSync(join(tmpdir(), 'demo-'));
  try {
    const doc = frameDoc(`<script>(${driver})(${JSON.stringify(play).replace(/</g, '\\u003c')})</script>` + demo);
    // 343px = a 375px iPhone minus the page margins.
    const page = `<!DOCTYPE html><meta charset="utf-8"><iframe sandbox="allow-scripts" style="width:343px;height:1400px;border:0"></iframe><pre id="out"></pre><script>
addEventListener('message',e=>{if(e.data&&e.data.result)document.getElementById('out').textContent='RESULT'+encodeURIComponent(JSON.stringify(e.data.result))+'END'});
document.querySelector('iframe').srcdoc=${JSON.stringify(doc).replace(/</g, '\\u003c')}</script>`;
    const file = join(dir, 'page.html'); writeFileSync(file, page);
    const { stdout: out } = await promisify(execFile)(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--mute-audio', '--hide-scrollbars', '--no-first-run', '--disable-features=IsolateSandboxedIframes', '--disable-site-isolation-trials', '--window-size=800,1500', '--user-data-dir=' + join(dir, 'profile'),
      '--virtual-time-budget=600000', '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', timeout: 120000, maxBuffer: 5e7 });
    const m = /RESULT(%7B.*?)END/.exec(out);
    return m ? JSON.parse(decodeURIComponent(m[1])) : { bad: ['測試沒有跑完（模擬可能卡在無窮迴圈或動畫停不下來）'], controls: 0, height: 0 };
  } catch (e) {
    if (e.killed) return { bad: ['測試沒有跑完（模擬可能卡在無窮迴圈）'], controls: 0, height: 0 };
    throw e; // the browser itself failed, not the demo
  }
  finally { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch (e) {} }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) {
  const arg = process.argv[2];
  if (arg === '--self') { // does the tester still catch what it should?
    const ui = '<p>情境</p><label for="n">數量</label><input id="n" type="number" min="1" max="9" value="2"><button id="go">計算</button><button id="rs">重來</button><p id="o"></p>';
    const js = b => ui + `<script>(function(){const $=i=>document.getElementById(i);${b}})()</script>`;
    const good = js("const f=()=>{$('o').textContent='總共 '+$('n').value*30+' 元'};$('go').onclick=f;$('n').oninput=()=>{if($('o').textContent)f()};$('rs').onclick=()=>{$('n').value=2;$('o').textContent=''}");
    // Two results: #o always follows the field, #q only when the change handler also does `extra`.
    const two = extra => js("const f=()=>{$('o').textContent='總共 '+$('n').value*30+' 元'},g=()=>{$('q').textContent='一年 '+$('n').value*360+' 元';$('h').textContent=''};f();$('go').onclick=g;$('n').oninput=()=>{f();" + extra + "};$('rs').onclick=()=>{$('n').value=2;f();$('q').textContent='';$('h').textContent=''}").replace('<p id="o"></p>', '<p id="o"></p><p id="q"></p><p id="h"></p>');
    const cases = [['好的模擬', good, null, null], ['演示步驟正確', good, [{ feature: '算', do: [['數量', '3'], '計算'], see: '總共 90 元' }], null],
      ['演示結果不符', good, [{ feature: '算', do: ['計算'], see: '總共 90 元' }], '核心功能演不出來'],
      ['舊結果沒更新', js("$('go').onclick=()=>{$('o').textContent='總共 '+$('n').value*30+' 元'};$('rs').onclick=()=>{$('n').value=2;$('o').textContent=''}"), null, '舊結果沒更新'],
      ['只更新一部分', two(''), null, '只有一部分結果更新'],
      ['兩個結果都更新', two("if($('q').textContent)g();"), null, null],
      ['按鈕自己會改欄位', js("const f=()=>{$('o').textContent='共 '+$('n').value*30+' 元，用 '+$('m').value+' 天'};f();$('n').oninput=$('m').oninput=f;$('go').onclick=()=>{$('m').value=10-$('n').value;f();$('q').textContent='建議 '+$('m').value+' 天'};$('rs').onclick=()=>{$('n').value=2;$('m').value=5;f();$('q').textContent=''}").replace('<p id="o">', '<label for="m">天數</label><input id="m" type="number" min="1" max="20" value="5"><p id="q"></p><p id="o">'), null, null],
      ['沒更新但有提示', two("if($('q').textContent)$('h').textContent='條件改了，請再按一次計算';"), null, null],
      ['按鈕沒反應', js("$('rs').onclick=()=>{$('n').value=2;$('o').textContent='好'}"), null, '沒有任何反應'],
      ['程式出錯', js("$('go').onclick=()=>{nope()};$('rs').onclick=()=>{$('n').value=2}"), null, '程式出錯'],
      ['壞掉的值', js("$('go').onclick=()=>{$('o').textContent=parseInt($('n').value)*30};$('rs').onclick=()=>{$('n').value=2}"), null, '壞掉的值']];
    const out = await Promise.all(cases.map(async ([n, d, p, want]) => { const b = (await testDemo(d, p)).bad; const ok = want ? b.some(x => x.includes(want)) : !b.length; console.log((ok ? 'OK' : 'FAIL') + ': ' + n + (ok ? '' : ' → ' + JSON.stringify(b))); return ok; }));
    process.exit(out.every(Boolean) ? 0 : 1);
  }
  if (!arg) { console.error('usage: node scripts/test-demo.mjs demo.html | --all'); process.exit(2); }
  if (!findChrome()) { console.error('FAIL: no Chromium found (set CHROME_PATH)'); process.exit(3); }
  const list = arg === '--all' ? JSON.parse(readFileSync(join(root, 'data/ideas.json'), 'utf8')).map(i => [i.date + ' ' + i.title.slice(0, 12), i.demo]) : [[arg, readFileSync(arg, 'utf8')]];
  const play = arg !== '--all' && process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')).play : null;
  let failed = 0;
  const res = [], next = list.map((x, i) => i);
  await Promise.all([1, 2, 3, 4].map(async () => { while (next.length) { const i = next.shift(); res[i] = await testDemo(list[i][1], play); } }));
  for (const [i, [n]] of list.entries()) {
    const r = res[i]; if (r.bad.length) failed++;
    console.log(`${r.bad.length ? 'FAIL' : 'OK'}: ${n}（${r.controls} 個操作元件，高 ${r.height}px）` + r.bad.map(b => '\n   - ' + b).join(''));
  }
  if (list.length > 1) console.log(`${list.length - failed}/${list.length} 通過`);
  process.exit(failed ? 1 : 0);
}
