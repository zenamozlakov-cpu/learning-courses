#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  PROJECT_ROOT, parseArgs, numberOption, defaultStatePath, timestampSlug, readJsonFile, atomicWrite,
} = require('./automation-lib');

const BACKUP_PATTERN = /^state-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d+)?\.json$/u;

function listBackupFiles(outDir) {
  if (!fs.existsSync(outDir)) return [];
  return fs.readdirSync(outDir).filter(name => BACKUP_PATTERN.test(name))
    .map(name => {
      const file = path.join(outDir, name);
      const stat = fs.statSync(file);
      return { name, file, mtimeMs: stat.mtimeMs, size: stat.size };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
}

function backupState(options = {}) {
  const stateFile = path.resolve(options.stateFile || defaultStatePath());
  const outDir = path.resolve(options.outDir || path.join(PROJECT_ROOT, 'backups'));
  const keep = Math.max(1, Number(options.keep) || 7);
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  if (!fs.existsSync(stateFile)) return { ok: false, error: 'Файл состояния не найден: ' + stateFile };
  let parsed;
  try {
    parsed = readJsonFile(stateFile);
  } catch (error) {
    return { ok: false, error: 'state.json повреждён: ' + error.message };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'state.json не является объектом' };
  }
  const base = 'state-' + timestampSlug(now);
  let name = base + '.json';
  let suffix = 2;
  while (fs.existsSync(path.join(outDir, name))) name = base + '-' + suffix++ + '.json';
  const target = path.join(outDir, name);
  if (options.dryRun) {
    return { ok: true, dryRun: true, path: target, source: stateFile, removed: [] };
  }
  const raw = fs.readFileSync(stateFile, 'utf8');
  atomicWrite(target, raw);
  const files = listBackupFiles(outDir);
  const removed = [];
  for (const file of files.slice(keep)) {
    if (path.dirname(file.file) !== outDir) continue;
    fs.rmSync(file.file, { force: true });
    removed.push(file.file);
  }
  return { ok: true, path: target, source: stateFile, removed, kept: listBackupFiles(outDir).length };
}

async function main() {
  const args = parseArgs();
  if (args.help) {
    console.log([
      'Резервная копия state.json с ротацией. Сеть не используется.',
      'Использование: node scripts/backup-state.js [--state FILE] [--out DIR] [--keep N] [--dry-run]',
    ].join('\n'));
    return 0;
  }
  const result = backupState({
    stateFile: args.state || defaultStatePath(),
    outDir: args.out || path.join(PROJECT_ROOT, 'backups'),
    keep: numberOption(args.keep, 7, 1, 100),
    dryRun: Boolean(args['dry-run']),
  });
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  if (result.dryRun) {
    console.log('Будет создана копия: ' + result.path);
  } else {
    console.log('Сохранено: ' + result.path);
    if (result.removed.length) console.log('Удалено старых копий: ' + result.removed.length);
  }
  return 0;
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error('Ошибка резервного копирования: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = { BACKUP_PATTERN, listBackupFiles, backupState, main };

