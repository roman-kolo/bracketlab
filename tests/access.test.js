/**
 * Автотесты правил доступа и слоя видимости.
 * Запуск: node tests/access.test.js
 */
import assert from 'node:assert/strict';
import {
  VISIBILITY,
  ROLE,
  normalizeVisibility,
  roleOf,
  isOwner,
  canView,
  canEdit,
  canDelete,
  canShare,
  isListed,
  filterVisible,
  splitByOwnership,
  validateAccess,
  shareLink,
  newShareToken,
  hasValidToken,
  safeTokenEqual
} from '../js/access.js';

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

const TOKEN = 'a'.repeat(32);
const TOKEN2 = 'b'.repeat(32);

const admin = { uid: 'u_admin', email: 'admin@example.com', displayName: 'Admin', role: 'admin' };
const alice = { uid: 'u_alice', email: 'alice@example.com', displayName: 'Alice', role: 'user' };
const bob = { uid: 'u_bob', email: 'bob@example.com', displayName: 'Bob', role: 'user' };
const guest = null;

const makeTournament = (overrides = {}) => ({
  id: 't1',
  title: 'Турнир',
  ownerId: 'u_alice',
  visibility: VISIBILITY.PRIVATE,
  shareToken: '',
  ...overrides
});

console.log('\nНормализация видимости');

test('допустимые значения сохраняются', () => {
  assert.equal(normalizeVisibility('private'), VISIBILITY.PRIVATE);
  assert.equal(normalizeVisibility('link'), VISIBILITY.LINK);
  assert.equal(normalizeVisibility('public'), VISIBILITY.PUBLIC);
});

test('неизвестное значение превращается в private', () => {
  assert.equal(normalizeVisibility('shared'), VISIBILITY.PRIVATE);
  assert.equal(normalizeVisibility(undefined), VISIBILITY.PRIVATE);
  assert.equal(normalizeVisibility(null), VISIBILITY.PRIVATE);
  assert.equal(normalizeVisibility(''), VISIBILITY.PRIVATE);
});

console.log('\nРоли');

test('гость без профиля', () => {
  assert.equal(roleOf(null), ROLE.GUEST);
  assert.equal(roleOf({}), ROLE.GUEST);
});

test('пользователь и администратор', () => {
  assert.equal(roleOf(alice), ROLE.USER);
  assert.equal(roleOf(admin), ROLE.ADMIN);
});

test('неизвестная роль считается пользовательской', () => {
  assert.equal(roleOf({ uid: 'u_x', role: 'superuser' }), ROLE.USER);
});

console.log('\nВладение');

test('владелец определяется по ownerId', () => {
  const t = makeTournament();
  assert.equal(isOwner(t, alice), true);
  assert.equal(isOwner(t, bob), false);
});

test('турнир без владельца не принадлежит никому', () => {
  assert.equal(isOwner(makeTournament({ ownerId: null }), alice), false);
});

console.log('\nПросмотр приватного турнира');

test('владелец видит свой приватный турнир', () => {
  assert.equal(canView(makeTournament(), alice), true);
});

test('другой пользователь не видит приватный турнир', () => {
  assert.equal(canView(makeTournament(), bob), false);
});

test('гость не видит приватный турнир', () => {
  assert.equal(canView(makeTournament(), guest), false);
});

test('администратор видит любой приватный турнир', () => {
  assert.equal(canView(makeTournament(), admin), true);
});

console.log('\nДоступ по ссылке');

test('турнир по ссылке скрыт без ключа', () => {
  const t = makeTournament({ visibility: VISIBILITY.LINK, shareToken: TOKEN });
  assert.equal(canView(t, bob), false);
  assert.equal(canView(t, guest), false);
});

test('верный ключ открывает турнир гостю', () => {
  const t = makeTournament({ visibility: VISIBILITY.LINK, shareToken: TOKEN });
  assert.equal(canView(t, guest, { token: TOKEN }), true);
  assert.equal(canView(t, bob, { token: TOKEN }), true);
});

test('неверный ключ не открывает турнир', () => {
  const t = makeTournament({ visibility: VISIBILITY.LINK, shareToken: TOKEN });
  assert.equal(canView(t, bob, { token: TOKEN2 }), false);
  assert.equal(canView(t, bob, { token: '' }), false);
});

test('ключ другой длины отклоняется', () => {
  const t = makeTournament({ visibility: VISIBILITY.LINK, shareToken: TOKEN });
  assert.equal(hasValidToken(t, TOKEN.slice(0, 31)), false);
});

test('сравнение ключей устойчиво к не-строкам', () => {
  assert.equal(safeTokenEqual(null, TOKEN), false);
  assert.equal(safeTokenEqual(TOKEN, undefined), false);
  assert.equal(safeTokenEqual(TOKEN, TOKEN), true);
});

console.log('\nПубличный турнир');

test('публичный турнир виден всем', () => {
  const t = makeTournament({ visibility: VISIBILITY.PUBLIC });
  assert.equal(canView(t, guest), true);
  assert.equal(canView(t, bob), true);
});

test('публичный турнир попадает в каталог', () => {
  assert.equal(isListed(makeTournament({ visibility: VISIBILITY.PUBLIC })), true);
  assert.equal(isListed(makeTournament({ visibility: VISIBILITY.PRIVATE })), false);
  assert.equal(isListed(makeTournament({ visibility: VISIBILITY.LINK })), false);
});

console.log('\nПрава на изменение');

test('владелец может изменять и удалять', () => {
  const t = makeTournament();
  assert.equal(canEdit(t, alice), true);
  assert.equal(canDelete(t, alice), true);
  assert.equal(canShare(t, alice), true);
});

test('приглашённый по ссылке не может изменять', () => {
  const t = makeTournament({ visibility: VISIBILITY.LINK, shareToken: TOKEN });
  assert.equal(canEdit(t, bob), false);
  assert.equal(canDelete(t, bob), false);
  assert.equal(canShare(t, bob), false);
});

test('администратор может изменять чужой турнир', () => {
  const t = makeTournament();
  assert.equal(canEdit(t, admin), true);
  assert.equal(canDelete(t, admin), true);
});

test('гость не может изменять', () => {
  assert.equal(canEdit(makeTournament(), guest), false);
  assert.equal(canEdit(makeTournament({ visibility: VISIBILITY.PUBLIC }), guest), false);
});

console.log('\nФильтрация списков');

test('filterVisible не меняет исходный массив', () => {
  const list = [
    makeTournament({ id: 'a', visibility: VISIBILITY.PUBLIC }),
    makeTournament({ id: 'b', visibility: VISIBILITY.PRIVATE }),
    makeTournament({ id: 'c', ownerId: 'u_bob' })
  ];
  const snapshot = list.map((t) => t.id);
  const visible = filterVisible(list, alice);
  assert.deepEqual(list.map((t) => t.id), snapshot);
  assert.deepEqual(visible.map((t) => t.id), ['a', 'b']);
});

test('splitByOwnership делит на мои и остальные', () => {
  const list = [
    makeTournament({ id: 'mine', ownerId: 'u_alice' }),
    makeTournament({ id: 'public', ownerId: 'u_bob', visibility: VISIBILITY.PUBLIC })
  ];
  const { mine, others } = splitByOwnership(list, alice);
  assert.deepEqual(mine.map((t) => t.id), ['mine']);
  assert.deepEqual(others.map((t) => t.id), ['public']);
});

test('администратор видит всё в фильтре', () => {
  const list = [
    makeTournament({ id: 'a' }),
    makeTournament({ id: 'b', ownerId: 'u_bob' })
  ];
  assert.equal(filterVisible(list, admin).length, 2);
});

console.log('\nВалидация настроек доступа');

test('корректные настройки проходят проверку', () => {
  assert.deepEqual(validateAccess(makeTournament()), []);
  assert.deepEqual(validateAccess(makeTournament({ visibility: VISIBILITY.PUBLIC })), []);
  assert.deepEqual(
    validateAccess(makeTournament({ visibility: VISIBILITY.LINK, shareToken: TOKEN })),
    []
  );
});

test('режим link без ключа отклоняется', () => {
  const errors = validateAccess(makeTournament({ visibility: VISIBILITY.LINK, shareToken: '' }));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ключ/i);
});

test('ключ неверного формата отклоняется', () => {
  const errors = validateAccess(makeTournament({ visibility: VISIBILITY.LINK, shareToken: 'zzz' }));
  assert.ok(errors.length > 0);
});

test('недопустимый режим видимости отклоняется', () => {
  const errors = validateAccess(makeTournament({ visibility: 'shared' }));
  assert.ok(errors.length > 0);
});

console.log('\nГенерация ключей и ссылок');

test('newShareToken даёт 32 hex-символа', () => {
  const token = newShareToken();
  assert.match(token, /^[a-f0-9]{32}$/);
});

test('ключи не повторяются', () => {
  const set = new Set(Array.from({ length: 50 }, () => newShareToken()));
  assert.equal(set.size, 50);
});

test('ссылка для приватного турнира без ключа', () => {
  const link = shareLink(makeTournament(), 'https://example.com');
  assert.equal(link, 'https://example.com/tournament.html?id=t1');
});

test('ссылка для режима link содержит ключ', () => {
  const t = makeTournament({ visibility: VISIBILITY.LINK, shareToken: TOKEN });
  const link = shareLink(t, 'https://example.com/');
  assert.equal(link, `https://example.com/tournament.html?id=t1&key=${TOKEN}`);
});

console.log('\nИтог');
console.log(`  пройдено: ${passed}`);
if (failed.length) {
  console.log(`  провалено: ${failed.length}`);
  for (const f of failed) console.log(`   - ${f.name}: ${f.error.message}`);
  process.exitCode = 1;
} else {
  console.log('  провалено: 0');
}
