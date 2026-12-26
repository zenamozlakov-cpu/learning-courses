'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const {
  createStore, defaults, mergeImportedState, buildProgressReport, progressToMarkdown,
  notesToMarkdown, exportNotesToFile, BACKUP_COUNT,
} = require('../src/main/store');

const now = new Date('2026-12-25T12:00:00.000Z');
const courses = [
  {
    id: 'a', section: 'Kotlin', subsection: '', title: 'Основы Kotlin', url: 'https://example.org/kotlin',
    author: 'Хекслет', levels: ['BEG'], isPaid: false, price: '', note: '',
  },
  {
    id: 'b', section: 'Kotlin', subsection: 'Платные', title: 'PRO Kotlin', url: 'https://example.org/pro',
    author: 'Stepik', levels: ['INT'], isPaid: true, price: '2 700 ₽', note: '',
  },
  {
    id: 'c', section: 'Python', subsection: '', title: 'Python [практика]', url: 'https://example.org/python',
    author: 'Hexlet', levels: ['BEG'], isPaid: false, price: '', note: '',
  },
];

async function checkStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-store-'));
  const file = path.join(dir, 'state.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const open = () => createStore(dir, 'courses', error => { throw error; });

  try {
    const initial = defaults('courses');
    const store = open();
    assert.deepEqual(read(), initial);
    assert.deepEqual(store.getState(), initial);
    assert.deepEqual(store.patchState({
      window: { pinned: 'no', x: 4.2, y: false }, folderPath: 1234,
      progress: [], favorites: {}, lastOpened: { id: 'test' }, bgOpacity: 'low',
      theme: 'neon', density: 'huge', fontSize: 'XXL', goal: { type: 'x', target: 0, period: 'day' },
      sessions: 'bad', notes: [], reminders: {}, tags: [], ratings: [], purchases: [], searchHistory: 'x',
      other: 123,
    }), initial);

    const all = store.patchState({
      favorites: ['a', '', 'a', 4, 'b'], folderPath: 'courses2',
      bgOpacity: 0.75, window: { width: 920, height: 100, x: -960, y: 0, pinned: false },
      sessions: [
        { id: 's1', at: '2026-12-25T09:00:00.000Z', minutes: 25 },
        { id: 's1', at: '2026-12-25T10:00:00.000Z', minutes: 25.4 },
        { id: '', at: '2026-12-25T09:00:00.000Z', minutes: 10 },
        { id: 's2', at: 'bad', minutes: 10 },
        { id: 's3', at: '2026-12-25T09:00:00.000Z', minutes: 0 },
      ],
      goal: { type: 'days', target: 5.4, period: 'week' },
      notes: {
        a: { text: 'Повторить корутины', updatedAt: '2026-12-25T10:00:00.000Z' },
        '': { text: 'bad', updatedAt: '2026-12-25T10:00:00.000Z' },
        b: { text: 42, updatedAt: '2026-12-25T10:00:00.000Z' },
      },
      reminders: [
        { id: 'a', at: '2026-12-28T10:00:00.000Z', text: 'Вернуться к Kotlin' },
        { id: 'a', at: '2026-12-29T10:00:00.000Z', text: 'Новое напоминание' },
        { id: 'b', at: 'bad', text: 'bad' },
      ],
      tags: {
        a: ['надо', ' по работе ', 'надо', '', 42, 'сложное'],
        b: [''],
        c: 'bad',
      },
      ratings: { a: 5, b: 0, c: 3.5, d: 2 },
      purchases: {
        b: { at: '2026-12-25T11:00:00.000Z', amount: 2700.126 },
        c: { at: 'bad', amount: 100 },
        d: { at: '2026-12-25T11:00:00.000Z', amount: -1 },
      },
      theme: 'dark', density: 'compact', fontSize: 'L',
      searchHistory: ['kotlin', 'kotlin', ' stepik 131507 ', '', 7, 'python', 'css', 'rust', 'sql'],
    });
    assert.deepEqual(all.sessions, [{ id: 's1', at: '2026-12-25T10:00:00.000Z', minutes: 25 }]);
    assert.deepEqual(all.goal, { type: 'days', target: 5, period: 'week' });
    assert.deepEqual(all.notes, { a: { text: 'Повторить корутины', updatedAt: '2026-12-25T10:00:00.000Z' } });
    assert.deepEqual(all.reminders, [{ id: 'a', at: '2026-12-29T10:00:00.000Z', text: 'Новое напоминание' }]);
    assert.deepEqual(all.tags, { a: ['надо', 'по работе', 'сложное'] });
    assert.deepEqual(all.ratings, { a: 5, d: 2 });
    assert.deepEqual(all.purchases, { b: { at: '2026-12-25T11:00:00.000Z', amount: 2700.13 } });
    assert.equal(all.theme, 'dark');
    assert.equal(all.density, 'compact');
    assert.equal(all.fontSize, 'L');
    assert.deepEqual(all.searchHistory, ['kotlin', 'stepik 131507', 'python', 'css', 'rust']);

    assert.deepEqual(read(), initial, 'До debounce файл не должен меняться');
    await wait(220);
    assert.deepEqual(read(), all);
    assert.deepEqual(open().getState(), all);
    assert.equal(fs.existsSync(file + '.tmp'), false);
    assert.ok(fs.existsSync(file + '.1'), 'Первая запись создаёт резервную копию предыдущего состояния');
    assert.deepEqual(JSON.parse(fs.readFileSync(file + '.1', 'utf8')), initial);

    // Пять резервных копий с ротацией: .1 — самая свежая.
    for (let target = 4; target <= 10; target++) {
      store.patchState({ goal: { type: 'courses', target, period: 'week' } });
      assert.equal(store.flush(), true);
    }
    for (let index = 1; index <= BACKUP_COUNT; index++) {
      assert.ok(fs.existsSync(file + '.' + index), 'Нет копии .' + index);
    }
    assert.equal(fs.existsSync(file + '.6'), false);
    assert.equal(JSON.parse(fs.readFileSync(file + '.1', 'utf8')).goal.target, 9);
    assert.equal(JSON.parse(fs.readFileSync(file + '.5', 'utf8')).goal.target, 5);
    assert.equal(read().goal.target, 10);
    assert.equal(store.flush(), true);
    assert.equal(JSON.parse(fs.readFileSync(file + '.1', 'utf8')).goal.target, 9, 'Повторный flush без изменений не ротирует копии');

    const backups = store.listBackups();
    assert.equal(backups.length, 5);
    assert.equal(backups[0].index, 1);
    assert.equal(backups[0].summary.done, 0);
    assert.equal(backups[0].summary.theme, 'dark');
    const preview = store.previewRollback(1);
    assert.equal(preview.ok, true);
    assert.ok(preview.diff.lines.some(line => line.key === 'goal' && /10.*9/.test(line.text)), 'Diff цели должен быть виден');
    assert.equal(read().goal.target, 10, 'Предпросмотр не меняет состояние');
    const rolled = store.rollback(1);
    assert.equal(rolled.ok, true);
    assert.equal(store.getState().goal.target, 9);
    assert.equal(read().goal.target, 9);
    assert.equal(JSON.parse(fs.readFileSync(file + '.1', 'utf8')).goal.target, 10, 'Текущее состояние сохранено перед откатом');
    assert.equal(store.previewRollback(99).ok, false);

    // Последовательные быстрые patchState не теряют поля друг друга.
    store.patchState({ notes: { a: { text: 'Заметка', updatedAt: '2026-12-25T12:00:00.000Z' } } });
    store.patchState({ tags: { a: ['надо'] } });
    store.patchState({ ratings: { a: 4 } });
    store.patchState({ reminders: [{ id: 'a', at: '2026-12-28T10:00:00.000Z', text: 'Напомнить' }] });
    store.patchState({ purchases: { b: { at: '2026-12-25T11:00:00.000Z', amount: 2700 } } });
    assert.equal(store.flush(), true);
    assert.equal(read().notes.a.text, 'Заметка');
    assert.deepEqual(read().tags.a, ['надо']);
    assert.equal(read().ratings.a, 4);
    assert.equal(read().reminders.length, 1);
    assert.equal(read().purchases.b.amount, 2700);

    // Экспорт заметок в notes.md рядом с состоянием, источник курсов не меняется.
    const notesPath = path.join(dir, 'notes.md');
    const exportedNotes = exportNotesToFile(dir, store.getState(), courses, now);
    assert.deepEqual(exportedNotes, { ok: true, path: notesPath, count: 1 });
    const notesMd = fs.readFileSync(notesPath, 'utf8');
    assert.match(notesMd, /## Основы Kotlin/);
    assert.match(notesMd, /https:\/\/example\.org\/kotlin/);
    assert.match(notesMd, /Заметка/);
    assert.match(notesToMarkdown({ ...store.getState(), notes: {} }, courses, now), /Заметок пока нет/);

    // JSON и Markdown отчёты: learning, done, избранное, ссылки, цены.
    const reportState = {
      ...store.getState(),
      favorites: ['a', 'b'],
      progress: {
        a: { status: 'learning', startedAt: '2026-12-25T09:00:00.000Z', completedAt: null, statusChangedAt: '2026-12-25T09:00:00.000Z', lastOpenedAt: '2026-12-25T10:00:00.000Z' },
        b: { status: 'done', startedAt: '2026-12-24T09:00:00.000Z', completedAt: '2026-12-25T11:00:00.000Z', statusChangedAt: '2026-12-25T11:00:00.000Z', lastOpenedAt: '2026-12-25T11:00:00.000Z' },
        removed: { status: 'done', startedAt: null, completedAt: '2026-12-25T11:00:00.000Z', statusChangedAt: '2026-12-25T11:00:00.000Z', lastOpenedAt: null },
      },
      sessions: [{ id: 's1', at: '2026-12-25T09:00:00.000Z', minutes: 25 }],
    };
    const report = buildProgressReport(reportState, courses, now);
    assert.equal(report.format, 'learning-progress-export');
    assert.equal(report.report.summary.total, 3);
    assert.equal(report.report.summary.learning, 1);
    assert.equal(report.report.summary.done, 1);
    assert.equal(report.report.summary.favorites, 2);
    assert.equal(report.report.summary.links, 3);
    assert.equal(report.report.summary.paid, 1);
    assert.equal(report.report.summary.spent, 2700);
    assert.equal(report.report.catalog[1].price, '2 700 ₽');
    assert.equal(report.orphanProgress, 1);
    const markdown = progressToMarkdown(report, now);
    assert.match(markdown, /## Сейчас на обучении/);
    assert.match(markdown, /## Завершено/);
    assert.match(markdown, /## Избранное/);
    assert.match(markdown, /## Ссылки и цены/);
    assert.match(markdown, /2 700 ₽/);
    assert.match(markdown, /https:\/\/example\.org\/python/);

    // Импорт JSON с валидацией и слиянием по id.
    const fresh = defaults('other');
    const importedRaw = {
      ...report,
      state: {
        ...report.state,
        favorites: ['b', 'c'],
        progress: {
          a: { status: 'done', startedAt: '2026-12-26T09:00:00.000Z', completedAt: '2026-12-26T10:00:00.000Z', statusChangedAt: '2026-12-26T10:00:00.000Z', lastOpenedAt: '2026-12-26T10:00:00.000Z' },
          c: { status: 'learning', startedAt: '2026-12-26T11:00:00.000Z', completedAt: null, statusChangedAt: '2026-12-26T11:00:00.000Z', lastOpenedAt: null },
          bad: { status: 'archived' },
        },
        notes: {
          a: { text: 'Более свежая', updatedAt: '2026-12-26T12:00:00.000Z' },
          c: { text: 'Новая заметка', updatedAt: '2026-12-26T12:00:00.000Z' },
        },
        tags: { a: ['по работе'], c: ['сложное'] },
        ratings: { a: 5, c: 4 },
        purchases: { b: { at: '2026-12-26T12:00:00.000Z', amount: 2500 } },
        sessions: [{ id: 's1', at: '2026-12-25T09:00:00.000Z', minutes: 25 }, { id: 's2', at: '2026-12-26T09:00:00.000Z', minutes: 25 }],
        reminders: [{ id: 'c', at: '2026-12-30T10:00:00.000Z', text: 'Проверить' }],
      },
    };
    const base = {
      ...fresh,
      progress: { b: { status: 'learning', startedAt: '2026-12-20T09:00:00.000Z', completedAt: null, statusChangedAt: '2026-12-20T09:00:00.000Z', lastOpenedAt: '2026-12-21T09:00:00.000Z' } },
      favorites: ['b'], notes: { a: { text: 'Старая', updatedAt: '2026-12-20T12:00:00.000Z' } },
      tags: { a: ['надо'] }, ratings: { b: 2 }, purchases: { b: { at: '2026-12-20T12:00:00.000Z', amount: 2000 } },
      sessions: [{ id: 's1', at: '2026-12-25T09:00:00.000Z', minutes: 25 }],
    };
    const merged = mergeImportedState(base, importedRaw);
    assert.equal(merged.state.progress.b.status, 'learning', 'Более старый импорт не перетирает свежий статус');
    assert.equal(merged.state.progress.a.status, 'done');
    assert.equal(merged.state.progress.a.startedAt, '2026-12-26T09:00:00.000Z');
    assert.equal(merged.state.progress.c.status, 'learning');
    assert.equal(merged.state.progress.bad, undefined);
    assert.deepEqual(merged.state.favorites, ['b', 'c']);
    assert.equal(merged.state.notes.a.text, 'Более свежая');
    assert.equal(merged.state.notes.c.text, 'Новая заметка');
    assert.deepEqual(merged.state.tags.a, ['надо', 'по работе']);
    assert.equal(merged.state.ratings.b, 2);
    assert.equal(merged.state.ratings.c, 4);
    assert.equal(merged.state.purchases.b.amount, 2500);
    assert.equal(merged.state.sessions.length, 2);
    assert.equal(merged.state.reminders.length, 1);
    assert.ok(merged.summary.progressAdded >= 2);
    assert.throws(() => mergeImportedState(base, { hello: 'world' }), /нет полей прогресса/);
    assert.throws(() => mergeImportedState(base, null), /не является объектом/);

    // Импорт записывается атомарно и не меняет путь к папке и окно.
    const importedStoreState = store.replaceState({ ...merged.state, folderPath: 'hacked', window: { x: 1 } });
    store.flush();
    assert.equal(importedStoreState.folderPath, 'courses2');
    assert.deepEqual(importedStoreState.window, store.getState().window);
    assert.equal(importedStoreState.notes.a.text, 'Более свежая');

    // Миграция старого learned без progress.
    fs.writeFileSync(file, JSON.stringify({ learned: ['a', 'b'], favorites: ['b'] }));
    const migrated = open();
    const saved = read();
    const { progress } = saved;
    assert.ok(!Object.hasOwn(saved, 'learned'));
    assert.ok(Number.isFinite(Date.parse(progress.a.completedAt)));
    assert.deepEqual(progress.a, {
      status: 'done', startedAt: null, completedAt: progress.a.completedAt,
      statusChangedAt: progress.a.completedAt, lastOpenedAt: null,
    });
    assert.deepEqual(progress.b, progress.a);
    assert.equal(saved.theme, 'auto');
    assert.deepEqual(saved.goal, { type: 'courses', target: 3, period: 'week' });
    const lastOpened = { id: 'a', at: progress.a.completedAt };
    migrated.patchState({ progress: { a: progress.a }, lastOpened });
    migrated.flush();
    assert.deepEqual(read().progress, { a: progress.a });
    assert.deepEqual(read().lastOpened, lastOpened);
    migrated.patchState({ progress: {}, lastOpened: null });
    migrated.flush();
    assert.deepEqual(read().progress, {});
    assert.equal(read().lastOpened, null);
    assert.deepEqual(read().favorites, ['b']);

    // Битый JSON переименовывается в .bak, состояние создаётся заново.
    fs.writeFileSync(file, '{broken');
    const recovered = open();
    assert.deepEqual(recovered.getState(), defaults('courses'));
    assert.equal(fs.readFileSync(file + '.bak', 'utf8'), '{broken');
    assert.deepEqual(read(), defaults('courses'));
    assert.equal(fs.existsSync(file + '.tmp'), false);

    console.log('Проверены новые поля, валидация, debounce, ротация .1–.5, diff и откат, заметки, экспорт/импорт и миграция.');
  } finally {
    for (const name of fs.readdirSync(dir)) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
    fs.rmdirSync(dir);
  }
}

checkStore().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

