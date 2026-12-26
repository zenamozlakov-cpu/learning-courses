#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_FOLDER, loadCourses } = require('../src/main/courses');
const {
  PROJECT_ROOT, parseArgs, defaultStatePath, readJsonFile, atomicWrite,
  notesToMarkdown, updateReadmeNoteCount, readNoteCount,
} = require('./automation-lib');

async function syncNotes(options = {}) {
  const stateFile = path.resolve(options.stateFile || defaultStatePath());
  const folder = options.folder || DEFAULT_FOLDER;
  const outFile = path.resolve(options.outFile || path.join(path.dirname(stateFile), 'notes.md'));
  const readmeFile = path.resolve(options.readmeFile || path.join(PROJECT_ROOT, 'README.md'));
  let state = {};
  if (fs.existsSync(stateFile)) state = readJsonFile(stateFile);
  const { courses } = await loadCourses(folder);
  const { markdown, count } = notesToMarkdown(courses, state.notes || {}, { generatedAt: options.now || new Date().toISOString() });
  let readmeUpdated = false;
  let readmeCount = null;
  let checkOk = null;
  if (fs.existsSync(readmeFile)) {
    const readme = fs.readFileSync(readmeFile, 'utf8');
    readmeCount = readNoteCount(readme);
    if (options.updateReadme && !options.dryRun) {
      const next = updateReadmeNoteCount(readme, count, options.now || new Date().toISOString().slice(0, 10));
      if (next !== readme) {
        atomicWrite(readmeFile, next);
        readmeUpdated = true;
      }
      readmeCount = readNoteCount(next);
    }
    if (options.check) checkOk = readmeCount === count;
  }
  if (!options.dryRun) atomicWrite(outFile, markdown);
  return { count, outFile, readmeFile, readmeUpdated, readmeCount, checkOk, markdown };
}

async function main() {
  const args = parseArgs();
  if (args.help) {
    console.log([
      'Синхронизация notes.md и счётчика заметок в README проекта. Исходная папка курсов не изменяется.',
      'Использование: node scripts/sync-notes.js [--state FILE] [--folder PATH] [--out FILE]',
      '  [--readme FILE] [--update-readme] [--check] [--dry-run]',
    ].join('\n'));
    return 0;
  }
  const result = await syncNotes({
    stateFile: args.state || defaultStatePath(),
    folder: args.folder || DEFAULT_FOLDER,
    outFile: args.out,
    readmeFile: args.readme,
    updateReadme: Boolean(args['update-readme']),
    check: Boolean(args.check),
    dryRun: Boolean(args['dry-run']),
  });
  console.log('Заметок: ' + result.count + ' · файл: ' + result.outFile);
  if (result.readmeUpdated) console.log('README проекта обновлён.');
  if (args.check) {
    console.log(result.checkOk ? 'Счётчик README актуален.' : 'Счётчик README не совпадает с notes.md.');
    return result.checkOk ? 0 : 2;
  }
  return 0;
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error('Ошибка синхронизации заметок: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = { syncNotes, main };

