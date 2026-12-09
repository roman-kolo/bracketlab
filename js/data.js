/* ============================================================================
   data.js — слой доступа к данным.
   Поддерживает два режима:
     • Firebase (Firestore + Auth) — основной;
     • Local (localStorage) — резервный, если Firebase недоступен.
   Наружу отдаёт единый API, поэтому остальной код не знает о режиме.
   ========================================================================== */

import { firebaseConfig, FORCE_LOCAL_MODE, ADMIN_UIDS } from './firebase-config.js';
import { validateBracket } from './bracket.js';import {
  VISIBILITY,
  normalizeVisibility,
  canView,
  canEdit,
  isOwner,
  isListed,
  validateAccess,
  newShareToken
} from './access.js';

/**
 * Данные единственного администратора подключаются необязательным модулем
 * admin.local.js (добавлен в .gitignore и не публикуется). Загрузка выполняется
 * лениво внутри init(), чтобы не блокировать вычисление модуля: top-level await
 * здесь недопустим, иначе обработчик DOMContentLoaded регистрируется слишком
 * поздно и приложение не запускается.
 */
let ADMIN_ACCOUNT = null;
let adminConfigLoaded = false;

/** Ключ API Firebase: хранится отдельно от публичного конфига. */
let FIREBASE_API_KEY = '';

/**
 * Загружает ключ API из необязательного файла js/firebase-key.js.
 *
 * В репозитории этого файла нет: локально его создаёт разработчик из
 * firebase-key.example.js, а на GitHub Pages он подставляется при деплое из
 * секрета репозитория (FIREBASE_API_KEY). Если файла нет, ключ остаётся
 * пустым — приложение честно работает в локальном демо-режиме и не
 * обращается к облаку.
 */
async function loadApiKey() {
  if (FIREBASE_API_KEY) return FIREBASE_API_KEY;
  try {
    const mod = await import('./firebase-key.js');
    FIREBASE_API_KEY = String(mod.FIREBASE_API_KEY || '');
  } catch {
    FIREBASE_API_KEY = '';
  }
  return FIREBASE_API_KEY;
}


/** Локальный запуск: только здесь может существовать непубличный конфиг. */
function canLoadLocalAdmin() {
  if (location.protocol === 'file:') return true;
  return ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
}

async function loadAdminConfig() {
  if (adminConfigLoaded) return;
  adminConfigLoaded = true;
  // На публичном домене файла admin.local.js заведомо нет. Проверка хоста
  // исключает лишний запрос и ошибку 404 в консоли опубликованной сборки.
  if (!canLoadLocalAdmin()) return;
  try {
    const mod = await import('./admin.local.js');
    if (mod.ADMIN_ACCOUNT?.email) ADMIN_ACCOUNT = mod.ADMIN_ACCOUNT;
  } catch {
    // Файла нет — администратор задаётся публичным UID или Firestore.
  }
}

/** Является ли e-mail адресом единственного администратора. */
function isAdminEmail(email) {
  if (!ADMIN_ACCOUNT) return false;
  return String(email || '').toLowerCase() === ADMIN_ACCOUNT.email.toLowerCase();
}

/** UID из публичного списка администраторов (сам UID не является секретом). */
function isAdminUid(value) {
  const id = String(value || '');
  return Array.isArray(ADMIN_UIDS) && ADMIN_UIDS.includes(id);
}

const VERSION = '11.6.0';
const CDN = `https://www.gstatic.com/firebasejs/${VERSION}`;

const LS_KEYS = {
  tournaments: 'bracketlab:tournaments',
  session: 'bracketlab:session',
  users: 'bracketlab:users'
};

/**
 * Сессия локального режима живёт в sessionStorage: она действует только
 * в текущей вкладке и не остаётся в долговременном хранилище. Данные
 * Firebase здесь не сохраняются вовсе — их хранит SDK в IndexedDB.
 */
const SESSION_STORE = 'sessionStorage';

/** Максимум документов, читаемых одним запросом списка. */
const FIRESTORE_QUERY_LIMIT = 100;

const state = {
  mode: 'local',        // 'firebase' | 'local'
  app: null,
  db: null,
  auth: null,
  sdk: null,            // лениво загруженные функции Firestore/Auth
  user: null,           // { uid, displayName, role } — пользователь интерфейса
  ready: false
};

/**
 * Личность локального режима. Хранится отдельно от state.user: в облачном
 * режиме state.user описывает пользователя Firebase, и его идентификатор
 * не должен попадать в локальное хранилище. Поэтому все записи в
 * localStorage выполняются только от имени localIdentity, которая берётся
 * исключительно из локальной сессии или локальной регистрации.
 */
let localIdentity = null;

const listeners = new Set();

/* ------------------------------- Утилиты --------------------------------- */
/**
 * Генерирует идентификатор на криптостойком генераторе.
 * Math.random() для идентификаторов и ключей доступа не используется:
 * его последовательность предсказуема и не подходит для безопасности.
 */
export function newId(prefix = 'id') {
  const bytes = new Uint8Array(8);
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('Браузер не поддерживает безопасную генерацию идентификаторов.');
  }
  globalThis.crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${suffix}`;
}

function uid(prefix = 'id') {
  return newId(prefix);
}

function nowIso() {
  return new Date().toISOString();
}

function clone(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function readLS(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLS(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn('Не удалось сохранить данные локально:', e);
  }
}

/* ----------------------------- Сессия ------------------------------------ */
/**
 * Сессия локального режима хранится в sessionStorage: она действует только
 * в текущей вкладке и исчезает при её закрытии, не оставаясь в долговременном
 * хранилище. E-mail в сессии не сохраняется — только UID, отображаемое имя
 * и роль, которые нужны интерфейсу.
 */
function readSessionStore() {
  try {
    const raw = sessionStorage.getItem(LS_KEYS.session);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeSessionStore(session) {
  try {
    sessionStorage.setItem(LS_KEYS.session, JSON.stringify(session));
  } catch (e) {
    console.warn('Не удалось сохранить сессию:', e);
  }
}

function clearSessionStore() {
  try {
    sessionStorage.removeItem(LS_KEYS.session);
  } catch {
    // Приватный режим браузера может запрещать запись — это не критично.
  }
  // Записи прежних версий, где сессия лежала в localStorage, удаляются.
  try {
    localStorage.removeItem(LS_KEYS.session);
  } catch {
    // см. выше
  }
}

/**
 * Читает текущую сессию. Данные Firebase Authentication здесь не хранятся:
 * SDK сам восстанавливает вход из IndexedDB. Если в localStorage осталась
 * запись прежней версии, она удаляется.
 */
function readSession() {
  try {
    if (localStorage.getItem(LS_KEYS.session) !== null) {
      localStorage.removeItem(LS_KEYS.session);
    }
  } catch {
    // Приватный режим браузера может запрещать запись — это не критично.
  }
  return readSessionStore();
}

/**
 * Приводит сессию к личности локального режима. Значение используется
 * только для записей в localStorage и никогда не берётся из ответа Firebase.
 */
function toLocalIdentity(session) {
  if (!session?.uid) return null;
  return { uid: session.uid, displayName: session.displayName || 'Игрок' };
}

/**
 * Читает локальную сессию и одновременно обновляет localIdentity.
 * Это единственный путь, которым локальная личность попадает в state и в
 * localIdentity: и локальная сессия, и локальная регистрация хранятся в
 * localStorage, поэтому данные Firebase в локальные записи не попадают.
 */
function restoreLocalSession() {
  const session = readSession();
  localIdentity = toLocalIdentity(session);
  return session;
}

/**
 * Нормализует пользовательскую строку: убирает управляющие символы,
 * схлопывает пробелы и ограничивает длину. Экранирование не требуется —
 * весь вывод выполняется через textContent.
 */
export function sanitizeString(value, max = 200) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/* ------------------------ Хеширование паролей ---------------------------- */
/**
 * Пароли в локальном режиме не хранятся в открытом виде:
 * используется PBKDF2-HMAC-SHA256 со случайной солью.
 */
const PBKDF2_ITERATIONS = 150000;
const PBKDF2_KEYLEN = 32;

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function randomSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/** Сравнение строк за постоянное время — против атак по времени отклика. */
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function pbkdf2(password, salt, iterations) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits'
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(salt), iterations, hash: 'SHA-256' },
    key,
    PBKDF2_KEYLEN * 8
  );
  return bytesToHex(new Uint8Array(bits));
}

/** Возвращает строку pbkdf2$<итерации>$<соль>$<хеш>. */
async function hashPassword(password) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Браузер не поддерживает безопасное хеширование паролей.');
  }
  const salt = randomSalt();
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt}$${hash}`;
}

async function verifyPassword(password, stored) {
  const value = String(stored || '');
  if (value.startsWith('pbkdf2$')) {
    const parts = value.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]) || PBKDF2_ITERATIONS;
    const actual = await pbkdf2(password, parts[2], iterations);
    return timingSafeEqual(actual, parts[3]);
  }
  return false;
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn(getState());
    } catch (e) {
      console.error(e);
    }
  });
}

export function onAuthChange(callback) {
  listeners.add(callback);
  callback(getState());
  return () => listeners.delete(callback);
}

export function getState() {
  return { mode: state.mode, user: state.user ? { ...state.user } : null, ready: state.ready };
}

/* --------------------------- Инициализация ------------------------------- */
/**
 * Пытается подключиться к Firebase. Если SDK не загрузился
 * (нет сети, блокировка CDN) — переключается в локальный режим.
 */
export async function init() {
  await loadAdminConfig();
  const apiKey = await loadApiKey();

  if (FORCE_LOCAL_MODE) {
    state.mode = 'local';
    state.user = restoreLocalSession();
    state.ready = true;
    await seedDemoIfEmpty();
    notify();
    return getState();
  }

  // Без ключа API облачный режим недоступен: Firebase не сможет выполнить
  // ни один запрос. Это нормальная ситуация для публичной сборки без
  // секрета — приложение работает в локальном демо-режиме.
  if (!apiKey) {
    console.debug('Ключ Firebase не задан, включён локальный режим.');
    state.mode = 'local';
    state.user = restoreLocalSession();
    state.ready = true;
    await seedDemoIfEmpty();
    notify();
    return getState();
  }

  // Если облако уже подтвердило недоступность в этой сессии браузера,
  // повторная проверка не выполняется: переходы между страницами
  // не должны тратить время на заведомо неудачный запрос.
  let cloudUnavailable = false;
  try {
    cloudUnavailable = sessionStorage.getItem('bracketlab:cloud-offline') === '1';
  } catch {
    cloudUnavailable = false;
  }

  if (cloudUnavailable) {
    state.mode = 'local';
    state.user = restoreLocalSession();
    state.ready = true;
    await seedDemoIfEmpty();
    notify();
    return getState();
  }

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import(`${CDN}/firebase-app.js`),
      import(`${CDN}/firebase-auth.js`),
      import(`${CDN}/firebase-firestore.js`)
    ]);

    state.app = appMod.initializeApp({ ...firebaseConfig, apiKey });
    state.auth = authMod.getAuth(state.app);
    state.db = fsMod.getFirestore(state.app);
    state.sdk = { auth: authMod, fs: fsMod };
    state.mode = 'firebase';

    // Проверка доступа к данным: если правила Firestore закрыты,
    // приложение переключается в локальный режим вместо пустого экрана.
    // Запрос намеренно совпадает с разрешённым правилами: гость может читать
    // публичные турниры, поэтому успешный ответ означает рабочий канал.
    // Сообщение выводится через console.debug: это ожидаемый сценарий
    // (демонстрация без облака), а не ошибка приложения.
    try {
      await fsMod.getDocs(fsMod.query(
        fsMod.collection(state.db, 'tournaments'),
        fsMod.where('visibility', '==', 'public'),
        fsMod.limit(1)
      ));
    } catch (probeError) {
      const code = String(probeError?.code || '');
      if (code.includes('permission-denied') || code.includes('unavailable')) {
        console.debug('Firestore недоступен для чтения, включён локальный режим:', code);
        state.mode = 'local';
      }
    }

    // Слушатель Firebase действует только в облачном режиме. В локальном
    // режиме личность Firebase не используется вообще: её идентификатор не
    // должен попадать ни в локальную сессию, ни в локальные турниры.
    // Токены SDK хранит сам в IndexedDB, поэтому дублировать их не нужно.
    authMod.onAuthStateChanged(state.auth, async (fbUser) => {
      if (state.mode !== 'firebase') {
        state.user = restoreLocalSession();
        state.ready = true;
        notify();
        return;
      }

      if (fbUser) {
        let profile = null;
        try {
          const snap = await fsMod.getDoc(fsMod.doc(state.db, 'users', fbUser.uid));
          profile = snap.exists() ? snap.data() : null;
        } catch (e) {
          console.warn('Профиль пользователя недоступен:', e);
        }
        const email = (fbUser.email || '').toLowerCase();
        const role = (isAdminUid(fbUser.uid) || isAdminEmail(email))
          ? 'admin'
          : profile?.role === 'admin' ? 'admin' : 'user';

        state.user = {
          uid: fbUser.uid,
          displayName: profile?.displayName || fbUser.displayName || 'Игрок',
          role,
          source: 'firebase'
        };
      } else {
        state.user = null;
      }
      state.ready = true;
      notify();
    });
  } catch (error) {
    console.warn('Firebase недоступен, включён локальный режим:', error);
    state.mode = 'local';
    state.user = restoreLocalSession();
    state.ready = true;
    notify();
  }

  // Демонстрационные данные и тестовый администратор нужны до первой
  // проверки прав, поэтому готовим их сразу после выбора режима.
  if (state.mode === 'local') {
    if (!state.user) state.user = restoreLocalSession();
    state.ready = true;
    await seedDemoIfEmpty();
    notify();
  }

  return getState();
}

/* --------------------------- Аутентификация ------------------------------ */
export async function register({ email, password, displayName }) {
  const cleanEmail = sanitizeString(email, 120).toLowerCase();
  const cleanName = sanitizeString(displayName, 40);
  const cleanPassword = String(password || '');

  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(cleanEmail)) throw new Error('Некорректный e-mail.');
  if (cleanName.length < 2) throw new Error('Имя должно содержать минимум 2 символа.');
  if (cleanPassword.length < 8) throw new Error('Пароль должен содержать минимум 8 символов.');
  if (!/[a-zа-я]/i.test(cleanPassword) || !/\d/.test(cleanPassword)) {
    throw new Error('Пароль должен содержать буквы и хотя бы одну цифру.');
  }

  if (state.mode === 'firebase') {
    const { createUserWithEmailAndPassword, updateProfile } = state.sdk.auth;
    const fs = state.sdk.fs;
    const cred = await createUserWithEmailAndPassword(state.auth, cleanEmail, cleanPassword);
    await updateProfile(cred.user, { displayName: cleanName });
    try {
      // Клиент всегда создаёт профиль с ролью 'user': правила Firestore
      // не позволяют выдать себе роль администратора из браузера.
      // Администратор определяется по UID, а не по полю профиля.
      await fs.setDoc(fs.doc(state.db, 'users', cred.user.uid), {
        email: cleanEmail,
        displayName: cleanName,
        role: 'user',
        createdAt: fs.serverTimestamp()
      });
    } catch (e) {
      console.warn('Не удалось сохранить профиль:', e);
    }
    return;
  }

  const users = readLS(LS_KEYS.users, []);
  if (users.some((u) => u.email === cleanEmail)) {
    throw new Error('Пользователь с таким e-mail уже зарегистрирован.');
  }
  const passwordHash = await hashPassword(cleanPassword);
  const user = {
    uid: uid('u'),
    email: cleanEmail,
    displayName: cleanName,
    passwordHash,
    role: isAdminEmail(cleanEmail) ? 'admin' : 'user'
  };
  users.push(user);
  writeLS(LS_KEYS.users, users);

  const session = {
    uid: user.uid,
    displayName: user.displayName,
    role: user.role
  };
  writeSessionStore(session);
  localIdentity = toLocalIdentity(session);
  state.user = session;
  notify();
}

/**
 * Вход в облачном режиме.
 *
 * Используется только когда Firestore доступен: пароль проверяет сервер
 * Firebase, поэтому в клиентском коде нет ни пароля, ни e-mail
 * администратора. В локальном режиме эта функция не вызывается: личность
 * Firebase не должна смешиваться с локальным хранилищем.
 */
async function firebaseLogin(cleanEmail, cleanPassword) {
  const cred = await state.sdk.auth.signInWithEmailAndPassword(
    state.auth, cleanEmail, cleanPassword
  );
  const fbUser = cred?.user;
  if (!fbUser) throw new Error('Не удалось выполнить вход.');

  const email = (fbUser.email || cleanEmail).toLowerCase();
  const displayName = fbUser.displayName || cleanEmail.split('@')[0] || 'Игрок';
  const role = isAdminUid(fbUser.uid) || isAdminEmail(email) ? 'admin' : 'user';

  // Результат входа остаётся только в памяти. Firebase SDK сам хранит
  // токены в IndexedDB и восстанавливает сессию при перезагрузке,
  // поэтому e-mail и токены не дублируются в других хранилищах.
  state.user = { uid: fbUser.uid, displayName, role, source: 'firebase' };
  notify();
  return state.user;
}

export async function login({ email, password }) {
  const cleanEmail = sanitizeString(email, 120).toLowerCase();
  const cleanPassword = String(password || '');

  if (state.mode === 'firebase') {
    await firebaseLogin(cleanEmail, cleanPassword);
    return;
  }

  // Локальный режим работает только с локальными учётными записями.
  // Firebase Authentication здесь не используется: его ответ содержит
  // идентификатор пользователя, которому не место в локальном хранилище.
  const users = readLS(LS_KEYS.users, []);
  let found = users.find((u) => u.email === cleanEmail);

  // Миграция старых локальных записей: в ранних версиях пароль хранился
  // в поле password без хеширования. Такая запись обновляется до PBKDF2,
  // чтобы вход продолжал работать и данные не оставались в открытом виде.
  if (found && !found.passwordHash && typeof found.password === 'string') {
    if (found.password === cleanPassword) {
      found.passwordHash = await hashPassword(cleanPassword);
      delete found.password;
      writeLS(LS_KEYS.users, users);
    }
  }

  // Восстановление единственного администратора: если локальные данные
  // очищены, но введены верные учётные данные владельца — аккаунт создаётся
  // заново с хешем пароля. Пароль в открытом виде не сохраняется.
  if (!found && isAdminEmail(cleanEmail) && ADMIN_ACCOUNT?.password) {
    if (cleanPassword !== ADMIN_ACCOUNT.password) throw new Error('Неверный e-mail или пароль.');
    found = {
      uid: 'u_admin',
      email: cleanEmail,
      displayName: ADMIN_ACCOUNT.displayName || 'Администратор',
      passwordHash: await hashPassword(cleanPassword),
      role: 'admin'
    };
    users.push(found);
    writeLS(LS_KEYS.users, users);
  }

  let ok = found ? await verifyPassword(cleanPassword, found.passwordHash) : false;

  // Резервная проверка для владельца: если запись повреждена или осталась
  // от прежней версии, вход по верным данным восстанавливает хеш.
  if (!ok && found && isAdminEmail(cleanEmail) && ADMIN_ACCOUNT?.password) {
    if (cleanPassword === ADMIN_ACCOUNT.password) {
      found.passwordHash = await hashPassword(cleanPassword);
      delete found.password;
      writeLS(LS_KEYS.users, users);
      ok = true;
    }
  }

  if (!ok) throw new Error('Неверный e-mail или пароль.');

  // Роль администратора восстанавливается по e-mail, даже если запись
  // в localStorage повреждена или была изменена вручную.
  if (isAdminEmail(found.email) && found.role !== 'admin') {
    found.role = 'admin';
    writeLS(LS_KEYS.users, users);
  }

  const session = {
    uid: found.uid,
    displayName: found.displayName,
    role: found.role
  };
  writeSessionStore(session);
  localIdentity = toLocalIdentity(session);
  state.user = session;
  notify();
}

export async function logout() {
  if (state.auth && state.sdk?.auth?.signOut && state.mode === 'firebase') {
    try {
      await state.sdk.auth.signOut(state.auth);
    } catch (error) {
      console.warn('Не удалось завершить сессию Firebase:', error);
    }
  }
  clearSessionStore();
  localIdentity = null;
  state.user = null;
  notify();
}

export function isAdmin() {
  return state.user?.role === 'admin';
}

/* ------------------------------ Турниры ---------------------------------- */
/** Приводит турнир к безопасному виду при чтении из источника. */
function normalizeTournament(raw) {
  const base = {
    id: uid('t'),
    title: 'Без названия',
    game: 'Не указана',
    description: '',
    format: 'Single Elimination',
    status: 'draft',
    maxParticipants: 8,
    // Резервное значение для записей без поля visibility — приватность
    // по умолчанию (fail-closed). Публичность всегда выбирается явно.
    visibility: VISIBILITY.PRIVATE,
    shareToken: '',
    participants: [],
    bracket: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    ownerId: null,
    ownerName: ''
  };
  const t = { ...base, ...raw };
  // Идентификатор обязателен: null/пустая строка из вызывающего кода
  // не должны перекрывать сгенерированное значение, иначе турнир
  // сохраняется «без id» и перестаёт открываться по ссылке.
  t.id = sanitizeString(t.id, 120) || uid('t');
  t.title = sanitizeString(t.title, 80) || 'Без названия';
  t.game = sanitizeString(t.game, 40) || 'Не указана';
  t.description = sanitizeString(t.description, 400);
  t.visibility = normalizeVisibility(t.visibility);
  // Ключ доступа — только 32 шестнадцатеричных символа, иначе сбрасывается.
  t.shareToken = typeof t.shareToken === 'string' && /^[a-f0-9]{32}$/.test(t.shareToken)
    ? t.shareToken
    : '';
  t.ownerId = t.ownerId ? sanitizeString(t.ownerId, 120) : null;
  t.ownerName = sanitizeString(t.ownerName, 40);
  t.participants = Array.isArray(t.participants)
    ? t.participants
        .slice(0, 32)
        .map((p, index) => ({
          id: sanitizeString(p?.id, 40) || `p${index}`,
          name: sanitizeString(p?.name, 40) || `Игрок ${index + 1}`,
          tag: sanitizeString(p?.tag, 16),
          seed: Number.isInteger(p?.seed) ? p.seed : index + 1
        }))
    : [];
  if (!['draft', 'active', 'finished'].includes(t.status)) t.status = 'draft';
  return t;
}

/**
 * Список турниров, доступных текущему пользователю.
 * Гость получает публичные, пользователь — ещё и собственные,
 * администратор — все. Турниры «по ссылке» в общий список не попадают:
 * они открываются только по прямой ссылке с ключом.
 *
 * Читать всю коллекцию нельзя: правила проверяют каждое объявление по
 * отдельности, поэтому нефильтрованный запрос отклоняется сервером.
 * Вместо этого выполняются запросы, каждый из которых правилам заведомо
 * удовлетворяет: публичные турниры и собственные турниры пользователя.
 */
export async function listTournaments() {
  let all;
  if (state.mode === 'firebase') {
    const fs = state.sdk.fs;
    const found = new Map();
    const put = (snap) => {
      snap.forEach((docSnap) => {
        found.set(docSnap.id, normalizeTournament({ id: docSnap.id, ...docSnap.data() }));
      });
    };

    const requests = [
      fs.getDocs(fs.query(
        fs.collection(state.db, 'tournaments'),
        fs.where('visibility', '==', 'public'),
        fs.limit(FIRESTORE_QUERY_LIMIT)
      ))
    ];
    if (state.user?.uid) {
      requests.push(fs.getDocs(fs.query(
        fs.collection(state.db, 'tournaments'),
        fs.where('ownerId', '==', state.user.uid),
        fs.limit(FIRESTORE_QUERY_LIMIT)
      )));
    }

    const results = await Promise.allSettled(requests);
    let failed = false;
    results.forEach((result) => {
      if (result.status === 'fulfilled') put(result.value);
      else failed = true;
    });

    // Администратору правила разрешают читать коллекцию целиком: проверка
    // роли не зависит от документа, поэтому такой запрос допустим.
    if (isAdmin()) {
      try {
        put(await fs.getDocs(fs.query(
          fs.collection(state.db, 'tournaments'),
          fs.limit(FIRESTORE_QUERY_LIMIT)
        )));
        failed = false;
      } catch (error) {
        console.warn('Полный список турниров недоступен:', error);
      }
    }

    if (failed && found.size === 0) {
      throw new Error('Не удалось загрузить турниры.');
    }
    all = Array.from(found.values());
  } else {
    all = readLS(LS_KEYS.tournaments, []).map(normalizeTournament);
  }

  const visible = all.filter((t) => canView(t, state.user));
  return visible.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

/** Турниры, которыми владеет текущий пользователь. */
export async function listMyTournaments() {
  const items = await listTournaments();
  return items.filter((t) => isOwner(t, state.user));
}

/** Публичный каталог: публичные турниры и собственные работы. */
export async function listPublicTournaments() {
  const items = await listTournaments();
  return items.filter((t) => isListed(t) || canEdit(t, state.user));
}

/**
 * Загружает турнир по идентификатору.
 * @param {string} id
 * @param {{token?: string}} [options] — ключ доступа из адресной строки
 */
export async function getTournament(id, options = {}) {
  if (!id) return null;
  let found = null;
  if (state.mode === 'firebase') {
    const fs = state.sdk.fs;
    const snap = await fs.getDoc(fs.doc(state.db, 'tournaments', id));
    if (!snap.exists()) return null;
    found = normalizeTournament({ id: snap.id, ...snap.data() });
  } else {
    const items = readLS(LS_KEYS.tournaments, []);
    const raw = items.find((t) => t.id === id);
    found = raw ? normalizeTournament(raw) : null;
  }
  if (!found) return null;

  // Защита от чтения чужого приватного турнира по прямой ссылке.
  // Ключ доступа проверяется сравнением за постоянное время.
  if (!canView(found, state.user, { token: options.token })) return null;
  return found;
}

/**
 * Ключ доступа из адресной строки. Читается один раз и не кэшируется:
 * ссылка с ключом действует только в рамках текущего открытия.
 */
export function tokenFromUrl() {
  try {
    return new URLSearchParams(window.location.search).get('key') || '';
  } catch {
    return '';
  }
}

/**
 * Имя владельца для локального хранилища. Источник — только профиль,
 * созданный локальной регистрацией (у него есть passwordHash). Профили,
 * сохранённые прежними версиями из ответа Firebase Authentication, не
 * используются: иначе данные входа снова оказались бы в localStorage.
 */
function localProfileName(userId) {
  const users = readLS(LS_KEYS.users, []);
  const profile = users.find((u) => u.uid === userId && u.passwordHash);
  return profile ? sanitizeString(profile.displayName, 40) : '';
}

export async function saveTournament(tournament) {
  if (!state.user) throw new Error('Требуется авторизация.');

  const t = normalizeTournament(tournament);

  // Проверка прав: чужой турнир изменить нельзя даже прямым запросом.
  if (t.ownerId && !canEdit(t, state.user)) {
    throw new Error('Недостаточно прав для изменения этого турнира.');
  }

  t.updatedAt = nowIso();
  if (!t.createdAt) t.createdAt = t.updatedAt;

  // Ключ создаётся один раз при включении режима «по ссылке»
  // и сохраняется, чтобы ранее отправленные ссылки не переставали работать.
  if (t.visibility === VISIBILITY.LINK && !t.shareToken) {
    t.shareToken = newShareToken();
  }
  // В приватном режиме ключ не нужен: он удаляется, чтобы не оставался
  // действующим пропуском в данных.
  if (t.visibility === VISIBILITY.PRIVATE) t.shareToken = '';

  // Проверка целостности сетки и настроек доступа перед сохранением.
  if (t.bracket) {
    const errors = validateBracket(t.bracket);
    if (errors.length) throw new Error(`Сетка повреждена: ${errors[0]}`);
    t.bracket = clone(t.bracket);
  }
  const accessErrors = validateAccess(t);
  if (accessErrors.length) throw new Error(accessErrors[0]);

  if (state.mode === 'firebase') {
    const fs = state.sdk.fs;
    if (!t.id || t.id.startsWith('t_')) {
      const payload = { ...t };
      delete payload.id;
      const docRef = await fs.addDoc(fs.collection(state.db, 'tournaments'), {
        ...payload,
        ownerId: state.user.uid,
        ownerName: state.user.displayName,
        createdAt: fs.serverTimestamp(),
        updatedAt: fs.serverTimestamp()
      });
      t.id = docRef.id;
      return t;
    }
    const payload = { ...t, updatedAt: fs.serverTimestamp() };
    await fs.setDoc(fs.doc(state.db, 'tournaments', t.id), payload, { merge: true });
    return t;
  }

  // Локальная запись выполняется только от имени локальной личности:
  // идентификатор из облачного профиля в localStorage не попадает.
  if (!localIdentity?.uid) throw new Error('Требуется локальная авторизация.');
  const owner = localIdentity;

  const items = readLS(LS_KEYS.tournaments, []);
  const index = items.findIndex((x) => x.id === t.id);
  if (index === -1) {
    t.ownerId = owner.uid;
    t.ownerName = localProfileName(owner.uid);
    items.push(t);
  } else {
    items[index] = { ...items[index], ...t };
  }
  writeLS(LS_KEYS.tournaments, items);
  return t;
}

export async function deleteTournament(id) {
  if (!state.user) throw new Error('Требуется авторизация.');

  const existing = await getTournament(id);
  if (!existing) throw new Error('Турнир не найден.');
  if (!canEdit(existing, state.user)) {
    throw new Error('Недостаточно прав для удаления этого турнира.');
  }

  if (state.mode === 'firebase') {
    const fs = state.sdk.fs;
    await fs.deleteDoc(fs.doc(state.db, 'tournaments', id));
    return;
  }
  const items = readLS(LS_KEYS.tournaments, []).filter((t) => t.id !== id);
  writeLS(LS_KEYS.tournaments, items);
}

/* ---------------------------- Демо-данные -------------------------------- */
/**
 * Возвращает демонстрационные турниры. Все они — только по играм Paradox:
 * EU5, Stellaris, CK3, HOI4 и Victoria 3.
 *
 * Функция чистая: каждый вызов создаёт новый массив, поэтому записи можно
 * безопасно подготавливать и для локального режима, и для публикации в облако.
 */
export function demoData() {
  return [
    {
      id: 'demo_eu5_cup',
      title: 'Europa Universalis V: Grand Campaign Cup',
      game: 'Europa Universalis V',
      description: 'Турнир по мультиплееру EU5: гонка за очки в эпоху Великих географических открытий. 8 составов, Bo1.',
      format: 'Single Elimination',
      status: 'active',
      maxParticipants: 8,
      visibility: VISIBILITY.PUBLIC,
      shareToken: '',
      ownerId: 'u_admin',
      ownerName: 'RomanKolo',
      participants: [
        { id: 'p1', name: 'Brandenburg Blitz', tag: 'BB', seed: 1 },
        { id: 'p2', name: 'Ottoman Machine', tag: 'OTM', seed: 2 },
        { id: 'p3', name: 'France Absolutism', tag: 'FRA', seed: 3 },
        { id: 'p4', name: 'Ming Mandate', tag: 'MNG', seed: 4 },
        { id: 'p5', name: 'Castile Colonizers', tag: 'CAS', seed: 5 },
        { id: 'p6', name: 'Polish Winged Hussars', tag: 'POL', seed: 6 },
        { id: 'p7', name: 'Muscovy Expansion', tag: 'MOS', seed: 7 },
        { id: 'p8', name: 'Austria HRE', tag: 'AUS', seed: 8 }
      ],
      bracket: {
        size: 8,
        rounds: 3,
        matches: [
          { id: 'r0s0', round: 0, slot: 0, p1: { id: 'p1', name: 'Brandenburg Blitz', tag: 'BB' }, p2: { id: 'p8', name: 'Austria HRE', tag: 'AUS' }, score1: 5, score2: 2, winner: 'p1', status: 'finished' },
          { id: 'r0s1', round: 0, slot: 1, p1: { id: 'p4', name: 'Ming Mandate', tag: 'MNG' }, p2: { id: 'p5', name: 'Castile Colonizers', tag: 'CAS' }, score1: 3, score2: 4, winner: 'p5', status: 'finished' },
          { id: 'r0s2', round: 0, slot: 2, p1: { id: 'p2', name: 'Ottoman Machine', tag: 'OTM' }, p2: { id: 'p7', name: 'Muscovy Expansion', tag: 'MOS' }, score1: 6, score2: 1, winner: 'p2', status: 'finished' },
          { id: 'r0s3', round: 0, slot: 3, p1: { id: 'p3', name: 'France Absolutism', tag: 'FRA' }, p2: { id: 'p6', name: 'Polish Winged Hussars', tag: 'POL' }, score1: 5, score2: 3, winner: 'p3', status: 'finished' },
          { id: 'r1s0', round: 1, slot: 0, p1: { id: 'p1', name: 'Brandenburg Blitz', tag: 'BB' }, p2: { id: 'p5', name: 'Castile Colonizers', tag: 'CAS' }, score1: 4, score2: 2, winner: 'p1', status: 'finished' },
          { id: 'r1s1', round: 1, slot: 1, p1: { id: 'p2', name: 'Ottoman Machine', tag: 'OTM' }, p2: { id: 'p3', name: 'France Absolutism', tag: 'FRA' }, score1: null, score2: null, winner: null, status: 'ready' },
          { id: 'r2s0', round: 2, slot: 0, p1: { id: 'p1', name: 'Brandenburg Blitz', tag: 'BB' }, p2: null, score1: null, score2: null, winner: null, status: 'pending' }
        ],
        champion: null
      }
    },
    {
      id: 'demo_stellaris_league',
      title: 'Stellaris: Galactic Conquest League',
      game: 'Stellaris',
      description: 'Космическая лига 4X: четыре империи борются за галактическое господство. Плей-офф из одного матча.',
      format: 'Single Elimination',
      status: 'finished',
      maxParticipants: 4,
      visibility: VISIBILITY.PUBLIC,
      shareToken: '',
      ownerId: 'u_admin',
      ownerName: 'RomanKolo',
      participants: [
        { id: 'c1', name: 'Commonwealth of Man', tag: 'COM', seed: 1 },
        { id: 'c2', name: 'United Nations of Earth', tag: 'UNE', seed: 2 },
        { id: 'c3', name: 'Fanatic Purifiers', tag: 'FP', seed: 3 },
        { id: 'c4', name: 'Machine Intelligence', tag: 'MI', seed: 4 }
      ],
      bracket: {
        size: 4,
        rounds: 2,
        matches: [
          { id: 'r0s0', round: 0, slot: 0, p1: { id: 'c1', name: 'Commonwealth of Man', tag: 'COM' }, p2: { id: 'c4', name: 'Machine Intelligence', tag: 'MI' }, score1: 2, score2: 0, winner: 'c1', status: 'finished' },
          { id: 'r0s1', round: 0, slot: 1, p1: { id: 'c2', name: 'United Nations of Earth', tag: 'UNE' }, p2: { id: 'c3', name: 'Fanatic Purifiers', tag: 'FP' }, score1: 1, score2: 2, winner: 'c3', status: 'finished' },
          { id: 'r1s0', round: 1, slot: 0, p1: { id: 'c1', name: 'Commonwealth of Man', tag: 'COM' }, p2: { id: 'c3', name: 'Fanatic Purifiers', tag: 'FP' }, score1: 2, score2: 1, winner: 'c1', status: 'finished' }
        ],
        champion: 'c1'
      }
    },
    {
      id: 'demo_paradox_draft',
      title: 'Paradox Grand Strategy Draft',
      game: 'Crusader Kings III',
      description: 'Черновик мультидисциплинарного турнира по стратегиям Paradox. Состав набирается, сетка будет построена на защите.',
      format: 'Single Elimination',
      status: 'draft',
      maxParticipants: 8,
      // Черновик намеренно приватный: он демонстрирует изоляцию данных —
      // гость не увидит его ни в каталоге, ни по прямой ссылке.
      visibility: VISIBILITY.PRIVATE,
      shareToken: '',
      ownerId: 'u_admin',
      ownerName: 'RomanKolo',
      participants: [
        { id: 'd1', name: 'House Karling', tag: 'KRL', seed: 1 },
        { id: 'd2', name: 'Byzantine Legacy', tag: 'BYZ', seed: 2 },
        { id: 'd3', name: 'Viking Raiders', tag: 'VIK', seed: 3 },
        { id: 'd4', name: 'Seljuk Sultanate', tag: 'SEL', seed: 4 }
      ],
      bracket: null
    },
    {
      id: 'demo_hoi4_front',
      title: 'Hearts of Iron IV: Eastern Front Cup',
      game: 'Hearts of Iron IV',
      description: 'Кубок по HOI4 на историческом сценарии 1939 года: четыре команды, один матч на вылет. Победа — по капитуляции противника.',
      format: 'Single Elimination',
      status: 'active',
      maxParticipants: 4,
      visibility: VISIBILITY.PUBLIC,
      shareToken: '',
      ownerId: 'u_admin',
      ownerName: 'RomanKolo',
      participants: [
        { id: 'h1', name: 'Soviet Command', tag: 'SOV', seed: 1 },
        { id: 'h2', name: 'Wehrmacht Group', tag: 'GER', seed: 2 },
        { id: 'h3', name: 'Allied Expeditionary', tag: 'ALL', seed: 3 },
        { id: 'h4', name: 'Italian High Command', tag: 'ITA', seed: 4 }
      ],
      bracket: {
        size: 4,
        rounds: 2,
        matches: [
          { id: 'r0s0', round: 0, slot: 0, p1: { id: 'h1', name: 'Soviet Command', tag: 'SOV' }, p2: { id: 'h4', name: 'Italian High Command', tag: 'ITA' }, score1: 3, score2: 1, winner: 'h1', status: 'finished' },
          { id: 'r0s1', round: 0, slot: 1, p1: { id: 'h2', name: 'Wehrmacht Group', tag: 'GER' }, p2: { id: 'h3', name: 'Allied Expeditionary', tag: 'ALL' }, score1: null, score2: null, winner: null, status: 'ready' },
          { id: 'r1s0', round: 1, slot: 0, p1: { id: 'h1', name: 'Soviet Command', tag: 'SOV' }, p2: null, score1: null, score2: null, winner: null, status: 'pending' }
        ],
        champion: null
      }
    },
    {
      id: 'demo_victoria3_economy',
      title: 'Victoria 3: Industrial Power League',
      game: 'Victoria 3',
      description: 'Экономическая лига по Victoria 3: восемь держав соревнуются за уровень жизни и промышленную мощь к 1900 году.',
      format: 'Single Elimination',
      status: 'finished',
      maxParticipants: 8,
      visibility: VISIBILITY.PUBLIC,
      shareToken: '',
      ownerId: 'u_admin',
      ownerName: 'RomanKolo',
      participants: [
        { id: 'v1', name: 'Great Britain', tag: 'GBR', seed: 1 },
        { id: 'v2', name: 'Prussia', tag: 'PRU', seed: 2 },
        { id: 'v3', name: 'France', tag: 'FRA', seed: 3 },
        { id: 'v4', name: 'Austria', tag: 'AUS', seed: 4 },
        { id: 'v5', name: 'Russia', tag: 'RUS', seed: 5 },
        { id: 'v6', name: 'United States', tag: 'USA', seed: 6 },
        { id: 'v7', name: 'Japan', tag: 'JAP', seed: 7 },
        { id: 'v8', name: 'Ottoman Empire', tag: 'OTT', seed: 8 }
      ],
      bracket: {
        size: 8,
        rounds: 3,
        matches: [
          { id: 'r0s0', round: 0, slot: 0, p1: { id: 'v1', name: 'Great Britain', tag: 'GBR' }, p2: { id: 'v8', name: 'Ottoman Empire', tag: 'OTT' }, score1: 4, score2: 1, winner: 'v1', status: 'finished' },
          { id: 'r0s1', round: 0, slot: 1, p1: { id: 'v4', name: 'Austria', tag: 'AUS' }, p2: { id: 'v5', name: 'Russia', tag: 'RUS' }, score1: 2, score2: 3, winner: 'v5', status: 'finished' },
          { id: 'r0s2', round: 0, slot: 2, p1: { id: 'v2', name: 'Prussia', tag: 'PRU' }, p2: { id: 'v7', name: 'Japan', tag: 'JAP' }, score1: 4, score2: 2, winner: 'v2', status: 'finished' },
          { id: 'r0s3', round: 0, slot: 3, p1: { id: 'v3', name: 'France', tag: 'FRA' }, p2: { id: 'v6', name: 'United States', tag: 'USA' }, score1: 1, score2: 3, winner: 'v6', status: 'finished' },
          { id: 'r1s0', round: 1, slot: 0, p1: { id: 'v1', name: 'Great Britain', tag: 'GBR' }, p2: { id: 'v5', name: 'Russia', tag: 'RUS' }, score1: 3, score2: 2, winner: 'v1', status: 'finished' },
          { id: 'r1s1', round: 1, slot: 1, p1: { id: 'v2', name: 'Prussia', tag: 'PRU' }, p2: { id: 'v6', name: 'United States', tag: 'USA' }, score1: 2, score2: 1, winner: 'v2', status: 'finished' },
          { id: 'r2s0', round: 2, slot: 0, p1: { id: 'v1', name: 'Great Britain', tag: 'GBR' }, p2: { id: 'v2', name: 'Prussia', tag: 'PRU' }, score1: 1, score2: 3, winner: 'v2', status: 'finished' }
        ],
        champion: 'v2'
      }
    }
  ];
}

/**
 * Наполняет приложение примерами при первом запуске локального режима,
 * чтобы защита проходила даже без интернета.
 *
 * Демонстрационные турниры принадлежат администратору: это его витрина.
 * Пользователь, который зарегистрируется сам, увидит только публичные
 * примеры и собственные работы — чужие черновики ему недоступны.
 */
export async function seedDemoIfEmpty() {
  if (state.mode !== 'local') return;

  // Единственный администратор создаётся только из локального непубличного
  // файла admin.local.js. В публичной версии его нет, поэтому личные данные
  // не попадают ни в репозиторий, ни в собранный сайт.
  if (ADMIN_ACCOUNT) {
    const users = readLS(LS_KEYS.users, []);
    if (!users.some((u) => u.email === ADMIN_ACCOUNT.email.toLowerCase())) {
      users.push({
        uid: 'u_admin',
        email: ADMIN_ACCOUNT.email.toLowerCase(),
        displayName: ADMIN_ACCOUNT.displayName || 'Администратор',
        passwordHash: await hashPassword(ADMIN_ACCOUNT.password),
        role: 'admin'
      });
      writeLS(LS_KEYS.users, users);
    }
  }

  const items = readLS(LS_KEYS.tournaments, []);

  // Миграция: ранняя версия сохраняла турнир с id = null, из-за чего
  // он не открывался по ссылке. Присваиваем таким записям идентификатор.
  let repaired = 0;
  for (const item of items) {
    if (!item.id) {
      item.id = uid('t');
      repaired += 1;
    }
  }
  if (repaired) writeLS(LS_KEYS.tournaments, items);

  if (items.length) return;

  writeLS(LS_KEYS.tournaments, demoData());
}

/**
 * Публикует демонстрационные турниры в Firestore.
 *
 * Выполняется только администратором: правила Firestore разрешают ему
 * создавать и изменять документы. Повторный вызов безопасен — турниры
 * записываются по фиксированным идентификаторам, поэтому дубликатов нет.
 * Возвращает количество записанных турниров.
 */
export async function publishDemoTournaments() {
  if (state.mode !== 'firebase') {
    throw new Error('Публикация демо-данных доступна только в облачном режиме.');
  }
  if (!isAdmin()) throw new Error('Требуются права администратора.');

  const fs = state.sdk.fs;
  const items = demoData();
  const batch = fs.writeBatch(state.db);

  items.forEach((item) => {
    const docRef = fs.doc(state.db, 'tournaments', item.id);
    const payload = { ...item, ownerId: state.user.uid, ownerName: state.user.displayName };
    delete payload.id;
    payload.createdAt = fs.serverTimestamp();
    payload.updatedAt = fs.serverTimestamp();
    batch.set(docRef, payload, { merge: true });
  });

  await batch.commit();
  return items.length;
}

/** Текущий режим работы (для индикатора в интерфейсе). */
export function getMode() {
  return state.mode;
}

export { VISIBILITY };
