/**
 * Конфигурация Firebase для проекта «BracketLab».
 * Значения берутся из консоли Firebase:
 * Project settings → Your apps → SDK setup and configuration.
 *
 * ВАЖНО: этот файл попадает в публичный репозиторий.
 * Не храните здесь пароли, персональные данные и секреты.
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
