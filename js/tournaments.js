/* ============================================================================
   tournaments.js — каталог турниров: поиск, фильтры, сортировка.
   ========================================================================== */

import * as data from './data.js';
import { initAuth } from './auth.js';
import { el, icon, initTheme, initBurger, initModals, toast, plural } from './ui.js';
import { progress } from './bracket.js';
import { renderTournamentCard } from './card.js';

const state = {
  items: [],
  search: '',
  game: '',
  status: '',
  sort: 'updated'
};

const STATUS_LABEL = { draft: 'черновик', active: 'идёт', finished: 'завершён' };

function applyFilters() {
  const text = state.search.trim().toLowerCase();

  let result = state.items.filter((t) => {
    if (text && !t.title.toLowerCase().includes(text) && !t.game.toLowerCase().includes(text)) return false;
    if (state.game && t.game !== state.game) return false;
    if (state.status && t.status !== state.status) return false;
    return true;
  });

  result = [...result].sort((a, b) => {
    switch (state.sort) {
      case 'title':
        return a.title.localeCompare(b.title, 'ru');
      case 'participants':
        return b.participants.length - a.participants.length;
      case 'progress':
        return (b.bracket ? progress(b.bracket) : 0) - (a.bracket ? progress(a.bracket) : 0);
      default:
        return new Date(b.updatedAt) - new Date(a.updatedAt);
    }
  });

  render(result);
}

function render(items) {
  const grid = document.getElementById('tournaments-grid');
  const counter = document.getElementById('results-count');
  if (!grid) return;

  grid.replaceChildren();

  if (counter) {
    counter.textContent = items.length
      ? `${items.length} ${plural(items.length, 'турнир', 'турнира', 'турниров')}`
      : 'Ничего не найдено';
  }

  if (!items.length) {
    const box = el('div', 'empty');
    box.appendChild(icon('search'));
    box.appendChild(el('h3', null, 'Подходящих турниров нет'));
    box.appendChild(el('p', null, 'Измените условия поиска или сбросьте фильтры.'));
    grid.appendChild(box);
    return;
  }

  items.forEach((t, index) => {
    const card = renderTournamentCard(t);
    card.style.animationDelay = `${Math.min(index, 8) * 60}ms`;
    grid.appendChild(card);
  });

  void STATUS_LABEL;
}

function fillGameOptions(items) {
  const select = document.getElementById('filter-game');
  if (!select) return;
  const games = [...new Set(items.map((t) => t.game).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));

  select.replaceChildren();
  const all = el('option', null, 'Все дисциплины');
  all.value = '';
  select.appendChild(all);
  games.forEach((game) => {
    const option = el('option', null, game);
    option.value = game;
    select.appendChild(option);
  });
}

function bindControls() {
  const search = document.getElementById('search');
  const game = document.getElementById('filter-game');
  const status = document.getElementById('filter-status');
  const reset = document.getElementById('reset-filters');

  let timer = null;
  search?.addEventListener('input', (e) => {
    clearTimeout(timer);
    const value = e.target.value;
    timer = setTimeout(() => {
      state.search = value;
      applyFilters();
    }, 180);
  });

  game?.addEventListener('change', (e) => {
    state.game = e.target.value;
    applyFilters();
  });

  status?.addEventListener('change', (e) => {
    state.status = e.target.value;
    applyFilters();
  });

  reset?.addEventListener('click', () => {
    state.search = '';
    state.game = '';
    state.status = '';
    if (search) search.value = '';
    if (game) game.value = '';
    if (status) status.value = '';
    applyFilters();
    toast('Фильтры сброшены', 'info', 1800);
  });
}

async function boot() {
  initTheme();
  initBurger();
  initModals();
  await initAuth();
  await data.init();
  bindControls();

  try {
    await data.seedDemoIfEmpty();
    state.items = await data.listTournaments();
    fillGameOptions(state.items);
    applyFilters();
  } catch (error) {
    console.error(error);
    toast('Ошибка загрузки данных', 'error');
    const grid = document.getElementById('tournaments-grid');
    if (grid) grid.replaceChildren(el('div', 'empty', 'Не удалось загрузить турниры.'));
  }
}

// Скрипт подключён как модуль и может выполниться после события
// DOMContentLoaded. Тогда boot() запускается сразу, иначе приложение
// оставалось бы неинициализированным.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
