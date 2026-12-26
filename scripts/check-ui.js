'use strict';

// Run with Node. Each phase starts the real Electron entry point with the same disposable profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { DEFAULT_FOLDER } = require('../src/main/courses');

const screenshots = path.join(os.tmpdir(), 'learning-widget-check');
const python = 'https://ru.code-basics.com/languages/python';
const hexlet = 'https://ru.hexlet.io/courses/python-basics';

function launch() {
  const electron = require('electron');
  const temp = fs.realpathSync(os.tmpdir());
  const home = fs.mkdtempSync(path.join(temp, 'learning-check-'));
  try {
    fs.mkdirSync(screenshots, { recursive: true });
    fs.mkdirSync(path.join(home, 'empty'));
    fs.mkdirSync(path.join(home, 'courses'));
    fs.mkdirSync(path.join(home, 'export'));
    fs.mkdirSync(path.join(home, 'reports'));
    fs.mkdirSync(path.join(home, 'perf'));
    fs.copyFileSync(path.join(DEFAULT_FOLDER, 'README.md'), path.join(home, 'courses', 'README.md'));
    const perf = ['# Каталог нагрузки', '', '## Нагрузка', '', '### Бесплатные', ''];
    for (let index = 1; index <= 500; index++) {
      perf.push('- [Курс ' + index + '](https://example.org/course/' + index + ') — Автор '
        + index + ' _(средний)_');
    }
    fs.writeFileSync(path.join(home, 'perf', 'README.md'), perf.join('\n') + '\n');
    fs.writeFileSync(path.join(home, 'reports', 'links-2026-12-26.json'), JSON.stringify({
      generatedAt: '2026-12-26T12:00:00.000Z', totalCourses: 111, uniqueUrls: 110,
      summary: { ok: 100, dead: 2, silent: 8, other: 0, error: 0, dryRun: 0, deadUrls: [] }, results: [],
    }));
    for (const phase of ['initial', 'learning', 'done', 'features']) {
      const env = { ...process.env, LEARNING_TEST_HOME: home, LEARNING_TEST_PHASE: phase };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawnSync(electron, [__filename, '--user-data-dir=' + home], {
        stdio: 'inherit', windowsHide: true, env, timeout: 90000,
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, 'Сбой проверки окна на этапе ' + phase);
      assert.ok(fs.existsSync(path.join(home, phase + '.ok')), 'Окно закрылось до завершения теста');
    }
    console.log('Проверка интерфейса завершена. Снимки сохранены в ' + screenshots);
  } finally {
    const target = fs.realpathSync(home);
    assert.equal(path.dirname(target), temp);
    assert.match(path.basename(target), /^learning-check-[a-zA-Z0-9]+$/);
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function until(check, description) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(50);
  }
  assert.fail('Истекло время ожидания. ' + description);
}

async function test(win, home, phase, effects) {
  const wc = win.webContents;
  const js = (fn, ...args) => wc.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')')
    .catch(error => {
      console.error('Ошибка executeJavaScript:', fn.toString(), error);
      throw error;
    });
  const click = selector => js(s => document.querySelector(s).click(), selector).catch(error => {
    console.error('Не удалось нажать:', selector);
    throw error;
  });
  const visible = selector => js(s => Boolean(document.querySelector(s)?.getClientRects().length), selector);
  const count = () => js(() => document.querySelectorAll('#list article').length);
  const state = () => js(() => window.api.getState());
  const select = (group, value) => click('#' + group + ' button[data-value="' + value + '"]');
  const menu = action => click('#menu button[data-action="' + action + '"]');
  const search = text => js(value => {
    const input = document.querySelector('#search');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
  const context = selector => js(s => {
    const item = document.querySelector(s);
    item.scrollIntoView({ block: 'center' });
    const rect = item.getBoundingClientRect();
    item.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2, clientX: rect.x + 60, clientY: rect.y + 30,
    }));
  }, selector);
  async function key(keyCode, modifiers = []) {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await wait(80);
  }
  async function screenshot(name) {
    await js(() => Promise.all(document.getAnimations().filter(a =>
      a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))).then(() => true));
    await wait(160);
    const image = await wc.capturePage();
    assert.ok(!image.isEmpty());
    fs.writeFileSync(path.join(screenshots, name + '.png'), image.toPNG());
  }
  async function counters(learning, done, total = 111) {
    const numbers = await js(() => [...document.querySelectorAll('#tabs .count')].map(e => Number(e.textContent)));
    assert.deepEqual(numbers, [total, learning, total - done - learning, done]);
    assert.equal(await js(() => document.querySelector('#progress-bar').getAttribute('aria-valuenow')), String(done));
    assert.equal(await js(() => document.querySelector('#percent').textContent), Math.round(done / total * 100) + '%');
  }

  win.focus();
  wc.focus();
  const expectedInitial = phase === 'features' ? 112 : 111;
  await until(async () => await count() === expectedInitial, 'Загрузка ' + expectedInitial + ' курсов');
  const { courses } = await js(() => window.api.loadCourses());
  const id = url => courses.find(c => c.url === url).id;
  const card = url => '#list article[data-id="' + id(url) + '"]';
  const first = card(python);
  const second = card(hexlet);
  const resume = () => js(() => document.querySelector('#resume-title').textContent);

  if (phase === 'initial') {
    assert.deepEqual(win.getSize(), [1000, 680]);
    assert.deepEqual(win.getMinimumSize(), [860, 680]);
    assert.ok(win.isAlwaysOnTop());
    const geometry = await js(() => Object.fromEntries(
      ['.titlebar', 'main', '.hero', '.actions', '#continue', '.progress', '#tabs', '.search', '#list']
        .map(selector => {
          const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
          return [selector, [x, y, width, height].map(Math.round)];
        })));
    assert.deepEqual(geometry, {
      '.titlebar': [34, 34, 932, 32],
      main: [34, 78, 932, 568],
      '.hero': [34, 78, 280, 200],
      '.actions': [34, 290, 280, 52],
      '#continue': [34, 354, 280, 96],
      '.progress': [34, 462, 280, 184],
      '#tabs': [334, 78, 632, 40],
      '.search': [334, 126, 632, 48],
      '#list': [334, 294, 632, 352],
    });
    assert.equal(await js(() => getComputedStyle(document.querySelector('.titlebar')).webkitAppRegion), 'drag');
    assert.equal(await js(() => getComputedStyle(document.querySelector('.drag-strip')).webkitAppRegion), 'drag');
    assert.deepEqual(await js(() => {
      const { x, y, width, height } = document.querySelector('.drag-strip').getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }), [34, 34, 836, 32]);
    assert.equal(await js(() => getComputedStyle(document.querySelector('#pin')).webkitAppRegion), 'no-drag');
    const tabOrder = await js(() => [...document.querySelectorAll('button, input, article')]
      .filter(element => !element.disabled && !element.hidden && element.getClientRects().length)
      .slice(0, 15).map(element => element.id || element.dataset.value));
    assert.deepEqual(tabOrder, [
      'pin', 'minimize', 'close', 'random', 'refresh', 'favorites', 'settings',
      'new', 'learning', 'done', 'goal-summary', 'tab-all', 'tab-learning', 'tab-new', 'tab-done',
    ]);
    assert.ok(!(await js(() => window.api.openExternal('file:///C:/'))));
    await counters(0, 0);
    const initialRenderMs = await js(() => {
      const started = performance.now();
      document.querySelector('#levels button[data-value="all"]').click();
      return performance.now() - started;
    });
    assert.ok(initialRenderMs < 50, 'Отрисовка 111 карточек заняла ' + initialRenderMs.toFixed(1) + ' мс');
    assert.equal(await resume(), 'Пока ничего не открывали');
    assert.ok(await js(() => [...document.querySelectorAll('#list .status-chip')]
      .every(chip => chip.textContent.trim() === 'Не начато')));
    await screenshot('1000');
    await click('#settings');
    await screenshot('settings');
    await click('#toggle-pin');
    await until(() => !win.isAlwaysOnTop(), 'Выключение закрепления в настройках');
    await click('#toggle-pin');
    await until(() => win.isAlwaysOnTop(), 'Включение закрепления в настройках');
    await js(() => {
      const slider = document.getElementById('opacity');
      slider.value = '65';
      slider.dispatchEvent(new Event('input'));
    });
    await until(async () => (await state()).bgOpacity === 0.65, 'Настройка фона');
    await key('Escape');
    assert.ok(!await visible('#settings-panel'));
    win.setSize(860, 680);
    await until(() => js(() => innerWidth === 860), 'Минимальная ширина');
    await screenshot('860');
    assert.ok(await js(() => ['body', '.panel', 'main', '#list', '.level-row'].every(s => {
      const e = document.querySelector(s);
      return e.scrollWidth <= e.clientWidth + 1;
    })), 'Горизонтальное переполнение на ширине 860');
    for (const [group, cases] of [
      ['categories', { paid: 12, free: 99, Kotlin: 31, JavaScript: 20, Python: 15, all: 111 }],
      ['levels', { ADV: 7, INT: 36, BEG: 71, all: 111 }],
    ]) {
      for (const [value, expected] of Object.entries(cases)) {
        await select(group, value);
        assert.equal(await count(), expected, value);
      }
    }
    await search('kotlin');
    assert.equal(await count(), 31);
    await search('stepik 131507');
    assert.equal(await count(), 2);
    await search('stepik.org/course/131507');
    assert.equal(await count(), 2);
    await search(python);
    await click(first + ' .favorite');
    await counters(0, 0);
    await js(s => document.querySelector(s).focus(), first);
    await key('Return');
    await until(() => effects.links.at(-1) === python, 'Открытие первого курса Python');
    await counters(1, 0);
    assert.equal(await resume(), 'Python для начинающих');
    await click('#pin');
    await until(() => !win.isAlwaysOnTop(), 'Открепление окна');
    fs.writeFileSync(path.join(home, 'position.json'), JSON.stringify(win.getBounds()));
    return;
  }

  assert.equal(win.isAlwaysOnTop(), false);
  assert.deepEqual((await state()).favorites, [id(python)]);
  if (phase === 'learning') {
    assert.deepEqual(win.getBounds(), JSON.parse(fs.readFileSync(path.join(home, 'position.json'), 'utf8')));
    assert.equal((await state()).bgOpacity, 0.65);
    await counters(1, 0);
    assert.equal(await resume(), 'Python для начинающих');
    win.setSize(1000, 680);
    await select('categories', 'Python');
    await click(second + ' .external');
    await until(() => effects.links.at(-1) === hexlet, 'Открытие второго курса Python');
    await counters(2, 0);
    assert.equal(await resume(), 'Основы Python');
    await select('tabs', 'learning');
    assert.equal(await count(), 2);
    await wait(2000);
    await screenshot('python');
    await click(first + ' .status-chip');
    await screenshot('menu');
    await key('Escape');
    assert.ok(!await visible('#menu'));
    assert.ok(await js(s => document.activeElement === document.querySelector(s), first + ' .status-chip'));
    await click(first + ' .status-chip');
    await key('Down');
    await key('Down');
    assert.equal(await js(() => document.activeElement.dataset.action), 'done');
    await key('Return');
    await counters(1, 1);
    assert.equal(await count(), 1);
    assert.equal(await resume(), 'Основы Python');
    await select('tabs', 'done');
    assert.ok(await visible(first));
    await click('#reset-filters');
    await select('tabs', 'new');
    assert.equal(await count(), 109);
    return;
  }

  if (phase === 'features') {
    const setInput = (selector, value) => js((s, v) => {
      const input = document.querySelector(s);
      input.focus();
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, selector, value);
    const submitSearch = async value => {
      await js(v => {
        const input = document.querySelector('#search');
        input.value = v;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }, value);
      await until(async () => (await state()).searchHistory[0] === value.trim().replace(/\s+/g, ' '),
        'Запись истории поиска: ' + value);
    };

    win.setSize(1000, 680);
    await until(async () => await count() === 112, 'Загрузка 112 курсов после автообновления');
    assert.equal(await js(() => document.querySelector('#tab-all').getAttribute('aria-current')), 'page');
    assert.equal(await js(() => document.querySelector('#status-announcer').getAttribute('aria-live')), 'polite');
    assert.ok(await js(() => {
      const progress = document.querySelector('.progress').getBoundingClientRect();
      const minutes = document.querySelector('#week-minutes').getBoundingClientRect();
      return minutes.bottom <= progress.bottom - 4;
    }), 'Строка недельных минут должна помещаться в карточке прогресса');

    // Оформление: настоящая чёрная тема, светлая тема, плотность и масштаб текста.
    await click('#settings');
    await until(() => visible('#settings-panel'), 'Открытие настроек');
    await select('theme-options', 'dark');
    await until(async () => (await state()).theme === 'dark', 'Сохранение чёрной темы');
    const darkTheme = await js(() => {
      const panelNode = document.querySelector('.panel');
      const background = document.querySelector('.background');
      const hero = document.querySelector('.hero');
      const glass = getComputedStyle(hero).getPropertyValue('--glass');
      return {
        data: document.documentElement.dataset.theme,
        panel: getComputedStyle(panelNode).backgroundColor,
        panelImage: getComputedStyle(panelNode).backgroundImage,
        base: getComputedStyle(background).backgroundColor,
        image: getComputedStyle(background).backgroundImage,
        glow: Number(getComputedStyle(background, '::before').opacity),
        glass,
      };
    });
    assert.equal(darkTheme.data, 'dark');
    assert.equal(darkTheme.panel, 'rgb(0, 0, 0)');
    assert.equal(darkTheme.panelImage, 'none');
    assert.equal(darkTheme.base, 'rgb(0, 0, 0)');
    assert.equal(darkTheme.image, 'none');
    assert.ok(darkTheme.glow > 0 && darkTheme.glow <= 0.06, 'Блик чёрной темы: ' + darkTheme.glow);
    const glassAlphas = [...darkTheme.glass.matchAll(/rgba\(255,\s*255,\s*255,\s*([\d.]+)\)/g)].map(match => Number(match[1]));
    assert.ok(glassAlphas.length && glassAlphas.every(alpha => alpha >= 0.04 && alpha <= 0.08));
    await screenshot('dark-1000');
    await select('theme-options', 'light');
    await until(async () => (await state()).theme === 'light', 'Сохранение светлой темы');
    assert.equal(await js(() => document.documentElement.dataset.theme), 'light');
    assert.notEqual(await js(() => getComputedStyle(document.querySelector('.panel')).backgroundColor), 'rgb(0, 0, 0)');
    assert.match(await js(() => getComputedStyle(document.querySelector('.background')).backgroundImage), /gradient/);
    await screenshot('light-1000');

    await select('density-options', 'compact');
    await until(async () => (await state()).density === 'compact', 'Компактная плотность');
    const compact = await js(() => {
      const card = document.querySelector('#list article');
      const meta = card.querySelector('.meta');
      return {
        height: card.getBoundingClientRect().height,
        wrap: getComputedStyle(meta).flexWrap,
      };
    });
    assert.ok(compact.height >= 56 && compact.height <= 70, 'Высота компактной карточки: ' + compact.height);
    assert.equal(compact.wrap, 'nowrap');
    win.setSize(860, 680);
    await until(() => js(() => innerWidth === 860), 'Ширина 860 для компактного режима');
    assert.ok(await js(() => ['body', '.panel', 'main', '#list', '.level-row', '.tag-row'].every(s => {
      const node = document.querySelector(s);
      return node.scrollWidth <= node.clientWidth + 1;
    })), 'Горизонтальное переполнение компактного режима');
    await key('Escape');
    assert.ok(!await visible('#settings-panel'));
    await screenshot('compact-860');
    await click('#settings');
    await until(() => visible('#settings-panel'), 'Повторное открытие настроек');
    win.setSize(1000, 680);
    await until(() => js(() => innerWidth === 1000), 'Возврат ширины 1000');
    await select('density-options', 'normal');
    await until(async () => (await state()).density === 'normal', 'Обычная плотность');

    for (const [value, scale] of [['S', 0.92], ['L', 1.1], ['M', 1]]) {
      await select('fontsize-options', value);
      await until(async () => (await state()).fontSize === value, 'Размер текста ' + value);
      assert.equal(Number(await js(() => getComputedStyle(document.documentElement).getPropertyValue('--font-scale'))), scale);
    }
    await select('theme-options', 'auto');
    await until(async () => (await state()).theme === 'auto', 'Автоматическая тема');
    assert.equal(await js(() => document.documentElement.dataset.theme),
      await js(() => matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    await key('Escape');
    assert.ok(!await visible('#settings-panel'));
    assert.equal(await js(() => document.activeElement.id), 'settings');

    // Горячие клавиши и доступность.
    await key('2');
    assert.equal(await js(() => document.querySelector('#tabs .selected').dataset.value), 'learning');
    assert.equal(await count(), 1);
    await key('1');
    assert.equal(await count(), 112);
    await js(() => {
      const input = document.querySelector('#search');
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true, cancelable: true }));
      input.blur();
    });
    assert.equal(await js(() => document.querySelector('#tabs .selected').dataset.value), 'all');
    await key('F');
    assert.equal(await js(() => document.querySelector('#tabs .selected').dataset.value), 'all');
    assert.equal(await js(() => document.querySelector('#categories .selected').dataset.value), 'favorites');
    assert.equal(await count(), 1);
    await key('F');
    assert.equal(await count(), 112);
    const firstPair = await js(() => [...document.querySelectorAll('#list article')].slice(0, 2).map(node => node.dataset.id));
    await js(idValue => document.querySelector('article[data-id="' + CSS.escape(idValue) + '"]').focus(), firstPair[0]);
    await key('J');
    assert.equal(await js(() => document.activeElement.dataset.id), firstPair[1]);
    await key('K');
    assert.equal(await js(() => document.activeElement.dataset.id), firstPair[0]);
    await key('Down');
    assert.equal(await js(() => document.activeElement.dataset.id), firstPair[1]);
    await key('Up');
    assert.equal(await js(() => document.activeElement.dataset.id), firstPair[0]);
    await key('S');
    assert.ok(await visible('#menu'));
    await key('Escape');
    assert.ok(!await visible('#menu'));
    await key('/', ['shift']);
    await until(() => visible('#help-panel'), 'Подсказка по клавише ?');
    assert.equal(await js(() => document.activeElement.id), 'help-close');
    await js(() => document.querySelector('#help-done').focus());
    await key('Tab');
    assert.equal(await js(() => document.activeElement.id), 'help-close');
    await screenshot('help');
    await key('Escape');
    assert.ok(!await visible('#help-panel'));
    assert.ok(await js(() => document.querySelector('#list').contains(document.activeElement)));

    // Умный поиск, история, сортировки.
    await click('#reset-filters');
    for (const value of ['kotlin', 'python', 'hexlet', 'java', 'sql', 'stepik 131507']) await submitSearch(value);
    const history = (await state()).searchHistory;
    assert.deepEqual(history, ['stepik 131507', 'sql', 'java', 'hexlet', 'python']);
    await click('#reset-filters');
    await js(() => { const input = document.querySelector('#search'); input.blur(); input.focus(); });
    await until(() => visible('#search-history'), 'История поиска под строкой');
    assert.equal(await js(() => document.querySelectorAll('#search-history .history-item').length), 5);
    await screenshot('history');
    await key('Down');
    assert.equal(await js(() => document.activeElement.dataset.query), 'stepik 131507');
    await key('Tab');
    assert.ok(!await visible('#search-history'));
    assert.equal(await js(() => document.activeElement.id), 'search');
    await js(() => { const input = document.querySelector('#search'); input.blur(); input.focus(); });
    await until(() => visible('#search-history'), 'Повторное открытие истории');
    await click('#search-history button[data-query="stepik 131507"]');
    assert.equal(await js(() => document.querySelector('#search').value), 'stepik 131507');
    assert.equal(await count(), 2);
    await click('#reset-filters');
    await search('уровень:средний платно:нет');
    assert.equal(await count(), 32);
    await click('#reset-filters');

    const resumeBeforeSort = await resume();
    await click('#sort');
    await menu('price');
    assert.equal(await js(() => document.querySelector('#sort-label').textContent), 'Цена');
    assert.ok(await js(() => document.querySelector('#list article .badge.free')));
    assert.match(await js(() => document.querySelector('#list .group-heading').textContent), /^Цена/);
    await click('#sort');
    await menu('author');
    assert.equal(await js(() => document.querySelector('#sort-label').textContent), 'Автор');
    const authorOrder = await js(() => [...document.querySelectorAll('#list article')].map(card =>
      (card.querySelector('.author')?.textContent || '').toLowerCase().replaceAll('ё', 'е')));
    const nonEmptyAuthors = authorOrder.filter(Boolean);
    assert.deepEqual(nonEmptyAuthors, [...nonEmptyAuthors].sort((a, b) => a.localeCompare(b, 'ru', { sensitivity: 'base' })));
    await click('#sort');
    await menu('opened');
    assert.equal(await js(() => document.querySelector('#list article').dataset.id), id(hexlet));
    assert.equal(await resume(), resumeBeforeSort);
    await click('#sort');
    await menu('source');
    assert.equal(await js(() => document.querySelector('#sort-label').textContent), 'Источник');
    assert.equal(await js(() => document.querySelector('#list article').dataset.id), courses[0].id);
    assert.equal(await resume(), resumeBeforeSort);

    // Теги, оценка и заметка.
    await context(first);
    await menu('tags');
    await until(() => visible('#tags-panel'), 'Панель тегов');
    assert.ok(await js(() => document.querySelector('#tags-panel').contains(document.activeElement)));
    await js(() => document.querySelector('#tags-close').focus());
    await key('Tab', ['shift']);
    assert.equal(await js(() => document.activeElement.id), 'tags-done');
    await click('#tag-options button[data-tag="надо"]');
    await setInput('#tag-input', 'python');
    await click('#tag-add');
    await click('#rating-stars button[data-value="4"]');
    await until(async () => {
      const current = await state();
      return current.ratings[id(python)] === 4 && current.tags[id(python)]?.includes('надо')
        && current.tags[id(python)]?.includes('python');
    }, 'Сохранение тегов и оценки');
    assert.ok(await js(s => [...document.querySelectorAll(s + ' .personal-tag')].map(n => n.textContent).includes('надо'), first));
    assert.equal(await js(s => document.querySelector(s + ' .rating-badge').textContent.trim(), first), '4');
    await screenshot('tags');
    await key('Escape');
    assert.ok(!await visible('#tags-panel'));
    assert.equal(await js(() => document.activeElement.closest('article')?.dataset.id), id(python));
    await click('#tag-filters button[data-value="надо"]');
    assert.equal(await count(), 1);
    await select('categories', 'Python');
    assert.equal(await count(), 1);
    await search('kotlin');
    assert.equal(await count(), 0);
    await click('#reset-filters');

    await click(first + ' [data-action="note"]');
    await until(() => visible('#note-panel'), 'Панель заметки');
    assert.equal(await js(() => document.activeElement.id), 'note-text');
    await js(() => document.querySelector('#note-save').focus());
    await key('Tab');
    assert.equal(await js(() => document.activeElement.id), 'note-close');
    await setInput('#note-text', 'Личная заметка: повторить генераторы и исключения.');
    await until(async () => (await state()).notes[id(python)]?.text.includes('генераторы'), 'Автосохранение заметки');
    await until(() => fs.existsSync(path.join(home, 'notes.md')), 'Автоэкспорт notes.md');
    assert.match(fs.readFileSync(path.join(home, 'notes.md'), 'utf8'), /генераторы/);
    assert.ok(await js(s => document.querySelector(s + ' .note-action').classList.contains('has-note'), first));
    await screenshot('note');
    wc.sendInputEvent({ type: 'mouseDown', x: 800, y: 20, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: 800, y: 20, button: 'left', clickCount: 1 });
    await until(async () => !(await visible('#note-panel')), 'Закрытие заметки кликом вне');
    assert.equal(await js(() => document.activeElement.dataset.action), 'note');
    await click(first + ' [data-action="note"]');
    assert.equal(await js(() => document.querySelector('#note-text').value), 'Личная заметка: повторить генераторы и исключения.');
    await key('Escape');

    // Перезагрузка окна: новые поля и заметка читаются из state.json.
    await js(() => { location.reload(); return true; }).catch(() => {});
    await wait(500);
    win.focus();
    wc.focus();
    await until(async () => await count() === 112, 'Повторная загрузка состояния после reload');
    const reloaded = await state();
    assert.equal(reloaded.notes[id(python)].text, 'Личная заметка: повторить генераторы и исключения.');
    assert.deepEqual(reloaded.tags[id(python)], ['надо', 'python']);
    assert.equal(reloaded.ratings[id(python)], 4);
    assert.ok(await js(s => document.querySelector(s + ' .note-action').classList.contains('has-note'), first));

    // Напоминание с фиксированным временем в renderer.
    const reminderBase = Date.now();
    await js(value => {
      window.__realDateNow = Date.now;
      window.__fakeNow = value;
      Date.now = () => window.__fakeNow;
    }, reminderBase);
    await context(second);
    await menu('remind');
    await until(async () => (await state()).reminders.some(item => item.id === id(hexlet)), 'Сохранение напоминания');
    assert.ok(await js(s => Boolean(document.querySelector(s + ' .reminder-button')), second));
    await js(() => { window.__fakeNow += 3 * 24 * 60 * 60 * 1000 + 60000; window.dispatchEvent(new Event('focus')); });
    await until(async () => (await js(() => document.querySelector('#toast').textContent)).includes('Напоминание'),
      'Тост наступившего напоминания');
    assert.ok(await js(s => document.querySelector(s).classList.contains('reminder-due'), second));
    await js(() => { Date.now = window.__realDateNow; });
    await context(second);
    await menu('unremind');
    await until(async () => !(await state()).reminders.some(item => item.id === id(hexlet)), 'Удаление напоминания');

    // Покупки и сводка расходов.
    await select('categories', 'paid');
    assert.equal(await count(), 12);
    const paidInfo = await js(async () => {
      const card = document.querySelector('#list article');
      const idValue = card.dataset.id;
      const { courses: rows } = await window.api.loadCourses();
      return { id: idValue, price: rows.find(row => row.id === idValue).price };
    });
    const paidCard = '#list article[data-id="' + paidInfo.id + '"]';
    await context(paidCard);
    await menu('purchase');
    await until(async () => Boolean((await state()).purchases[paidInfo.id]), 'Отметка покупки');
    assert.equal((await state()).purchases[paidInfo.id].amount, Number(paidInfo.price.replace(/[^\d]/g, '')));
    assert.ok(await js(s => Boolean(document.querySelector(s + ' .purchase-badge')), paidCard));
    await context(paidCard);
    await menu('purchase');
    await until(async () => !(await state()).purchases[paidInfo.id], 'Снятие отметки покупки');
    await context(paidCard);
    await menu('purchase');
    await until(async () => Boolean((await state()).purchases[paidInfo.id]), 'Повторная отметка покупки');
    await click('#settings');
    await until(async () => !(await js(() => document.querySelector('#spent-summary').textContent)).includes('0 ₽'),
      'Сводка расходов');
    for (const period of ['month', 'week', 'all']) {
      await js(value => {
        const selectNode = document.querySelector('#spent-period');
        selectNode.value = value;
        selectNode.dispatchEvent(new Event('change', { bubbles: true }));
      }, period);
      assert.ok((await js(() => document.querySelector('#spent-summary').textContent)).includes('Потрачено на курсы:'));
    }
    await key('Escape');
    await click('#reset-filters');

    // Помодоро: завершение по часам renderer, сессия и недельные минуты.
    const statusBeforeTimer = await js(async idValue => {
      const current = await window.api.getState();
      return current.progress[idValue]?.status || 'new';
    }, id(python));
    const sessionCount = (await state()).sessions.length;
    const timerBase = Date.now();
    await js(value => {
      window.__realDateNow = Date.now;
      window.__fakeNow = value;
      Date.now = () => window.__fakeNow;
    }, timerBase);
    await click(first + ' .pomodoro-button');
    await until(() => js(s => document.querySelector(s + ' .pomodoro-button').classList.contains('active'), first), 'Запуск Помодоро');
    await js(() => { window.__fakeNow += 25 * 60 * 1000 + 1000; });
    await until(async () => (await state()).sessions.length === sessionCount + 1, 'Запись 25-минутной сессии');
    await js(() => { Date.now = window.__realDateNow; });
    const session = (await state()).sessions.at(-1);
    assert.equal(session.id, id(python));
    assert.equal(session.minutes, 25);
    assert.match(await js(() => document.querySelector('#toast').textContent), /^25 минут с курсом «Python для начинающих»$/);
    assert.match(await js(() => document.querySelector('#week-minutes').textContent), /^25 минут за неделю$/);
    assert.equal(await js(async idValue => (await window.api.getState()).progress[idValue]?.status || 'new', id(python)), statusBeforeTimer);

    // «Учить дальше»: завершённый курс предлагает следующий уровень того же раздела.
    await select('tabs', 'learning');
    for (const selector of await js(() => [...document.querySelectorAll('#list article')].map(card =>
      'article[data-id="' + CSS.escape(card.dataset.id) + '"]'))) {
      await context(selector);
      await menu('new');
    }
    await click('#reset-filters');
    const chain = await js(async () => {
      const { courses: rows } = await window.api.loadCourses();
      for (const course of rows) {
        const next = window.LearningLogic.suggestNext(rows, { [course.id]: { status: 'done' } }, course.id);
        if (next) return { id: course.id, nextId: next.id, nextTitle: next.title };
      }
      return null;
    });
    assert.ok(chain, 'Не найден курс для сценария «Учить дальше»');
    const chainCard = 'article[data-id="' + chain.id + '"]';
    await click(chainCard);
    await until(() => effects.links.at(-1) === courses.find(course => course.id === chain.id).url, 'Открытие базового курса цепочки');
    await context(chainCard);
    await menu('done');
    assert.equal(await js(() => document.querySelector('#resume-kicker').textContent), 'Учить дальше');
    assert.equal(await resume(), chain.nextTitle);
    await context(chainCard);
    assert.ok(await visible('#menu button[data-action="next"]'));
    await key('Escape');

    // Экспорт, импорт, отчёт по ссылкам и резервные копии.
    await wait(350);
    await click('#settings');
    await until(async () => (await js(() => document.querySelector('#link-report').textContent)).includes('Проверено'),
      'Локальный отчёт проверки ссылок');
    const reportText = await js(() => document.querySelector('#link-report').textContent);
    assert.match(reportText, /живых 100/);
    assert.match(reportText, /мёртвых 2/);
    await click('#export-notes');
    await until(async () => (await js(() => document.querySelector('#transfer-result').textContent)).includes('Экспортировано заметок'),
      'Экспорт заметок');
    assert.ok(fs.existsSync(path.join(home, 'notes.md')));
    await click('#export-json');
    await until(async () => (await js(() => document.querySelector('#transfer-result').textContent)).includes('Экспорт готов'),
      'Экспорт JSON');
    const jsonFile = path.join(effects.exportFolder, fs.readdirSync(effects.exportFolder).find(name => /^progress-.*\.json$/.test(name)));
    const payload = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
    assert.equal(payload.format, 'learning-progress-export');
    assert.equal(payload.report.summary.total, 112);
    assert.ok(payload.state.notes[id(python)]);
    await click('#export-md');
    await until(() => fs.existsSync(path.join(effects.exportFolder,
      fs.readdirSync(effects.exportFolder).find(name => /^progress-.*\.md$/.test(name)) || '—')), 'Экспорт Markdown');
    const markdownFile = path.join(effects.exportFolder, fs.readdirSync(effects.exportFolder).find(name => /^progress-.*\.md$/.test(name)));
    assert.match(fs.readFileSync(markdownFile, 'utf8'), /# Отчёт об обучении/);
    payload.state.favorites = [...new Set([...payload.state.favorites, id(hexlet)])];
    payload.state.notes[id(hexlet)] = { text: 'Импортированная заметка', updatedAt: new Date().toISOString() };
    payload.state.tags[id(hexlet)] = ['по работе'];
    fs.writeFileSync(jsonFile, JSON.stringify(payload, null, 2));
    effects.importFile = jsonFile;
    await click('#import-progress');
    await until(async () => {
      const current = await state();
      return current.favorites.includes(id(hexlet)) && current.notes[id(hexlet)]?.text === 'Импортированная заметка';
    }, 'Импорт с объединением по id');
    assert.ok((await js(() => document.querySelector('#transfer-result').textContent)).includes('Импортировано'));
    await wait(400);
    const preview = await js(async () => {
      const { backups } = await window.api.listBackups();
      for (const backup of backups) {
        const item = await window.api.previewRollback(backup.index);
        if (item.ok && item.diff.lines.length) return { index: backup.index, summary: item.summary };
      }
      return null;
    });
    assert.ok(preview, 'Нет резервной копии с отличиями');
    await until(() => js(() => !document.querySelector('#backup-select').disabled
      && document.querySelector('#backup-select').options.length > 0), 'Загрузка списка копий');
    await js(value => {
      const selectNode = document.querySelector('#backup-select');
      selectNode.value = String(value);
      selectNode.dispatchEvent(new Event('change', { bubbles: true }));
    }, preview.index);
    await click('#preview-backup');
    await until(() => visible('#backup-diff'), 'Предпросмотр отката');
    assert.ok((await js(() => document.querySelector('#backup-diff').textContent)).length > 0);
    assert.ok(!await js(() => document.querySelector('#rollback-state').disabled));
    await js(() => document.querySelector('#backup-diff').scrollIntoView({ block: 'center' }));
    await wait(100);
    await screenshot('backup');
    await click('#rollback-state');
    await until(async () => {
      const current = await state();
      return current.favorites.length === preview.summary.favorites
        && Object.keys(current.notes).length === preview.summary.notes
        && Object.values(current.progress).filter(item => item.status === 'done').length === preview.summary.done;
    }, 'Откат состояния из резервной копии');
    await key('Escape');

    // 500 карточек остаются в DOM без виртуализации.
    effects.folder = path.join(home, 'perf');
    await click('#settings');
    await click('#choose-folder');
    await until(async () => await count() === 500, 'Загрузка 500 курсов');
    const render500 = await js(() => {
      const started = performance.now();
      document.querySelector('#levels button[data-value="all"]').click();
      return performance.now() - started;
    });
    assert.equal(await count(), 500);
    assert.ok(render500 < 500, 'Отрисовка 500 карточек заняла ' + render500.toFixed(1) + ' мс');
    await screenshot('500');
    return;
  }

  await counters(1, 1);
  await click('#favorites');
  assert.equal(await count(), 1);
  await click(first);
  await until(() => effects.links.at(-1) === python, 'Повторное открытие завершённого курса');
  await counters(1, 1);
  await click('#reset-filters');
  await select('categories', 'Python');
  await context(second);
  await screenshot('context');
  assert.ok(await visible('#menu'));
  assert.equal(effects.links.length, 1);
  await menu('copy');
  await until(() => effects.copied === hexlet, 'Копирование ссылки');
  await context(second);
  await menu('done');
  await counters(0, 2);
  await context(second);
  await menu('new');
  await counters(0, 1);
  assert.ok(!Object.hasOwn((await state()).progress, id(hexlet)));
  await click('#reset-filters');
  await search('kotlin');
  await select('levels', 'INT');
  await click('#list article .status-chip');
  await menu('done');
  await select('tabs', 'done');
  assert.equal(await count(), 1);
  await search('несуществующий запрос');
  assert.ok(await visible('#list .empty'));
  assert.ok(await js(() => document.querySelector('#random').disabled));
  await click('#reset-filters');
  assert.equal(await count(), 111);
  await click('#refresh');
  await until(async () => await count() === 111, 'Ручное обновление каталога');
  await counters(0, 2);
  await click('#settings');
  await click('#reset-progress');
  await click('#confirm-reset');
  await until(async () => !Object.keys((await state()).progress).length, 'Сброс прогресса');
  await counters(0, 0);
  assert.deepEqual((await state()).favorites, [id(python)]);
  assert.equal((await state()).lastOpened, null);
  if (await visible('#settings-panel')) await click('#dismiss');
  await search(hexlet);
  await click('#random');
  await until(() => effects.links.at(-1) === hexlet, 'Случайный курс из текущей выборки');
  await counters(1, 0);
  await click('#reset-filters');
  await click('#settings');
  effects.folder = path.join(home, 'empty');
  await click('#choose-folder');
  await until(() => visible('#list #retry'), 'Ошибка пустой папки');
  await screenshot('folder-error');
  effects.folder = path.join(home, 'courses');
  await click('#list [data-action="choose"]');
  await until(async () => await count() === 111, 'Смена папки');
  await counters(1, 0);
  win.hide();
  await until(() => !win.isFocused(), 'Потеря фокуса');
  fs.appendFileSync(path.join(effects.folder, 'README.md'), '\n## Тест\n- [Проверка](https://example.org/test)\n');
  win.show();
  win.focus();
  await until(() => win.isFocused(), 'Возврат фокуса');
  await until(async () => await count() === 112, 'Автообновление при получении фокуса');
  await counters(1, 0, 112);
}

if (!process.versions.electron) {
  launch();
} else {
  const { app, shell, clipboard, dialog } = require('electron');
  const { LEARNING_TEST_HOME: home, LEARNING_TEST_PHASE: phase } = process.env;
  app.setPath('userData', home);
  app.setPath('sessionData', home);
  const effects = {
    links: [],
    exportFolder: path.join(home, 'export'),
    importFile: '',
  };
  shell.openExternal = async url => { effects.links.push(url); };
  clipboard.writeText = text => { effects.copied = text; };
  dialog.showOpenDialog = async (_window, options = {}) => {
    const title = options.title || '';
    if (title.includes('Импорт')) return { canceled: false, filePaths: [effects.importFile] };
    if (title.includes('экспортировать')) return { canceled: false, filePaths: [effects.exportFolder] };
    return { canceled: false, filePaths: [effects.folder] };
  };
  app.once('browser-window-created', (_event, win) => {
    win.once('show', async () => {
      try {
        await test(win, home, phase, effects);
        fs.writeFileSync(path.join(home, phase + '.ok'), '');
        console.log('Интерфейс проверен — ' + phase);
        win.close();
      } catch (error) {
        console.error(phase, error);
        app.exit(1);
      }
    });
  });
  require('../src/main/main');
}
