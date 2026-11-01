// 設定：git 身分（identity）與憑證（credentials）。密鑰只在建立時送出，之後永遠不會顯示。
import { clear, h } from '../../../src/dom';
import { confirmDialog } from '../../shared/dialog';
import { GitError, deleteReq, getJson, postJson } from '../client';
import type { Ctx } from '../ctx';
import { formatTime } from '../model';
import type { Credential } from '../types';
import { btn, emptyNote, formDialog, infoDialog, spinner } from '../widgets';

export class SettingsView {
  readonly el = h('div', { class: 'settings-view' });
  private creds: Credential[] | null = null;
  private credError = '';
  private active = false;

  constructor(private ctx: Ctx) {}

  show() {
    this.active = true;
    void this.load();
  }

  hide() {
    this.active = false;
  }

  private async load() {
    try {
      this.creds = (await getJson<{ credentials: Credential[] }>('credentials')).credentials ?? [];
      this.credError = '';
    } catch (e) {
      this.credError = this.ctx.errorText(e);
      this.creds = [];
    }
    if (!this.ctx.identity) {
      try {
        this.ctx.identity = await getJson<{ name: string; email: string }>('identity');
      } catch {
        this.ctx.identity = { name: '', email: '' };
      }
    }
    if (this.active) this.render();
  }

  private render() {
    clear(this.el);
    this.el.append(this.identitySection(), this.credentialSection());
  }

  private identitySection(): HTMLElement {
    const id = this.ctx.identity ?? { name: '', email: '' };
    const name = h('input', { type: 'text', id: 'id-name', autocomplete: 'name' });
    const email = h('input', { type: 'text', id: 'id-email', autocomplete: 'email' });
    name.value = id.name;
    email.value = id.email;
    const err = h('div', { class: 'dlg-error', role: 'alert' });
    const form = h(
      'form',
      {
        class: 'ident-form',
        onsubmit: (ev: Event) => {
          ev.preventDefault();
          if (!name.value.trim() || !email.value.includes('@')) {
            err.textContent = '請填寫名稱與有效的 Email';
            return;
          }
          err.textContent = '';
          void postJson('identity', { name: name.value.trim(), email: email.value.trim() }, 'PUT').then(
            () => {
              this.ctx.identity = { name: name.value.trim(), email: email.value.trim() };
              this.ctx.toasts.show('已儲存 git 身分', 'ok');
            },
            (e) => this.ctx.handleError(e),
          );
        },
      },
      h('div', { class: 'dlg-field' }, h('label', { for: 'id-name' }, '名稱（commit 的作者）'), name),
      h('div', { class: 'dlg-field' }, h('label', { for: 'id-email' }, 'Email'), email),
      err,
      h('button', { type: 'submit', class: 'primary' }, '儲存'),
    );
    return h('section', { class: 'ssec' }, h('h3', {}, 'Git 身分'), h('p', { class: 'muted small' }, 'commit 的作者與提交者。沒有設定時使用「使用者名稱 <使用者名稱@webos.local>」。'), form);
  }

  private credentialSection(): HTMLElement {
    const sec = h('section', { class: 'ssec' }, h('h3', {}, '憑證'));
    sec.append(h('p', { class: 'muted small' }, '憑證加密儲存在伺服器上，建立之後無法再查看密鑰。HTTPS token 只會提供給網址主機相符的操作。'));
    sec.append(
      h(
        'div',
        { class: 'toolbar' },
        btn('新增 HTTPS token…', () => void this.addToken(), { kind: 'primary' }),
        btn('匯入 SSH 私鑰…', () => void this.importKey()),
        btn('產生 ed25519 金鑰…', () => void this.generate()),
      ),
    );
    if (this.credError) sec.append(h('div', { class: 'banner error' }, this.credError));
    if (this.creds === null) sec.append(spinner());
    else if (!this.creds.length) sec.append(emptyNote('還沒有憑證'));
    else {
      const ul = h('ul', { role: 'list', class: 'rlist' });
      for (const c of this.creds) {
        ul.append(
          h(
            'li',
            { class: 'rrow' },
            h('span', { class: 'rmark' }, c.kind === 'ssh-key' ? '🔑' : '🎫'),
            h('span', { class: 'path strong' }, c.label),
            h('span', { class: 'rsub' }, c.kind === 'ssh-key' ? `SSH　${c.fingerprint ?? ''}` : `${c.host ?? ''}${c.username ? `　${c.username}` : ''}`),
            h('span', { class: 'muted' }, c.created ? formatTime(c.created) : ''),
            c.kind === 'ssh-key' && c.public_key ? btn('公鑰…', () => void this.showPublic(c), { cls: 'small' }) : null,
            btn('刪除…', () => void this.remove(c), { cls: 'small danger-text' }),
          ),
        );
      }
      sec.append(ul);
    }
    return sec;
  }

  private async addToken() {
    const v = await formDialog({
      title: '新增 HTTPS token',
      description: '例如 GitHub 的 personal access token。只有網址主機等於下方「主機」的操作會使用它。',
      fields: [
        { name: 'label', label: '標籤', required: true, placeholder: 'GitHub 個人 token' },
        { name: 'host', label: '主機', required: true, placeholder: 'github.com' },
        { name: 'username', label: '使用者名稱', placeholder: 'x-access-token 或你的帳號' },
        { name: 'secret', label: 'Token（只會送出一次，之後不會顯示）', type: 'password', required: true, autocomplete: 'off' },
      ],
      submit: '儲存',
      validate: (x) => (/^[A-Za-z0-9.-]+$/.test(String(x.host).trim()) ? null : '主機只能是網域名稱，例如 github.com'),
    });
    if (!v) return;
    await this.create({ kind: 'https-token', label: String(v.label).trim(), host: String(v.host).trim().toLowerCase(), username: String(v.username).trim() || undefined, secret: String(v.secret) });
  }

  private async importKey() {
    const v = await formDialog({
      title: '匯入 SSH 私鑰',
      description: '不支援有 passphrase 的私鑰。匯入後無法再查看。',
      fields: [
        { name: 'label', label: '標籤', required: true },
        { name: 'secret', label: '私鑰（-----BEGIN … PRIVATE KEY-----）', type: 'textarea', rows: 8, required: true },
      ],
      submit: '匯入',
    });
    if (!v) return;
    await this.create({ kind: 'ssh-key', label: String(v.label).trim(), secret: String(v.secret) });
  }

  private async create(body: Record<string, unknown>) {
    try {
      await postJson('credentials', body);
      this.ctx.toasts.show('已儲存憑證', 'ok');
      await this.load();
    } catch (e) {
      this.ctx.handleError(e);
    }
  }

  private async generate() {
    const v = await formDialog({ title: '產生 ed25519 SSH 金鑰', description: '私鑰留在伺服器，不會顯示；請把公鑰加到 GitHub 的 deploy key 或 SSH keys。', fields: [{ name: 'label', label: '標籤', required: true, value: 'webos-key' }], submit: '產生' });
    if (!v) return;
    try {
      const c = await postJson<Credential>('credentials/ssh/generate', { label: String(v.label).trim() });
      await this.load();
      if (c?.public_key) await this.showPublic(c);
      else this.ctx.toasts.show('已產生金鑰，可在清單中查看公鑰', 'ok');
    } catch (e) {
      this.ctx.handleError(e);
    }
  }

  private async showPublic(c: Credential) {
    await infoDialog(`公鑰：${c.label}`, [{ label: '公鑰（貼到 GitHub 的 SSH keys／deploy keys）', value: c.public_key ?? '', multiline: true }, ...(c.fingerprint ? [{ label: '指紋', value: c.fingerprint }] : [])]);
  }

  private async remove(c: Credential) {
    if (!(await confirmDialog('刪除憑證', `「${c.label}」會被永久刪除；使用它的同步與遠端操作之後需要改用其他憑證。`, '刪除', true))) return;
    try {
      await deleteReq(`credentials/${encodeURIComponent(c.id)}`);
      this.ctx.toasts.show('已刪除憑證', 'ok');
      await this.load();
    } catch (e) {
      if (e instanceof GitError) this.ctx.handleError(e);
      else throw e;
    }
  }
}
