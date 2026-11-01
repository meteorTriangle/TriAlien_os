// 極簡的 DOM 建立工具。文字一律以 text node 插入（不使用 innerHTML），避免 XSS。
// 注意：CSP 禁止 inline style 屬性，請用 el.style.xxx（CSSOM）設定樣式。

type Child = Node | string | null | undefined | false;
type AttrValue = string | number | boolean | undefined | ((ev: never) => void);

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, AttrValue> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'style') throw new Error('use el.style instead of the style attribute (CSP)');
    if (typeof v === 'function') {
      el.addEventListener(k.replace(/^on/, ''), v as EventListener);
    } else if (k === 'class') {
      el.className = String(v);
    } else {
      el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function clear(el: Element) {
  while (el.firstChild) el.firstChild.remove();
}
