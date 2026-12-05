import { describe, expect, it } from 'vitest';
import {
  BUILTIN_APPS,
  appsFor,
  buildAssociations,
  defaultApp,
  extOf,
  handlerKey,
  handlersFor,
  matchesHandler,
  pickHandler,
  serviceApp,
  type AppDef,
  type RegistryService,
} from './apps';
import { mimeOf } from './lib/filetypes';

describe('appsFor', () => {
  it('hides admin-only apps from regular users', () => {
    expect(appsFor(false).map((a) => a.id)).not.toContain('terminal');
    expect(appsFor(true).map((a) => a.id)).toContain('terminal');
    expect(appsFor(false).map((a) => a.id)).toEqual(expect.arrayContaining(['files', 'editor', 'viewer', 'monitor', 'gl-demo']));
  });

  it('only one KiCad entry is listed on the desktop', () => {
    const listed = appsFor(true).filter((a) => !a.hidden);
    expect(listed.filter((a) => /kicad|schematic|symbol/i.test(a.id)).map((a) => a.id)).toEqual(['kicad']);
    // 隱藏的 App 仍可由檔案關聯或其他 App 啟動
    expect(appsFor(true).map((a) => a.id)).toEqual(expect.arrayContaining(['schematic', 'symbol-editor', 'pcb-editor', 'footprint-editor', 'kicad-viewer']));
  });

  it('built-in file associations', () => {
    const assoc = buildAssociations(BUILTIN_APPS, []);
    expect(handlersFor('user:/a.md', assoc)[0].appId).toBe('editor');
    expect(handlersFor('user:/a.mp4', assoc)[0].appId).toBe('viewer');
    expect(handlersFor('user:/a.PNG', assoc)[0].appId).toBe('viewer');
    expect(handlersFor('user:/a.exe', assoc)).toEqual([]);
    // PDF 與 KiCad 檔案各有自己的檢視器（副檔名不分大小寫；PDF 只有一個候選，不會與編輯器衝突）
    expect(handlersFor('user:/a.pdf', assoc).map((h) => h.appId)).toEqual(['pdf']);
    expect(handlersFor('user:/A.PDF', assoc)[0].appId).toBe('pdf');
    expect(handlersFor('user:/b.kicad_pcb', assoc)[0].appId).toBe('pcb-editor');
    expect(handlersFor('user:/b.kicad_mod', assoc)[0].appId).toBe('footprint-editor');
    // KiCad：專案檔由專案管理員開啟，原理圖／符號庫直接進編輯器，舊的檢視器只剩預覽
    expect(handlersFor('user:/p.kicad_pro', assoc)[0].appId).toBe('kicad');
    expect(handlersFor('user:/p.kicad_sch', assoc)[0].appId).toBe('schematic');
    expect(handlersFor('user:/p.kicad_sym', assoc)[0].appId).toBe('symbol-editor');
    expect(handlersFor('user:/p.kicad_sch', assoc).map((h) => h.appId)).toContain('kicad-viewer');
    // 沒有副檔名、隱藏檔也沒有關聯
    expect(handlersFor('user:/Makefile', assoc)).toEqual([]);
    expect(handlersFor('user:/.bashrc', assoc)).toEqual([]);
  });

  it('every built-in app id is unique and every handler is well-formed', () => {
    expect(new Set(BUILTIN_APPS.map((a) => a.id)).size).toBe(BUILTIN_APPS.length);
    for (const a of BUILTIN_APPS) {
      for (const fh of a.fileHandlers) {
        expect(fh.ext !== undefined || fh.mime !== undefined).toBe(true);
        if (fh.ext) expect(fh.ext).toMatch(/^\.[a-z0-9_]+$/);
        expect(['open', 'edit', 'preview']).toContain(fh.role);
        expect(Number.isFinite(fh.priority)).toBe(true);
      }
    }
  });

  it('svg is a text file, not a media file', () => {
    const assoc = buildAssociations(BUILTIN_APPS, []);
    expect(handlersFor('user:/a.svg', assoc).map((h) => h.appId)).toEqual(['editor']);
    expect(mimeOf('a.svg')).toBe('');
    expect(mimeOf('a.mp3')).toBe('audio/mpeg');
  });
});

const apps: AppDef[] = [
  { id: 'editor', title: 'Editor', icon: '', url: '/apps/editor/', fileHandlers: [{ ext: '.txt', role: 'edit', priority: 100 }, { ext: '.MD', role: 'edit', priority: 100 }] },
  { id: 'viewer', title: 'Viewer', icon: '', url: '/apps/viewer/', fileHandlers: [{ ext: '.png', role: 'preview', priority: 100 }, { ext: '.txt', role: 'preview', priority: 100 }] },
];

const services: RegistryService[] = [
  { name: 'eda', version: '1', extensions: ['.kicad_sch', '.kicad_pcb'], actions: [{ id: 'view', title: 'View' }, { id: 'drc', title: 'DRC', extensions: ['.kicad_pcb'] }] },
  { name: 'conv', version: '1', extensions: ['.txt'], actions: [{ id: 'pdf', title: 'To PDF' }] },
  { name: 'noactions', version: '1', extensions: ['.zip'], actions: [] },
];

describe('extOf', () => {
  it.each([
    ['user:/a/b.TXT', '.txt'],
    ['user:/a/archive.tar.gz', '.gz'],
    ['user:/a/.bashrc', ''],
    ['user:/a/noext', ''],
    ['user:/dir.d/file', ''],
    ['shared:/x.kicad_pcb', '.kicad_pcb'],
  ])('%s → %s', (p, want) => expect(extOf(p)).toBe(want));
});

describe('matchesHandler', () => {
  it('matches by extension (case-insensitive) or by exact / wildcard MIME', () => {
    expect(matchesHandler({ ext: '.txt', role: 'open', priority: 1 }, '.txt')).toBe(true);
    expect(matchesHandler({ ext: '.TXT', role: 'open', priority: 1 }, '.txt')).toBe(true);
    expect(matchesHandler({ ext: '.txt', role: 'open', priority: 1 }, '.md')).toBe(false);
    expect(matchesHandler({ ext: '.txt', role: 'open', priority: 1 }, '')).toBe(false);
    expect(matchesHandler({ mime: 'image/*', role: 'open', priority: 1 }, '', 'image/png')).toBe(true);
    expect(matchesHandler({ mime: 'image/*', role: 'open', priority: 1 }, '', 'video/mp4')).toBe(false);
    expect(matchesHandler({ mime: 'image/png', role: 'open', priority: 1 }, '', 'IMAGE/PNG')).toBe(true);
    expect(matchesHandler({ mime: 'image/png', role: 'open', priority: 1 }, '', 'image/jpeg')).toBe(false);
    expect(matchesHandler({ ext: '.svg', mime: 'image/*', role: 'open', priority: 1 }, '.svg', '')).toBe(true);
    expect(matchesHandler({ ext: '.svg', mime: 'image/*', role: 'open', priority: 1 }, '.png', 'image/png')).toBe(true);
  });

  it('never matches malformed rules', () => {
    expect(matchesHandler({ role: 'open', priority: 1 }, '.txt', 'text/plain')).toBe(false);
    expect(matchesHandler({ ext: 'txt', role: 'open', priority: 1 }, '.txt')).toBe(false);
    expect(matchesHandler({ mime: '*/*', role: 'open', priority: 1 }, '', 'text/plain')).toBe(false);
    expect(matchesHandler({ mime: 'image', role: 'open', priority: 1 }, '', 'image')).toBe(false);
    expect(matchesHandler({ mime: 'image/*', role: 'open', priority: 1 }, '', '')).toBe(false);
  });
});

describe('associations', () => {
  const assoc = buildAssociations(apps, services);

  it('sorts by priority, then built-in order, with service actions (priority 50) last sorted by service', () => {
    expect(handlersFor('user:/a.txt', assoc).map((h) => h.appId)).toEqual(['editor', 'viewer', 'svc-conv']);
    expect(handlersFor('user:/README.md', assoc).map((h) => h.appId)).toEqual(['editor']);
  });

  it('priority beats registration order; role breaks ties (open, edit, preview)', () => {
    const a: AppDef[] = [
      { id: 'low', title: 'Low', icon: '', url: '/', fileHandlers: [{ ext: '.x', role: 'edit', priority: 10 }] },
      { id: 'high', title: 'High', icon: '', url: '/', fileHandlers: [{ ext: '.x', role: 'edit', priority: 90 }] },
      { id: 'prev', title: 'Prev', icon: '', url: '/', fileHandlers: [{ ext: '.x', role: 'preview', priority: 50 }] },
      { id: 'open', title: 'Open', icon: '', url: '/', fileHandlers: [{ ext: '.x', role: 'open', priority: 50 }] },
      { id: 'edit', title: 'Edit', icon: '', url: '/', fileHandlers: [{ ext: '.x', role: 'edit', priority: 50 }] },
    ];
    expect(handlersFor('a.x', buildAssociations(a, [])).map((h) => h.appId)).toEqual(['high', 'open', 'edit', 'prev', 'low']);
  });

  it('keeps only the best rule when an app matches a file twice (ext and mime)', () => {
    const a: AppDef[] = [{ id: 'v', title: 'V', icon: '', url: '/', fileHandlers: [{ ext: '.png', role: 'open', priority: 10 }, { mime: 'image/*', role: 'preview', priority: 80 }] }];
    const list = handlersFor('a.png', buildAssociations(a, []));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ role: 'preview', priority: 80 });
  });

  it('an explicit mime overrides the extension-derived one', () => {
    const assoc2 = buildAssociations(BUILTIN_APPS, []);
    expect(handlersFor('user:/noext', assoc2, 'image/png').map((h) => h.appId)).toEqual(['viewer']);
    expect(handlersFor('user:/a.png', assoc2, 'text/plain')).toEqual([]);
  });

  it('service actions use action-specific extensions when given', () => {
    expect(handlersFor('user:/b.kicad_pcb', assoc).map((h) => h.action)).toEqual(['view', 'drc']);
    expect(handlersFor('user:/b.kicad_sch', assoc).map((h) => h.action)).toEqual(['view']);
    expect(handlersFor('user:/b.kicad_sch', assoc)[0]).toMatchObject({ service: 'eda', appId: 'svc-eda', priority: 50 });
  });

  it('returns nothing for unknown or extension-less files and services without actions', () => {
    expect(handlersFor('user:/a.zip', assoc)).toEqual([]);
    expect(handlersFor('user:/a', assoc)).toEqual([]);
  });

  it('ignores malformed extensions and service names', () => {
    const m = buildAssociations([{ ...apps[0], fileHandlers: [{ ext: 'txt', role: 'edit', priority: 1 }, { ext: '', role: 'edit', priority: 1 }] }], [{ name: 'Bad Name', version: '1', extensions: ['.x'], actions: [{ id: 'a', title: 'A' }] }]);
    expect(handlersFor('a.txt', m)).toEqual([]);
    expect(m.entries).toHaveLength(2);
    expect(serviceApp({ name: 'Bad Name', version: '1', extensions: [], actions: [] })).toBeNull();
    expect(serviceApp(services[0])).toMatchObject({ id: 'svc-eda', url: '/apps/eda/' });
    expect(serviceApp(services[0])!.fileHandlers).toEqual([
      { ext: '.kicad_sch', role: 'open', priority: 50 },
      { ext: '.kicad_pcb', role: 'open', priority: 50 },
    ]);
  });
});

describe('default handler', () => {
  const assoc = buildAssociations(apps, services);

  it('handlerKey combines app id and action', () => {
    expect(handlerKey({ appId: 'editor' })).toBe('editor');
    expect(handlerKey({ appId: 'svc-eda', action: 'view' })).toBe('svc-eda:view');
  });

  it('pickHandler prefers the user choice when it is still a candidate, else the best handler', () => {
    const list = handlersFor('user:/a.txt', assoc);
    expect(pickHandler(list)?.appId).toBe('editor');
    expect(pickHandler(list, 'viewer')?.appId).toBe('viewer');
    expect(pickHandler(list, 'svc-conv:pdf')?.action).toBe('pdf');
    expect(pickHandler(list, 'gone')?.appId).toBe('editor'); // 已不存在的選擇不影響
    expect(pickHandler([], 'viewer')).toBeUndefined();
  });

  it('defaultApp(ext)', () => {
    expect(defaultApp(assoc, '.txt')?.appId).toBe('editor');
    expect(defaultApp(assoc, '.txt', 'viewer')?.appId).toBe('viewer');
    expect(defaultApp(assoc, '.png')?.appId).toBe('viewer');
    expect(defaultApp(assoc, '.zip')).toBeUndefined();
    expect(defaultApp(assoc, '')).toBeUndefined();
  });
});
