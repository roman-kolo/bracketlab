/* ============================================================================
   bracket.js — движок турнирной сетки (Single Elimination).
   Чистые функции без побочных эффектов: удобно тестировать и переиспользовать.
   ========================================================================== */

/**
 * Порядок сеяных для сетки заданного размера.
 * Классическая схема: сильнейший играет со слабейшим, пары разводятся
 * так, чтобы фавориты встретились как можно позже.
 * Для 8 участников: [1, 8, 4, 5, 2, 7, 3, 6].
 */
export function seedOrder(size) {
  let order = [1, 2];
  while (order.length < size) {
    const next = [];
    const total = order.length * 2 + 1;
    for (const seed of order) {
      next.push(seed, total - seed);
    }
    order = next;
  }
  return order;
}

/** Количество раундов для сетки (log2). */
export function roundCount(size) {
  return Math.log2(size);
}

/** Название раунда по индексу и общему числу раундов. */
export function roundName(round, totalRounds) {
  const left = totalRounds - round;
  if (left === 1) return 'Финал';
  if (left === 2) return 'Полуфинал';
  if (left === 3) return 'Четвертьфинал';
  return `1/${2 ** (left - 1)} финала`;
}

/** Ближайший допустимый размер сетки (4, 8, 16, 32). */
export function normalizeSize(count) {
  if (count <= 4) return 4;
  if (count <= 8) return 8;
  if (count <= 16) return 16;
  return 32;
}

/**
 * Криптостойкое случайное число в диапазоне [0, 1).
 * Жеребьёвка определяет сетку турнира, поэтому предсказуемый генератор
 * позволяет заранее рассчитать расстановку. Math.random() здесь не годится.
 */
export function secureRandom() {
  const bytes = new Uint32Array(1);
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('Браузер не поддерживает безопасную жеребьёвку.');
  }
  globalThis.crypto.getRandomValues(bytes);
  return bytes[0] / 4294967296;
}

/** Перемешивание Фишера–Йетса (для жеребьёвки). */
export function shuffle(array, random = secureRandom) {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Создаёт пустые матчи для всех раундов.
 * Матч: { round, slot, p1, p2, score1, score2, winner, status }
 * status: 'pending' | 'ready' | 'finished' | 'bye'
 */
export function emptyMatches(size) {
  const rounds = roundCount(size);
  const matches = [];
  for (let round = 0; round < rounds; round += 1) {
    const count = size / 2 ** (round + 1);
    for (let slot = 0; slot < count; slot += 1) {
      matches.push({
        id: `r${round}s${slot}`,
        round,
        slot,
        p1: null,
        p2: null,
        score1: null,
        score2: null,
        winner: null,
        status: 'pending'
      });
    }
  }
  return matches;
}

/**
 * Собирает сетку из списка участников.
 * @param {Array<{id:string,name:string,tag?:string,seed?:number}>} participants
 * @param {{shuffle?: boolean, random?: Function}} options
 */
export function buildBracket(participants, options = {}) {
  const { shuffle: doShuffle = false, random = secureRandom } = options;
  if (!Array.isArray(participants) || participants.length < 2) {
    throw new Error('Для построения сетки нужно минимум 2 участника.');
  }

  const size = normalizeSize(participants.length);
  const rounds = roundCount(size);
  const matches = emptyMatches(size);

  // Раскладка участников по слотам согласно порядку сеяных.
  const order = seedOrder(size);
  let list;
  if (doShuffle) {
    list = shuffle(participants, random);
  } else {
    list = [...participants].sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999));
  }

  // Слоты сетки (позиции в первом раунде).
  const slots = new Array(size).fill(null);
  order.forEach((seed, index) => {
    const participant = list[seed - 1];
    if (participant) slots[index] = { id: participant.id, name: participant.name, tag: participant.tag || '' };
  });

  // Первый раунд: заполняем пары.
  const firstRound = matches.filter((m) => m.round === 0);
  firstRound.forEach((match, index) => {
    match.p1 = slots[index * 2];
    match.p2 = slots[index * 2 + 1];
  });

  const bracket = { size, rounds, matches };
  recalcStatuses(bracket);
  return bracket;
}

/** Возвращает запись участника-победителя матча. */
function winnerEntry(match) {
  if (!match?.winner) return null;
  if (match.p1?.id === match.winner) return { ...match.p1 };
  if (match.p2?.id === match.winner) return { ...match.p2 };
  return null;
}

/** Совпадают ли записи участников (по id и имени). */
function sameEntry(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.id === b.id && a.name === b.name;
}

/** Матч уже не может изменить участников (сыгран или структурно пуст). */
function isResolved(match) {
  return Boolean(match) && ['finished', 'bye', 'empty'].includes(match.status);
}

/**
 * Пересчитывает статусы всей сетки снизу вверх.
 * Участники следующих раундов выводятся из результатов предыдущих,
 * поэтому функция идемпотентна и восстанавливает корректное состояние
 * даже из частично повреждённых данных.
 */
export function recalcStatuses(bracket) {
  const { matches, rounds } = bracket;
  const byRound = Array.from({ length: rounds }, (_, r) =>
    matches.filter((m) => m.round === r).sort((a, b) => a.slot - b.slot)
  );

  // Может ли структурный слот дать хотя бы одного участника.
  const memo = new Map();
  function canProduce(round, slot) {
    const key = `${round}:${slot}`;
    if (memo.has(key)) return memo.get(key);
    let result;
    if (round === 0) {
      const match = byRound[0][slot];
      result = Boolean(match?.p1 || match?.p2);
    } else {
      result = canProduce(round - 1, slot * 2) || canProduce(round - 1, slot * 2 + 1);
    }
    memo.set(key, result);
    return result;
  }

  for (let round = 0; round < rounds; round += 1) {
    for (const match of byRound[round]) {
      if (round > 0) {
        const feederA = byRound[round - 1][match.slot * 2];
        const feederB = byRound[round - 1][match.slot * 2 + 1];

        const nextP1 = isResolved(feederA) ? winnerEntry(feederA) : null;
        const nextP2 = isResolved(feederB) ? winnerEntry(feederB) : null;

        if (!sameEntry(match.p1, nextP1) || !sameEntry(match.p2, nextP2)) {
          match.p1 = nextP1;
          match.p2 = nextP2;
          match.score1 = null;
          match.score2 = null;
          match.winner = null;
          match.status = 'pending';
        }
      }

      // Статус по фактическому составу пары.
      if (match.p1 && match.p2) {
        if (match.winner === match.p1.id || match.winner === match.p2.id) {
          match.status = 'finished';
        } else {
          match.winner = null;
          match.score1 = null;
          match.score2 = null;
          match.status = 'ready';
        }
      } else if (match.p1 || match.p2) {
        const opponentPossible =
          round > 0
            ? canProduce(round - 1, match.slot * 2 + (match.p1 ? 1 : 0))
            : Boolean(byRound[0][match.slot]?.p1 && byRound[0][match.slot]?.p2);

        if (opponentPossible) {
          // Соперник ещё определяется в предыдущем раунде — ждём.
          match.winner = null;
          match.score1 = null;
          match.score2 = null;
          match.status = 'pending';
        } else {
          // Соперника не будет: технический проход.
          match.winner = match.p1?.id ?? match.p2?.id ?? null;
          match.score1 = null;
          match.score2 = null;
          match.status = 'bye';
        }
      } else {
        match.winner = null;
        match.score1 = null;
        match.score2 = null;
        match.status = 'empty';
      }
    }
  }

  bracket.champion = findChampion(bracket);
  return bracket;
}

/** Победитель турнира (или null, если финал ещё не сыгран). */export function findChampion(bracket) {
  const final = bracket.matches.find((m) => m.round === bracket.rounds - 1);
  if (!final || final.status !== 'finished') return null;
  if (!final.p1 || !final.p2) return final.winner ? final.winner : null;
  return final.winner;
}

/**
 * Откуда в слот матча придёт участник. Нужна для подсказки в пустых
 * карточках: вместо безликого «—» пользователь видит, кого ждёт.
 *
 * @param {object} bracket
 * @param {number} round — номер раунда матча
 * @param {number} slot  — позиция матча в раунде
 * @param {1|2} [side]   — какая строка пары: 1 — верхняя, 2 — нижняя.
 *                         Без указания стороны возвращается общий текст.
 * @returns {string} например «Победитель матча 3» или пустая строка
 */
export function slotSourceLabel(bracket, round, slot, side) {
  if (!bracket || round <= 0) return '';

  const feederSlot = side === 2 ? slot * 2 + 1 : side === 1 ? slot * 2 : null;
  const feeders = bracket.matches
    .filter((m) => m.round === round - 1
      && (feederSlot !== null ? m.slot === feederSlot : (m.slot === slot * 2 || m.slot === slot * 2 + 1)))
    .sort((a, b) => a.slot - b.slot);

  if (!feeders.length) return '';
  if (feeders.length === 1) return `Победитель матча ${feeders[0].slot + 1}`;
  return `Победитель матча ${feeders[0].slot + 1} и матча ${feeders[1].slot + 1}`;
}
/**
 * Записывает счёт матча. Счёт должен быть неотрицательным целым,
 * ничья недопустима (в плей-офф всегда есть победитель).
 */
export function setScore(bracket, matchId, score1, score2) {
  const match = bracket.matches.find((m) => m.id === matchId);
  if (!match) throw new Error('Матч не найден.');
  if (!match.p1 || !match.p2) throw new Error('Нельзя сыграть матч, где не определён соперник.');

  const s1 = Number(score1);
  const s2 = Number(score2);

  if (!Number.isInteger(s1) || !Number.isInteger(s2)) throw new Error('Счёт должен быть целым числом.');
  if (s1 < 0 || s2 < 0) throw new Error('Счёт не может быть отрицательным.');
  if (s1 > 99 || s2 > 99) throw new Error('Слишком большой счёт.');
  if (s1 === s2) throw new Error('В плей-офф не бывает ничьей: укажите победителя.');

  match.score1 = s1;
  match.score2 = s2;
  match.winner = s1 > s2 ? match.p1.id : match.p2.id;
  match.status = 'finished';

  // Последующие матчи пересчитываются снизу вверх от фактических результатов.
  recalcStatuses(bracket);
  return bracket;
}

/** Убирает результат матча. */
export function clearScore(bracket, matchId) {
  const match = bracket.matches.find((m) => m.id === matchId);
  if (!match) throw new Error('Матч не найден.');
  match.score1 = null;
  match.score2 = null;
  match.winner = null;
  match.status = match.p1 && match.p2 ? 'ready' : 'pending';
  recalcStatuses(bracket);
  return bracket;
}

/** Прогресс турнира: доля сыгранных матчей среди тех, где есть оба игрока. */
export function progress(bracket) {
  const playable = bracket.matches.filter((m) => m.p1 && m.p2);
  if (!playable.length) return 0;
  const done = playable.filter((m) => m.status === 'finished').length;
  return Math.round((done / playable.length) * 100);
}

/** Статистика участника: победы и поражения. */
export function participantStats(bracket, participantId) {
  let wins = 0;
  let losses = 0;
  for (const match of bracket.matches) {
    if (match.status !== 'finished' || !match.winner) continue;
    const isP1 = match.p1?.id === participantId;
    const isP2 = match.p2?.id === participantId;
    if (!isP1 && !isP2) continue;
    if (match.winner === participantId) wins += 1;
    else losses += 1;
  }
  return { wins, losses };
}

/**
 * Проверка целостности сетки — используется в тестах и при загрузке
 * данных из внешнего источника (защита от повреждённых данных).
 */
export function validateBracket(bracket) {
  const errors = [];
  if (!bracket || !Array.isArray(bracket.matches)) {
    return ['Сетка отсутствует или повреждена.'];
  }
  const { size, rounds, matches } = bracket;
  if (![4, 8, 16, 32].includes(size)) errors.push('Недопустимый размер сетки.');
  if (matches.length !== size - 1) errors.push('Неверное количество матчей.');

  for (const match of matches) {
    if (match.round < 0 || match.round >= rounds) errors.push(`Матч ${match.id}: неверный раунд.`);
    if (match.score1 !== null && (!Number.isInteger(match.score1) || match.score1 < 0)) {
      errors.push(`Матч ${match.id}: некорректный счёт.`);
    }
    if (match.score2 !== null && (!Number.isInteger(match.score2) || match.score2 < 0)) {
      errors.push(`Матч ${match.id}: некорректный счёт.`);
    }
    if (match.status === 'finished' && !match.winner) {
      errors.push(`Матч ${match.id}: завершён без победителя.`);
    }
  }
  return errors;
}
