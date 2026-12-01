# Figure Tracker Catalog API

Облачная конфигурация, ручная проверка цен и релизов, уведомления и архитектура будущего расписания описаны в [DEPLOYMENT.md](DEPLOYMENT.md). Production Worker поддерживает карточки OrzGK и параллельный поиск Good Smile Europe и Figuya из интерфейса. Режим прототипа ниже сохраняет локальные адаптеры и ручной импорт наблюдений.

Изолированный прототип для чтения публичных каталогов и подготовки данных к импорту в Figure Tracker. В обычном режиме использует HTTP и Node.js, без браузера, аккаунтов магазинов и API нейросети. Проверено 30 ноября 2026 года.

## Запуск

Из папки `research/figure-data` в PowerShell 7. Требуется Node.js 22.13 или новее.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd start
```

Локальный сервер слушает `127.0.0.1:8788`. Переменные `FIGURE_RESEARCH_PORT` и `FIGURE_RESEARCH_ORIGIN` меняют порт и разрешённый браузерный origin, соответственно. Обработчик принимает GET и возвращает JSON с `ok`, `data` или кодом ошибки.

```powershell
$base = 'http://127.0.0.1:8788'
Invoke-RestMethod "$base/v1/sources"
Invoke-RestMethod "$base/v1/search?source=goodsmile-europe&q=Hatsune+Miku&page=1"
$item = Invoke-RestMethod "$base/v1/product?source=figuya&id=107080&format=clipboard"
$item.data | ConvertTo-Json -Depth 10 | Set-Clipboard
```

В поле `data` последней команды находится готовый JSON для существующего импорта через буфер обмена. Для карточки с несколькими предложениями укажите `offer`. JSON-схема [catalog.schema.json](schema/catalog.schema.json) описывает полную запись с вариантами, предложениями и происхождением полей. Буфер обмена использует прежний формат и его точность представления дат.

| GET | Параметры |
| --- | --- |
| `/v1/sources` | Доступные операции по источникам |
| `/v1/product` | `url` или `source` + `id`. Необязательные `format=clipboard` и `offer` |
| `/v1/search` | Good Smile Europe принимает `q`, `page`, `stock_state`, `sort`, `brand`, `manufacturer`. Figuya принимает `q` |
| `/v1/preorders`, `/v1/new` | `source`, `page` |
| `/v1/categories` | `source` |

В Node.js методы `getProductImages`, `getProductPrice`, `getProductAvailability` и `getProductReleaseDate` читают соответствующие поля той же карточки. `getProductById` принимает числовой ID Good Smile Company, slug Good Smile Europe и slug или числовой ID Figuya. Поиск `findByJan` работает по уже собранным записям. Магазинный поиск по JAN и общий поток последних изменений отвечают `unsupported`.

```js
import { createFigureSources } from './index.mjs';
import { findByJan, groupOffers } from './catalog.mjs';

const api = createFigureSources();
const product = await api.getProductById('goodsmile', '1144443');
const catalog = [product];
const exact = findByJan(catalog, '4570232595965');
const combined = groupOffers(product, product.variants[0].id, catalog);
```

Для ручного ввода доступны `parseAmiAmiCapture(publicJson, observedAt)`, `importOrzGkObservation(url, input, observedAt)` и `importMfcObservation(url, input, observedAt)`. В OrzGK `input` содержит `title` и массив `versions` с `id`, `name`, отдельно наблюдаемыми `phase` и `availability` и денежными полями `deposit`, `fullPrice`, `balance` формата `{ amount, currency }`. В MFC `input` содержит `title`, сведения о фигурке и массив `releases` с `date` в формате ISO, `jan` и `reissue`. Примеры вызовов есть в [тестах](test/sources.test.mjs).

## Локальные рецепты API Anything

Использована версия `0.5.0`. Поиск выполнили через подключённый MCP, захват и replay через CLI. Три очищенные спецификации в [operations/api-anything](operations/api-anything/) содержат только публичные GET и JSON-LD. Для просмотра входов и проверки без браузера:

```powershell
$env:API_ANYTHING_HOME = Join-Path $PWD '.api-anything'
npx.cmd -y api-anything@0.5.0 setup --local-only --no-share --agents codex
New-Item -ItemType Directory -Path "$env:API_ANYTHING_HOME/sites" -Force | Out-Null
Copy-Item operations/api-anything/*.json "$env:API_ANYTHING_HOME/sites/"
npx.cmd -y api-anything@0.5.0 ops goodsmile-europe
npx.cmd -y api-anything@0.5.0 call goodsmile-europe product slug=nendoroid-3146-ivan --max-tier 1
npx.cmd -y api-anything@0.5.0 call goodsmile product id=1144443 --max-tier 1
npx.cmd -y api-anything@0.5.0 call figuya product slug=nendoroid-2337-leon-s-kennedy --max-tier 1
```

Все три рецепта повторно вызваны с другими ID или slug. Для API Anything REST запустите `npx.cmd -y api-anything@0.5.0 serve --no-learn --sites goodsmile,goodsmile-europe,figuya`. По умолчанию это `127.0.0.1:8787`. `GET /v1/health` доступен локально, а `POST /v1/call/figuya/product` требует Bearer из локального `serve-token` и JSON `{"args":{"slug":"nendoroid-2337-leon-s-kennedy"},"maxTier":1}`. `.api-anything/` исключена из версии проекта. [Документация API Anything REST](https://github.com/goodnight000/api-anything/blob/main/docs/SERVE.md)

## Повторная проверка и обновление

`node test/live.mjs` делает короткую серию реальных запросов к трём доступным каталогам. Подтверждает структуру и идентификаторы карточек, полноту основных полей, смену страницы поиска, пустой результат и сопоставление JAN между магазинами. Текущие цены и наличие могут измениться. [Сохранённые публичные фрагменты ответов](examples/public-source-samples.json) и [примеры нормализации](examples/normalized-samples.json) используются для воспроизводимого теста. Из примеров убраны содержимое страниц вне карточки, полные описания и часть галерей.

Для проверки в локальном Cloudflare Workers runtime используется та же реализация маршрутов. Запустите `npx.cmd -y wrangler@4.169.1 dev --config wrangler.local.jsonc --port 8794` и прочитайте `http://127.0.0.1:8794/v1/product?source=figuya&id=107080`. Конфигурация предназначена для эмулятора. [Wrangler](https://developers.cloudflare.com/workers/wrangler/commands/)

```powershell
@('https://www.goodsmile.com/en/product/1144443',
  'https://goodsmile-europe.com/products/nendoroid-3146-ivan') |
  ConvertTo-Json | Set-Content watch.local.json
node refresh.mjs watch.local.json > snapshot.local.json
node refresh.mjs watch.local.json snapshot.local.json > next.local.json
```

`refresh.mjs` принимает от одного до двадцати явных URL. При частичном сбое сохраняет предыдущее наблюдение для этого URL и возвращает код ошибки по источнику. При сбое всех источников завершает работу с кодом 1, при ошибке входного файла с кодом 2. Выходной файл указывают отдельно от входного снимка. Для запуска по расписанию хранится последнее успешно проверенное состояние. Само расписание, хранение и уведомления описаны в [отчёте об интеграции](INTEGRATION.md).

[Отчёт по источникам и полям](SOURCES.md) · [Платформы, архитектура и план](INTEGRATION.md)
