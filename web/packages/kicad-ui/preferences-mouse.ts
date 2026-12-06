// Preferences → Mouse and Touchpad 頁（版面照 KiCad 10.0.8：kicad10/dialogs/preferences/mouse.txt）。
import { MOUSE_DEFAULTS, TRACKPAD_SCROLL, normalizeMousePrefs, type MousePrefs } from './mouse-prefs';
import { el } from './popup';

const MODS = [
  ['none', '--'],
  ['ctrl', 'Ctrl'],
  ['shift', 'Shift'],
  ['alt', 'Alt'],
] as const;

export function mousePrefsPage(initial: MousePrefs): { el: HTMLElement; value(): MousePrefs; reset(): void } {
  let v: MousePrefs = { ...initial };
  const root = el('div', 'kui-prefs-form kui-prefs-mouse');
  const section = (name: string) => el('div', 'kui-prefs-section', name);
  const row = (...children: HTMLElement[]) => {
    const r = el('div', 'kui-prefs-row');
    r.append(...children);
    return r;
  };
  const input = (type: string, name: string) => {
    const i = el('input', '') as HTMLInputElement;
    i.type = type;
    i.name = name;
    return i;
  };
  const syncs: (() => void)[] = [];
  const check = (label: string, key: 'autoPan' | 'zoomAccel' | 'zoomSpeedAuto' | 'reverseZoom' | 'reversePanH' | 'horizontalPan') => {
    const box = input('checkbox', key);
    box.addEventListener('change', () => {
      v[key] = box.checked;
      sync();
    });
    syncs.push(() => (box.checked = v[key]));
    const l = el('label', 'kui-prefs-row');
    l.append(box, el('span', '', label));
    return l;
  };
  const slider = (key: 'zoomSpeed' | 'autoPanSpeed', disabled: () => boolean) => {
    const s = input('range', key);
    s.min = '1';
    s.max = '10';
    s.addEventListener('input', () => (v[key] = s.valueAsNumber));
    syncs.push(() => {
      s.value = String(v[key]);
      s.disabled = disabled();
    });
    return s;
  };
  const choice = (label: string, key: 'leftDrag' | 'middleDrag' | 'rightDrag' | 'motionPanKey', options: readonly (readonly [string, string])[]) => {
    const s = el('select', '') as HTMLSelectElement;
    s.name = key;
    for (const [value, text] of options) {
      const o = el('option', '', text) as HTMLOptionElement;
      o.value = value;
      s.append(o);
    }
    s.addEventListener('change', () => ((v as unknown as Record<string, string>)[key] = s.value));
    syncs.push(() => (s.value = v[key]));
    return row(el('span', 'kui-prefs-label-col', label), s);
  };
  const buttonDrag = [['pan', 'Pan'], ['zoom', 'Zoom'], ['none', 'None']] as const;

  const grid = el('div', 'kui-prefs-scroll');
  grid.append(el('span', ''), ...MODS.map(([, t]) => el('span', '', t)), el('span', ''));
  const scrollRow = (label: string, key: 'scrollZoom' | 'scrollPanV' | 'scrollPanH', reverse?: 'reverseZoom' | 'reversePanH') => {
    grid.append(el('span', '', label));
    for (const [mod] of MODS) {
      const r = input('radio', key);
      r.value = mod;
      r.addEventListener('change', () => {
        // 一個修飾鍵只能指定給一種動作：原本用這個鍵的動作換成這一列原來的鍵
        for (const other of ['scrollZoom', 'scrollPanV', 'scrollPanH'] as const) if (other !== key && v[other] === mod) v[other] = v[key];
        v[key] = mod;
        sync();
      });
      syncs.push(() => (r.checked = v[key] === mod));
      grid.append(r);
    }
    grid.append(reverse ? check('Reverse', reverse) : el('span', ''));
  };
  scrollRow('Zoom:', 'scrollZoom', 'reverseZoom');
  scrollRow('Pan up/down:', 'scrollPanV');
  scrollRow('Pan left/right:', 'scrollPanH', 'reversePanH');

  const preset = (label: string, patch: Partial<MousePrefs>) => {
    const b = el('button', '', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      v = { ...v, ...patch };
      sync();
    });
    return b;
  };

  const warp = el('label', 'kui-prefs-row');
  const warpBox = input('checkbox', 'warp');
  warpBox.disabled = true;
  warp.title = '瀏覽器不允許程式移動滑鼠游標';
  warp.append(warpBox, el('span', '', 'Center and warp cursor on zoom'));

  root.append(
    section('Pan and Zoom'),
    warp,
    check('Use zoom acceleration', 'zoomAccel'),
    row(el('span', '', 'Zoom speed:'), slider('zoomSpeed', () => v.zoomSpeedAuto), check('Automatic', 'zoomSpeedAuto')),
    check('Automatically pan while moving object', 'autoPan'),
    row(el('span', '', 'Auto pan speed:'), slider('autoPanSpeed', () => !v.autoPan)),
    section('Drag Gestures'),
    choice('Left button drag:', 'leftDrag', [['select', 'Draw selection rectangle'], ['selected', 'Drag selected objects; otherwise draw selection rectangle'], ['any', 'Drag any object (selected or not)']]),
    choice('Middle button drag:', 'middleDrag', buttonDrag),
    choice('Right button drag:', 'rightDrag', buttonDrag),
    choice('Pan on mouse movement with key:', 'motionPanKey', [['none', 'None'], ['alt', 'Alt'], ['ctrl', 'Ctrl'], ['shift', 'Shift']]),
    section('Scroll Gestures'),
    el('div', '', 'Vertical touchpad or scroll wheel movement:'),
    grid,
    check('Pan left/right with horizontal movement', 'horizontalPan'),
    row(
      preset('Reset to Mouse Defaults', { scrollZoom: MOUSE_DEFAULTS.scrollZoom, scrollPanV: MOUSE_DEFAULTS.scrollPanV, scrollPanH: MOUSE_DEFAULTS.scrollPanH, horizontalPan: MOUSE_DEFAULTS.horizontalPan }),
      preset('Reset to Trackpad Defaults', TRACKPAD_SCROLL),
    ),
  );
  function sync(): void {
    for (const s of syncs) s();
  }
  sync();
  return {
    el: root,
    value: () => normalizeMousePrefs(v),
    reset: () => {
      v = { ...MOUSE_DEFAULTS };
      sync();
    },
  };
}
