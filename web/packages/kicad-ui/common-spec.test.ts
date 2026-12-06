// Preferences › Common 頁（D12A-70）：欄位、標題、預設值與下拉選項對照 KiCad 10.0.8 的錄製（kicad10/dialogs/preferences/common*.txt）。
import { readFileSync } from 'node:fs';
import { MemoryStorage, Settings } from '@webos/settings';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SAVE_SETTINGS, saveSettingsStore } from './autosave';
import { COMMON_SPEC, KICAD_RECENT_KEY, MAINTENANCE_SPEC, applyCommonPrefs, commonPrefsStore, maintenanceHandlers, watchCommonPrefs } from './common-spec';
import { defaultsOf, normalizeForm, type FieldSpec } from './form-page';

const rec = (n: string): string => readFileSync(new URL(`./kicad10/dialogs/preferences/${n}`, import.meta.url), 'utf8');
const tree = rec('common.txt').split('\n');
const fields: FieldSpec[] = COMMON_SPEC.columns.flatMap((c) => c.flatMap((s) => [...s.fields]));
const sections = COMMON_SPEC.columns.flatMap((c) => c.flatMap((s) => (s.title ? [s.title] : [])));

/** 錄製的控制項：角色與名稱（引號內）、是否勾選。 */
const controls = tree.flatMap((l) => {
  const m = /^\s*(check box|radio button|label|combo box|spin button|text)\b(?: '([^']*)')?(?: text='([^']*)')?/.exec(l);
  return m ? [{ role: m[1]!, name: m[2] ?? '', text: m[3] ?? '', checked: l.includes('[checked]') }] : [];
});
const named = (role: string): Map<string, boolean> => new Map(controls.filter((c) => c.role === role && c.name).map((c) => [c.name, c.checked]));

describe('Common page spec follows the KiCad 10.0.8 recording', () => {
  it('has every recorded section title (the Auto Save section is WebOS-only)', () => {
    const labels = new Set(named('label').keys());
    for (const title of sections) {
      if (title === 'Auto Save (WebOS)') continue;
      expect(labels.has(title), `section ${title}`).toBe(true);
    }
    expect(['Rendering Engine', 'Helper Applications', 'User Interface', 'Scaling', 'Editing', 'Session', 'Project Backup'].every((t) => sections.includes(t))).toBe(true);
  });

  it('check boxes: label and default state', () => {
    const rec = named('check box');
    const checks = fields.filter((f): f is Extract<FieldSpec, { kind: 'check' }> => f.kind === 'check');
    for (const f of checks) {
      expect(rec.has(f.label), `check box ${f.label}`).toBe(true);
      expect(rec.get(f.label), `default of ${f.label}`).toBe(f.default);
    }
    expect(rec.size).toBe(checks.length);
  });

  it('radio buttons: label and default selection', () => {
    const rec = named('radio button');
    const radios = fields.filter((f): f is Extract<FieldSpec, { kind: 'radio' }> => f.kind === 'radio');
    const options = radios.flatMap((r) => r.options.map((o) => ({ label: o.label, on: r.default === o.value })));
    expect(new Set(options.map((o) => o.label))).toEqual(new Set(rec.keys()));
    for (const o of options) expect(rec.get(o.label), `radio ${o.label}`).toBe(o.on);
  });

  it('labels of the number, text and select fields exist in the recording', () => {
    const labels = new Set([...named('label').keys()].map((l) => l.trim()));
    for (const f of fields) {
      if (f.kind === 'number' || f.kind === 'select' || f.kind === 'text' || (f.kind === 'radio' && f.label)) {
        if (!f.label || f.key === 'autoSaveSec' || f.key === 'backupMinSec' || f.key === 'backupMaxCount') continue;
        expect(labels.has(f.label.trim()) || labels.has(f.label.trim().replace(/:$/, ': ')), `label ${f.label}`).toBe(true);
      }
    }
  });

  it('spin button and text defaults', () => {
    const texts = controls.filter((c) => c.role === 'spin button' || (c.role === 'text' && c.text !== '')).map((c) => c.text);
    const d = defaultsOf(COMMON_SPEC);
    for (const v of [d.fileHistory, d.backupMaxMB, d.contrastDim, d.ppi]) expect(texts, `default ${v}`).toContain(String(v));
  });

  it('drop-down options and defaults', () => {
    const lines = rec('common-choices.txt').split('\n').filter(Boolean);
    const choices = lines.map((l) => {
      const m = /^COMBO Preferences \| '([^']*)'.* -> \[(.*)\]$/.exec(l)!;
      return { current: m[1]!, options: [...m[2]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!) };
    });
    const selects = fields.filter((f): f is Extract<FieldSpec, { kind: 'select' }> => f.kind === 'select');
    for (const s of selects) {
      const labels = s.options.map((o) => o.label);
      const hit = choices.find((c) => c.options.join('|') === labels.join('|'));
      expect(hit, `choices of ${s.label}`).toBeDefined();
      expect(s.options.find((o) => o.value === s.default)?.label).toBe(hit!.current);
    }
  });

  it('options WebOS cannot honour are disabled with a reason', () => {
    const off = fields.filter((f) => f.kind !== 'info' && f.disabled).map((f) => f.key);
    expect(off).toEqual(expect.arrayContaining(['renderer', 'antialiasing', 'textEditor', 'pdfViewer', 'warpMouse', 'ppi', 'focusFollowsMouse']));
    for (const k of ['iconTheme', 'iconSize', 'altRows', 'fileHistory', 'backup', 'backupMaxMB', 'autoSaveSec']) expect(off).not.toContain(k);
  });
});

describe('Common settings store and effects', () => {
  const fresh = () => new Settings({ storage: new MemoryStorage(), storageKey: 'c' });

  it('normalizes bad values to the defaults and clamps numbers', () => {
    const v = normalizeForm(COMMON_SPEC, { iconSize: 'huge', fileHistory: 500, backupMaxMB: -3, altRows: 'yes', textEditor: 5 });
    expect(v).toMatchObject({ iconSize: 'normal', fileHistory: 99, backupMaxMB: 1, altRows: false, textEditor: '' });
  });

  it('shares kicad.save with the auto-save settings without losing either', () => {
    const settings = fresh();
    const common = commonPrefsStore(settings);
    common.set({ ...common.get(), iconSize: 'large', altRows: true, fileHistory: 4 });
    const save = saveSettingsStore(settings);
    save.set({ ...DEFAULT_SAVE_SETTINGS, backup: false, backupMaxMB: 7 });
    expect(commonPrefsStore(settings).get()).toMatchObject({ iconSize: 'large', altRows: true, fileHistory: 4, backup: false, backupMaxMB: 7 });
    expect(save.get()).toMatchObject({ backup: false, backupMaxMB: 7 });
  });

  it('writes the effects on the root element and follows setting changes', () => {
    const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
    const settings = fresh();
    watchCommonPrefs(settings, root);
    expect(root.dataset).toMatchObject({ kuiIconSize: 'normal', kuiAltRows: 'off' });
    expect(root.dataset.kuiIcons).toBeUndefined();
    const common = commonPrefsStore(settings);
    common.set({ ...common.get(), iconSize: 'small', iconTheme: 'dark', altRows: true });
    expect(root.dataset).toMatchObject({ kuiIconSize: 'small', kuiIcons: 'dark', kuiAltRows: 'on' });
    applyCommonPrefs({ ...common.get(), iconTheme: 'auto' }, root);
    expect(root.dataset.kuiIcons).toBeUndefined();
  });
});

describe('Maintenance page', () => {
  const recorded = rec('maintenance.txt');
  const buttons = [...recorded.matchAll(/button '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\'/g, "'")).filter((n) => !['Open Preferences Directory', 'OK', 'Cancel'].includes(n));
  const specButtons = MAINTENANCE_SPEC.columns.flatMap((c) => c.flatMap((sec) => sec.fields.filter((f) => f.kind === 'button')));

  it('has the recorded buttons in order and the 3D cache duration (default 30 days)', () => {
    expect(specButtons.map((f) => f.label)).toEqual(buttons);
    expect(recorded).toContain("text='30'");
    expect(defaultsOf(MAINTENANCE_SPEC).cacheDays).toBe(30);
  });

  it('Clear "Open Recent" History empties the recent list and reports like KiCad', () => {
    const store = new Map<string, string>([[KICAD_RECENT_KEY, '["user:/a.kicad_pro"]'], ['other', 'x']]);
    const h = maintenanceHandlers({ removeItem: (k) => void store.delete(k) });
    expect(h.clearRecent!()).toBe('File history cleared.');
    expect([...store.keys()]).toEqual(['other']);
    expect(h.resetDialogs!()).toBe('All dialogs reset to defaults.');
    expect(h.resetDontShow!()).toBe('"Don\'t show again" dialogs reset.');
  });

  it('Reset All Program Settings stays disabled (behaviour not recorded)', () => {
    const b = specButtons.find((f) => f.action === 'resetAll');
    expect(b?.disabled).toBeTruthy();
  });
});
