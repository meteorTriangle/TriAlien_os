// 桌面殼層：桌面圖示、工作列、開始選單、視窗、右鍵選單、通知、事件串流與版面保存。
import { api, fsApi, jobsApi, servicesApi, type Me, type ServiceInfo } from './api';
import { appsFor, buildAssociations, extOf, handlerKey, handlersFor, pickHandler, serviceApp, type AppDef, type Associations, type Handler, type RegistryService } from './apps';
import { clear, h } from './dom';
import { EventStream, wsURL } from './events';
import { EdaFullscreen, keyboardLockApi } from './fullscreen';
import { SdkHost } from './sdk/host';
import { ServiceLeases } from './services';
import type { HandlersResult, Topic, WindowState } from './sdk/protocol';
import { Notifier, closeMenu, showMenu } from './ui';
import { WindowManager, parseLayout, type WinState } from './wm/model';
import { WindowView, type StartupUI } from './wm/view';
import { Settings, Theme, is, settingsStorageKey, type SettingKey, type ThemeMode } from '@webos/settings';

const TASKBAR_H = 44;
const SAVE_DELAY = 300;

interface JobUpdate {
  id: string;
  owner: string;
  type: string;
  state: string;
  error?: string;
}

interface SysSnapshot {
  cpu_percent: number;
  memory: { total_bytes: number; used_bytes: number };
}

export function layoutKey(userId: string) {
  return `webos.layout.v1:${userId}`;
}

export class Desktop {
  private apps = new Map<string, AppDef>();
  private assoc: Associations;
  private settings: Settings;
  /** 淺色／深色主題（ui.theme）：寫在 <html data-theme>，各 App 共用同一份設定。 */
  private theme: Theme;
  /** 副檔名 → 使用者選的預設開啟方式（handlerKey）。 */
  private defaultApps: SettingKey<Record<string, string>>;
  private wm: WindowManager;
  private view!: WindowView;
  private host!: SdkHost;
  private fullscreen!: EdaFullscreen;
  private events!: EventStream;
  private notifier!: Notifier;
  private tasks!: HTMLElement;
  private sysLabel!: HTMLElement;
  private clock!: HTMLElement;
  private layer!: HTMLElement;
  private icons!: HTMLElement;
  private startMenu: HTMLElement | null = null;
  private startMenuOff: (() => void) | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private clockTimer: ReturnType<typeof setInterval> | undefined;
  private seenJobs = new Map<string, string>();
  private cleanup: (() => void)[] = [];
  private leases = new ServiceLeases({ api: servicesApi, session: Math.random().toString(36).slice(2, 8) });

  constructor(
    private root: HTMLElement,
    private me: Me,
    private onLogout: (reason?: string) => void,
  ) {
    this.wm = new WindowManager(this.viewport());
    for (const a of appsFor(me.is_admin)) this.apps.set(a.id, a);
    this.assoc = buildAssociations(appsFor(me.is_admin), []);
    this.settings = new Settings({ storage: localStorage, storageKey: settingsStorageKey(me.user_id) });
    this.defaultApps = this.settings.define('files.defaultApps', { default: {}, validate: is.stringRecord });
    this.theme = new Theme(this.settings, { root: document.documentElement, matchMedia: (q) => matchMedia(q) });
  }

  private viewport() {
    return { w: innerWidth, h: Math.max(1, innerHeight - TASKBAR_H) };
  }

  async start() {
    this.build();
    this.view = new WindowView(this.wm, this.layer, {
      urlFor: (w) => this.urlFor(w),
      iconFor: (w) => this.apps.get(w.appId)?.icon ?? '🗔',
      startup: (w, ui) => this.startup(w, ui),
      onFrame: (id, frame) => this.host.attach(id, frame),
      onRemove: (id) => {
        this.fullscreen.closing(id);
        this.leases.close(id);
        this.host.detach(id);
      },
      onContextMenu: (id, x, y) => this.windowMenu(id, x, y),
      fullscreenable: (w) => this.apps.get(w.appId)?.keyboardLock === true,
      onFullscreen: (id) => void this.toggleFullscreen(id),
    });
    this.fullscreen = new EdaFullscreen({
      doc: document,
      keyboard: keyboardLockApi(),
      onChange: (id, st) => {
        this.host.sendTo(id, 'window', st);
        this.root.classList.toggle('eda-fullscreen', st.fullscreen);
        if (st.fullscreen) this.view.frameOf(id)?.focus();
      },
    });
    this.host = new SdkHost({
      me: () => this.me,
      fs: fsApi,
      args: (id) => ({ ...this.wm.get(id)?.args }),
      openFile: (path) => this.openFile(path),
      launch: (appId, args) => this.launch(appId, args),
      handlers: (path) => this.handlersInfo(path),
      openWith: (path, key) => this.openWith(path, key),
      setDefault: (path, key) => this.setDefaultApp(path, key),
      setTitle: (id, title) => this.wm.setTitle(id, title),
      closeWindow: (id) => this.wm.close(id),
      focusWindow: (id) => this.wm.focus(id),
      setFullscreen: (id, on) => this.setFullscreen(id, on),
      notify: (title, body) => this.notifier.show(title, body),
      jobs: jobsApi,
    });
    this.wm.on(() => {
      this.renderTasks();
      this.scheduleSave();
    });

    const onResize = () => this.wm.setViewport(this.viewport());
    // 點選 iframe 時父視窗會失焦：把該 iframe 的視窗移到最上層。
    const onBlur = () =>
      setTimeout(() => {
        const id = this.view.winIdOf(document.activeElement);
        if (id) this.wm.focus(id);
      });
    addEventListener('resize', onResize);
    const onUnload = () => this.leases.closeAllOnUnload();
    addEventListener('pagehide', onUnload);
    addEventListener('blur', onBlur);
    this.cleanup.push(() => removeEventListener('resize', onResize), () => removeEventListener('pagehide', onUnload), () => removeEventListener('blur', onBlur));

    this.events = new EventStream({
      url: wsURL(location),
      onEvent: (topic, data) => {
        if (topic === 'service') this.leases.onServiceState(data as ServiceInfo);
        else if (topic !== 'window') this.host.broadcast(topic as Topic, data); // 'window' 只由殼層送給個別視窗
        if (topic === 'job') this.onJob(data as JobUpdate);
        if (topic === 'sys') this.onSys(data as SysSnapshot);
      },
      onAuthExpired: () => this.onLogout('登入已過期，請重新登入'),
      onStatus: (up) => this.root.classList.toggle('offline', !up),
    });
    this.events.start();

    await this.loadRegistry();
    this.restoreLayout();
    this.renderTasks();
  }

  destroy() {
    this.closeStart();
    this.events?.stop();
    clearTimeout(this.saveTimer);
    clearInterval(this.clockTimer);
    this.leases.closeAllOnUnload();
    void this.fullscreen?.exit();
    this.fullscreen?.dispose();
    for (const fn of this.cleanup) fn();
    for (const w of this.wm.list()) this.host.detach(w.id);
    closeMenu();
    clear(this.root);
  }

  // ---- 版面 ----

  private build() {
    clear(this.root);
    this.icons = h('div', { class: 'desktop-icons' });
    this.layer = h('div', { class: 'win-layer' });
    const desktop = h('div', { class: 'desktop' }, this.icons, this.layer);
    desktop.addEventListener('contextmenu', (ev) => {
      if (ev.target !== desktop && ev.target !== this.layer && ev.target !== this.icons) return;
      ev.preventDefault();
      this.desktopMenu(ev.clientX, ev.clientY);
    });
    const start = h('button', { class: 'start-btn', type: 'button', 'aria-label': '開始', 'aria-haspopup': 'menu', onclick: () => this.toggleStart() }, '🛸');
    this.tasks = h('div', { class: 'tasks', role: 'toolbar', 'aria-label': '視窗' });
    this.sysLabel = h('span', { class: 'tray-sys', title: 'CPU／記憶體' }, '');
    this.clock = h('span', { class: 'tray-clock' }, '');
    const tray = h('div', { class: 'tray' }, this.sysLabel, h('span', { class: 'tray-user' }, this.me.user_id), this.clock);
    const taskbar = h('div', { class: 'taskbar' }, start, this.tasks, tray);
    const toasts = h('div', { class: 'toasts', 'aria-live': 'polite' });
    this.notifier = new Notifier(toasts);
    this.root.append(desktop, taskbar, toasts);
    this.renderIcons();
    this.tick();
    this.clockTimer = setInterval(() => this.tick(), 15000);
  }

  private tick() {
    const d = new Date();
    this.clock.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  private renderIcons() {
    clear(this.icons);
    for (const a of this.apps.values()) {
      if (a.hidden) continue;
      const icon = h('button', { class: 'desktop-icon', type: 'button', title: a.title }, h('span', { class: 'icon-glyph' }, a.icon), h('span', { class: 'icon-label' }, a.title));
      icon.addEventListener('dblclick', () => this.launch(a.id));
      icon.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') this.launch(a.id);
      });
      this.icons.append(icon);
    }
  }

  private renderTasks() {
    clear(this.tasks);
    const focused = this.wm.focused();
    for (const w of [...this.wm.list()].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))) {
      const b = h(
        'button',
        { class: `task${w.id === focused ? ' active' : ''}${w.minimized ? ' minimized' : ''}`, type: 'button', title: w.title, onclick: () => this.wm.toggleFromTaskbar(w.id) },
        h('span', { class: 'task-icon' }, this.apps.get(w.appId)?.icon ?? '🗔'),
        h('span', { class: 'task-title' }, w.title),
      );
      b.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        this.windowMenu(w.id, ev.clientX, ev.clientY);
      });
      this.tasks.append(b);
    }
  }

  private toggleStart() {
    if (this.startMenu) {
      this.closeStart();
      return;
    }
    const menu = h('div', { class: 'start-menu', role: 'menu' }, h('div', { class: 'start-user' }, `${this.me.user_id}${this.me.is_admin ? '（管理員）' : ''}`));
    for (const a of this.apps.values()) {
      if (a.hidden) continue;
      menu.append(h('button', { class: 'menu-item', type: 'button', role: 'menuitem', onclick: () => (this.closeStart(), this.launch(a.id)) }, `${a.icon}  ${a.title}`));
    }
    const MODES: readonly ThemeMode[] = ['auto', 'light', 'dark'];
    const MODE_TEXT: Record<ThemeMode, string> = { auto: '自動', light: '淺色', dark: '深色' };
    menu.append(
      h('div', { class: 'menu-sep' }),
      h('button', { class: 'menu-item', type: 'button', role: 'menuitem', 'data-action': 'theme', onclick: () => (this.theme.setMode(MODES[(MODES.indexOf(this.theme.mode) + 1) % MODES.length]!), this.closeStart()) }, `◐  主題：${MODE_TEXT[this.theme.mode]}`),
      h('button', { class: 'menu-item', type: 'button', role: 'menuitem', onclick: () => this.logout() }, '⏻  登出'),
    );
    const close = (ev: PointerEvent) => {
      if (!menu.contains(ev.target as Node) && !(ev.target as Element).closest('.start-btn')) this.closeStart();
    };
    addEventListener('pointerdown', close);
    this.root.append(menu);
    this.startMenu = menu;
    this.startMenuOff = () => removeEventListener('pointerdown', close);
  }

  private closeStart() {
    this.startMenuOff?.();
    this.startMenuOff = null;
    this.startMenu?.remove();
    this.startMenu = null;
  }

  private desktopMenu(x: number, y: number) {
    showMenu(x, y, [
      { label: '排列視窗', action: () => this.wm.cascade(), disabled: this.wm.list().length === 0 },
      { label: '全部最小化', action: () => this.wm.list().forEach((w) => this.wm.minimize(w.id)), disabled: this.wm.list().length === 0 },
      { label: '', separator: true },
      { label: '重新整理', action: () => location.reload() },
      { label: '關於 WebOS', action: () => this.launch('about') },
    ]);
  }

  private windowMenu(id: string, x: number, y: number) {
    const w = this.wm.get(id);
    if (!w) return;
    showMenu(x, y, [
      { label: w.minimized ? '還原' : '最小化', action: () => (w.minimized ? this.wm.focus(id) : this.wm.minimize(id)) },
      { label: w.maximized ? '取消最大化' : '最大化', action: () => this.wm.toggleMaximize(id) },
      ...(this.apps.get(w.appId)?.keyboardLock
        ? [{ label: this.fullscreen.active() === id ? '結束 EDA 全螢幕' : 'EDA 全螢幕（鎖定鍵盤）', action: () => void this.toggleFullscreen(id) }]
        : []),
      { label: '', separator: true },
      { label: '關閉', action: () => this.wm.close(id) },
    ]);
  }

  // ---- EDA 全螢幕（PARITY §3.3） ----

  private async setFullscreen(id: string, on: boolean): Promise<WindowState> {
    const w = this.wm.get(id);
    if (!w || this.apps.get(w.appId)?.keyboardLock !== true) throw new Error('fullscreen is not available for this app');
    if (!on) {
      if (this.fullscreen.active() === id) await this.fullscreen.exit();
      return this.fullscreen.state(id);
    }
    const root = this.view.rootOf(id);
    if (!root) throw new Error('window not found');
    if (w.minimized) this.wm.focus(id);
    return this.fullscreen.enter(id, root);
  }

  private async toggleFullscreen(id: string): Promise<void> {
    try {
      await this.setFullscreen(id, this.fullscreen.active() !== id);
    } catch (e) {
      this.notifier.show('無法進入全螢幕', e instanceof Error ? e.message : '', 'error');
    }
  }

  /** 第一次開啟 EDA App 時提示 EDA 全螢幕（PARITY §3.3：預設提示使用者）。 */
  private hintFullscreen(appId: string) {
    if (this.apps.get(appId)?.keyboardLock !== true) return;
    const key = `webos.hint.edaFullscreen:${this.me.user_id}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      return;
    }
    const lock = keyboardLockApi() ? '' : '（這個瀏覽器不支援鍵盤鎖定，保留鍵請用選單上的替代鍵，例如 Ctrl+Alt+W）';
    this.notifier.show('提示：EDA 全螢幕', `按視窗標題列的 ⛶ 進入全螢幕，Ctrl+W、Ctrl+N 等瀏覽器保留的快捷鍵就會照 KiCad 運作；按住 Esc 離開。${lock}`);
  }

  // ---- App 與檔案關聯 ----

  /** App 宣告了需要的服務：先取得租約並顯示「啟動中」，就緒後才載入 App。 */
  private startup(w: WinState, ui: StartupUI): boolean {
    const services = this.apps.get(w.appId)?.services;
    if (!services?.length) return false;
    const run = () => {
      this.leases.open(w.id, services, (t) => ui.status(t)).then(
        () => ui.ready(),
        (e: unknown) => {
          if (e instanceof Error && e.message === 'closed') return;
          ui.error(e instanceof Error ? e.message : '服務無法啟動', run);
        },
      );
    };
    run();
    return true;
  }

  private urlFor(w: WinState): string | null {
    const app = this.apps.get(w.appId);
    if (!app) return null;
    const qs = new URLSearchParams(w.args).toString();
    return qs ? `${app.url}?${qs}` : app.url;
  }

  launch(appId: string, args: Record<string, string> = {}) {
    const app = this.apps.get(appId);
    if (!app) throw new Error(`unknown app: ${appId}`);
    this.hintFullscreen(app.id);
    return this.wm.open(app.id, args.path ? `${app.title} — ${args.path.slice(args.path.lastIndexOf('/') + 1)}` : app.title, { args });
  }

  /** 以使用者設定的預設 App 開啟檔案；沒有設定時用優先序最高的關聯；都沒有時丟出錯誤。 */
  openFile(path: string) {
    const handler = pickHandler(handlersFor(path, this.assoc), this.preferredKey(path));
    if (!handler) throw new Error('no application for this file type');
    this.launchHandler(path, handler);
  }

  private launchHandler(path: string, handler: Handler) {
    const args: Record<string, string> = { path };
    if (handler.action) args.action = handler.action;
    this.launch(handler.appId, args);
  }

  /** 使用者為這個副檔名選的預設開啟方式（其他視窗可能剛改過，先重新讀取）。 */
  private preferredKey(path: string): string | undefined {
    const ext = extOf(path);
    if (!ext) return undefined;
    this.settings.reload();
    const map = this.settings.get(this.defaultApps);
    return Object.hasOwn(map, ext) ? map[ext] : undefined;
  }

  private handlersInfo(path: string): HandlersResult {
    const list = handlersFor(path, this.assoc);
    const preferred = this.preferredKey(path);
    const def = pickHandler(list, preferred);
    return {
      handlers: list.map((h) => ({ key: handlerKey(h), appId: h.appId, title: h.title, role: h.role })),
      default: def ? handlerKey(def) : null,
      custom: preferred !== undefined && def !== undefined && handlerKey(def) === preferred,
    };
  }

  private openWith(path: string, key: string) {
    const handler = handlersFor(path, this.assoc).find((h) => handlerKey(h) === key);
    if (!handler) throw new Error('unknown handler');
    this.launchHandler(path, handler);
  }

  private setDefaultApp(path: string, key: string | null) {
    const ext = extOf(path);
    if (!ext) throw new Error('file has no extension');
    if (key !== null && !handlersFor(path, this.assoc).some((h) => handlerKey(h) === key)) throw new Error('unknown handler');
    const next = { ...this.settings.get(this.defaultApps) };
    if (key === null) delete next[ext];
    else next[ext] = key;
    if (Object.keys(next).length > 500) throw new Error('too many default applications');
    this.settings.set(this.defaultApps, next);
  }

  private async loadRegistry() {
    try {
      const r = await api<{ services: RegistryService[] }>('GET', '/api/registry');
      const services = r.services ?? [];
      for (const s of services) {
        const app = serviceApp(s);
        if (app && s.actions?.length && !this.apps.has(app.id)) this.apps.set(app.id, app);
      }
      this.assoc = buildAssociations(appsFor(this.me.is_admin), services);
      this.renderIcons();
    } catch {
      // 註冊表暫時無法取得：只使用內建 App
    }
  }

  // ---- 版面保存（localStorage，依使用者分開） ----

  private restoreLayout() {
    let raw: unknown = null;
    try {
      raw = JSON.parse(localStorage.getItem(layoutKey(this.me.user_id)) ?? 'null');
    } catch {
      raw = null;
    }
    this.wm.restore(parseLayout(raw), (id) => this.apps.has(id));
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(layoutKey(this.me.user_id), JSON.stringify(this.wm.serialize()));
      } catch {
        // 儲存空間已滿或被停用
      }
    }, SAVE_DELAY);
  }

  // ---- 事件 ----

  private onJob(j: JobUpdate) {
    if (!j || j.owner !== this.me.user_id || this.seenJobs.get(j.id) === j.state) return;
    this.seenJobs.set(j.id, j.state);
    if (this.seenJobs.size > 500) this.seenJobs.delete(this.seenJobs.keys().next().value!);
    if (j.state === 'succeeded') this.notifier.show('任務完成', j.type, 'ok');
    else if (j.state === 'failed') this.notifier.show('任務失敗', `${j.type}：${j.error ?? ''}`, 'error');
  }

  private onSys(s: SysSnapshot) {
    if (!s?.memory?.total_bytes) return;
    const mem = (s.memory.used_bytes / s.memory.total_bytes) * 100;
    this.sysLabel.textContent = `CPU ${Math.round(s.cpu_percent)}% · RAM ${Math.round(mem)}%`;
  }

  private async logout() {
    this.closeStart();
    try {
      await api('POST', '/api/auth/logout');
    } finally {
      this.onLogout();
    }
  }
}
