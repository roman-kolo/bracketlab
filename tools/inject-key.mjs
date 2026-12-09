/**
 * Собирает публикацию для GitHub Pages.
 *
 * Зачем: API-ключ Firebase не должен лежать в репозитории. Скрипт берёт
 * значение из переменной окружения FIREBASE_API_KEY (секрет репозитория)
 * и записывает его в js/firebase-key.js той копии, которая уходит на сайт.
 * В самом репозитории файла нет — он в .gitignore.
 *
 * Запуск: node tools/inject-key.mjs <каталог сборки>
 * Если переменная не задана, скрипт завершается с ошибкой: публиковать
 * сборку без ключа нельзя, иначе сайт молча уйдёт в демо-режим.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const outDir = process.argv[2];
const apiKey = process.env.FIREBASE_API_KEY || '';

if (!outDir) {
  console.error('Не указан каталог сборки.');
  process.exit(1);
}
if (!apiKey) {
  console.error('Не задан секрет FIREBASE_API_KEY — публикация без ключа невозможна.');
  process.exit(1);
}
if (!/^AIza[0-9A-Za-z_-]{35}$/.test(apiKey)) {
  console.error('FIREBASE_API_KEY не похож на ключ Google API.');
  process.exit(1);
}

const body = `// Сгенерировано при публикации. Значение берётся из секрета репозитория.\nexport const FIREBASE_API_KEY = '${apiKey}';\n`;
writeFileSync(join(outDir, 'js', 'firebase-key.js'), body, 'utf8');
console.log('Ключ Firebase записан в js/firebase-key.js сборки.');
