// 殼層進入點：未登入顯示登入畫面，登入後顯示桌面。
import './style.css';
import { api, setUnauthorizedHandler, type Me } from './api';
import { Desktop } from './desktop';
import { showLogin } from './login';

const root = document.getElementById('app')!;
let desktop: Desktop | null = null;
let loggingIn = false;

async function toLogin(message = '') {
  setUnauthorizedHandler(() => {});
  desktop?.destroy();
  desktop = null;
  if (loggingIn) return;
  loggingIn = true;
  const me = await showLogin(root, message);
  loggingIn = false;
  await toDesktop(me);
}

async function toDesktop(me: Me) {
  // 桌面使用中收到 401（Session 被撤銷或過期）時回到登入畫面。
  setUnauthorizedHandler(() => void toLogin('登入已過期，請重新登入'));
  desktop = new Desktop(root, me, (reason) => void toLogin(reason));
  await desktop.start();
}

api<Me>('GET', '/api/auth/me')
  .then(toDesktop)
  .catch(() => toLogin());
