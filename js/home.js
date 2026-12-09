/* ============================================================================
   home.js — логика главной страницы: статистика и витрина турниров.
   Карточка турнира вынесена в card.js, чтобы её импорт не запускал boot().
   ========================================================================== */

import * as data from './data.js';
import { initAuth } from './auth.js';
import { el, icon, initTheme, initBurger, initModals, plural, toast } from './ui.js';
import { renderTournamentCard } from './card.js';

async function boot() {
  initTheme();
  initBurger();
  initModals();
  await initAuth();
  await data.init();

  try {
    await data.seedDemoIfEmpty();
    const items = await data.listTournaments();
    renderStats(items);
    renderFeatured(items);
  } catch (error) {
    console.error(error);
    toast('Не удалось загрузить турниры', 'error');
    const grid = document.getElementById('featured-grid');
    if (grid) grid.replaceChildren(emptyState());
  }
}

function renderStats(items) {
  const participants = items.reduce((sum, t) => sum + t.participants.length, 0);
  const played = items.reduce((sum, t) => {
    if (!t.bracket?.matches) return sum;
    return sum + t.bracket.matches.filter((m) => m.status === 'finished').length;
  }, 0);

  setText('stat-tournaments', items.length);
  setText('stat-participants', participants);
  setText('stat-matches', played);

  // Подписи склоняются по числу: «3 турнира», а не «3 турниров».
  setText('stat-tournaments-label', plural(items.length, 'турнир', 'турнира', 'турниров'));
  setText('stat-participants-label', plural(participants, 'участник', 'участника', 'участников'));
  setText('stat-matches-label', plural(played, 'матч сыгран', 'матча сыграно', 'матчей сыграно'));
}

function setText(id, value) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = String(value);
}

function renderFeatured(items) {
  const grid = document.getElementById('featured-grid');
  if (!grid) return;
  grid.replaceChildren();

  // Сначала идущие и завершённые турниры, черновики — в конце:
  // витрина должна показывать то, что уже интересно зрителю.
  const featured = items
    .filter((t) => t.status !== 'draft')
    .concat(items.filter((t) => t.status === 'draft'))
    .slice(0, 3);

  if (!featured.length) {
    grid.appendChild(emptyState());
    return;
  }

  featured.forEach((t, index) => {
    const card = renderTournamentCard(t);
    card.style.animationDelay = `${index * 80}ms`;
    grid.appendChild(card);
  });
}

function emptyState() {
  const box = el('div', 'empty');
  box.appendChild(icon('bracket'));
  box.appendChild(el('h3', null, 'Пока нет турниров'));
  box.appendChild(el('p', null, 'Создайте первый турнир в личном кабинете — он появится здесь.'));
  const link = el('a', 'btn btn--primary btn--sm', 'Перейти в кабинет');
  link.href = 'dashboard.html';
  box.appendChild(link);
  return box;
}

// Скрипт подключён как модуль и может выполниться после события
// DOMContentLoaded. Тогда boot() запускается сразу, иначе приложение
// оставалось бы неинициализированным.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
