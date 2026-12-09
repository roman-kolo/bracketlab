/* ============================================================================
   dashboard.js — личный кабинет: свои турниры, доступные мне, доступ по ссылке.
   ========================================================================== */

import * as data from './data.js';
import { initAuth } from './auth.js';
import {
  VISIBILITY,
  normalizeVisibility,
  isOwner,
  shareLink
} from './access.js';
import { openShare, mountShareModal } from './share.js';
import { el, icon, initTheme, initBurger, initModals, toast, openModal, plural } from './ui.js';
import { progress } from './bracket.js';
import { renderTournamentCard } from './card.js';

const state = {
  mine: [],
  others: []
};

const VISIBILITY_LABEL = {
  [VISIBILITY.PRIVATE]: 'только я',
  [VISIBILITY.LINK]: 'по ссылке',
  [VISIBILITY.PUBLIC]: 'публичный'
};

/* ------------------------------ Отрисовка -------------------------------- */
function renderSummary() {
  const box = document.getElementById('dash-summary');
  if (!box) return;
  box.replaceChildren();

  const totalMatches = state.mine.reduce((sum, t) => sum + (t.bracket?.matches.length || 0), 0);
  const finished = state.mine.filter((t) => t.status === 'finished').length;

  const items = [
    { label: 'моих турниров', value: state.mine.length },
    { label: 'матчей в сетках', value: totalMatches },
    { label: 'завершено', value: finished }
  ];

  for (const item of items) {
    const card = el('div', 'dash-stat');
    card.appendChild(el('b', null, String(item.value)));
    card.appendChild(el('span', null, item.label));
    box.appendChild(card);
  }
}

/** Карточка турнира с бейджем видимости и кнопками управления. */
function renderCard(tournament, { manageable }) {
  const card = renderTournamentCard(tournament);
  card.classList.add('tcard--dash');

  const visibility = normalizeVisibility(tournament.visibility);
  const badge = el('span', `tcard__visibility visibility--${visibility}`);
  badge.textContent = VISIBILITY_LABEL[visibility];
  card.querySelector('.tcard__cover')?.appendChild(badge);

  if (manageable) {
    const actions = el('div', 'tcard__actions');
    actions.addEventListener('click', (event) => event.stopPropagation());

    const share = el('button', 'btn btn--ghost btn--sm');
    share.type = 'button';
    share.appendChild(icon('share'));
    share.appendChild(el('span', null, 'Доступ'));
    share.addEventListener('click', () => openAccess(tournament.id));
    actions.appendChild(share);

    const edit = el('a', 'btn btn--ghost btn--sm');
    edit.href = `editor.html?id=${encodeURIComponent(tournament.id)}`;
    edit.appendChild(el('span', null, 'Изменить'));
    actions.appendChild(edit);

    card.querySelector('.tcard__body')?.appendChild(actions);
  }

  return card;
}

function renderEmpty(container, title, text, actionLabel, action) {
  container.replaceChildren();
  const box = el('div', 'empty');
  box.appendChild(icon('bracket'));
  box.appendChild(el('h3', null, title));
  box.appendChild(el('p', null, text));
  if (actionLabel && action) {
    const btn = el('button', 'btn btn--primary mt-16', actionLabel);
    btn.type = 'button';
    btn.addEventListener('click', action);
    box.appendChild(btn);
  }
  container.appendChild(box);
}

function render() {
  const mineGrid = document.getElementById('mine-grid');
  const sharedGrid = document.getElementById('shared-grid');
  if (!mineGrid || !sharedGrid) return;

  renderSummary();

  if (!state.mine.length) {
    renderEmpty(
      mineGrid,
      'Пока нет своих турниров',
      'Создайте первый турнир — он будет виден только вам, пока вы не откроете доступ по ссылке.',
      'Создать турнир',
      createTournament
    );
  } else {
    mineGrid.replaceChildren();
    for (const t of state.mine) mineGrid.appendChild(renderCard(t, { manageable: true }));
  }

  if (!state.others.length) {
    renderEmpty(
      sharedGrid,
      'Здесь пока пусто',
      'Публичные турниры появятся в этом списке. Чужие приватные сетки не отображаются.',
      'Открыть каталог',
      () => {
        window.location.href = 'tournaments.html';
      }
    );
  } else {
    sharedGrid.replaceChildren();
    for (const t of state.others) sharedGrid.appendChild(renderCard(t, { manageable: false }));
  }
}

/* -------------------------------- Загрузка ------------------------------- */
async function load() {
  const { user } = data.getState();
  const gate = document.getElementById('dash-gate');
  const app = document.getElementById('dash-app');

  if (!user) {
    gate?.classList.remove('hidden');
    app?.classList.add('hidden');
    return;
  }

  gate?.classList.add('hidden');
  app?.classList.remove('hidden');

  try {
    const items = await data.listTournaments();
    state.mine = items.filter((t) => isOwner(t, user));
    state.others = items.filter((t) => !isOwner(t, user));
    render();
  } catch (error) {
    console.error(error);
    toast('Не удалось загрузить турниры', 'error');
  }
}

async function createTournament() {
  try {
    const saved = await data.saveTournament({
      id: null,
      title: 'Новый турнир',
      // Дисциплина не подставляется: пользователь выбирает свою.
      // Раньше здесь был зашит конкретный пример, и новый турнир
      // получал чужую игру по умолчанию.
      game: '',
      description: '',
      format: 'Single Elimination',
      status: 'draft',
      maxParticipants: 8,
      visibility: VISIBILITY.PUBLIC,
      shareToken: '',
      participants: [],
      bracket: null
    });
    toast('Турнир создан', 'success');
    window.location.href = `editor.html?id=${encodeURIComponent(saved.id)}`;
  } catch (error) {
    console.error(error);
    toast(error.message, 'error');
  }
}

/* -------------------------------- Доступ --------------------------------- */
function openAccess(id) {
  const tournament = [...state.mine, ...state.others].find((t) => t.id === id);
  if (!tournament) return;
  openShare(tournament, {
    onSaved: (saved) => {
      const index = state.mine.findIndex((t) => t.id === saved.id);
      if (index >= 0) state.mine[index] = { ...state.mine[index], ...saved };
      render();
    }
  });
}

/* --------------------------------- Запуск -------------------------------- */
function bindEvents() {
  document.getElementById('gate-login')?.addEventListener('click', () => openModal('auth-modal'));
  document.getElementById('new-mine')?.addEventListener('click', createTournament);
}

async function boot() {
  initTheme();
  initBurger();
  initModals();
  mountShareModal();
  await initAuth();
  await data.init();
  bindEvents();
  await load();

  data.onAuthChange(async () => {
    await load();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
