/* ============================================================================
   panel.js — общая панель управления турнирами.

   Один модуль обслуживает две страницы:
     • admin.html  — панель администратора, видит все турниры;
     • editor.html — редактор владельца, видит только свои турниры.

   Различия вынесены в опции initPanel({ mode, containerId, ... }), поэтому
   логика CRUD, участников, сетки и счёта не дублируется.

   Безопасность:
     • перед каждой операцией проверяются права (canEdit / canShare);
     • данные выводятся только через textContent — защиты от XSS;
     • сетка валидируется перед сохранением;
     • панель администратора требует роль admin, редактор — владение.
   ========================================================================== */

import * as data from './data.js';
import { initAuth } from './auth.js';
import { canEdit, isOwner, VISIBILITY, shareLink } from './access.js';
import { openShare, mountShareModal } from './share.js';
import { el, icon, initTheme, initBurger, initModals, toast, openModal, validateText, plural } from './ui.js';
import {
  buildBracket,
  setScore,
  clearScore,
  roundName,
  progress,
  emptyMatches,
  slotSourceLabel
} from './bracket.js';

const state = {
  items: [],
  current: null,
  options: null,
  bound: false
};

/* ------------------------------ Отрисовка -------------------------------- */
function statusLabel(status) {
  return { draft: 'черновик', active: 'идёт', finished: 'завершён' }[status] || status;
}

/** Статус матча для панели: английские коды не должны утекать в интерфейс. */
function matchStatusLabel(status) {
  return {
    finished: 'завершён',
    ready: 'готов',
    bye: 'проход',
    pending: 'ожидание',
    empty: 'не сформирован'
  }[status] || status;
}

function renderList() {
  const list = document.getElementById('tournament-list');
  if (!list) return;
  list.replaceChildren();

  if (!state.items.length) {
    const empty = el('p', 'muted', state.options.mode === 'admin'
      ? 'Турниров пока нет. Нажмите «Создать».'
      : 'У вас пока нет турниров. Нажмите «Создать».');
    empty.style.fontSize = '13px';
    list.appendChild(empty);
    return;
  }

  for (const t of state.items) {
    const item = el('button', `tournament-item${state.current?.id === t.id ? ' is-active' : ''}`);
    item.type = 'button';

    const titleRow = el('span', 'tournament-item__row');
    titleRow.appendChild(el('span', 'tournament-item__title', t.title));

    // В панели администратора полезно видеть владельца чужого турнира.
    if (state.options.mode === 'admin' && t.ownerName && !isOwner(t, data.getState().user)) {
      titleRow.appendChild(el('span', 'tournament-item__owner', t.ownerName));
    }
    item.appendChild(titleRow);

    item.appendChild(el(
      'span',
      'tournament-item__meta',
      `${t.game} · ${t.participants.length} ${plural(t.participants.length, 'участник', 'участника', 'участников')} · ${statusLabel(t.status)}`
    ));
    item.addEventListener('click', () => selectTournament(t.id));
    list.appendChild(item);
  }
}

function renderEditor() {
  const editor = document.getElementById('editor');
  const empty = document.getElementById('editor-empty');
  if (!editor || !empty) return;

  if (!state.current) {
    editor.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  const t = state.current;
  editor.classList.remove('hidden');
  empty.classList.add('hidden');

  document.getElementById('editor-title').textContent = t.title;
  document.getElementById('editor-id').textContent = `ID: ${t.id}`;

  const viewLink = document.getElementById('editor-view');
  viewLink.href = `tournament.html?id=${encodeURIComponent(t.id)}`;

  document.getElementById('f-title').value = t.title;
  document.getElementById('f-game').value = t.game;
  document.getElementById('f-status').value = t.status;
  document.getElementById('f-description').value = t.description;

  // Настройки доступа показываются только владельцу или администратору:
  // остальным этот блок не нужен и не должен вводить в заблуждение.
  const accessBox = document.getElementById('access-summary');
  if (accessBox) {
    const canManage = canEdit(t, data.getState().user);
    accessBox.classList.toggle('hidden', !canManage);
    if (canManage) {
      const label = {
        [VISIBILITY.PRIVATE]: 'Только я',
        [VISIBILITY.LINK]: 'По ссылке',
        [VISIBILITY.PUBLIC]: 'Публичный'
      }[t.visibility] || 'Только я';
      document.getElementById('access-state').textContent = label;
    }
  }

  renderParticipants();
  renderBracket();
}

function renderParticipants() {
  const body = document.getElementById('participants-body');
  const counter = document.getElementById('participants-count');
  if (!body) return;

  const t = state.current;
  body.replaceChildren();

  if (!t.participants.length) {
    const row = el('tr');
    const cell = el('td', 'muted', 'Участников пока нет');
    cell.colSpan = 4;
    row.appendChild(cell);
    body.appendChild(row);
  } else {
    t.participants.forEach((p, index) => {
      const row = el('tr');
      row.appendChild(el('td', 'mono', String(index + 1)));
      row.appendChild(el('td', null, p.name));
      row.appendChild(el('td', 'muted', p.tag || '—'));

      const actions = el('td');
      const box = el('div', 'table__actions');

      const up = el('button', 'icon-btn');
      up.type = 'button';
      up.title = 'Поднять в посеве';
      up.setAttribute('aria-label', `Поднять ${p.name}`);
      up.textContent = '↑';
      up.disabled = index === 0;
      up.addEventListener('click', () => moveParticipant(index, -1));
      box.appendChild(up);

      const down = el('button', 'icon-btn');
      down.type = 'button';
      down.title = 'Опустить в посеве';
      down.setAttribute('aria-label', `Опустить ${p.name}`);
      down.textContent = '↓';
      down.disabled = index === t.participants.length - 1;
      down.addEventListener('click', () => moveParticipant(index, 1));
      box.appendChild(down);

      const remove = el('button', 'icon-btn icon-btn--danger');
      remove.type = 'button';
      remove.title = 'Удалить участника';
      remove.setAttribute('aria-label', `Удалить ${p.name}`);
      remove.appendChild(icon('trash'));
      remove.addEventListener('click', () => removeParticipant(p.id));
      box.appendChild(remove);

      actions.appendChild(box);
      row.appendChild(actions);
      body.appendChild(row);
    });
  }

  if (counter) counter.textContent = `Всего: ${t.participants.length} из 32`;
}

function renderBracket() {
  const board = document.getElementById('admin-bracket');
  const info = document.getElementById('bracket-info');
  if (!board) return;

  board.replaceChildren();
  const t = state.current;

  if (!t.bracket) {
    if (info) info.textContent = 'Сетка не построена';
    return;
  }

  if (info) info.textContent = `Готовность: ${progress(t.bracket)}%`;

  for (let round = 0; round < t.bracket.rounds; round += 1) {
    const matches = t.bracket.matches.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
    const column = el('div', 'bracket-round');

    const title = el('div', 'bracket-round__title');
    title.appendChild(el('b', null, roundName(round, t.bracket.rounds)));
    title.appendChild(el('span', null, `${matches.length}`));
    column.appendChild(title);

    const body = el('div', 'bracket-round__body');
    for (const match of matches) body.appendChild(renderMatch(match, t.bracket));
    column.appendChild(body);
    board.appendChild(column);
  }
}

function renderMatch(match, bracket) {
  const card = el('div', 'match');
  card.classList.add(`match--${match.status}`);

  const meta = el('div', 'match__meta');
  meta.appendChild(el('span', null, `Матч ${match.slot + 1}`));
  meta.appendChild(el('span', null, matchStatusLabel(match.status)));
  card.appendChild(meta);

  // Пустая карточка объясняет, откуда придёт участник, — иначе выглядит
  // как ошибка вёрстки, а не как матч, который ещё не сформирован.
  const sourceTop = bracket ? slotSourceLabel(bracket, match.round, match.slot, 1) : '';
  const sourceBottom = bracket ? slotSourceLabel(bracket, match.round, match.slot, 2) : '';

  card.appendChild(playerRow(match.p1, match.score1, match.winner, sourceTop));
  card.appendChild(playerRow(match.p2, match.score2, match.winner, sourceBottom));

  const actions = el('div', 'row');
  actions.style.marginTop = '6px';

  if (match.p1 && match.p2) {
    const play = el('button', 'btn btn--ghost btn--sm');
    play.type = 'button';
    play.textContent = match.status === 'finished' ? 'Изменить счёт' : 'Внести счёт';
    play.addEventListener('click', () => openScoreEditor(match));
    actions.appendChild(play);
  }

  if (match.status === 'finished') {
    const reset = el('button', 'btn btn--ghost btn--sm');
    reset.type = 'button';
    reset.textContent = 'Сброс';
    reset.addEventListener('click', () => resetMatch(match.id));
    actions.appendChild(reset);
  }

  if (actions.childElementCount) card.appendChild(actions);
  return card;
}

function playerRow(player, score, winner, hint = '') {
  const row = el('div', 'match__player');
  if (winner && player && winner === player.id) row.classList.add('match__player--win');
  if (!player) {
    row.classList.add('match__player--empty');
    row.appendChild(el('span', 'match__name', hint || '—'));
    row.appendChild(el('span', 'match__score', '—'));
    return row;
  }
  row.appendChild(el('span', 'match__name', player.name));
  row.appendChild(el('span', 'match__score', score ?? '—'));
  return row;
}

/* ------------------------------- Действия -------------------------------- */
async function selectTournament(id) {
  try {
    const t = await data.getTournament(id);
    if (!t) {
      toast('Турнир не найден', 'error');
      return;
    }
    state.current = t;
    renderList();
    renderEditor();
  } catch (error) {
    console.error(error);
    toast('Не удалось открыть турнир', 'error');
  }
}

/** Проверка права на изменение перед любой записью. */
function assertEditable() {
  const t = state.current;
  if (!t) throw new Error('Турнир не выбран.');
  if (!canEdit(t, data.getState().user)) {
    throw new Error('Недостаточно прав для изменения этого турнира.');
  }
  return t;
}

async function createTournament() {
  const draft = {
    id: null,
    title: 'Новый турнир',
    // Дисциплину выбирает пользователь в редакторе, а не получает
    // заранее подставленную чужую игру.
    game: '',
    description: '',
    format: 'Single Elimination',
    status: 'draft',
    maxParticipants: 8,
    visibility: VISIBILITY.PUBLIC,
    shareToken: '',
    participants: [],
    bracket: null
  };
  try {
    const saved = await data.saveTournament(draft);
    state.items.unshift(saved);
    state.current = saved;
    renderList();
    renderEditor();
    toast('Турнир создан', 'success');
    document.getElementById('f-title').focus();
    document.getElementById('f-title').select();
  } catch (error) {
    console.error(error);
    toast(error.message, 'error');
  }
}

async function saveMainForm(event) {
  event.preventDefault();
  const error = document.getElementById('main-error');
  error.classList.remove('is-visible');

  const titleError = validateText(document.getElementById('f-title').value, { min: 3, max: 80, label: 'Название' });
  if (titleError) {
    error.textContent = titleError;
    error.classList.add('is-visible');
    return;
  }

  const gameError = validateText(document.getElementById('f-game').value, { min: 2, max: 40, label: 'Дисциплина' });
  if (gameError) {
    error.textContent = gameError;
    error.classList.add('is-visible');
    document.getElementById('f-game').focus();
    return;
  }

  const patch = {
    title: document.getElementById('f-title').value,
    game: document.getElementById('f-game').value,
    status: document.getElementById('f-status').value,
    description: document.getElementById('f-description').value
  };

  try {
    assertEditable();
    const saved = await data.saveTournament({ ...state.current, ...patch });
    state.current = { ...state.current, ...saved };
    const index = state.items.findIndex((t) => t.id === saved.id);
    if (index >= 0) state.items[index] = { ...state.items[index], ...saved };
    renderList();
    renderEditor();
    toast('Изменения сохранены', 'success');
  } catch (err) {
    console.error(err);
    error.textContent = err.message;
    error.classList.add('is-visible');
  }
}

async function addParticipant(event) {
  event.preventDefault();
  const errorBox = document.getElementById('participant-error');
  errorBox.classList.remove('is-visible');

  const name = document.getElementById('p-name').value;
  const tag = document.getElementById('p-tag').value;

  const nameError = validateText(name, { min: 2, max: 40, label: 'Название' });
  if (nameError) {
    errorBox.textContent = nameError;
    errorBox.classList.add('is-visible');
    return;
  }

  try {
    assertEditable();
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.classList.add('is-visible');
    return;
  }

  const t = state.current;
  if (t.participants.length >= 32) {
    errorBox.textContent = 'Достигнут максимум — 32 участника.';
    errorBox.classList.add('is-visible');
    return;
  }

  if (t.participants.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())) {
    errorBox.textContent = 'Участник с таким названием уже добавлен.';
    errorBox.classList.add('is-visible');
    return;
  }

  const participant = {
    id: `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim(),
    tag: tag.trim().slice(0, 8).toUpperCase(),
    seed: t.participants.length + 1
  };

  t.participants.push(participant);
  await persist();
  document.getElementById('p-name').value = '';
  document.getElementById('p-tag').value = '';
  document.getElementById('p-name').focus();
  toast(`Добавлен участник: ${participant.name}`, 'success', 2200);
}

async function removeParticipant(id) {
  try {
    assertEditable();
  } catch (error) {
    toast(error.message, 'error');
    return;
  }
  const t = state.current;
  t.participants = t.participants.filter((p) => p.id !== id);
  t.participants.forEach((p, index) => {
    p.seed = index + 1;
  });
  await persist();
  toast('Участник удалён', 'info', 1800);
}

async function moveParticipant(index, delta) {
  try {
    assertEditable();
  } catch (error) {
    toast(error.message, 'error');
    return;
  }
  const t = state.current;
  const target = index + delta;
  if (target < 0 || target >= t.participants.length) return;
  [t.participants[index], t.participants[target]] = [t.participants[target], t.participants[index]];
  t.participants.forEach((p, i) => {
    p.seed = i + 1;
  });
  await persist();
}

async function persist() {
  try {
    assertEditable();
    const saved = await data.saveTournament(state.current);
    state.current = { ...state.current, ...saved };
    const index = state.items.findIndex((t) => t.id === saved.id);
    if (index >= 0) state.items[index] = { ...state.items[index], ...saved };
    renderList();
    renderEditor();
  } catch (error) {
    console.error(error);
    toast(error.message, 'error');
  }
}

/* ------------------------------ Построение ------------------------------- */
async function build() {
  let t;
  try {
    t = assertEditable();
  } catch (error) {
    toast(error.message, 'error');
    return;
  }

  if (t.participants.length < 2) {
    toast('Добавьте минимум двух участников', 'error');
    return;
  }

  try {
    t.bracket = buildBracket(t.participants, { shuffle: false });
    t.status = t.status === 'draft' ? 'active' : t.status;
    await persist();
    toast('Сетка построена', 'success');
  } catch (error) {
    console.error(error);
    toast(error.message, 'error');
  }
}

async function resetBracket() {
  const t = state.current;
  if (!t?.bracket) return;
  if (!window.confirm('Сбросить все результаты матчей? Участники сохранятся.')) return;

  try {
    assertEditable();
    t.bracket.matches = emptyMatches(t.bracket.size);
    t.bracket.champion = null;
    t.status = 'active';
    await persist();
    toast('Результаты сброшены', 'info');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function resetMatch(matchId) {
  try {
    assertEditable();
    clearScore(state.current.bracket, matchId);
    await persist();
    toast('Результат матча отменён', 'info', 2000);
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ------------------------------- Счёт ------------------------------------ */
function openScoreEditor(match) {
  const modal = document.getElementById('score-modal');
  if (!modal) return;

  document.getElementById('score-modal-title').textContent = `${match.p1.name} — ${match.p2.name}`;

  const editor = document.getElementById('score-editor');
  editor.replaceChildren();
  editor.dataset.matchId = match.id;

  const rows = [
    { player: match.p1, value: match.score1 },
    { player: match.p2, value: match.score2 }
  ];

  rows.forEach((rowData) => {
    const row = el('div', 'score-row');
    row.appendChild(el('span', 'score-row__name', rowData.player.name));
    const input = el('input', 'input');
    input.type = 'number';
    input.min = '0';
    input.max = '99';
    input.step = '1';
    input.inputMode = 'numeric';
    input.value = rowData.value === null || rowData.value === undefined ? '' : String(rowData.value);
    input.setAttribute('aria-label', `Счёт ${rowData.player.name}`);
    row.appendChild(input);
    editor.appendChild(row);
  });

  const error = document.getElementById('score-error');
  error.textContent = '';
  error.classList.remove('is-visible');

  openModal('score-modal');
}

async function submitScore(event) {
  event.preventDefault();
  const editor = document.getElementById('score-editor');
  const errorBox = document.getElementById('score-error');
  const matchId = editor.dataset.matchId;
  const inputs = editor.querySelectorAll('input');

  try {
    assertEditable();
    setScore(state.current.bracket, matchId, inputs[0].value, inputs[1].value);
    await persist();
    document.getElementById('score-modal').classList.remove('is-open');
    document.body.style.overflow = '';
    toast('Результат сохранён', 'success');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.classList.add('is-visible');
  }
}

async function removeTournament() {
  if (!state.current) return;
  if (!window.confirm(`Удалить турнир «${state.current.title}»? Действие необратимо.`)) return;

  try {
    assertEditable();
    await data.deleteTournament(state.current.id);
    state.items = state.items.filter((t) => t.id !== state.current.id);
    state.current = null;
    renderList();
    renderEditor();
    toast('Турнир удалён', 'info');
  } catch (error) {
    console.error(error);
    toast(error.message, 'error');
  }
}

/* -------------------------------- Доступ --------------------------------- */
function openAccessDialog() {
  const t = state.current;
  if (!t) return;
  openShare(t, {
    onSaved: (saved) => {
      state.current = { ...state.current, ...saved };
      const index = state.items.findIndex((x) => x.id === saved.id);
      if (index >= 0) state.items[index] = { ...state.items[index], ...saved };
      renderList();
      renderEditor();
    }
  });
}

function copyPublicLink() {
  const t = state.current;
  if (!t) return;
  const link = shareLink(t, window.location.origin);
  navigator.clipboard.writeText(link)
    .then(() => toast('Ссылка скопирована', 'success', 1800))
    .catch(() => toast('Не удалось скопировать ссылку', 'error'));
}

/* --------------------------------- Вкладки ------------------------------- */
function bindTabs() {
  const tabs = document.querySelectorAll('.tab');
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => t.classList.toggle('is-active', t === tab));
      document.querySelectorAll('.tab-panel').forEach((panel) => panel.classList.remove('is-active'));
      document.getElementById(`panel-${tab.dataset.tab}`)?.classList.add('is-active');
    });
  });
}

function bindEvents() {
  document.getElementById('new-tournament')?.addEventListener('click', createTournament);
  document.getElementById('main-form')?.addEventListener('submit', saveMainForm);
  document.getElementById('participant-form')?.addEventListener('submit', addParticipant);
  document.getElementById('build-bracket')?.addEventListener('click', build);
  document.getElementById('clear-bracket')?.addEventListener('click', resetBracket);
  document.getElementById('delete-tournament')?.addEventListener('click', removeTournament);
  document.getElementById('score-form')?.addEventListener('submit', submitScore);
  document.getElementById('open-access')?.addEventListener('click', openAccessDialog);
  document.getElementById('copy-public-link')?.addEventListener('click', copyPublicLink);
}

/* --------------------------------- Запуск -------------------------------- */
/**
 * Инициализация панели.
 * @param {{mode: 'admin'|'owner', containerId: string}} options
 */
export async function initPanel(options) {
  state.options = options;

  initTheme();
  initBurger();
  initModals();
  mountShareModal();
  bindTabs();
  await initAuth();
  await data.init();

  if (!state.bound) {
    state.bound = true;
    bindEvents();
  }

  const load = async () => {
    const { user } = data.getState();

    // Панель администратора доступна только администратору.
    if (options.mode === 'admin' && !data.isAdmin()) {
      showGate(user, 'admin');
      return;
    }
    // Редактор владельца доступен любому авторизованному пользователю.
    if (options.mode === 'owner' && !user) {
      showGate(user, 'owner');
      return;
    }

    hideGate();
    try {
      state.items = await data.listTournaments();
      // Владелец работает только со своими турнирами, даже если видит
      // публичные: чужие сетки в редакторе не должны появляться.
      if (options.mode === 'owner') {
        state.items = state.items.filter((t) => isOwner(t, user));
      }
      renderList();

      const requested = new URLSearchParams(window.location.search).get('id');
      const target = requested && state.items.some((t) => t.id === requested)
        ? requested
        : state.items[0]?.id;
      if (target) await selectTournament(target);
      else {
        state.current = null;
        renderEditor();
      }
    } catch (error) {
      console.error(error);
      toast('Не удалось загрузить данные', 'error');
    }
  };

  // Подписка оформляется до первой загрузки: после входа пользователя
  // панель должна открыться без перезагрузки страницы.
  data.onAuthChange(() => {
    const { user } = data.getState();
    if (options.mode === 'admin' && !data.isAdmin()) {
      showGate(user, 'admin');
      return;
    }
    if (options.mode === 'owner' && !user) {
      showGate(user, 'owner');
      return;
    }
    hideGate();
    if (!state.items.length) load();
  });

  await load();
}

function hideGate() {
  document.getElementById('admin-gate')?.classList.add('hidden');
  document.getElementById('admin-app')?.classList.remove('hidden');
}

function showGate(user, mode) {
  document.getElementById('admin-app')?.classList.add('hidden');
  const gate = document.getElementById('admin-gate');
  if (!gate) return;
  gate.classList.remove('hidden');

  const title = document.getElementById('gate-title');
  const text = document.getElementById('gate-text');

  if (mode === 'admin') {
    if (title) title.textContent = user ? 'Недостаточно прав' : 'Нужен вход администратора';
    if (text) {
      text.textContent = user
        ? 'Ваш аккаунт не имеет роли администратора. Войдите под административным аккаунтом.'
        : 'Административная панель доступна только администратору. Войдите, чтобы продолжить.';
    }
  } else {
    if (title) title.textContent = 'Войдите в аккаунт';
    if (text) {
      text.textContent = 'Редактор доступен авторизованным пользователям: здесь отображаются только собственные турниры.';
    }
  }
}
