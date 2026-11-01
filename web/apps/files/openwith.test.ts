import { describe, expect, it } from 'vitest';
import type { HandlersResult } from '../../src/sdk/protocol';
import { FALLBACK_APP, menuLabel, openWithItems } from './openwith';

const info = (over: Partial<HandlersResult> = {}): HandlersResult => ({
  handlers: [
    { key: 'editor', appId: 'editor', title: '文字編輯器', role: 'edit' },
    { key: 'viewer', appId: 'viewer', title: '媒體檢視器', role: 'preview' },
    { key: 'svc-eda:view', appId: 'svc-eda', title: 'View（eda）', role: 'open' },
  ],
  default: 'editor',
  custom: false,
  ...over,
});

describe('openWithItems', () => {
  it('lists the candidates in order, marks the default and labels roles', () => {
    const items = openWithItems(info());
    expect(items.map((i) => i.label)).toEqual(['文字編輯器（編輯）', '媒體檢視器（預覽）', 'View（eda）']);
    expect(items.map((i) => i.isDefault)).toEqual([true, false, false]);
    expect(items.every((i) => !i.fallback)).toBe(true);
  });

  it('adds the text editor as a fallback when it is not a candidate', () => {
    const items = openWithItems(info({ handlers: [{ key: 'viewer', appId: 'viewer', title: '媒體檢視器', role: 'preview' }], default: 'viewer' }));
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ appId: FALLBACK_APP.appId, fallback: true, isDefault: false, label: '文字編輯器' });
    expect(openWithItems(info({ handlers: [], default: null }))).toEqual([expect.objectContaining({ appId: 'editor', fallback: true })]);
  });

  it('menuLabel marks only the default', () => {
    const [a, b] = openWithItems(info());
    expect(menuLabel(a)).toBe('✓ 文字編輯器（編輯）');
    expect(menuLabel(b)).toBe('　媒體檢視器（預覽）');
  });
});
