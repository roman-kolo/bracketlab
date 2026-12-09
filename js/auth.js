/* ============================================================================
   auth.js — общий интерфейс авторизации для всех страниц.
   Внедряет модальное окно входа/регистрации, обновляет шапку,
   обеспечивает защиту административных страниц.
   ========================================================================== */

import * as data from './data.js';
import { el, icon, openModal, closeModal, toast, initials, validateText } from './ui.js';

const MODAL_HTML = `
  <div class="modal" id="auth-modal" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="auth-title">
    <div class="modal__window">
      <div class="modal__head">
        <div>
          <h2 class="modal__title" id="auth-title">Вход в BracketLab</h2>
          <p class="modal__subtitle">Управляйте турнирами и сетками</p>
        </div>
        <button class="modal__close" type="button" data-close-modal="auth-modal" aria-label="Закрыть">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>

      <div class="auth-tabs" role="tablist">
        <button class="auth-tab is-active" type="button" data-auth-tab="login" role="tab" aria-selected="true">Вход</button>
        <button class="auth-tab" type="button" data-auth-tab="register" role="tab" aria-selected="false">Регистрация</button>
      </div>

      <form class="form-grid" id="login-form" novalidate>
        <div class="field">
          <label class="field__label" for="login-email">E-mail</label>
          <input class="input" type="email" id="login-email" autocomplete="email" placeholder="player@example.com" required>
        </div>
        <div class="field">
          <label class="field__label" for="login-password">Пароль</label>
          <input class="input" type="password" id="login-password" autocomplete="current-password" placeholder="••••••" required>
        </div>
        <p class="form-error" id="login-error" role="alert"></p>
        <div class="form-actions">
          <button class="btn btn--primary btn--block" type="submit">Войти</button>
        </div>
      </form>

      <form class="form-grid hidden" id="register-form" novalidate>
        <div class="field">
          <label class="field__label" for="register-name">Никнейм</label>
          <input class="input" type="text" id="register-name" autocomplete="nickname" maxlength="40" placeholder="ВашНик" required>
        </div>
        <div class="field">
          <label class="field__label" for="register-email">E-mail</label>
          <input class="input" type="email" id="register-email" autocomplete="email" placeholder="player@example.com" required>
        </div>
        <div class="field">
          <label class="field__label" for="register-password">Пароль (не менее 8 символов, буквы и цифры)</label>
          <input class="input" type="password" id="register-password" autocomplete="new-password" minlength="8" placeholder="••••••••" required>
        </div>
        <p class="form-error" id="register-error" role="alert"></p>
        <div class="form-actions">
          <button class="btn btn--primary btn--block" type="submit">Создать аккаунт</button>
        </div>
        <p class="auth-hint">Данные передаются напрямую в Firebase Authentication. Пароль не хранится в приложении.</p>
      </form>
    </div>
  </div>
`;

/** Вставляет модальное окно и подключает обработчики. */
function mountAuthModal() {
  if (document.getElementById('auth-modal')) return;
  const holder = el('div');
  holder.innerHTML = MODAL_HTML;
  document.body.appendChild(holder.firstElementChild);
}

/** Показывает пункты «Панель» только администратору. */
function renderAdminNav() {
  const { user } = data.getState();
  const isAdmin = Boolean(user) && data.isAdmin();
  document.querySelectorAll('#admin-nav, #admin-footer').forEach((link) => {
    link.classList.toggle('hidden', !isAdmin);
  });
}

/** Отрисовывает состояние пользователя в шапке. */
function renderHeader() {
  const { user } = data.getState();
  const box = document.getElementById('user-area');
  renderAdminNav();
  if (!box) return;

  box.replaceChildren();

  if (user) {
    const chip = el('div', 'user-chip');
    chip.appendChild(el('span', 'user-chip__avatar', initials(user.displayName)));

    const info = el('span', 'user-chip__info');
    info.appendChild(el('span', null, user.displayName));
    if (user.role === 'admin') info.appendChild(el('span', 'user-chip__role', 'администратор'));
    chip.appendChild(info);
    box.appendChild(chip);

    const out = el('button', 'btn btn--ghost btn--sm');
    out.type = 'button';
    out.appendChild(icon('logout'));
    out.appendChild(el('span', null, 'Выйти'));
    out.addEventListener('click', async () => {
      await data.logout();
      toast('Вы вышли из аккаунта', 'info');
    });
    box.appendChild(out);
    return;
  }

  const enter = el('button', 'btn btn--primary');
  enter.type = 'button';
  enter.appendChild(icon('user'));
  enter.appendChild(el('span', null, 'Войти'));
  enter.addEventListener('click', () => openModal('auth-modal'));
  box.appendChild(enter);
}

/** Переключение вкладок «Вход» / «Регистрация». */
function bindTabs() {
  const tabs = document.querySelectorAll('[data-auth-tab]');
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });
      const isLogin = tab.dataset.authTab === 'login';
      loginForm.classList.toggle('hidden', !isLogin);
      registerForm.classList.toggle('hidden', isLogin);
    });
  });
}

function showError(id, message) {
  const box = document.getElementById(id);
  if (!box) return;
  box.textContent = message;
  box.classList.toggle('is-visible', Boolean(message));
}

/** Подключает формы входа и регистрации. */
function bindForms() {
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError('login-error', '');
    const submit = loginForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await data.login({
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value
      });
      closeModal('auth-modal');
      loginForm.reset();
      toast('Вы успешно вошли', 'success');
    } catch (error) {
      showError('login-error', mapAuthError(error));
    } finally {
      submit.disabled = false;
    }
  });

  registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError('register-error', '');

    const name = document.getElementById('register-name').value;
    const nameError = validateText(name, { min: 2, max: 40, label: 'Никнейм' });
    if (nameError) {
      showError('register-error', nameError);
      return;
    }

    const submit = registerForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await data.register({
        email: document.getElementById('register-email').value,
        password: document.getElementById('register-password').value,
        displayName: name
      });
      closeModal('auth-modal');
      registerForm.reset();
      toast('Аккаунт создан', 'success');
    } catch (error) {
      showError('register-error', mapAuthError(error));
    } finally {
      submit.disabled = false;
    }
  });
}

/** Понятные сообщения вместо технических кодов Firebase. */
function mapAuthError(error) {
  const code = String(error?.code || '');
  const map = {
    'auth/email-already-in-use': 'Этот e-mail уже зарегистрирован.',
    'auth/invalid-email': 'Некорректный e-mail.',
    'auth/weak-password': 'Слишком простой пароль (минимум 8 символов, буквы и цифры).',
    'auth/user-not-found': 'Пользователь не найден.',
    'auth/wrong-password': 'Неверный пароль.',
    'auth/invalid-credential': 'Неверный e-mail или пароль.',
    'auth/too-many-requests': 'Слишком много попыток. Попробуйте позже.'
  };
  return map[code] || error?.message || 'Не удалось выполнить действие.';
}

/** Точка входа: инициализация авторизации на странице. */
export async function initAuth() {
  mountAuthModal();
  bindTabs();
  bindForms();
  data.onAuthChange(() => renderHeader());
  renderHeader();
}

/**
 * Защита страницы: если пользователь не администратор — показывает
 * экран-заглушку вместо содержимого. Возвращает true, если доступ разрешён.
 */
export function guardAdmin(containerId) {
  const { user } = data.getState();
  const container = document.getElementById(containerId);
  if (!container) return false;

  if (user && data.isAdmin()) {
    container.classList.remove('hidden');
    const gate = document.getElementById('admin-gate');
    if (gate) gate.classList.add('hidden');
    return true;
  }

  container.classList.add('hidden');
  const gate = document.getElementById('admin-gate');
  if (gate) {
    gate.classList.remove('hidden');
    const title = document.getElementById('gate-title');
    const text = document.getElementById('gate-text');
    if (title) title.textContent = user ? 'Недостаточно прав' : 'Нужен вход администратора';
    if (text) {
      text.textContent = user
        ? 'Ваш аккаунт не имеет роли администратора. Войдите под административным аккаунтом.'
        : 'Административная панель доступна только авторизованным пользователям с ролью «администратор».';
    }
  }
  return false;
}
