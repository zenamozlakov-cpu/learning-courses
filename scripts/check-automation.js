#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCourses, parseMarkdown } = require('../src/main/courses');
const {
  diffCatalogs, migrateState, renderChangesMarkdown, notesToMarkdown,
  updateReadmeNoteCount, readNoteCount, buildDigest,
} = require('./automation-lib');
const { classifyStatus, checkUrl, summarize, runLinks } = require('./check-links');
const { backupState, listBackupFiles } = require('./backup-state');
const { syncNotes } = require('./sync-notes');

const ROOT = path.resolve(__dirname, '..');
const MINI = path.join(ROOT, 'test', 'fixtures', 'Обучение-мини');

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-automation-'));
  return dir;
}

function cleanup(dir) {
  const temp = fs.realpathSync(os.tmpdir());
  const target = fs.realpathSync(dir);
  assert.equal(path.dirname(target), temp);
  assert.match(path.basename(target), /^learning-automation-/);
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 5 });
}

function run(script, args = []) {
  return spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
    cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 120000,
  });
}

function course(id, url, title, price = '', levels = ['BEG']) {
  return {
    id, section: 'Python', subsection: '', title, url, author: 'Анна',
    levels, isPaid: Boolean(price), price, note: '',
  };
}

async function main() {
  // Классификация HTTP и поведение без сети.
  assert.equal(classifyStatus(200), 'ok');
  assert.equal(classifyStatus(301), 'ok');
  assert.equal(classifyStatus(404), 'dead');
  assert.equal(classifyStatus(410), 'dead');
  assert.equal(classifyStatus(500), 'other');
  assert.equal(classifyStatus(null, Object.assign(new Error('timeout'), { name: 'TimeoutError' })), 'silent');
  assert.equal(classifyStatus(null, new Error('ECONNRESET')), 'error');
  const fakeFetch = status => async () => ({ status, body: null });
  assert.equal((await checkUrl('https://example.org', { fetchImpl: fakeFetch(200) })).status, 'ok');
  assert.equal((await checkUrl('https://example.org', { fetchImpl: fakeFetch(404) })).status, 'dead');
  const timeoutFetch = async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); };
  assert.equal((await checkUrl('https://example.org', { fetchImpl: timeoutFetch })).status, 'silent');
  assert.deepEqual(summarize([{ status: 'ok' }, { status: 'dead', url: 'https://dead' }, { status: 'silent' }]), {
    total: 3, ok: 1, dead: 1, silent: 1, other: 0, error: 0, dryRun: 0, deadUrls: ['https://dead'],
  });
  let networkCalled = false;
  const dry = await runLinks({
    folder: MINI, limit: 3, dryRun: true,
    fetchImpl: async () => { networkCalled = true; throw new Error('Сеть запрещена в тесте'); },
  });
  assert.equal(networkCalled, false);
  assert.equal(dry.report.uniqueUrls, 3);
  assert.equal(dry.report.summary.dryRun, 3);
  assert.ok(dry.report.results.every(item => item.status === 'dry-run'));

  // Diff каталога: цена, новая и удалённая запись, миграция по URL.
  const oldA = course('old-a', 'https://example.org/a', 'Курс A');
  const oldB = course('old-b', 'https://example.org/b', 'Курс B');
  const newA = course('new-a', 'https://example.org/a', 'Курс A', '1 500 ₽');
  const newC = course('new-c', 'https://example.org/c', 'Курс C');
  const diff = diffCatalogs([oldA, oldB], [newA, newC]);
  assert.equal(diff.counts.changed, 1);
  assert.equal(diff.counts.migrations, 1);
  assert.equal(diff.counts.added, 1);
  assert.equal(diff.counts.removed, 1);
  assert.equal(diff.migrations[0].oldId, 'old-a');
  assert.equal(diff.migrations[0].newId, 'new-a');
  assert.ok(diff.changed[0].fields.some(field => field.field === 'price'));
  assert.match(renderChangesMarkdown(diff, { migrated: true }), /Внимание: при смене ID/);

  // Миграция связанных данных по URL.
  const state = {
    progress: { 'old-a': { status: 'learning', startedAt: '2026-12-01T10:00:00Z' } },
    favorites: ['old-a', 'keep'],
    lastOpened: { id: 'old-a', at: '2026-12-01T10:00:00Z' },
    notes: { 'old-a': { text: 'Заметка', updatedAt: '2026-12-01T10:00:00Z' } },
    tags: { 'old-a': ['надо'] },
    ratings: { 'old-a': 4 },
    purchases: { 'old-a': { at: '2026-12-01T10:00:00Z', amount: 1500 } },
    reminders: [{ id: 'old-a', at: '2026-12-03T10:00:00Z', text: 'Напомнить' }],
    sessions: [{ id: 'old-a', at: '2026-12-01T10:00:00Z', minutes: 25 }],
  };
  const migrated = migrateState(state, diff.migrations);
  assert.equal(migrated.state.progress['new-a'].status, 'learning');
  assert.equal(Object.hasOwn(migrated.state.progress, 'old-a'), false);
  assert.deepEqual(migrated.state.favorites, ['new-a', 'keep']);
  assert.equal(migrated.state.lastOpened.id, 'new-a');
  assert.equal(migrated.state.notes['new-a'].text, 'Заметка');
  assert.deepEqual(migrated.state.tags['new-a'], ['надо']);
  assert.equal(migrated.state.ratings['new-a'], 4);
  assert.equal(migrated.state.purchases['new-a'].amount, 1500);
  assert.equal(migrated.state.reminders[0].id, 'new-a');
  assert.equal(migrated.state.sessions[0].id, 'new-a');
  assert.equal(state.progress['old-a'].status, 'learning', 'Исходный объект не мутируется');
  assert.ok(Object.values(migrated.moved).some(value => value > 0));
  const conflict = migrateState({
    progress: { old: { status: 'done' }, new: { status: 'learning' } },
  }, [{ oldId: 'old', newId: 'new', title: 'Конфликт' }]);
  assert.equal(conflict.state.progress.new.status, 'learning');
  assert.ok(conflict.warnings.some(text => /Конфликт прогресса/.test(text)));

  // Заметки и README-маркер.
  const notes = notesToMarkdown([oldA], {
    'old-a': { text: 'Первая заметка', updatedAt: '2026-12-01T10:00:00Z' },
    orphan: { text: 'Заметка без курса', updatedAt: '2026-12-02T10:00:00Z' },
  }, { generatedAt: '2026-12-25T12:00:00Z' });
  assert.equal(notes.count, 2);
  assert.match(notes.markdown, /Курс A/);
  assert.match(notes.markdown, /Заметка без курса/);
  let readme = updateReadmeNoteCount('# Проект\n', 2, '2026-12-25');
  assert.equal(readNoteCount(readme), 2);
  readme = updateReadmeNoteCount(readme, 1, '2026-12-26');
  assert.equal(readNoteCount(readme), 1);
  assert.equal((readme.match(/NOTES:START/g) || []).length, 1);

  // Дайджест на фиксированной дате.
  const digest = buildDigest({
    now: '2026-12-25T12:00:00Z', days: 7,
    courses: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    state: {
      progress: {
        a: { status: 'done', completedAt: '2026-12-24T10:00:00Z' },
        b: { status: 'done', completedAt: '2026-12-01T10:00:00Z' },
        c: { status: 'learning', statusChangedAt: '2026-12-25T09:00:00Z' },
        removed: { status: 'done', completedAt: '2026-12-25T09:00:00Z' },
      },
      favorites: ['a', 'removed'],
    },
  });
  assert.equal(digest.text, '+1 завершено, 1 learning, 1 в избранном');

  const dir = tempDir();
  try {
    // Ротация копий state.json.
    const stateFile = path.join(dir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ progress: { a: { status: 'learning' } } }), 'utf8');
    const backupDir = path.join(dir, 'backups');
    for (let minute = 0; minute < 4; minute++) {
      const now = new Date(Date.UTC(2026, 11, 25, 10, minute, 0));
      const result = backupState({ stateFile, outDir: backupDir, keep: 3, now });
      assert.equal(result.ok, true);
    }
    assert.equal(listBackupFiles(backupDir).length, 3);
    assert.match(listBackupFiles(backupDir)[0].name, /2026-12-25T/);

    // Наблюдатель --once: снимок, изменение цены/названия, миграция по URL.
    const folder = path.join(dir, 'courses');
    fs.mkdirSync(folder);
    const original = fs.readFileSync(path.join(MINI, 'README.md'), 'utf8');
    fs.writeFileSync(path.join(folder, 'README.md'), original, 'utf8');
    const oldId = parseMarkdown(original).courses.find(item => item.url === 'https://example.org/python/start').id;
    const watchState = path.join(dir, 'watch-state.json');
    fs.writeFileSync(watchState, JSON.stringify({
      progress: { [oldId]: { status: 'learning', startedAt: '2026-12-01T10:00:00Z', statusChangedAt: '2026-12-01T10:00:00Z' } },
      favorites: [oldId],
    }), 'utf8');
    const snapshot = path.join(dir, 'snapshot.json');
    const report = path.join(dir, 'changes.md');
    let result = run('watch-data.js', ['--once', '--folder', folder, '--state', watchState, '--snapshot', snapshot, '--report', report]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Снимок сохранён/);
    const changed = original.replace('[Python старт]', '[Python старт обновлён]');
    fs.writeFileSync(path.join(folder, 'README.md'), changed, 'utf8');
    const newId = parseMarkdown(changed).courses.find(item => item.url === 'https://example.org/python/start').id;
    result = run('watch-data.js', ['--once', '--folder', folder, '--state', watchState, '--snapshot', snapshot, '--report', report]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /изменено 1/);
    assert.match(result.stdout, /миграций 1/);
    const migratedState = JSON.parse(fs.readFileSync(watchState, 'utf8'));
    assert.equal(migratedState.progress[newId].status, 'learning');
    assert.equal(Object.hasOwn(migratedState.progress, oldId), false);
    assert.deepEqual(migratedState.favorites, [newId]);
    assert.ok(fs.readdirSync(dir).some(name => name.startsWith('watch-state.json.url-migration-')));
    assert.match(fs.readFileSync(report, 'utf8'), /Изменены/);
    assert.match(fs.readFileSync(report, 'utf8'), /Внимание: при смене ID/);

    // Синхронизация notes.md и README в изолированной папке.
    const notesState = path.join(dir, 'notes-state.json');
    fs.writeFileSync(notesState, JSON.stringify({ notes: { [oldId]: { text: 'Проверка', updatedAt: '2026-12-25T10:00:00Z' } } }), 'utf8');
    const tempReadme = path.join(dir, 'README.md');
    fs.writeFileSync(tempReadme, '# Тест\n', 'utf8');
    const synced = await syncNotes({
      stateFile: notesState, folder: MINI, outFile: path.join(dir, 'notes.md'),
      readmeFile: tempReadme, updateReadme: true, check: true, now: '2026-12-25T12:00:00Z',
    });
    assert.equal(synced.count, 1);
    assert.equal(synced.checkOk, true);
    assert.match(fs.readFileSync(path.join(dir, 'notes.md'), 'utf8'), /Проверка/);
    assert.match(fs.readFileSync(tempReadme, 'utf8'), /Актуальных заметок: 1/);

    // CLI аудита без записи отчётов.
    const audit = run('audit-data.js', ['--dry-run']);
    assert.equal(audit.status, 0, audit.stderr);
    assert.match(audit.stdout, /Результат: OK/);
  } finally {
    cleanup(dir);
  }

  console.log('Автоматизация проверена: HTTP-классификация, dry-run ссылок, diff и миграция URL, заметки, дайджест, ротация бэкапов, наблюдатель и аудит.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

