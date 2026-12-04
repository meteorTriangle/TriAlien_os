// PARITY §3.4：在真實瀏覽器（Chromium、Firefox）逐一按下 docs/KICAD10_HOTKEYS.md 標為「攔截」的鍵。
//
// 1. 編輯器實測：在桌面中開啟原理圖編輯器與符號編輯器，按下該編輯器範圍內的每個「攔截」鍵，確認
//    按鍵送到了 App、被 preventDefault()、觸發了該列（或在這個編輯器中蓋掉它的同鍵列）的 KiCad 動作，
//    而且瀏覽器沒有副作用（沒有離開或重新載入頁面、沒有捲動、沒有開新分頁或對話框、焦點沒有跑出 App）。
// 2. 按鍵實測：在空白頁上對全部「攔截」列（含 PCB、3D、模擬器等尚未遷移的編輯器）確認按鍵送得到網頁，
//    且 preventDefault() 之後沒有上述副作用。
//
// 需要：執行中的 WebOS（不要對正式部署跑：會登入並開啟檔案）、playwright-core（不是專案相依，自行安裝並以 NODE_PATH 指向）。
//   NODE_PATH=/path/to/node_modules WEBOS_URL=http://127.0.0.1:18090 WEBOS_USER=alice WEBOS_PASS=... \
//     node scripts/e2e/kicad-hotkeys.cjs > results.json
// 環境變數：BROWSERS（預設 chromium,firefox）、CHROMIUM_PATH／FIREFOX_PATH（瀏覽器執行檔）、
//   SCH_PATH、SYM_PATH（要開啟的檔案，VFS 路徑）。結果以 JSON 輸出到 stdout，摘要到 stderr；有失敗時結束碼 1。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const pw = require('playwright-core');

const BASE = process.env.WEBOS_URL || 'http://127.0.0.1:18090';
const USER = process.env.WEBOS_USER || 'alice';
const PASS = process.env.WEBOS_PASS || 'password-alice';
const BROWSERS = (process.env.BROWSERS || 'chromium,firefox').split(',').filter(Boolean);
const EDITORS = [
  { app: 'schematic', path: process.env.SCH_PATH || 'user:/ch/complex_hierarchy.kicad_sch', rows: ['原理圖', '共用'] },
  { app: 'symbol-editor', path: process.env.SYM_PATH || 'user:/lib/ecc83-pp.kicad_sym', rows: ['符號編輯器', '共用'] },
];

// ---- docs/KICAD10_HOTKEYS.md ----
const doc = fs.readFileSync(path.join(__dirname, '../../docs/KICAD10_HOTKEYS.md'), 'utf8');
const ROWS = doc
  .split('\n')
  .filter((l) => /^\| .+ \| `/.test(l))
  .map((l) => {
    const c = l.slice(2, -2).split(' | ');
    const key = c[1].replace(/^``\s(.*)\s``$/, '$1').replace(/^`(.*)`$/, '$1').replace('\\|', '|');
    return { name: c[0], key, scope: c[2], browser: c[3], id: c[4].replace(/^`(.*)`$/, '$1') };
  });

// ---- KiCad 鍵名 → Playwright 按鍵（美式鍵盤，以實體按鍵 code 表示） ----
const SHIFT_OF = { '`': '~', 1: '!', 2: '@', 3: '#', 4: '$', 5: '%', 6: '^', 7: '&', 8: '*', 9: '(', 0: ')', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?' };
const CODE_OF = { '`': 'Backquote', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period', '/': 'Slash' };
const NAMED = { Back: 'Backspace', Del: 'Delete', Ins: 'Insert', Return: 'Enter', Esc: 'Escape', Space: 'Space', Tab: 'Tab', Home: 'Home', End: 'End', PgUp: 'PageUp', PgDn: 'PageDown', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight' };
function pwKey(text) {
  const parts = text.endsWith('++') ? [...text.slice(0, -2).split('+').filter(Boolean), '+'] : text.split('+');
  const last = parts.pop();
  const mods = parts.map((m) => ({ Ctrl: 'Control', Alt: 'Alt', Shift: 'Shift' })[m]);
  let code;
  if (NAMED[last]) code = NAMED[last];
  else if (/^F\d+$/.test(last)) code = last;
  else if (/^[A-Z]$/.test(last)) code = `Key${last}`;
  else if (/^\d$/.test(last)) code = `Digit${last}`;
  else if (CODE_OF[last]) code = CODE_OF[last];
  else {
    const base = Object.keys(SHIFT_OF).find((b) => SHIFT_OF[b] === last);
    if (base === undefined) throw new Error(`no US key for ${text}`);
    code = CODE_OF[base] || `Digit${base}`;
    if (!mods.includes('Shift')) mods.push('Shift');
  }
  return [...mods, code].join('+');
}

const launch = (name) => {
  const exe = process.env[`${name.toUpperCase()}_PATH`];
  return pw[name].launch(exe ? { executablePath: exe } : {});
};

/** 頁面（或 frame）目前的狀態；按鍵前後比對。 */
const STATE = () => ({
  mark: window.__hkMark === 1,
  url: location.href,
  scroll: [scrollX, scrollY, document.scrollingElement ? document.scrollingElement.scrollTop : 0],
  dialogs: document.querySelectorAll('dialog[open]').length,
  windows: document.querySelectorAll('iframe').length,
  active: document.activeElement ? document.activeElement.tagName : '',
});

function sideEffects(before, after, label) {
  const out = [];
  if (!after.mark) out.push(`${label}: 頁面重新載入或離開`);
  if (after.url !== before.url) out.push(`${label}: 網址變成 ${after.url}`);
  if (after.scroll.join() !== before.scroll.join()) out.push(`${label}: 捲動 ${before.scroll} → ${after.scroll}`);
  if (after.windows > before.windows) out.push(`${label}: 多了 ${after.windows - before.windows} 個 iframe`);
  return out;
}

async function watchContext(ctx, sink) {
  ctx.on('page', (p) => sink.push(`開了新分頁 ${p.url()}`));
  ctx.on('console', (m) => m.type() === 'error' && sink.push(`console: ${m.text()}`));
}

// ---- 1. 編輯器實測 ----
async function editorRun(browser, ed) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { username: USER, password: PASS }, headers: { 'X-Requested-With': 'webos' } });
  if (!r.ok()) throw new Error(`login ${r.status()}`);
  const layout = { version: 1, windows: [{ appId: ed.app, title: ed.app, rect: { x: 0, y: 0, w: 1300, h: 820 }, maximized: true, focused: true, args: { path: ed.path } }] };
  await ctx.addInitScript(([l, u]) => { try { localStorage.setItem(`webos.layout.v1:${u}`, JSON.stringify(l)); } catch {} }, [layout, USER]);
  const ctxEvents = [];
  await watchContext(ctx, ctxEvents);
  const page = await ctx.newPage();
  page.on('dialog', (d) => { ctxEvents.push(`對話框 ${d.type()}`); void d.dismiss(); });
  await page.goto(`${BASE}/`);
  let frame;
  for (let i = 0; i < 100 && !frame; i++) {
    frame = page.frames().find((f) => f.url().includes(`/apps/${ed.app}/`));
    if (!frame) await page.waitForTimeout(100);
  }
  if (!frame) throw new Error(`${ed.app} 沒有開啟`);
  await frame.waitForSelector('canvas', { timeout: 20000 });
  await page.waitForTimeout(2500);
  const canvasBox = async () => {
    const el = await frame.$('canvas');
    return el.boundingBox();
  };
  // 點畫布左上角的空白處讓 App 取得焦點（不會選到東西）
  const refocus = async () => {
    const b = await canvasBox();
    await page.mouse.click(b.x + 12, b.y + 12);
  };
  await frame.evaluate(() => {
    window.__hkMark = 1;
    window.__hk = { keys: [], actions: [] };
    // 只看組合鍵的最後一個鍵（Ctrl、Shift 等修飾鍵自己的 keydown 不算）
    addEventListener('keydown', (e) => ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key) || window.__hk.keys.push(e));
    addEventListener('kicad-action', (e) => window.__hk.actions.push(e.detail));
  });
  await page.evaluate(() => {
    window.__hkMark = 1;
    // 讓「上一頁」有地方可去：若 Alt+Left 之類的鍵沒被攔下，網址會改變
    history.pushState({}, '', location.pathname + '#hotkey-test');
  });
  await refocus();
  const sameKey = new Map();
  for (const row of ROWS.filter((x) => ed.rows.includes(x.scope))) sameKey.set(row.key, [...(sameKey.get(row.key) || []), row.id]);
  const results = [];
  for (const row of ROWS.filter((x) => ed.rows.includes(x.scope) && x.browser.includes('攔截'))) {
    const spec = pwKey(row.key);
    await frame.evaluate(() => { window.__hk.keys = []; window.__hk.actions = []; });
    const beforeTop = await page.evaluate(STATE);
    const beforeApp = await frame.evaluate(STATE);
    ctxEvents.length = 0;
    await page.keyboard.press(spec);
    await page.waitForTimeout(300);
    const afterTop = await page.evaluate(STATE);
    let app = { delivered: 0, prevented: false, actions: [] };
    let afterApp = beforeApp;
    try {
      app = await frame.evaluate(() => ({ delivered: window.__hk.keys.length, prevented: window.__hk.keys.length > 0 && window.__hk.keys.every((e) => e.defaultPrevented), actions: window.__hk.actions }));
      afterApp = await frame.evaluate(STATE);
    } catch (e) {
      afterApp = { ...beforeApp, mark: false };
    }
    const fired = app.actions.map((a) => a.id);
    const problems = [...sideEffects(beforeTop, afterTop, '桌面'), ...sideEffects(beforeApp, afterApp, 'App'), ...ctxEvents];
    if (afterTop.active !== 'IFRAME') problems.push(`焦點離開 App（${afterTop.active}）`);
    if (!app.delivered) problems.push('按鍵沒有送到 App');
    else if (!app.prevented) problems.push('沒有 preventDefault');
    const allowed = sameKey.get(row.key) || [row.id];
    if (fired.length !== 1 || !allowed.includes(fired[0])) problems.push(`觸發的動作 ${JSON.stringify(fired)}，應為 ${allowed.join(' 或 ')}`);
    results.push({ editor: ed.app, name: row.name, key: row.key, scope: row.scope, id: row.id, spec, fired: fired[0] || null, ran: app.actions[0] ? app.actions[0].ran : false, ok: problems.length === 0, problems });
    // 還原：關掉動作開啟的對話框、取消進行中的工具，焦點回到畫布
    await frame.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close())).catch(() => {});
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    if (!(await frame.evaluate(() => window.__hkMark === 1).catch(() => false))) break;
    await refocus();
  }
  await ctx.close();
  return results;
}

// ---- 2. 按鍵實測（空白頁） ----
async function keyRun(browser) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const ctxEvents = [];
  await watchContext(ctx, ctxEvents);
  const page = await ctx.newPage();
  page.on('dialog', (d) => { ctxEvents.push(`對話框 ${d.type()}`); void d.dismiss(); });
  await page.goto(`${BASE}/healthz`);
  await page.setContent('<!doctype html><body style="height:4000px;width:4000px"><canvas tabindex="0" width="400" height="300" style="margin:40px"></canvas><a href="#x">link</a></body>');
  await page.evaluate(() => {
    window.__hkMark = 1;
    window.__hk = [];
    addEventListener('keydown', (e) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      window.__hk.push(e);
    });
    history.pushState({}, '', location.pathname + '#hotkey-test');
    scrollTo(100, 100);
  });
  const results = [];
  const seen = new Set();
  for (const row of ROWS.filter((x) => x.browser.includes('攔截'))) {
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    const spec = pwKey(row.key);
    await page.focus('canvas');
    await page.evaluate(() => { window.__hk = []; });
    const before = await page.evaluate(STATE);
    ctxEvents.length = 0;
    await page.keyboard.press(spec);
    await page.waitForTimeout(150);
    let after;
    let delivered = 0;
    try {
      after = await page.evaluate(STATE);
      delivered = await page.evaluate(() => window.__hk.length);
    } catch {
      after = { ...before, mark: false };
    }
    const problems = [...sideEffects(before, after, '頁面'), ...ctxEvents];
    if (after.active !== 'CANVAS') problems.push(`焦點跑到 ${after.active}`);
    if (!delivered) problems.push('按鍵沒有送到網頁');
    results.push({ key: row.key, spec, ok: problems.length === 0, problems });
    if (!after.mark) {
      await page.goto(`${BASE}/healthz`);
      break;
    }
  }
  await ctx.close();
  return results;
}

(async () => {
  const out = { date: new Date().toISOString(), base: BASE, browsers: {} };
  let failed = 0;
  for (const name of BROWSERS) {
    const browser = await launch(name);
    const res = { version: browser.version(), keys: await keyRun(browser), editors: [] };
    for (const ed of EDITORS) res.editors.push(...(await editorRun(browser, ed)));
    await browser.close();
    out.browsers[name] = res;
    const bad = [...res.keys, ...res.editors].filter((r) => !r.ok);
    failed += bad.length;
    process.stderr.write(`${name} ${res.version}: 按鍵 ${res.keys.filter((r) => r.ok).length}/${res.keys.length}、編輯器 ${res.editors.filter((r) => r.ok).length}/${res.editors.length}\n`);
    for (const r of bad) process.stderr.write(`  ✗ ${r.editor ? `${r.editor} ` : ''}${r.name ? `${r.name} ` : ''}${r.key}: ${r.problems.join('；')}\n`);
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  process.stderr.write(`${e.stack || e}\n`);
  process.exit(2);
});
