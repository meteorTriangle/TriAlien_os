// 以「真的鍵盤」（X 伺服器的 XTEST，經 xdotool）在有視窗的 Chromium 中按鍵，補 kicad-hotkeys.cjs 驗不到的部分：
// headless 與 Playwright 的 keyboard.press() 不經過瀏覽器的快捷鍵處理，F5、Ctrl+P、Ctrl+L、Alt+← 之類的鍵
// 在那裡永遠不會觸發瀏覽器的功能；這裡的按鍵和使用者實際按鍵走同一條路（D12A-34）。
//
// 1. 一般視窗：原理圖編輯器中，docs/KICAD10_HOTKEYS.md 原理圖與共用範圍的每個「攔截」鍵都要觸發該 KiCad 動作，
//    且沒有瀏覽器副作用（重新載入、換頁、焦點跑到網址列、開新分頁）；保留鍵的替代鍵（Ctrl+Alt+N）也要能用。
//    對照組：在另一個不攔截按鍵的空白分頁按 F5／Alt+←，瀏覽器真的重新載入／回上一頁（證明按鍵確實經過瀏覽器的快捷鍵處理）。
// 2. EDA 全螢幕（標題列 ⛶）＋Keyboard Lock（Chromium）：保留鍵（Ctrl+N、Ctrl+W）送到 App 而不是瀏覽器；短按 Esc 是
//    KiCad 的取消，不會離開全螢幕；Ctrl+W 關掉的是 WebOS 的視窗，不是瀏覽器分頁。
//    Firefox 沒有 Keyboard Lock：全螢幕中保留鍵仍用替代鍵（Ctrl+Alt+N），記錄 Esc 的實際行為。
//
// 需要：執行中的 WebOS 測試實例、playwright-core（NODE_PATH）、有視窗的 Chromium、X 伺服器（DISPLAY）與 xdotool。
//   XDOTOOL 是執行 xdotool 的指令（預設 "xdotool"；X 伺服器在容器中時可用 "docker exec <容器> env DISPLAY=:99 xdotool"）。
//   BROWSER＝chromium（預設）或 firefox。
//   NODE_PATH=... DISPLAY=:99 WEBOS_URL=http://127.0.0.1:18090 node scripts/e2e/kicad-realkeys.cjs > results.json
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const pw = require('playwright-core');

const BASE = process.env.WEBOS_URL || 'http://127.0.0.1:18090';
const USER = process.env.WEBOS_USER || 'alice';
const PASS = process.env.WEBOS_PASS || 'password-alice';
const SCH = process.env.SCH_PATH || 'user:/ch/complex_hierarchy.kicad_sch';
const XDOTOOL = (process.env.XDOTOOL || 'xdotool').split(' ');
const BROWSER = process.env.BROWSER || 'chromium';

const doc = fs.readFileSync(path.join(__dirname, '../../docs/KICAD10_HOTKEYS.md'), 'utf8');
const ROWS = doc
  .split('\n')
  .filter((l) => /^\| .+ \| `/.test(l))
  .map((l) => {
    const c = l.slice(2, -2).split(' | ');
    const key = c[1].replace(/^``\s(.*)\s``$/, '$1').replace(/^`(.*)`$/, '$1').replace('\\|', '|');
    return { name: c[0], key, scope: c[2], browser: c[3], id: c[4].replace(/^`(.*)`$/, '$1') };
  });

// ---- KiCad 鍵名 → X keysym（美式鍵盤） ----
const SHIFT_OF = { '`': '~', 1: '!', 2: '@', 3: '#', 4: '$', 5: '%', 6: '^', 7: '&', 8: '*', 9: '(', 0: ')', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?' };
const SYM_OF = { '`': 'grave', '-': 'minus', '=': 'equal', '[': 'bracketleft', ']': 'bracketright', '\\': 'backslash', ';': 'semicolon', "'": 'apostrophe', ',': 'comma', '.': 'period', '/': 'slash' };
const NAMED = { Back: 'BackSpace', Del: 'Delete', Ins: 'Insert', Return: 'Return', Esc: 'Escape', Space: 'space', Tab: 'Tab', Home: 'Home', End: 'End', PgUp: 'Prior', PgDn: 'Next', Up: 'Up', Down: 'Down', Left: 'Left', Right: 'Right' };
function xKey(text) {
  const parts = text.endsWith('++') ? [...text.slice(0, -2).split('+').filter(Boolean), '+'] : text.split('+');
  const last = parts.pop();
  const mods = parts.map((m) => ({ Ctrl: 'ctrl', Alt: 'alt', Shift: 'shift' })[m]);
  let sym;
  if (NAMED[last]) sym = NAMED[last];
  else if (/^F\d+$/.test(last)) sym = last;
  else if (/^[A-Z]$/.test(last)) sym = last.toLowerCase();
  else if (/^\d$/.test(last)) sym = last;
  else if (SYM_OF[last]) sym = SYM_OF[last];
  else {
    const base = Object.keys(SHIFT_OF).find((b) => SHIFT_OF[b] === last);
    if (base === undefined) throw new Error(`no US key for ${text}`);
    sym = SYM_OF[base] || base;
    if (!mods.includes('shift')) mods.push('shift');
  }
  return [...mods, sym].join('+');
}

const xdo = (...args) => execFileSync(XDOTOOL[0], [...XDOTOOL.slice(1), ...args], { encoding: 'utf8' }).trim();
const press = (keys) => xdo('key', '--clearmodifiers', keys);

const STATE = () => ({
  mark: window.__hkMark === 1,
  url: location.href,
  focus: document.hasFocus(),
  active: document.activeElement ? document.activeElement.tagName : '',
  fullscreen: !!document.fullscreenElement,
  windows: document.querySelectorAll('.win').length,
});

async function main() {
  const browser =
    BROWSER === 'firefox'
      ? await pw.firefox.launch({ headless: false, args: ['-width', '1400', '-height', '900'] })
      : await pw.chromium.launch({ headless: false, args: ['--window-position=0,0', '--window-size=1400,900', '--start-maximized'] });
  const ctx = await browser.newContext({ viewport: null });
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { username: USER, password: PASS }, headers: { 'X-Requested-With': 'webos' } });
  if (!r.ok()) throw new Error(`login ${r.status()}`);
  const layout = { version: 1, windows: [{ appId: 'schematic', title: 'schematic', rect: { x: 0, y: 0, w: 1300, h: 800 }, maximized: true, focused: true, args: { path: SCH } }] };
  await ctx.addInitScript(([l, u]) => {
    try {
      localStorage.setItem(`webos.layout.v1:${u}`, JSON.stringify(l));
      localStorage.setItem(`webos.hint.edaFullscreen:${u}`, '1');
    } catch {}
  }, [layout, USER]);
  const events = [];
  ctx.on('page', (p) => events.push(`開了新分頁 ${p.url()}`));
  const page = await ctx.newPage();
  page.on('dialog', (d) => { events.push(`對話框 ${d.type()}`); void d.dismiss(); });
  page.on('close', () => events.push('WebOS 分頁被關閉'));
  // 真正的上一頁：先開另一個網址（瀏覽器略過沒有使用者操作的 pushState 紀錄，那種紀錄驗不出 Alt+← 有沒有被攔下）
  await page.goto(`${BASE}/healthz`);
  await page.goto(`${BASE}/`);
  let frame;
  for (let i = 0; i < 100 && !frame; i++) {
    frame = page.frames().find((f) => f.url().includes('/apps/schematic/'));
    if (!frame) await page.waitForTimeout(100);
  }
  if (!frame) throw new Error('原理圖編輯器沒有開啟');
  await frame.waitForSelector('canvas', { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.bringToFront();
  await frame.evaluate(() => {
    window.__hkMark = 1;
    window.__hk = { keys: [], actions: [] };
    addEventListener('keydown', (e) => ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key) || window.__hk.keys.push(e));
    addEventListener('kicad-action', (e) => window.__hk.actions.push(e.detail));
  });
  await page.evaluate(() => {
    window.__hkMark = 1;
  });
  const refocus = async () => {
    const b = await (await frame.$('canvas')).boundingBox();
    await page.mouse.click(b.x + 12, b.y + 12);
  };
  const sameKey = new Map();
  const rows = ROWS.filter((x) => ['原理圖', '共用'].includes(x.scope));
  for (const row of rows) sameKey.set(row.key, [...(sameKey.get(row.key) || []), row.id]);

  /** 按一個鍵並收集結果；expect＝應觸發的動作 id（任一），null＝不應觸發任何動作。 */
  async function check(label, keys, expect, extra = () => []) {
    await frame.evaluate(() => { window.__hk.keys = []; window.__hk.actions = []; }).catch(() => {});
    const before = { top: await page.evaluate(STATE), app: await frame.evaluate(STATE) };
    events.length = 0;
    const pagesBefore = ctx.pages().length;
    press(keys);
    await page.waitForTimeout(600);
    const problems = [];
    let app = { delivered: 0, prevented: false, actions: [] };
    let after = { top: { ...before.top, mark: false }, app: { ...before.app, mark: false } };
    try {
      after.top = await page.evaluate(STATE);
      app = await frame.evaluate(() => ({ delivered: window.__hk.keys.length, prevented: window.__hk.keys.length > 0 && window.__hk.keys.every((e) => e.defaultPrevented), actions: window.__hk.actions }));
      after.app = await frame.evaluate(STATE);
    } catch {
      // frame 不見了（視窗被關閉）：由 extra 判斷是否預期
    }
    if (!after.top.mark) problems.push('頁面重新載入或離開');
    if (after.top.url !== before.top.url) problems.push(`網址變成 ${after.top.url}`);
    if (!after.top.focus) problems.push('頁面失去焦點（網址列或瀏覽器介面取得焦點）');
    if (ctx.pages().length !== pagesBefore) problems.push(`分頁數 ${pagesBefore} → ${ctx.pages().length}`);
    problems.push(...events);
    const fired = app.actions.map((a) => a.id);
    if (expect) {
      if (!app.delivered) problems.push('按鍵沒有送到 App');
      else if (!app.prevented) problems.push('沒有 preventDefault');
      if (fired.length !== 1 || !expect.includes(fired[0])) problems.push(`觸發的動作 ${JSON.stringify(fired)}，應為 ${expect.join(' 或 ')}`);
    } else if (fired.length) problems.push(`不應觸發動作，卻觸發 ${JSON.stringify(fired)}`);
    problems.push(...(await extra(before, after, app)));
    await frame.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close())).catch(() => {});
    return { label, keys, fired: fired[0] || null, ok: problems.length === 0, problems, fullscreen: after.top.fullscreen };
  }

  const out = { date: new Date().toISOString(), browser: BROWSER, version: browser.version(), normal: [], control: [], fullscreen: [] };

  // ---- 1. 一般視窗：每個「攔截」鍵 ----
  await refocus();
  for (const row of rows.filter((x) => x.browser.includes('攔截'))) {
    const res = await check(`${row.name}（${row.key}）`, xKey(row.key), sameKey.get(row.key));
    out.normal.push({ ...res, key: row.key, id: row.id });
    press('Escape');
    await page.waitForTimeout(150);
    if (!(await page.evaluate(() => window.__hkMark === 1).catch(() => false))) break;
    await refocus();
  }
  // 保留鍵的替代鍵
  out.normal.push(await check('New 的替代鍵（Ctrl+Alt+N）', 'ctrl+alt+n', ['common.Control.new']));
  press('Escape');
  await refocus();

  // ---- 對照組：網頁不攔下時，瀏覽器確實以真的按鍵執行自己的功能 ----
  {
    const blank = await ctx.newPage();
    await blank.goto(`${BASE}/healthz?a`);
    await blank.goto(`${BASE}/healthz?b`);
    await blank.bringToFront();
    await blank.waitForTimeout(800);
    const control = async (label, keys, effect) => {
      await blank.evaluate(() => {
        window.__mark = 1;
      });
      const before = await blank.evaluate(() => location.href);
      press(keys);
      await blank.waitForTimeout(1500);
      const after = await blank.evaluate(() => ({ mark: window.__mark === 1, url: location.href })).catch(() => ({ mark: false, url: '' }));
      const ok = effect(before, after);
      out.control.push({ label, ok, problems: ok ? [] : [`沒有發生（${JSON.stringify(after)}）`] });
      // 等重新載入／換頁完成，下一個按鍵才不會在載入中被忽略
      await blank.waitForLoadState('load');
      await blank.waitForTimeout(1000);
    };
    // 先 Alt+←：Firefox（Playwright 版）在重新載入過的分頁按 Alt+← 會再重新載入一次而不是回上一頁
    await control('空白分頁按 Alt+← 會回上一頁', 'alt+Left', (b, a) => a.url !== b);
    await control('空白分頁按 F5 會重新載入', 'F5', (_b, a) => !a.mark);
    await blank.close();
    await page.bringToFront();
    await page.waitForTimeout(500);
    events.length = 0;
  }

  // ---- 2. EDA 全螢幕＋Keyboard Lock ----
  await page.click('.win-btn.fullscreen');
  await page.waitForTimeout(1500);
  const fsState = await page.evaluate(() => ({ el: document.fullscreenElement ? document.fullscreenElement.className : null }));
  out.fullscreen.push({ label: '標題列 ⛶ 進入全螢幕', ok: !!fsState.el && fsState.el.includes('win'), problems: fsState.el ? [] : ['沒有進入全螢幕'] });
  await refocus();
  const stillFs = async (_b, a) => (a.top.fullscreen ? [] : ['離開了全螢幕']);
  if (BROWSER === 'firefox') {
    // 沒有 Keyboard Lock：保留鍵仍由瀏覽器處理，替代鍵照常可用
    out.fullscreen.push(await check('New 的替代鍵（Ctrl+Alt+N）在全螢幕中可用', 'ctrl+alt+n', ['common.Control.new'], stillFs));
    press('Escape');
    await page.waitForTimeout(800);
    const esc = await page.evaluate(() => !!document.fullscreenElement);
    out.fullscreen.push({ label: `（記錄）短按 Esc：${esc ? '仍在全螢幕' : '離開全螢幕'}`, ok: true, problems: [] });
    if (esc) await page.evaluate(() => document.exitFullscreen());
  } else {
    out.fullscreen.push(await check('Ctrl+N（保留鍵）送到 App', 'ctrl+n', ['common.Control.new'], stillFs));
    press('Escape');
    await page.waitForTimeout(300);
    await refocus();
    out.fullscreen.push(await check('短按 Esc 是 KiCad 的取消，不離開全螢幕', 'Escape', ['common.Interactive.cancel'], stillFs));
    await refocus();
    out.fullscreen.push(await check('F5（攔截鍵）在全螢幕中也送到 App', 'F5', sameKey.get('F5'), stillFs));
    await refocus();
    out.fullscreen.push(
      await check('Ctrl+W（保留鍵）關閉 WebOS 的視窗，不是瀏覽器分頁', 'ctrl+w', null, async (b, a) => {
        const p = [];
        const windows = await page.evaluate(() => document.querySelectorAll('.win').length).catch(() => -1);
        if (windows !== b.top.windows - 1) p.push(`WebOS 視窗數 ${b.top.windows} → ${windows}`);
        const fsNow = await page.evaluate(() => !!document.fullscreenElement).catch(() => true);
        if (fsNow) p.push('視窗關閉後仍在全螢幕');
        return p;
      }),
    );
    // Ctrl+W 關掉的是 App，事件來不及回報；以視窗數判斷，不要求觸發紀錄
    const last = out.fullscreen[out.fullscreen.length - 1];
    last.problems = last.problems.filter((x) => !x.startsWith('不應觸發動作'));
    last.ok = last.problems.length === 0;
  }

  await browser.close();
  return out;
}

main()
  .then((out) => {
    const all = [...out.normal, ...out.control, ...out.fullscreen];
    const bad = all.filter((r) => !r.ok);
    process.stderr.write(`${out.browser} ${out.version}（真實按鍵）：一般視窗 ${out.normal.filter((r) => r.ok).length}/${out.normal.length}、對照組 ${out.control.filter((r) => r.ok).length}/${out.control.length}、全螢幕 ${out.fullscreen.filter((r) => r.ok).length}/${out.fullscreen.length}\n`);
    for (const r of bad) process.stderr.write(`  ✗ ${r.label}: ${r.problems.join('；')}\n`);
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    process.exit(bad.length ? 1 : 0);
  })
  .catch((e) => {
    process.stderr.write(`${e.stack || e}\n`);
    process.exit(2);
  });
