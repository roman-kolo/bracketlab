/**
 * Конфигурация Firebase для проекта «BracketLab».
 * Значения берутся из консоли Firebase:
 * Project settings → Your apps → SDK setup and configuration.
 *
 * ВАЖНО: этот файл попадает в публичный репозиторий.
 * Не храните здесь пароли, персональные данные и секреты.
 * apiKey — публичный идентификатор проекта, но его нужно ограничить
 * в Google Cloud Console (HTTP referrers + API restrictions).
 * Инструкция: SECURITY.md в корне проекта.
 */
export const firebaseConfig = {
  apiKey: "AIzaSyALOpGNumrQXi_OhZHsKOxYyMXNCvn0Ceo",
  authDomain: "aboba-5790f.firebaseapp.com",
  projectId: "aboba-5790f",
  storageBucket: "aboba-5790f.firebasestorage.app",
  messagingSenderId: "472250892054",
  appId: "1:472250892054:web:fd8c6d551f4aa6d78eda37",
  measurementId: "G-27Q114817M"
};

/**
 * Идентификаторы аккаунтов с ролью администратора.
 *
 * Здесь хранится только публичный UID Firebase Authentication — он не
 * является секретом и не позволяет войти без пароля. Сам пароль проверяет
 * Firebase Authentication на сервере, поэтому в коде его нет.
 */
export const ADMIN_UIDS = [
  '9N1N8g3qIsW0ShJvFLS0aszftBA3'
];

/**
 * Необязательный список e-mail для автоматической выдачи роли администратора.
 * По умолчанию пуст: единственный администратор задаётся в локальном
 * непубличном файле admin.local.js (в .gitignore).
 */
export const ADMIN_EMAILS = [];

/**
 * true — принудительно работать в демо-режиме (localStorage),
 * не обращаясь к Firebase. Полезно для защиты без интернета.
 */
export const FORCE_LOCAL_MODE = false;
