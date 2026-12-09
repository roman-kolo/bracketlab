/* ============================================================================
   card.js — карточка турнира для витрины и кабинета.

   Модуль намеренно не содержит побочных эффектов: при импорте он ничего
   не запускает и не обращается к DOM страницы. Раньше карточка жила в
   home.js, и импорт из dashboard.js/tournaments.js приводил к повторному
   вызову boot() — из-за этого обработчик переключения темы навешивался
   дважды и кнопка «не работала» (два клика возвращали исходную тему).
   ========================================================================== */

import { el, icon, plural } from './ui.js';
import { progress } from './bracket.js';

const STATUS_LABEL = {
  draft: 'черновик',
  active: 'идёт',
  finished: 'завершён'
};

/** Детерминированный оттенок обложки по идентификатору турнира. */
export function hashHue(text) {
  let hash = 0;
  for (const char of String(text)) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

/** Карточка турнира для витрины и списков. */
export function renderTournamentCard(tournament) {
  const card = el('article', 'tcard');

  const cover = el('div', 'tcard__cover');
  const hue = hashHue(tournament.id || tournament.title);
  cover.style.setProperty('--c1', `hsl(${hue} 85% 60%)`);
  cover.style.setProperty('--c2', `hsl(${(hue + 55) % 360} 85% 48%)`);
  cover.appendChild(el('span', 'tcard__game', tournament.game));

  const status = STATUS_LABEL[tournament.status] || tournament.status;
  cover.appendChild(el('span', `badge badge--${tournament.status}`, status));
  card.appendChild(cover);

  const body = el('div', 'tcard__body');
  body.appendChild(el('h3', 'tcard__title', tournament.title));
  body.appendChild(el('p', 'tcard__desc', tournament.description || 'Описание не указано.'));

  const meta = el('div', 'tcard__meta');

  const players = el('span');
  players.appendChild(icon('users'));
  players.appendChild(document.createTextNode(
    `${tournament.participants.length} ${plural(tournament.participants.length, 'участник', 'участника', 'участников')}`
  ));
  meta.appendChild(players);

  if (tournament.bracket) {
    const rounds = el('span');
    rounds.appendChild(icon('bracket'));
    rounds.appendChild(document.createTextNode(
      `${tournament.bracket.rounds} ${plural(tournament.bracket.rounds, 'раунд', 'раунда', 'раундов')}`
    ));
    meta.appendChild(rounds);
  }

  body.appendChild(meta);

  const percent = tournament.bracket ? progress(tournament.bracket) : 0;
  const bar = el('div', 'progress');
  const fill = el('span');
  fill.style.width = `${percent}%`;
  bar.appendChild(fill);
  body.appendChild(bar);

  const foot = el('div', 'tcard__foot');
  foot.appendChild(el(
    'span',
    'tcard__progress-label',
    tournament.bracket ? `готово ${percent}%` : 'сетка не построена'
  ));

  const link = el('a', 'btn btn--ghost btn--sm', 'Открыть →');
  link.href = `tournament.html?id=${encodeURIComponent(tournament.id)}`;
  foot.appendChild(link);
  body.appendChild(foot);

  card.appendChild(body);

  // Вся карточка кликабельна: попасть по кнопке на телефоне проще,
  // чем целиться в маленькую ссылку.
  const href = `tournament.html?id=${encodeURIComponent(tournament.id)}`;
  card.addEventListener('click', (event) => {
    if (event.target.closest('a, button')) return;
    window.location.href = href;
  });
  card.tabIndex = 0;
  card.setAttribute('role', 'link');
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      window.location.href = href;
    }
  });

  return card;
}
