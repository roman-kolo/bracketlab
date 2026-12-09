/* ============================================================================
   access.js — правила видимости и владения турнирами.

   Модель доступа (принцип минимальных привилегий):
     • гость        — видит публичные турниры и турниры по ссылке с ключом;
     • пользователь — дополнительно видит все свои турниры;
     • администратор — видит и изменяет всё.

   Совместный доступ устроен по схеме capability URL: владелец включает
   режим «по ссылке», приложение генерирует случайный ключ, и только ссылка
   с этим ключом открывает турнир. Список пользователей и их e-mail при этом
   никому не раскрывается.

   Модуль чистый: не обращается к DOM и хранилищу, поэтому покрыт тестами.
   ========================================================================== */

/** Режимы видимости турнира. */
export const VISIBILITY = {
  PRIVATE: 'private', // только владелец (и администратор)
  LINK: 'link',       // владелец + все, у кого есть ссылка с ключом
  PUBLIC: 'public'    // все, включая гостей
};

/** Роли пользователей. */
export const ROLE = {
  GUEST: 'guest',
  USER: 'user',
  ADMIN: 'admin'
};

/** Допустимые значения видимости. */
const VISIBILITY_VALUES = Object.values(VISIBILITY);

/** Приводит произвольное значение к допустимому режиму видимости. */
export function normalizeVisibility(value) {
  return VISIBILITY_VALUES.includes(value) ? value : VISIBILITY.PRIVATE;
}

/**
 * Генерирует ключ доступа к турниру.
 * 32 шестнадцатеричных символа (128 бит) — перебор неосуществим.
 * Ключ создаётся только криптостойким генератором: предсказуемый ключ
 * равносилен его отсутствию, поэтому Math.random() здесь не применяется.
 */
export function newShareToken() {
  const bytes = new Uint8Array(16);
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('Браузер не поддерживает безопасную генерацию ключей доступа.');
  }
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Роль текущего пользователя по его профилю. */
export function roleOf(user) {
  if (!user || !user.uid) return ROLE.GUEST;
  return user.role === ROLE.ADMIN ? ROLE.ADMIN : ROLE.USER;
}

/** Является ли пользователь владельцем турнира. */
export function isOwner(tournament, user) {
  if (!tournament || !user || !user.uid) return false;
  return Boolean(tournament.ownerId) && tournament.ownerId === user.uid;
}

/** Сравнение ключей за постоянное время — против атак по времени отклика. */
export function safeTokenEqual(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!left || !right || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

/** Совпадает ли ключ из ссылки с ключом турнира. */
export function hasValidToken(tournament, token) {
  if (!tournament || !tournament.shareToken) return false;
  return safeTokenEqual(tournament.shareToken, token);
}

/**
 * Может ли пользователь видеть турнир.
 * @param {object} tournament
 * @param {object|null} user
 * @param {{token?: string}} [context] — ключ из адресной строки
 */
export function canView(tournament, user, context = {}) {
  if (!tournament) return false;

  const role = roleOf(user);
  if (role === ROLE.ADMIN) return true;
  if (isOwner(tournament, user)) return true;

  const visibility = normalizeVisibility(tournament.visibility);
  if (visibility === VISIBILITY.PUBLIC) return true;
  if (visibility === VISIBILITY.LINK) return hasValidToken(tournament, context?.token);
  return false;
}

/**
 * Может ли пользователь изменять турнир.
 * Администратор — всегда, владелец — свой, остальные не могут.
 * Доступ по ссылке даёт только чтение.
 */
export function canEdit(tournament, user) {
  if (!tournament || !user || !user.uid) return false;
  if (roleOf(user) === ROLE.ADMIN) return true;
  return isOwner(tournament, user);
}

/** Может ли пользователь удалить турнир. */
export function canDelete(tournament, user) {
  return canEdit(tournament, user);
}

/** Может ли пользователь менять настройки доступа турнира. */
export function canShare(tournament, user) {
  return canEdit(tournament, user);
}

/** Виден ли турнир в публичном каталоге. */
export function isListed(tournament) {
  return normalizeVisibility(tournament?.visibility) === VISIBILITY.PUBLIC;
}

/**
 * Фильтрует список турниров по правам просмотра.
 * Возвращает новый массив, не изменяя исходный.
 */
export function filterVisible(tournaments, user, context = {}) {
  const list = Array.isArray(tournaments) ? tournaments : [];
  return list.filter((t) => canView(t, user, context));
}

/**
 * Делит турниры на «мои» и «доступные мне».
 * Мои — те, где пользователь владелец; остальные — публичные и по ссылке.
 */
export function splitByOwnership(tournaments, user, context = {}) {
  const visible = filterVisible(tournaments, user, context);
  return {
    mine: visible.filter((t) => isOwner(t, user)),
    others: visible.filter((t) => !isOwner(t, user))
  };
}

/**
 * Проверяет корректность настроек доступа перед сохранением.
 * Возвращает массив сообщений об ошибках (пустой — всё в порядке).
 */
export function validateAccess(tournament) {
  const errors = [];
  if (!tournament || typeof tournament !== 'object') return ['Турнир отсутствует.'];

  const visibility = normalizeVisibility(tournament.visibility);
  if (tournament.visibility && tournament.visibility !== visibility) {
    errors.push('Недопустимый режим видимости.');
  }

  if (visibility === VISIBILITY.LINK) {
    const token = tournament.shareToken;
    if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) {
      errors.push('Для доступа по ссылке нужен корректный ключ.');
    }
  }

  if (tournament.shareToken !== undefined && tournament.shareToken !== null && tournament.shareToken !== '') {
    if (typeof tournament.shareToken !== 'string' || !/^[a-f0-9]{32}$/.test(tournament.shareToken)) {
      errors.push('Ключ доступа имеет неверный формат.');
    }
  }

  return errors;
}

/**
 * Формирует ссылку на турнир.
 * Для режима «по ссылке» добавляет ключ доступа в параметр key.
 * Для приватного турнира ссылка не даёт доступа — только владельцу.
 */
export function shareLink(tournament, origin = '') {
  const base = String(origin || '').replace(/\/$/, '');
  const id = encodeURIComponent(String(tournament?.id || ''));
  const url = `${base}/tournament.html?id=${id}`;

  if (normalizeVisibility(tournament?.visibility) === VISIBILITY.LINK) {
    return `${url}&key=${encodeURIComponent(String(tournament.shareToken || ''))}`;
  }
  return url;
}
