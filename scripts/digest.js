#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_FOLDER, loadCourses } = require('../src/main/courses');
const {
  parseArgs, numberOption, defaultStatePath, readJsonFile, atomicWrite, buildDigest,
} = require('./automation-lib');

async function createDigest(options = {}) {
  const stateFile = path.resolve(options.stateFile || defaultStatePath());
  let state = {};
  if (fs.existsSync(stateFile)) state = readJsonFile(stateFile);
  let courses = null;
  if (options.folder) courses = (await loadCourses(options.folder)).courses;
  else if (options.loadDefaultCourses) courses = (await loadCourses(DEFAULT_FOLDER)).courses;
  const digest = buildDigest({
    state, courses, now: options.now || new Date(), days: options.days || 7,
  });
  return { stateFile, digest };
}

async function main() {
  const args = parseArgs();
  if (args.help) {
    console.log([
      'Дайджест прогресса: «+N завершено, M learning, K в избранном». Сеть не используется.',
      'Использование: node scripts/digest.js [--state FILE] [--folder PATH] [--days N] [--output FILE] [--json]',
    ].join('\n'));
    return 0;
  }
  const { digest } = await createDigest({
    stateFile: args.state || defaultStatePath(),
    folder: args.folder || null,
    loadDefaultCourses: !args.folder && !args['no-courses'],
    days: numberOption(args.days, 7, 1, 3650),
  });
  const output = args.json ? JSON.stringify(digest, null, 2) + '\n' : digest.text + '\n';
  if (args.output && !args['dry-run']) {
    atomicWrite(path.resolve(args.output), output);
    console.log('Дайджест сохранён: ' + path.resolve(args.output));
  }
  process.stdout.write(output);
  return 0;
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error('Ошибка дайджеста: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = { createDigest, main };

