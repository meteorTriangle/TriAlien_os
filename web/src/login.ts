// 登入畫面。
import { ApiError, api, type Me } from './api';
import { clear, h } from './dom';

/** 顯示登入表單，登入成功後回傳使用者資訊。 */
export function showLogin(root: HTMLElement, message = ''): Promise<Me> {
  clear(root);
  return new Promise((resolve) => {
    const user = h('input', { name: 'username', autocomplete: 'username', required: true, maxlength: 64, 'aria-label': '帳號' });
    const pass = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, maxlength: 1024, 'aria-label': '密碼' });
    const err = h('div', { class: 'login-error', role: 'alert' }, message);
    const submit = h('button', { type: 'submit', class: 'primary' }, '登入');
    const form = h(
      'form',
      { class: 'login-card' },
      h('div', { class: 'login-logo' }, '🛸'),
      h('h1', {}, 'WebOS'),
      h('label', {}, '帳號', user),
      h('label', {}, '密碼', pass),
      err,
      submit,
    );
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      submit.disabled = true;
      err.textContent = '';
      try {
        await api('POST', '/api/auth/login', { username: user.value, password: pass.value });
        pass.value = '';
        resolve(await api<Me>('GET', '/api/auth/me'));
      } catch (e) {
        pass.value = '';
        if (e instanceof ApiError && e.status === 401) err.textContent = '帳號或密碼錯誤';
        else if (e instanceof ApiError && e.status === 429) err.textContent = `嘗試次數過多，請 ${e.retryAfter ?? 60} 秒後再試`;
        else err.textContent = '無法連線到伺服器';
        submit.disabled = false;
        pass.focus();
      }
    });
    root.append(h('div', { class: 'login' }, form));
    user.focus();
  });
}
