#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_FOLDER, loadCourses } = require('../src/main/courses');
const {
  PROJECT_ROOT, parseArgs, numberOption, defaultStatePath, timestampSlug, readJsonFile,
  writeJsonAtomic, atomicWrite, diffCatalogs, migrateState, renderChangesMarkdown,
} = require('./automation-lib');

function appendReport(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# История изменений каталога\n\n';
  if (content && !content.endsWith('\n\n')) content += content.endsWith('\n') ? '\n' : '\n\n';
  atomicWrite(file, content + text);
}

function movedTotal(moved) {
  return Object.values(moved || {}).reduce((sum, count) => sum + count, 0);
}

async function processCycle(options) {
  const folder = options.folder || DEFAULT_FOLDER;
  const before = Array.isArray(options.baseline) ? options.baseline : [];
  const data = options.after ? { courses: options.after, meta: options.meta || {} } : await loadCourses(folder);
  const after = data.courses;
  const diff = diffCatalogs(before, after);
  const warnings = [];
  let migrated = false;
  let backupPath = '';
  let migration = null;
  if (diff.migrations.length && !options.noMigrate) {
    const stateFile = options.stateFile || defaultStatePath();
    if (fs.existsSync(stateFile)) {
      let state;
      try {
        state = readJsonFile(stateFile);
      } catch (error) {
        warnings.push('Не удалось прочитать state.json для миграции: ' + error.message);
      }
      if (state) {
        migration = migrateState(state, diff.migrations);
        warnings.push(...migration.warnings);
        if (movedTotal(migration.moved) > 0) {
          if (options.dryRun) {
            warnings.push('Dry-run: миграция рассчитана, но state.json не изменён.');
          } else {
            backupPath = stateFile + '.url-migration-' + timestampSlug() + '.bak';
            fs.copyFileSync(stateFile, backupPath);
            writeJsonAtomic(stateFile, migration.state);
            migrated = true;
          }
        } else {
          warnings.push('Связанные данные для миграции по URL не найдены.');
        }
      }
    } else {
      warnings.push('state.json не найден: миграция по URL не выполнялась.');
    }
  }
  const markdown = renderChangesMarkdown(diff, {
    generatedAt: new Date().toISOString(),
    sourceFile: data.meta?.sourceFile || 'README.md',
    migrationWarnings: warnings,
    migrated,
    backupPath,
  });
  const reportFile = options.reportFile || path.join(PROJECT_ROOT, 'reports', 'changes.md');
  if (!options.dryRun && (diff.counts.added || diff.counts.removed || diff.counts.changed || diff.migrations.length)) {
    appendReport(reportFile, markdown);
  }
  if (!options.dryRun && options.snapshotFile) {
    writeJsonAtomic(options.snapshotFile, {
      generatedAt: new Date().toISOString(), folder, sourceFile: data.meta?.sourceFile, courses: after,
    });
  }
  return { diff, after, data, markdown, warnings, migrated, backupPath, migration, reportFile };
}

function printCycle(result) {
  const { counts } = result.diff;
  console.log('Наблюдатель: +' + counts.added + ' / −' + counts.removed + ' / изменено ' + counts.changed
    + ' / миграций ' + counts.migrations);
  for (const warning of result.warnings) console.log('Предупреждение: ' + warning);
  if (result.migrated) console.log('Миграция выполнена. Резервная копия: ' + result.backupPath);
}

async function once(options) {
  const folder = options.folder || DEFAULT_FOLDER;
  const snapshotFile = options.snapshotFile || path.join(PROJECT_ROOT, 'reports', '.watch-snapshot.json');
  const current = await loadCourses(folder);
  if (!fs.existsSync(snapshotFile)) {
    if (!options.dryRun) {
      writeJsonAtomic(snapshotFile, {
        generatedAt: new Date().toISOString(), folder, sourceFile: current.meta.sourceFile, courses: current.courses,
      });
    }
    console.log('Снимок сохранён: ' + current.courses.length + ' курсов. Изменений пока нет.');
    return 0;
  }
  let snapshot;
  try {
    snapshot = readJsonFile(snapshotFile);
  } catch (error) {
    throw new Error('Повреждён снимок наблюдателя: ' + error.message);
  }
  const result = await processCycle({
    folder, baseline: snapshot.courses || [], after: current.courses, meta: current.meta,
    stateFile: options.stateFile, reportFile: options.reportFile, snapshotFile,
    noMigrate: options.noMigrate, dryRun: options.dryRun,
  });
  printCycle(result);
  if (!result.diff.counts.added && !result.diff.counts.removed && !result.diff.counts.changed) {
    console.log('Изменений нет.');
  } else if (!options.dryRun) {
    console.log('Отчёт: ' + result.reportFile);
  }
  return 0;
}

async function watch(options) {
  const folder = options.folder || DEFAULT_FOLDER;
  const snapshotFile = options.snapshotFile || path.join(PROJECT_ROOT, 'reports', '.watch-snapshot.json');
  let baseline = (await loadCourses(folder)).courses;
  if (!options.dryRun) {
    writeJsonAtomic(snapshotFile, { generatedAt: new Date().toISOString(), folder, courses: baseline });
  }
  let timer = null;
  let running = false;
  let pending = false;
  async function run() {
    if (running) { pending = true; return; }
    running = true;
    try {
      const current = await loadCourses(folder);
      const result = await processCycle({
        folder, baseline, after: current.courses, meta: current.meta,
        stateFile: options.stateFile, reportFile: options.reportFile, snapshotFile,
        noMigrate: options.noMigrate, dryRun: options.dryRun,
      });
      baseline = current.courses;
      printCycle(result);
    } catch (error) {
      console.error('Ошибка наблюдателя: ' + error.message);
    } finally {
      running = false;
      if (pending) { pending = false; run(); }
    }
  }
  const watcher = fs.watch(folder, (_event, filename) => {
    if (filename && !/^readme\.md$/iu.test(String(filename))) return;
    clearTimeout(timer);
    timer = setTimeout(run, options.debounce || 350);
  });
  watcher.on('error', error => console.error('fs.watch: ' + error.message));
  console.log('Наблюдение за ' + path.join(folder, 'README.md') + '. Ctrl+C — завершить.');
  const stop = () => { clearTimeout(timer); watcher.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

async function main() {
  const args = parseArgs();
  if (args.help) {
    console.log([
      'Наблюдатель за README.md. Пишет diff в reports/changes.md и мигрирует данные по URL.',
      'Использование: node scripts/watch-data.js [--folder PATH] [--state FILE] [--report FILE]',
      '  [--snapshot FILE] [--once] [--dry-run] [--no-migrate] [--debounce MS]',
    ].join('\n'));
    return 0;
  }
  const options = {
    folder: args.folder || DEFAULT_FOLDER,
    stateFile: args.state || defaultStatePath(),
    reportFile: args.report ? path.resolve(args.report) : path.join(PROJECT_ROOT, 'reports', 'changes.md'),
    snapshotFile: args.snapshot ? path.resolve(args.snapshot) : undefined,
    dryRun: Boolean(args['dry-run']),
    noMigrate: Boolean(args['no-migrate']),
    debounce: numberOption(args.debounce, 350, 50, 10000),
  };
  if (args.once) return once(options);
  await watch(options);
  return null;
}

if (require.main === module) {
  main().then(code => { if (code !== null) process.exitCode = code; }).catch(error => {
    console.error('Ошибка наблюдателя: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = { appendReport, processCycle, once, watch, main };

