#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_FOLDER, loadCourses } = require('../src/main/courses');
const {
  PROJECT_ROOT, parseArgs, numberOption, localDateStamp, writeJsonAtomic,
} = require('./automation-lib');

function isTimeoutError(error) {
  if (!error) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  return /timed?\s*out|timeout/i.test(String(error.message || error.cause?.message || error));
}

function classifyStatus(httpStatus, error) {
  if (isTimeoutError(error)) return 'silent';
  if (Number.isInteger(httpStatus)) {
    if (httpStatus >= 200 && httpStatus <= 399) return 'ok';
    if (httpStatus === 404 || httpStatus === 410) return 'dead';
    return 'other';
  }
  if (error) return 'error';
  return 'other';
}

async function checkUrl(url, options = {}) {
  const timeoutMs = options.timeoutMs || 8000;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('В этой версии Node.js недоступен fetch');
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'LearningWidgetLinkAudit/1.0' },
    });
    try { await response.body?.cancel(); } catch {}
    const httpStatus = Number(response.status);
    return {
      url, status: classifyStatus(httpStatus), httpStatus, error: '',
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const normalized = controller.signal.aborted
      ? Object.assign(new Error('timeout'), { name: 'TimeoutError' })
      : error;
    return {
      url,
      status: classifyStatus(null, normalized),
      httpStatus: null,
      error: String(normalized?.message || normalized),
      durationMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

function summarize(results = []) {
  const summary = { total: results.length, ok: 0, dead: 0, silent: 0, other: 0, error: 0, dryRun: 0 };
  for (const result of results) {
    if (result.status === 'dry-run') summary.dryRun++;
    else if (Object.hasOwn(summary, result.status)) summary[result.status]++;
    else summary.other++;
  }
  return { ...summary, deadUrls: results.filter(result => result.status === 'dead').map(result => result.url) };
}

async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

async function runLinks(options = {}) {
  const folder = options.folder || DEFAULT_FOLDER;
  const data = await loadCourses(folder);
  let urls = [...new Set(data.courses.map(course => course.url))];
  const limit = options.limit ? Math.max(1, Number(options.limit)) : 0;
  if (limit) urls = urls.slice(0, limit);
  let results;
  if (options.dryRun) {
    results = urls.map(url => ({
      url, status: 'dry-run', httpStatus: null, error: '', durationMs: 0,
    }));
  } else {
    results = await mapPool(urls, options.concurrency || 6,
      url => checkUrl(url, { timeoutMs: options.timeoutMs || 8000, fetchImpl: options.fetchImpl }));
  }
  const summary = summarize(results);
  const report = {
    generatedAt: new Date().toISOString(),
    folder,
    sourceFile: data.meta.sourceFile,
    totalCourses: data.courses.length,
    uniqueUrls: urls.length,
    timeoutMs: options.timeoutMs || 8000,
    dryRun: Boolean(options.dryRun),
    results,
    summary,
  };
  return { report, data };
}

function printSummary(report, outputPath) {
  const summary = report.summary;
  console.log('Проверка ссылок: ' + report.uniqueUrls + ' URL, курсов: ' + report.totalCourses);
  if (report.dryRun) {
    console.log('Режим dry-run: сетевые запросы не выполнялись. В выборке: ' + summary.dryRun);
  } else {
    console.log('ok: ' + summary.ok + ' · dead: ' + summary.dead + ' · silent: ' + summary.silent
      + ' · other: ' + summary.other + ' · error: ' + summary.error);
    if (summary.deadUrls.length) console.log('Мёртвые ссылки:\n' + summary.deadUrls.map(url => '- ' + url).join('\n'));
  }
  if (outputPath) console.log('Отчёт: ' + outputPath);
}

async function main() {
  const args = parseArgs();
  if (args.help) {
    console.log([
      'Проверка ссылок курсов через HTTP HEAD. Сеть используется только при явном запуске.',
      'Использование: node scripts/check-links.js [--folder PATH] [--limit N] [--timeout MS]',
      '  [--concurrency N] [--report FILE] [--dry-run] [--fail-on-dead]',
    ].join('\n'));
    return 0;
  }
  const timeoutMs = numberOption(args.timeout, 8000, 500, 60000);
  const concurrency = numberOption(args.concurrency, 6, 1, 20);
  const { report } = await runLinks({
    folder: args.folder || DEFAULT_FOLDER,
    limit: args.limit ? numberOption(args.limit, 0, 1, 10000) : 0,
    timeoutMs, concurrency, dryRun: Boolean(args['dry-run']),
  });
  const output = args.report || (args['dry-run'] && !args.report
    ? null : path.join(PROJECT_ROOT, 'reports', 'links-' + localDateStamp() + '.json'));
  if (output) writeJsonAtomic(path.resolve(output), report);
  printSummary(report, output ? path.resolve(output) : null);
  return args['fail-on-dead'] && report.summary.dead ? 2 : 0;
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error('Ошибка проверки ссылок: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = { isTimeoutError, classifyStatus, checkUrl, summarize, mapPool, runLinks };

