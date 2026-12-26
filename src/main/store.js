'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MIN_WIDTH = 860;
const MIN_HEIGHT = 680;
const BACKUP_COUNT = 5;
const MAX_TEXT = 100000;
const THEMES = new Set(['auto', 'light', 'dark']);
const DENSITIES = new Set(['compact', 'normal']);
const FONT_SIZES = new Set(['S', 'M', 'L']);
const DEFAULT_GOAL = Object.freeze({ type: 'courses', target: 3, period: 'week' });

function defaults(folderPath) {
  return {
    folderPath,
    window: { x: null, y: null, width: 1000, height: MIN_HEIGHT, pinned: true },
    favorites: [],
    progress: {},
    lastOpened: null,
    bgOpacity: 0.8,
    sessions: [],
    goal: { ...DEFAULT_GOAL },
    notes: {},
    reminders: [],
    tags: {},
    ratings: {},
    purchases: {},
    theme: 'auto',
    density: 'normal',
    fontSize: 'M',
    searchHistory: [],
  };
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = id => typeof id === 'string' && id.length > 0 && id.length <= 512
  && !Object.hasOwn(Object.prototype, id);
const isDate = value => typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));
const dateOrNull = value => isDate(value) ? value : null;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isoOr = (value, fallback) => dateOrNull(value) ?? fallback;
const laterDate = (a, b) => {
  const left = dateOrNull(a);
  const right = dateOrNull(b);
  if (!left) return right;
  if (!right) return left;
  return Date.parse(right) > Date.parse(left) ? right : left;
};
const earlierDate = (a, b) => {
  const left = dateOrNull(a);
  const right = dateOrNull(b);
  if (!left) return right;
  if (!right) return left;
  return Date.parse(right) < Date.parse(left) ? right : left;
};
const serialized = value => JSON.stringify(value, null, 2);

function cleanProgress(progress) {
  const result = {};
  for (const [id, entry] of Object.entries(progress)) {
    if (!isId(id) || !isRecord(entry) || !['learning', 'done'].includes(entry.status)) continue;
    result[id] = {
      status: entry.status,
      startedAt: dateOrNull(entry.startedAt),
      completedAt: entry.status === 'done' ? dateOrNull(entry.completedAt) : null,
      statusChangedAt: dateOrNull(entry.statusChangedAt),
      lastOpenedAt: dateOrNull(entry.lastOpenedAt),
    };
  }
  return result;
}

function cleanGoal(goal) {
  if (!isRecord(goal) || !['courses', 'days'].includes(goal.type) || goal.period !== 'week') return null;
  if (!Number.isFinite(goal.target)) return null;
  return { type: goal.type, target: clamp(Math.round(goal.target), 1, 365), period: 'week' };
}

function cleanSessions(sessions) {
  const byId = new Map();
  for (const item of sessions.slice(0, 5000)) {
    if (!isRecord(item) || !isId(item.id) || !isDate(item.at) || !Number.isFinite(item.minutes) || item.minutes <= 0) continue;
    const minutes = clamp(Math.round(item.minutes), 1, 1440);
    byId.set(item.id, { id: item.id, at: item.at, minutes });
  }
  return [...byId.values()];
}

function cleanNotes(notes) {
  const result = {};
  for (const [id, note] of Object.entries(notes)) {
    if (!isId(id) || !isRecord(note) || typeof note.text !== 'string') continue;
    result[id] = {
      text: note.text.slice(0, MAX_TEXT),
      updatedAt: isoOr(note.updatedAt, new Date(0).toISOString()),
    };
  }
  return result;
}

function cleanReminders(reminders) {
  const byId = new Map();
  for (const item of reminders.slice(0, 5000)) {
    if (!isRecord(item) || !isId(item.id) || !isDate(item.at) || typeof item.text !== 'string') continue;
    byId.set(item.id, { id: item.id, at: item.at, text: item.text.slice(0, 1000) });
  }
  return [...byId.values()];
}

function cleanTags(tags) {
  const result = {};
  for (const [id, values] of Object.entries(tags)) {
    if (!isId(id) || !Array.isArray(values)) continue;
    const unique = [];
    for (const raw of values) {
      if (typeof raw !== 'string') continue;
      const value = raw.trim().slice(0, 40);
      if (value && !unique.includes(value)) unique.push(value);
      if (unique.length === 12) break;
    }
    if (unique.length) result[id] = unique;
  }
  return result;
}

function cleanRatings(ratings) {
  const result = {};
  for (const [id, value] of Object.entries(ratings)) {
    if (!isId(id) || !Number.isInteger(value) || value < 1 || value > 5) continue;
    result[id] = value;
  }
  return result;
}

function cleanPurchases(purchases) {
  const result = {};
  for (const [id, purchase] of Object.entries(purchases)) {
    if (!isId(id) || !isRecord(purchase) || !isDate(purchase.at) || !Number.isFinite(purchase.amount) || purchase.amount < 0) continue;
    result[id] = { at: purchase.at, amount: Math.round(clamp(purchase.amount, 0, 1e9) * 100) / 100 };
  }
  return result;
}

function cleanSearchHistory(values) {
  const result = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim().slice(0, 300);
    if (value && !result.includes(value)) result.push(value);
    if (result.length === 5) break;
  }
  return result;
}

function mergeState(current, patch) {
  if (!isRecord(patch)) return current;
  const next = { ...current };
  const {
    folderPath, window, favorites, progress, lastOpened, bgOpacity, sessions, goal,
    notes, reminders, tags, ratings, purchases, theme, density, fontSize, searchHistory,
  } = patch;
  if (typeof folderPath === 'string' && folderPath.trim() && !folderPath.includes('\0')) {
    next.folderPath = folderPath;
  }
  if (isRecord(window)) {
    const bounds = { ...current.window };
    for (const key of ['x', 'y', 'width', 'height']) {
      if (Number.isInteger(window[key]) && Math.abs(window[key]) < 2 ** 31) {
        bounds[key] = window[key];
      }
    }
    bounds.width = Math.max(MIN_WIDTH, bounds.width);
    bounds.height = Math.max(MIN_HEIGHT, bounds.height);
    if (typeof window.pinned === 'boolean') bounds.pinned = window.pinned;
    next.window = bounds;
  }
  if (Array.isArray(favorites)) next.favorites = [...new Set(favorites.filter(isId))];
  // Replace the entire progress map so moving back to "new" really deletes the key.
  if (isRecord(progress)) next.progress = cleanProgress(progress);
  if (lastOpened === null) next.lastOpened = null;
  if (isRecord(lastOpened) && isId(lastOpened.id) && isDate(lastOpened.at)) {
    next.lastOpened = { id: lastOpened.id, at: lastOpened.at };
  }
  if (Number.isFinite(bgOpacity)) next.bgOpacity = clamp(bgOpacity, 0.6, 1);
  if (Array.isArray(sessions)) next.sessions = cleanSessions(sessions);
  if (Object.hasOwn(patch, 'goal')) {
    const cleaned = cleanGoal(goal);
    if (cleaned) next.goal = cleaned;
  }
  if (isRecord(notes)) next.notes = cleanNotes(notes);
  if (Array.isArray(reminders)) next.reminders = cleanReminders(reminders);
  if (isRecord(tags)) next.tags = cleanTags(tags);
  if (isRecord(ratings)) next.ratings = cleanRatings(ratings);
  if (isRecord(purchases)) next.purchases = cleanPurchases(purchases);
  if (THEMES.has(theme)) next.theme = theme;
  if (DENSITIES.has(density)) next.density = density;
  if (FONT_SIZES.has(fontSize)) next.fontSize = fontSize;
  if (Array.isArray(searchHistory)) next.searchHistory = cleanSearchHistory(searchHistory);
  return next;
}

function parseSaved(raw, initial) {
  const saved = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (!isRecord(saved)) throw new SyntaxError('Ожидался объект состояния');
  if (Array.isArray(saved.learned) && !Object.hasOwn(saved, 'progress')) {
    const now = new Date().toISOString();
    saved.progress = Object.fromEntries(saved.learned.filter(isId).map(id => [id, {
      status: 'done', startedAt: null, completedAt: now, statusChangedAt: now, lastOpenedAt: null,
    }]));
  }
  return mergeState(initial, saved);
}

function readState(file, defaultFolder) {
  const initial = defaults(defaultFolder);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { state: initial, dirty: true };
  }
  try {
    const state = parseSaved(raw, initial);
    return { state, dirty: JSON.stringify(state) !== JSON.stringify(JSON.parse(raw.replace(/^\uFEFF/, ''))) };
  } catch {
    fs.rmSync(file + '.bak', { force: true });
    fs.renameSync(file, file + '.bak');
    return { state: initial, dirty: true };
  }
}

function writeAtomic(file, value) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, serialized(value), 'utf8');
  fs.renameSync(temp, file);
}

function backupFile(file, index) {
  return file + '.' + index;
}

function rotateBackups(file, count = BACKUP_COUNT) {
  if (!fs.existsSync(file)) return;
  for (let index = count; index >= 2; index--) {
    const source = backupFile(file, index - 1);
    const target = backupFile(file, index);
    if (!fs.existsSync(source)) continue;
    fs.rmSync(target, { force: true });
    fs.renameSync(source, target);
  }
  fs.copyFileSync(file, backupFile(file, 1));
}

function readBackup(file, index) {
  if (!Number.isInteger(index) || index < 1 || index > BACKUP_COUNT) return null;
  const backup = backupFile(file, index);
  try {
    const raw = fs.readFileSync(backup, 'utf8');
    const stat = fs.statSync(backup);
    const parsed = parseSaved(raw, defaults(''));
    return { index, file: backup, mtime: stat.mtime.toISOString(), size: stat.size, state: parsed };
  } catch {
    return null;
  }
}

function listBackupFiles(file) {
  const result = [];
  for (let index = 1; index <= BACKUP_COUNT; index++) {
    const entry = readBackup(file, index);
    if (!entry) continue;
    result.push({
      index,
      mtime: entry.mtime,
      size: entry.size,
      summary: stateSummary(entry.state),
    });
  }
  return result;
}

function stateSummary(state) {
  return {
    done: Object.values(state.progress).filter(entry => entry.status === 'done').length,
    learning: Object.values(state.progress).filter(entry => entry.status === 'learning').length,
    favorites: state.favorites.length,
    notes: Object.keys(state.notes).length,
    theme: state.theme,
  };
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function stateDiff(current, candidate) {
  const lines = [];
  const add = (kind, key, text) => lines.push({ kind, key, text });
  for (const key of ['folderPath', 'bgOpacity', 'theme', 'density', 'fontSize']) {
    if (!same(current[key], candidate[key])) add('changed', key, key + ': ' + String(current[key]) + ' → ' + String(candidate[key]));
  }
  if (!same(current.goal, candidate.goal)) { const formatGoal = goal => goal ? goal.type + ' ' + goal.target : 'нет'; add('changed', 'goal', 'Цель: ' + formatGoal(current.goal) + ' → ' + formatGoal(candidate.goal)); }
  const favAdded = candidate.favorites.filter(id => !current.favorites.includes(id));
  const favRemoved = current.favorites.filter(id => !candidate.favorites.includes(id));
  for (const id of favAdded) add('added', 'favorites', 'В избранное: ' + id);
  for (const id of favRemoved) add('removed', 'favorites', 'Из избранного: ' + id);

  const progressIds = new Set([...Object.keys(current.progress), ...Object.keys(candidate.progress)]);
  for (const id of progressIds) {
    const before = current.progress[id];
    const after = candidate.progress[id];
    if (!before && after) add('added', 'progress', 'Курс ' + id + ': ' + after.status);
    else if (before && !after) add('removed', 'progress', 'Курс ' + id + ': удалён статус ' + before.status);
    else if (before.status !== after.status) add('changed', 'progress', 'Курс ' + id + ': ' + before.status + ' → ' + after.status);
  }
  if (!same(current.lastOpened, candidate.lastOpened)) {
    add('changed', 'lastOpened', 'Последний открытый: ' + (current.lastOpened?.id || 'нет') + ' → ' + (candidate.lastOpened?.id || 'нет'));
  }
  if (current.sessions.length !== candidate.sessions.length) {
    add('changed', 'sessions', 'Сессии: ' + current.sessions.length + ' → ' + candidate.sessions.length);
  }
  const noteIds = new Set([...Object.keys(current.notes), ...Object.keys(candidate.notes)]);
  for (const id of noteIds) {
    const before = current.notes[id];
    const after = candidate.notes[id];
    if (!before && after) add('added', 'notes', 'Добавлена заметка: ' + id);
    else if (before && !after) add('removed', 'notes', 'Удалена заметка: ' + id);
    else if (before.text !== after.text) add('changed', 'notes', 'Изменена заметка: ' + id);
  }
  if (!same(current.reminders, candidate.reminders)) {
    add('changed', 'reminders', 'Напоминания: ' + current.reminders.length + ' → ' + candidate.reminders.length);
  }
  const tagIds = new Set([...Object.keys(current.tags), ...Object.keys(candidate.tags)]);
  for (const id of tagIds) {
    if (!same(current.tags[id], candidate.tags[id])) add('changed', 'tags', 'Теги ' + id + ': ' + (current.tags[id] || []).join(', ') + ' → ' + (candidate.tags[id] || []).join(', '));
  }
  const ratingIds = new Set([...Object.keys(current.ratings), ...Object.keys(candidate.ratings)]);
  for (const id of ratingIds) {
    if (current.ratings[id] !== candidate.ratings[id]) add('changed', 'ratings', 'Оценка ' + id + ': ' + (current.ratings[id] ?? '—') + ' → ' + (candidate.ratings[id] ?? '—'));
  }
  const purchaseIds = new Set([...Object.keys(current.purchases), ...Object.keys(candidate.purchases)]);
  for (const id of purchaseIds) {
    if (!same(current.purchases[id], candidate.purchases[id])) add('changed', 'purchases', 'Покупка ' + id + ': ' + (current.purchases[id]?.amount ?? '—') + ' → ' + (candidate.purchases[id]?.amount ?? '—'));
  }
  if (!same(current.window, candidate.window)) add('changed', 'window', 'Геометрия или закрепление окна');
  return {
    lines,
    counts: {
      added: lines.filter(line => line.kind === 'added').length,
      removed: lines.filter(line => line.kind === 'removed').length,
      changed: lines.filter(line => line.kind === 'changed').length,
    },
  };
}

function mergeProgress(current, imported) {
  const result = {};
  for (const id of new Set([...Object.keys(current), ...Object.keys(imported)])) {
    const left = current[id];
    const right = imported[id];
    if (!left) {
      result[id] = right;
      continue;
    }
    if (!right) {
      result[id] = left;
      continue;
    }
    const newer = Date.parse(right.statusChangedAt || '') > Date.parse(left.statusChangedAt || '') ? right : left;
    result[id] = {
      ...newer,
      startedAt: earlierDate(left.startedAt, right.startedAt),
      completedAt: newer.status === 'done' ? laterDate(left.completedAt, right.completedAt) : null,
      lastOpenedAt: laterDate(left.lastOpenedAt, right.lastOpenedAt),
    };
  }
  return result;
}

function mergeTags(left, right) {
  const result = { ...left };
  for (const [id, values] of Object.entries(right)) {
    result[id] = [...new Set([...(left[id] || []), ...values])].slice(0, 12);
  }
  return result;
}

function mergeImportedState(current, raw) {
  if (!isRecord(raw)) throw new TypeError('Импортированный файл не является объектом состояния');
  const source = isRecord(raw.state) ? raw.state : raw;
  const recognizable = ['progress', 'favorites', 'notes', 'sessions', 'reminders', 'tags', 'ratings', 'purchases']
    .some(key => Object.hasOwn(source, key));
  if (!recognizable) throw new TypeError('В файле нет полей прогресса обучения');
  const imported = mergeState(defaults(current.folderPath), source);
  const progress = mergeProgress(current.progress, imported.progress);
  const favorites = [...new Set([...current.favorites, ...imported.favorites])];
  const notes = { ...current.notes };
  let notesMerged = 0;
  for (const [id, note] of Object.entries(imported.notes)) {
    if (!notes[id] || Date.parse(note.updatedAt) > Date.parse(notes[id].updatedAt)) {
      notes[id] = note;
      notesMerged++;
    }
  }
  const sessionsById = new Map(current.sessions.map(item => [item.id, item]));
  for (const item of imported.sessions) sessionsById.set(item.id, item);
  const remindersById = new Map(current.reminders.map(item => [item.id, item]));
  for (const item of imported.reminders) remindersById.set(item.id, item);
  const purchases = { ...current.purchases, ...imported.purchases };
  const ratings = { ...current.ratings, ...imported.ratings };
  const lastOpened = !current.lastOpened ? imported.lastOpened
    : !imported.lastOpened ? current.lastOpened
      : Date.parse(imported.lastOpened.at) > Date.parse(current.lastOpened.at) ? imported.lastOpened : current.lastOpened;
  const importedGoal = cleanGoal(source.goal);
  const next = {
    ...current,
    progress,
    favorites,
    notes,
    tags: mergeTags(current.tags, imported.tags),
    ratings,
    purchases,
    sessions: [...sessionsById.values()],
    reminders: [...remindersById.values()],
    lastOpened,
    goal: importedGoal || current.goal,
    searchHistory: cleanSearchHistory([...current.searchHistory, ...imported.searchHistory]),
  };
  const summary = {
    progressAdded: Object.keys(progress).filter(id => !current.progress[id]).length,
    progressUpdated: Object.keys(progress).filter(id => current.progress[id] && !same(current.progress[id], progress[id])).length,
    favoritesAdded: favorites.length - current.favorites.length,
    notesMerged,
    tagsMerged: Object.keys(next.tags).length,
    sessionsAdded: next.sessions.length - current.sessions.length,
    remindersAdded: next.reminders.length - current.reminders.length,
    ratingsMerged: Object.keys(ratings).length,
    purchasesMerged: Object.keys(purchases).length,
  };
  return { state: next, summary };
}

function escapeMarkdown(value) {
  const special = new Set(['\\', '`', '*', '_', '{', '}', '[', ']', '(', ')', '#', '+', '.', '!', '|', '>', '-']);
  return [...String(value)].map(char => special.has(char) ? '\\' + char : char).join('');
}

function notesToMarkdown(state, courses = [], now = new Date()) {
  const byId = new Map(courses.map(course => [course.id, course]));
  const lines = ['# Заметки к курсам', '', 'Экспортировано: ' + now.toISOString(), ''];
  const entries = Object.entries(state.notes).sort((a, b) => Date.parse(b[1].updatedAt) - Date.parse(a[1].updatedAt));
  if (!entries.length) lines.push('Заметок пока нет.', '');
  for (const [id, note] of entries) {
    const course = byId.get(id);
    lines.push('## ' + (course ? escapeMarkdown(course.title) : 'Курс ' + id), '');
    if (course) lines.push('- Ссылка: ' + course.url, '- Раздел: ' + course.section);
    lines.push('- Обновлено: ' + note.updatedAt, '', note.text, '');
  }
  return lines.join('\n');
}

function exportNotesToFile(userData, state, courses = [], now = new Date()) {
  fs.mkdirSync(userData, { recursive: true });
  const target = path.join(userData, 'notes.md');
  const markdown = notesToMarkdown(state, courses, now);
  const temp = target + '.tmp';
  fs.writeFileSync(temp, markdown, 'utf8');
  fs.renameSync(temp, target);
  return { ok: true, path: target, count: Object.keys(state.notes).length };
}

function buildProgressReport(state, courses, now = new Date()) {
  const byId = new Map(courses.map(course => [course.id, course]));
  const statusOf = id => state.progress[id]?.status || 'new';
  const describe = course => ({
    id: course.id,
    title: course.title,
    url: course.url,
    author: course.author,
    section: course.section,
    subsection: course.subsection,
    levels: course.levels,
    isPaid: course.isPaid,
    price: course.price,
    favorite: state.favorites.includes(course.id),
    status: statusOf(course.id),
    startedAt: state.progress[course.id]?.startedAt || null,
    completedAt: state.progress[course.id]?.completedAt || null,
    lastOpenedAt: state.progress[course.id]?.lastOpenedAt || null,
  });
  const all = courses.map(describe);
  const learning = all.filter(course => course.status === 'learning');
  const done = all.filter(course => course.status === 'done');
  const favorites = all.filter(course => course.favorite);
  const spent = Object.values(state.purchases).reduce((sum, item) => sum + item.amount, 0);
  const exportedAt = now.toISOString();
  const report = {
    version: 2,
    format: 'learning-progress-report',
    exportedAt,
    summary: {
      total: courses.length,
      learning: learning.length,
      done: done.length,
      new: courses.length - learning.length - done.length,
      favorites: favorites.length,
      links: new Set(courses.map(course => course.url)).size,
      paid: courses.filter(course => course.isPaid).length,
      spent: Math.round(spent * 100) / 100,
    },
    learning,
    done,
    favorites,
    catalog: all,
  };
  const portableState = {
    progress: state.progress,
    favorites: state.favorites,
    lastOpened: state.lastOpened,
    sessions: state.sessions,
    goal: state.goal,
    notes: state.notes,
    reminders: state.reminders,
    tags: state.tags,
    ratings: state.ratings,
    purchases: state.purchases,
    searchHistory: state.searchHistory,
  };
  return {
    version: 2,
    format: 'learning-progress-export',
    exportedAt,
    report,
    state: portableState,
    orphanProgress: Object.keys(state.progress).filter(id => !byId.has(id)).length,
  };
}

function progressToMarkdown(payload, now = new Date()) {
  const { report } = payload;
  const lines = [
    '# Отчёт об обучении',
    '',
    'Дата: ' + now.toISOString(),
    '',
    '## Сводка',
    '',
    '- Всего курсов: ' + report.summary.total,
    '- Сейчас на обучении: ' + report.summary.learning,
    '- Завершено: ' + report.summary.done,
    '- В избранном: ' + report.summary.favorites,
    '- Уникальных ссылок: ' + report.summary.links,
    '- Платных курсов: ' + report.summary.paid,
    '- Потрачено: ' + report.summary.spent + ' ₽',
    '',
    '## Сейчас на обучении',
    '',
  ];
  if (!report.learning.length) lines.push('Нет активных курсов.', '');
  for (const course of report.learning) {
    lines.push('- [' + escapeMarkdown(course.title) + '](' + course.url + ') — ' + escapeMarkdown(course.author || 'Автор не указан')
      + ' · ' + (course.isPaid ? course.price || 'платно' : 'бесплатно'));
  }
  lines.push('', '## Завершено', '');
  if (!report.done.length) lines.push('Завершённых курсов пока нет.', '');
  for (const course of report.done) {
    lines.push('- [' + escapeMarkdown(course.title) + '](' + course.url + ') — завершён ' + (course.completedAt || '—'));
  }
  lines.push('', '## Избранное', '');
  if (!report.favorites.length) lines.push('Избранных курсов пока нет.', '');
  for (const course of report.favorites) {
    lines.push('- [' + escapeMarkdown(course.title) + '](' + course.url + ') — статус: ' + course.status);
  }
  lines.push('', '## Ссылки и цены', '', '| Курс | Ссылка | Цена | Статус |', '|---|---|---|---|');
  for (const course of report.catalog) {
    lines.push('| ' + escapeMarkdown(course.title) + ' | ' + course.url + ' | '
      + (course.isPaid ? course.price || 'платно' : 'бесплатно') + ' | ' + course.status + ' |');
  }
  lines.push('');
  return lines.join('\n');
}

function createStore(userData, defaultFolder, onError = console.error) {
  fs.mkdirSync(userData, { recursive: true });
  const file = path.join(userData, 'state.json');
  let { state, dirty } = readState(file, defaultFolder);
  let lastWritten = dirty ? null : serialized(state);
  let timer;

  // Final writes on close must be complete before the main process exits.
  function flush() {
    clearTimeout(timer);
    if (!dirty) return true;
    const value = serialized(state);
    if (value === lastWritten) {
      dirty = false;
      return true;
    }
    try {
      rotateBackups(file);
      writeAtomic(file, state);
      lastWritten = value;
      dirty = false;
      return true;
    } catch (error) {
      onError(error);
      return false;
    }
  }

  function patchState(patch) {
    const next = mergeState(state, patch);
    if (!same(next, state)) {
      state = next;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(flush, 150);
    }
    return state;
  }

  function listBackups() {
    return listBackupFiles(file);
  }

  function previewRollback(index) {
    const backup = readBackup(file, index);
    if (!backup) return { ok: false, error: 'Резервная копия не найдена или повреждена' };
    const candidate = { ...backup.state, folderPath: backup.state.folderPath || state.folderPath };
    return {
      ok: true,
      index,
      mtime: backup.mtime,
      size: backup.size,
      summary: stateSummary(backup.state),
      diff: stateDiff(state, candidate),
    };
  }

  function rollback(index) {
    const backup = readBackup(file, index);
    if (!backup) return { ok: false, error: 'Резервная копия не найдена или повреждена' };
    try {
      const candidate = { ...backup.state, folderPath: backup.state.folderPath || state.folderPath };
      const diff = stateDiff(state, candidate);
      rotateBackups(file);
      writeAtomic(file, candidate);
      state = candidate;
      lastWritten = serialized(state);
      dirty = false;
      clearTimeout(timer);
      return { ok: true, state, diff };
    } catch (error) {
      onError(error);
      return { ok: false, error: error.message };
    }
  }

  function replaceState(next) {
    const sanitized = mergeState(defaults(state.folderPath), next);
    sanitized.folderPath = state.folderPath;
    sanitized.window = { ...state.window };
    state = sanitized;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush, 150);
    return state;
  }

  flush();
  return {
    dir: userData, file, getState: () => state, patchState, flush,
    listBackups, previewRollback, rollback, replaceState,
  };
}

module.exports = {
  createStore, defaults, mergeState, mergeImportedState, stateDiff, buildProgressReport,
  progressToMarkdown, notesToMarkdown, exportNotesToFile, listBackupFiles, readBackup,
  MIN_WIDTH, MIN_HEIGHT, BACKUP_COUNT,
};

