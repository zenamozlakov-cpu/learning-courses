#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCourses, DEFAULT_FOLDER } = require('../src/main/courses');
const { PROJECT_ROOT, parseArgs, localDateStamp, atomicWrite, writeJsonAtomic } = require('./automation-lib');

async function runAudit(options = {}) {
  const checkScript = path.join(__dirname, 'check-data.js');
  const check = spawnSync(process.execPath, [checkScript], {
    cwd: PROJECT_ROOT, encoding: 'utf8', windowsHide: true, timeout: options.timeoutMs || 120000,
  });
  const folder = options.folder || DEFAULT_FOLDER;
  let snapshot = null;
  let snapshotError = '';
  try {
    const data = await loadCourses(folder);
    snapshot = {
      sourceFile: data.meta.sourceFile,
      total: data.meta.total,
      sectionsCount: data.meta.sectionsCount,
      freeCount: data.meta.freeCount,
      paidCount: data.meta.paidCount,
      warnings: data.meta.warnings,
      uniqueUrls: new Set(data.courses.map(course => course.url)).size,
    };
  } catch (error) {
    snapshotError = error.message;
  }
  const report = {
    generatedAt: new Date().toISOString(),
    folder,
    ok: check.status === 0,
    exitCode: check.status,
    stdout: (check.stdout || '').trim(),
    stderr: (check.stderr || '').trim(),
    snapshot,
    snapshotError,
  };
  return report;
}

function auditText(report) {
  const lines = [
    'Аудит данных: ' + report.generatedAt,
    'Результат: ' + (report.ok ? 'OK' : 'ОШИБКА'),
  ];
  if (report.stdout) lines.push('', report.stdout);
  if (report.stderr) lines.push('', 'STDERR: ' + report.stderr);
  if (report.snapshot) {
    lines.push('', 'Снимок: ' + report.snapshot.total + ' записей, '
      + report.snapshot.sectionsCount + ' разделов, ' + report.snapshot.uniqueUrls + ' уникальных URL, '
      + report.snapshot.freeCount + ' бесплатных, ' + report.snapshot.paidCount + ' платных.');
    if (report.snapshot.warnings.length) lines.push('Предупреждений: ' + report.snapshot.warnings.length);
  }
  if (report.snapshotError) lines.push('Ошибка снимка: ' + report.snapshotError);
  return lines.join('\n') + '\n';
}

async function main() {
  const args = parseArgs();
  if (args.help) {
    console.log([
      'Ежедневный аудит каталога: запускает check:data и сохраняет отчёт.',
      'Использование: node scripts/audit-data.js [--folder PATH] [--out DIR] [--dry-run]',
    ].join('\n'));
    return 0;
  }
  const report = await runAudit({ folder: args.folder || DEFAULT_FOLDER });
  const outDir = path.resolve(args.out || path.join(PROJECT_ROOT, 'reports'));
  const stamp = localDateStamp();
  const jsonFile = path.join(outDir, 'audit-' + stamp + '.json');
  const textFile = path.join(outDir, 'audit-' + stamp + '.txt');
  if (!args['dry-run']) {
    writeJsonAtomic(jsonFile, report);
    atomicWrite(textFile, auditText(report));
  }
  process.stdout.write(auditText(report));
  if (!args['dry-run']) console.log('Отчёты: ' + jsonFile + ' и ' + textFile);
  return report.ok ? 0 : 1;
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error('Ошибка аудита: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = { runAudit, auditText, main };

