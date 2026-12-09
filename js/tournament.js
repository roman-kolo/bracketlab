/* ============================================================================
   tournament.js — публичная страница турнира: сетка, участники, статистика.
   ========================================================================== */

import * as data from './data.js';
import { canEdit } from './access.js';
import { slotSourceLabel } from './bracket.js';
import { initAuth } from './auth.js';
import { el, icon, initTheme, initBurger, initModals, toast, formatDate, plural } from './ui.js';
import { roundName, progress, participantStats, validateBracket } from './bracket.js';

const STATUS_LABEL = { draft: 'черновик', active: 'идёт', finished: 'завершён' };

let current = null;

function getId() {
  return new URLSearchParams(window.location.search).get('id');
}

/* ------------------------------ Рендеринг -------------------------------- */
function renderHero(t) {
  const wrap = el('section', 'tournament-hero');

  const main = el('div', 'tournament-hero__main');
  const badges = el('div', 'tournament-hero__badges');
  badges.appendChild(el('span', `badge badge--${t.status}`, STATUS_LABEL[t.status] || t.status));
  badges.appendChild(el('span', 'badge badge--bye', t.game));
  badges.appendChild(el('span', 'badge badge--pending', t.format));
  main.appendChild(badges);

  main.appendChild(el('h1', 'tournament-hero__title', t.title));
  main.appendChild(el('p', 'tournament-hero__desc', t.description || 'Описание не указано.'));

  const meta = el('div', 'tournament-meta');
  meta.appendChild(metaItem(t.participants.length, plural(t.participants.length, 'участник', 'участника', 'участников')));
  meta.appendChild(metaItem(t.bracket ? t.bracket.rounds : '—', 'раундов'));
  meta.appendChild(metaItem(t.bracket ? progress(t.bracket) + '%' : '—', 'готовность'));
  main.appendChild(meta);
  wrap.appendChild(main);

  return wrap;
}

function metaItem(value, label) {
  const item = el('div', 'meta-item');
  item.appendChild(el('div', 'meta-item__value', String(value)));
  item.appendChild(el('div', 'meta-item__label', label));
  return item;
}

function renderChampion(t) {
  const championId = t.bracket?.champion;
  if (!championId) return null;

  const participant =
    t.participants.find((p) => p.id === championId) ||
    t.bracket.matches.map((m) => (m.p1?.id === championId ? m.p1 : m.p2?.id === championId ? m.p2 : null)).find(Boolean);

  if (!participant) return null;

  const banner = el('div', 'champion-banner');
  const ic = icon('trophy');
  ic.classList.add('champion-banner__icon');
  banner.appendChild(ic);

  const text = el('div');
  text.appendChild(el('div', 'champion-banner__label', 'победитель турнира'));
  text.appendChild(el('div', 'champion-banner__name', participant.name));
  banner.appendChild(text);
  return banner;
}

/* -------------------------------- Сетка ---------------------------------- */
function renderBracket(t) {
  const section = el('section', 'mt-24');

  const toolbar = el('div', 'bracket-toolbar');
  const legend = el('div', 'bracket-legend');
  legend.appendChild(legendItem('#22c55e', 'победа'));
  legend.appendChild(legendItem('#f59e0b', 'матч готов'));
  legend.appendChild(legendItem('#7c5cff', 'технический проход'));
  toolbar.appendChild(legend);

  const actions = el('div', 'row');
  const printBtn = el('button', 'btn btn--ghost btn--sm no-print');
  printBtn.type = 'button';
  printBtn.appendChild(el('span', null, 'Печать / PDF'));
  printBtn.addEventListener('click', () => window.print());
  actions.appendChild(printBtn);

  // Управление показывается владельцу (в его редакторе) и администратору
  // (в полной панели). Гость и приглашённый по ссылке видят только просмотр.
  const { user } = data.getState();
  if (canEdit(t, user)) {
    const edit = el('a', 'btn btn--primary btn--sm no-print');
    edit.href = data.isAdmin()
      ? `admin.html?id=${encodeURIComponent(t.id)}`
      : `editor.html?id=${encodeURIComponent(t.id)}`;
    edit.appendChild(el('span', null, 'Управлять сеткой'));
    actions.appendChild(edit);
  }
  toolbar.appendChild(actions);
  section.appendChild(toolbar);

  if (!t.bracket) {
    const empty = el('div', 'empty');
    empty.appendChild(icon('bracket'));
    empty.appendChild(el('h3', null, 'Сетка ещё не построена'));
    empty.appendChild(el('p', null, 'Организатор построит её из редактора турнира.'));
    section.appendChild(empty);
    return section;
  }

  const errors = validateBracket(t.bracket);
  if (errors.length) {
    const warn = el('div', 'admin-note');
    warn.textContent = `Данные сетки требуют проверки: ${errors[0]}`;
    section.appendChild(warn);
  }

  const scroll = el('div', 'bracket-scroll');
  const board = el('div', 'bracket');

  for (let round = 0; round < t.bracket.rounds; round += 1) {
    const matches = t.bracket.matches
      .filter((m) => m.round === round)
      .sort((a, b) => a.slot - b.slot);

    const column = el('div', 'bracket-round');
    const title = el('div', 'bracket-round__title');
    title.appendChild(el('b', null, roundName(round, t.bracket.rounds)));
    title.appendChild(el('span', null, `${matches.length} ${plural(matches.length, 'матч', 'матча', 'матчей')}`));
    column.appendChild(title);

    const body = el('div', 'bracket-round__body');
    for (const match of matches) {
      body.appendChild(renderMatch(t, match));
    }
    column.appendChild(body);
    board.appendChild(column);
  }

  scroll.appendChild(board);
  section.appendChild(scroll);
  return section;
}

function legendItem(color, label) {
  const span = el('span');
  const dot = el('i');
  dot.style.background = color;
  span.appendChild(dot);
  span.appendChild(document.createTextNode(label));
  return span;
}

function renderMatch(t, match) {
  const isAdmin = data.isAdmin();
  const clickable = isAdmin && match.status === 'ready' && match.p1 && match.p2;

  const card = el('div', `match match--${match.status}${clickable ? ' match--clickable' : ''}`);
  card.dataset.matchId = match.id;

  const meta = el('div', 'match__meta');
  meta.appendChild(el('span', null, `Матч ${match.slot + 1}`));
  if (match.status === 'finished') meta.appendChild(el('span', null, 'завершён'));
  else if (match.status === 'ready') meta.appendChild(el('span', null, 'готов'));
  else if (match.status === 'bye') meta.appendChild(el('span', null, 'проход'));
  else if (match.status === 'empty') meta.appendChild(el('span', null, 'не сформирован'));
  else meta.appendChild(el('span', null, 'ожидание'));
  card.appendChild(meta);

  // Подсказка, откуда придёт участник: пустая карточка перестаёт выглядеть
  // «сломанной» и объясняет, что результат появится после предыдущих матчей.
  const sourceTop = slotSourceLabel(t.bracket, match.round, match.slot, 1);
  const sourceBottom = slotSourceLabel(t.bracket, match.round, match.slot, 2);

  card.appendChild(playerRow(match.p1, match.score1, match.winner, match.status === 'pending', sourceTop));
  card.appendChild(playerRow(match.p2, match.score2, match.winner, true, sourceBottom));

  if (clickable) {
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `Внести счёт: ${match.p1.name} против ${match.p2.name}`);
    card.addEventListener('click', () => openScoreModal(t, match));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openScoreModal(t, match);
      }
    });
  }

  return card;
}

function playerRow(player, score, winner, dim, hint = '') {
  const row = el('div', 'match__player');
  if (winner && player && winner === player.id) row.classList.add('match__player--win');
  if (!player) {
    row.classList.add('match__player--empty');
    row.appendChild(el('span', 'match__name', hint || (dim ? 'Ожидание' : 'Нет соперника')));
    row.appendChild(el('span', 'match__score', '—'));
    return row;
  }
  row.appendChild(el('span', 'match__name', player.name));
  row.appendChild(el('span', 'match__score', score === null || score === undefined ? '—' : String(score)));
  return row;
}

/* ------------------------------ Участники -------------------------------- */
function renderParticipants(t) {
  const section = el('section', 'section');
  section.appendChild(el('h2', 'section__title', 'Участники'));

  if (!t.participants.length) {
    section.appendChild(el('p', 'section__subtitle', 'Список участников пока пуст.'));
    return section;
  }

  const grid = el('div', 'participants-grid mt-16');
  for (const p of t.participants) {
    const card = el('div', 'participant');
    card.appendChild(el('span', 'participant__seed', `#${p.seed}`));
    const name = el('span', 'participant__name', p.name);
    card.appendChild(name);
    if (p.tag) card.appendChild(el('span', 'participant__tag', p.tag));

    const stats = t.bracket ? participantStats(t.bracket, p.id) : null;
    if (stats) card.title = `Победы: ${stats.wins} · Поражения: ${stats.losses}`;

    grid.appendChild(card);
  }
  section.appendChild(grid);
  return section;
}

/* ------------------------------ Ввод счёта ------------------------------- */
function openScoreModal(t, match) {
  const modal = document.getElementById('score-modal');
  if (!modal) return;

  document.getElementById('score-modal-title').textContent = match.p1.name + ' — ' + match.p2.name;

  const editor = document.getElementById('score-editor');
  editor.replaceChildren();
  editor.dataset.matchId = match.id;

  const rows = [
    { player: match.p1, side: 1, value: match.score1 },
    { player: match.p2, side: 2, value: match.score2 }
  ];

  for (const rowData of rows) {
    const row = el('div', 'score-row');
    row.appendChild(el('span', 'score-row__name', rowData.player.name));
    const input = el('input', 'input');
    input.type = 'number';
    input.min = '0';
    input.max = '99';
    input.step = '1';
    input.inputMode = 'numeric';
    input.value = rowData.value === null ? '' : String(rowData.value);
    input.dataset.side = String(rowData.side);
    input.setAttribute('aria-label', `Счёт ${rowData.player.name}`);
    row.appendChild(input);
    editor.appendChild(row);
  }

  const error = document.getElementById('score-error');
  error.textContent = '';
  error.classList.remove('is-visible');

  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}

async function submitScore(event) {
  event.preventDefault();
  const editor = document.getElementById('score-editor');
  const error = document.getElementById('score-error');
  const matchId = editor.dataset.matchId;

  const inputs = editor.querySelectorAll('input');
  const score1 = inputs[0]?.value;
  const score2 = inputs[1]?.value;

  try {
    const { setScore } = await import('./bracket.js');
    setScore(current.bracket, matchId, score1, score2);
    await data.saveTournament(current);
    document.getElementById('score-modal').classList.remove('is-open');
    document.body.style.overflow = '';
    toast('Счёт сохранён, сетка обновлена', 'success');
    render(current);
  } catch (err) {
    error.textContent = err.message;
    error.classList.add('is-visible');
  }
}

/* ------------------------------ Основной --------------------------------- */
function render(t) {
  current = t;
  const view = document.getElementById('tournament-view');
  if (!view) return;

  document.title = `${t.title} — BracketLab`;
  const crumb = document.getElementById('crumb-title');
  if (crumb) crumb.textContent = t.title;

  view.replaceChildren();
  view.appendChild(renderHero(t));

  const champion = renderChampion(t);
  if (champion) view.appendChild(champion);

  view.appendChild(renderBracket(t));
  view.appendChild(renderParticipants(t));

  const updated = el('p', 'muted mt-24');
  updated.style.fontSize = '12.5px';
  updated.textContent = `Обновлено ${formatDate(t.updatedAt)}`;
  view.appendChild(updated);

  if (canEdit(t, data.getState().user)) {
    const tip = el('div', 'admin-note mt-16 no-print');
    const b = el('b', null, data.isAdmin() ? 'Вы администратор. ' : 'Это ваш турнир. ');
    tip.appendChild(b);
    tip.appendChild(document.createTextNode('Нажмите на матч со статусом «готов», чтобы внести счёт. Отменить результат можно в редакторе турнира.'));
    view.appendChild(tip);
  }
}

function renderNotFound() {
  const view = document.getElementById('tournament-view');
  if (!view) return;
  view.replaceChildren();
  const empty = el('div', 'empty');
  empty.appendChild(icon('alert'));
  empty.appendChild(el('h3', null, 'Турнир не найден'));
  empty.appendChild(el('p', null, 'Возможно, он был удалён, ссылка содержит опечатку или у вас нет доступа к этой сетке.'));
  const link = el('a', 'btn btn--primary btn--sm', 'К каталогу турниров');
  link.href = 'tournaments.html';
  empty.appendChild(link);
  view.appendChild(empty);
}

async function boot() {
  initTheme();
  initBurger();
  initModals();
  await initAuth();
  await data.init();

  const id = getId();
  if (!id) {
    renderNotFound();
    return;
  }

  try {
    await data.seedDemoIfEmpty();
    // Ключ доступа берётся из адресной строки: ссылка, отправленная владельцем,
    // открывает турнир в режиме «по ссылке», а без ключа — уже нет.
    const tournament = await data.getTournament(id, { token: data.tokenFromUrl() });
    if (!tournament) {
      renderNotFound();
      return;
    }
    render(tournament);
  } catch (error) {
    console.error(error);
    toast('Не удалось загрузить турнир', 'error');
    renderNotFound();
  }

  const form = document.getElementById('score-form');
  form?.addEventListener('submit', submitScore);
}

// Скрипт подключён как модуль и может выполниться после события
// DOMContentLoaded. Тогда boot() запускается сразу, иначе приложение
// оставалось бы неинициализированным.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
