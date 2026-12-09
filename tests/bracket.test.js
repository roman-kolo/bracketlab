/**
 * Автотесты движка турнирной сетки.
 * Запуск: node tests/bracket.test.js
 */
import assert from 'node:assert/strict';
import {
  seedOrder,
  roundCount,
  roundName,
  normalizeSize,
  emptyMatches,
  buildBracket,
  setScore,
  clearScore,
  recalcStatuses,
  progress,
  participantStats,
  validateBracket,
  findChampion,
  slotSourceLabel
} from '../js/bracket.js';

let passed = 0;
const failed = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed.push({ name, error });
    console.log(`  FAIL ${name}: ${error.message}`);
  }
}

const players = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Player ${i + 1}`,
    tag: `P${i + 1}`,
    seed: i + 1
  }));

console.log('\nПосев и размеры сетки');

test('seedOrder(8) даёт классическую схему', () => {
  assert.deepEqual(seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
});

test('seedOrder(4) = [1,4,2,3]', () => {
  assert.deepEqual(seedOrder(4), [1, 4, 2, 3]);
});

test('roundCount: 8 участников — 3 раунда', () => {
  assert.equal(roundCount(8), 3);
});

test('roundName: последний раунд — Финал', () => {
  assert.equal(roundName(2, 3), 'Финал');
  assert.equal(roundName(1, 3), 'Полуфинал');
  assert.equal(roundName(0, 3), 'Четвертьфинал');
});

test('normalizeSize приводит к степени двойки', () => {
  assert.equal(normalizeSize(2), 4);
  assert.equal(normalizeSize(6), 8);
  assert.equal(normalizeSize(12), 16);
  assert.equal(normalizeSize(20), 32);
});

test('emptyMatches: количество матчей = size - 1', () => {
  assert.equal(emptyMatches(8).length, 7);
  assert.equal(emptyMatches(16).length, 15);
  assert.equal(emptyMatches(32).length, 31);
});

console.log('\nПостроение сетки');

test('buildBracket(8): 7 матчей, 3 раунда, сильнейший и слабейший в одной паре', () => {
  const b = buildBracket(players(8));
  assert.equal(b.matches.length, 7);
  assert.equal(b.rounds, 3);
  const first = b.matches.find((m) => m.id === 'r0s0');
  assert.equal(first.p1.name, 'Player 1');
  assert.equal(first.p2.name, 'Player 8');
});

test('buildBracket: все первые матчи готовы к игре', () => {
  const b = buildBracket(players(8));
  const firstRound = b.matches.filter((m) => m.round === 0);
  assert.equal(firstRound.every((m) => m.status === 'ready'), true);
});

test('buildBracket: нечётное число участников даёт технические проходы', () => {
  const b = buildBracket(players(6));
  const byes = b.matches.filter((m) => m.status === 'bye');
  assert.equal(byes.length, 2, 'ожидалось 2 прохода для 6 игроков в сетке на 8');
});

test('buildBracket: при 6 участниках проходы достаются первым сеяным', () => {
  const b = buildBracket(players(6));
  const byes = b.matches.filter((m) => m.status === 'bye');
  assert.equal(byes.length, 2, 'два прохода');
  const winners = byes.map((m) => m.winner).sort();
  assert.deepEqual(winners, ['p1', 'p2'], 'проходы у посевов №1 и №2');
  assert.equal(
    b.matches.filter((m) => m.status === 'empty').length,
    1,
    'пуст только финал, куда участники ещё не дошли'
  );
});

test('buildBracket: все участники размещены ровно один раз', () => {
  const b = buildBracket(players(6));
  const ids = [];
  b.matches
    .filter((m) => m.round === 0)
    .forEach((m) => {
      if (m.p1) ids.push(m.p1.id);
      if (m.p2) ids.push(m.p2.id);
    });
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, 6);
});

test('buildBracket: меньше 2 участников — ошибка', () => {
  assert.throws(() => buildBracket(players(1)), /минимум 2/);
});

test('buildBracket: жеребьёвка не теряет участников', () => {
  const b = buildBracket(players(8), { shuffle: true, random: () => 0.42 });
  const names = new Set();
  b.matches
    .filter((m) => m.round === 0)
    .forEach((m) => {
      if (m.p1) names.add(m.p1.name);
      if (m.p2) names.add(m.p2.name);
    });
  assert.equal(names.size, 8);
});

console.log('\nРезультаты матчей');

test('setScore продвигает победителя в следующий раунд', () => {
  const b = buildBracket(players(4));
  setScore(b, 'r0s0', 2, 1);
  const next = b.matches.find((m) => m.id === 'r1s0');
  assert.equal(next.p1.name, 'Player 1');
  assert.equal(next.status, 'pending', 'второй участник ещё не определён');
});

test('После обоих полуфиналов финал становится готовым', () => {
  const b = buildBracket(players(4));
  setScore(b, 'r0s0', 2, 1);
  assert.equal(b.matches.find((m) => m.id === 'r1s0').status, 'pending');
  setScore(b, 'r0s1', 2, 0);
  const final = b.matches.find((m) => m.id === 'r1s0');
  assert.equal(final.status, 'ready');
  assert.ok(final.p1 && final.p2, 'в финале оба участника');
});

test('setScore: ничья запрещена', () => {
  const b = buildBracket(players(4));
  assert.throws(() => setScore(b, 'r0s0', 1, 1), /ничьей/);
});

test('setScore: отрицательный счёт запрещён', () => {
  const b = buildBracket(players(4));
  assert.throws(() => setScore(b, 'r0s0', -1, 3), /отрицательным/);
});

test('setScore: дробный счёт запрещён', () => {
  const b = buildBracket(players(4));
  assert.throws(() => setScore(b, 'r0s0', 1.5, 3), /целым/);
});

test('setScore: матч без соперника сыграть нельзя', () => {
  const b = buildBracket(players(4));
  assert.throws(() => setScore(b, 'r1s0', 1, 0), /соперник/);
});

test('Полный турнир на 4 участника выявляет чемпиона', () => {
  const b = buildBracket(players(4));
  setScore(b, 'r0s0', 2, 0);
  setScore(b, 'r0s1', 2, 1);
  setScore(b, 'r1s0', 3, 2);
  assert.equal(b.champion, 'p1');
  assert.equal(progress(b), 100);
});

test('Полный турнир на 16 участников корректен', () => {
  const b = buildBracket(players(16));
  for (let round = 0; round < 4; round += 1) {
    const matches = b.matches.filter((m) => m.round === round).sort((a, x) => a.slot - x.slot);
    for (const m of matches) {
      if (m.p1 && m.p2) setScore(b, m.id, 2, 0);
    }
  }
  assert.equal(b.matches.filter((m) => m.status === 'finished').length, 15);
  assert.ok(b.champion, 'чемпион должен определиться');
  assert.equal(validateBracket(b).length, 0);
});

test('Исправление счёта сбрасывает последующие матчи', () => {
  const b = buildBracket(players(4));
  setScore(b, 'r0s0', 2, 0);
  setScore(b, 'r0s1', 2, 1);
  setScore(b, 'r1s0', 3, 2);
  assert.equal(b.champion, 'p1');

  setScore(b, 'r0s0', 0, 2); // победа Player 4
  const next = b.matches.find((m) => m.id === 'r1s0');
  assert.equal(next.p1.name, 'Player 4');
  assert.equal(next.score1, null, 'старый результат должен сброситься');
  assert.equal(b.champion, null);
});

test('clearScore возвращает матч в готовое состояние', () => {
  const b = buildBracket(players(4));
  setScore(b, 'r0s0', 2, 0);
  clearScore(b, 'r0s0');
  const m = b.matches.find((x) => x.id === 'r0s0');
  assert.equal(m.status, 'ready');
  assert.equal(m.winner, null);
  assert.equal(m.score1, null);
});

test('Технический проход автоматически продвигает участника', () => {
  const b = buildBracket(players(6));
  const bye = b.matches.find((m) => m.status === 'bye' && m.round === 0);
  assert.ok(bye, 'должен быть матч-проход');
  assert.ok(bye.winner, 'у прохода есть победитель');

  const next = b.matches.filter((m) => m.round === 1);
  const promoted = next.some((m) => m.p1?.id === bye.winner || m.p2?.id === bye.winner);
  assert.equal(promoted, true, 'победитель прохода должен попасть во второй раунд');
  assert.equal(b.champion, null);
});

console.log('\nСтатистика и целостность');

test('participantStats считает победы и поражения', () => {
  const b = buildBracket(players(4));
  setScore(b, 'r0s0', 2, 0);
  setScore(b, 'r0s1', 2, 1);
  setScore(b, 'r1s0', 3, 2);
  assert.deepEqual(participantStats(b, 'p1'), { wins: 2, losses: 0 });
  assert.deepEqual(participantStats(b, 'p4'), { wins: 0, losses: 1 });
});

test('progress: пустая сетка — 0%', () => {
  const b = buildBracket(players(4));
  assert.equal(progress(b), 0);
});

test('validateBracket: корректная сетка без ошибок', () => {
  const b = buildBracket(players(8));
  assert.deepEqual(validateBracket(b), []);
});

test('validateBracket: ловит повреждённые данные', () => {
  const b = buildBracket(players(8));
  b.matches[0].score1 = -5;
  b.matches[1].status = 'finished';
  b.matches[1].winner = null;
  const errors = validateBracket(b);
  assert.ok(errors.length >= 2);
});

test('validateBracket: не-объект возвращает ошибку', () => {
  assert.equal(validateBracket(null).length, 1);
});

test('findChampion возвращает null до финала', () => {
  const b = buildBracket(players(4));
  assert.equal(findChampion(b), null);
});

test('recalcStatuses идемпотентна', () => {
  const b = buildBracket(players(8));
  setScore(b, 'r0s0', 2, 1);
  const before = JSON.stringify(b.matches);
  recalcStatuses(b);
  assert.equal(JSON.stringify(b.matches), before);
});

test('slotSourceLabel: первый раунд не имеет источника', () => {
  const b = buildBracket(players(8));
  assert.equal(slotSourceLabel(b, 0, 0), '');
});

test('slotSourceLabel: финал ссылается на два полуфинала', () => {
  const b = buildBracket(players(8));
  assert.equal(slotSourceLabel(b, 2, 0), 'Победитель матча 1 и матча 2');
});

test('slotSourceLabel: полуфинал ссылается на свои матчи', () => {
  const b = buildBracket(players(8));
  assert.equal(slotSourceLabel(b, 1, 1), 'Победитель матча 3 и матча 4');
});

test('slotSourceLabel: сторона пары указывает на конкретный матч', () => {
  const b = buildBracket(players(8));
  assert.equal(slotSourceLabel(b, 2, 0, 1), 'Победитель матча 1');
  assert.equal(slotSourceLabel(b, 2, 0, 2), 'Победитель матча 2');
  assert.equal(slotSourceLabel(b, 1, 0, 1), 'Победитель матча 1');
  assert.equal(slotSourceLabel(b, 1, 0, 2), 'Победитель матча 2');
});

test('slotSourceLabel: строки пары не дублируют друг друга', () => {
  const b = buildBracket(players(8));
  assert.notEqual(slotSourceLabel(b, 2, 0, 1), slotSourceLabel(b, 2, 0, 2));
});

test('slotSourceLabel: без сетки возвращает пустую строку', () => {
  assert.equal(slotSourceLabel(null, 1, 0), '');
});

console.log(`\nИтого: ${passed} пройдено, ${failed.length} провалено`);
if (failed.length) {
  for (const f of failed) console.error(f.error);
  process.exit(1);
}
