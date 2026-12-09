/* ============================================================================
   share.js — диалог настройки доступа к турниру.

   Модель простая и безопасная:
     • «Публичный»    — турнир видят все, включая гостей (режим по умолчанию);
     • «По ссылке»    — только те, у кого есть ссылка со случайным ключом;
     • «Только я»     — скрыт от всех, кроме владельца и администратора.

   Важно: приложение ни у кого не запрашивает и никому не показывает
   e-mail других пользователей. Доступ выдаётся ссылкой, а не списком людей —
   так личные данные не покидают аккаунт владельца.
   ========================================================================== */

import * as data from './data.js';
import {
  VISIBILITY,
  normalizeVisibility,
  shareLink,
  validateAccess,
  newShareToken
} from './access.js';
import { el, openModal, closeModal, toast } from './ui.js';

const MODAL_HTML = `
  <div class="modal" id="share-modal" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="share-title">
    <div class="modal__window">
      <div class="modal__head">
        <div>
          <h2 class="modal__title" id="share-title">Доступ к турниру</h2>
          <p class="modal__subtitle" id="share-subtitle">Выберите, кто увидит вашу сетку</p>
        </div>
        <button class="modal__close" type="button" data-close-modal="share-modal" aria-label="Закрыть">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>

      <form class="form-grid" id="share-form" novalidate>
        <fieldset class="field" style="border:0;padding:0;margin:0">
          <legend class="field__label">Кто может видеть</legend>

          <label class="radio-card">
            <input type="radio" name="visibility" value="public">
            <span>
              <b>Все пользователи</b>
              <small>Турнир виден в каталоге всем — и гостям, и зарегистрированным. Рекомендуется.</small>
            </span>
          </label>

          <label class="radio-card">
            <input type="radio" name="visibility" value="link">
            <span>
              <b>Только по ссылке</b>
              <small>В каталог не попадает. Откроется у того, кому вы отправите ссылку с ключом.</small>
            </span>
          </label>

          <label class="radio-card">
            <input type="radio" name="visibility" value="private">
            <span>
              <b>Только я</b>
              <small>Турнир скрыт от всех. Виден владельцу и администратору.</small>
            </span>
          </label>
        </fieldset>

        <div class="field">
          <label class="field__label" for="share-link">Ссылка на турнир</label>
          <div class="row">
            <input class="input mono" type="text" id="share-link" readonly>
            <button class="btn btn--ghost" type="button" id="copy-link">Копировать</button>
          </div>
          <p class="muted" style="font-size:12px;margin-top:6px" id="share-hint">
            Ссылка для публичного турнира работает у всех.
          </p>
        </div>

        <p class="form-error" id="share-error" role="alert"></p>

        <div class="form-actions">
          <button class="btn btn--primary btn--block" type="submit">Сохранить настройки</button>
        </div>
      </form>
    </div>
  </div>
`;

const state = {
  tournament: null,
  onSaved: null,
  bound: false
};

/** Внедряет разметку диалога и навешивает обработчики. */
export function mountShareModal() {
  if (!document.getElementById('share-modal')) {
    const holder = document.createElement('div');
    holder.innerHTML = MODAL_HTML;
    document.body.appendChild(holder.firstElementChild);
  }
  if (state.bound) return;
  state.bound = true;
  bindEvents();
}

function selectedVisibility() {
  return document.querySelector('#share-form input[name="visibility"]:checked')?.value
    || VISIBILITY.PUBLIC;
}

function syncLink() {
  const t = state.tournament;
  if (!t) return;

  const visibility = normalizeVisibility(t.visibility);
  const link = document.getElementById('share-link');
  const hint = document.getElementById('share-hint');

  // Пока ключ не создан, показываем заглушку вместо нерабочей ссылки.
  if (visibility === VISIBILITY.LINK && !t.shareToken) {
    link.value = 'Ссылка появится после сохранения';
    if (hint) hint.textContent = 'Ключ доступа создаётся при сохранении настроек.';
    return;
  }

  link.value = shareLink(t, window.location.origin);
  if (hint) {
    hint.textContent = {
      [VISIBILITY.PUBLIC]: 'Ссылку можно отправить кому угодно — турнир публичный.',
      [VISIBILITY.LINK]: 'Ссылка содержит секретный ключ. Не публикуйте её в открытых источниках.',
      [VISIBILITY.PRIVATE]: 'Эта ссылка откроет турнир только вам.'
    }[visibility];
  }
}

function syncForm() {
  const t = state.tournament;
  if (!t) return;

  const visibility = normalizeVisibility(t.visibility);
  document.querySelectorAll('#share-form input[name="visibility"]').forEach((radio) => {
    radio.checked = radio.value === visibility;
  });

  document.getElementById('share-subtitle').textContent = t.title;
  syncLink();
}

function showError(message) {
  const error = document.getElementById('share-error');
  if (!error) return;
  error.textContent = message;
  error.classList.toggle('is-visible', Boolean(message));
}

async function submit(event) {
  event.preventDefault();
  showError('');

  const visibility = selectedVisibility();
  const candidate = { ...state.tournament, visibility };

  // Ключ создаётся здесь, до валидации: иначе включение режима «по ссылке»
  // не проходило бы проверку validateAccess (ключ ещё не существует).
  if (visibility === VISIBILITY.LINK && !candidate.shareToken) {
    candidate.shareToken = newShareToken();
    syncLink();
  }

  const errors = validateAccess(candidate);
  if (errors.length) {
    showError(errors[0]);
    return;
  }

  try {
    const saved = await data.saveTournament(candidate);
    state.tournament = { ...state.tournament, ...saved };
    syncForm();
    toast('Настройки доступа сохранены', 'success');
    closeModal('share-modal');
    if (state.onSaved) state.onSaved(saved);
  } catch (error) {
    console.error(error);
    showError(error.message);
  }
}

function bindEvents() {
  document.getElementById('share-form')?.addEventListener('submit', submit);

  document.getElementById('copy-link')?.addEventListener('click', async () => {
    const input = document.getElementById('share-link');
    if (!input.value || input.value.startsWith('Ссылка появится')) {
      showError('Сначала сохраните настройки — тогда ссылка станет рабочей.');
      return;
    }
    try {
      await navigator.clipboard.writeText(input.value);
      toast('Ссылка скопирована', 'success', 1800);
    } catch {
      input.select();
      toast('Скопируйте ссылку вручную', 'info', 2200);
    }
  });

  document.querySelectorAll('#share-form input[name="visibility"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      // Предпросмотр ссылки для выбранного режима без записи в базу.
      state.tournament.visibility = radio.value;
      syncLink();
    });
  });
}

/**
 * Открывает диалог доступа для турнира.
 * @param {object} tournament — турнир (не изменяется; копия создаётся внутри)
 * @param {{onSaved?: Function}} options
 */
export function openShare(tournament, options = {}) {
  mountShareModal();

  state.tournament = { ...tournament };
  state.onSaved = options.onSaved || null;

  showError('');
  syncForm();
  openModal('share-modal');
}
