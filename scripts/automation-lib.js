'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv = process.argv.slice(2)) {
  const result = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i];
    if (!value.startsWith('--')) {
      result._.push(value);
      continue;
    }
    const key = value.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      result[key] = next;
      i++;
    } else {
      result[key] = true;
    }
  }
  return result;
}

function numberOption(value, fallback, min = -Infinity, max = Infinity) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function defaultStatePath() {
  if (process.env.APPDATA) return path.join(process.env.APPDATA, 'Обучение', 'state.json');
  return path.join(os.homedir(), '.config', 'learning-widget', 'state.json');
}

function localDateStamp(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(value.getTime())) throw new RangeError('Некорректная дата');
  const pad = number => String(number).padStart(2, '0');
  return value.getFullYear() + '-' + pad(value.getMonth() + 1) + '-' + pad(value.getDate());
}

function timestampSlug(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  const pad = number => String(number).padStart(2, '0');
  return localDateStamp(value) + 'T' + pad(value.getHours()) + '-' + pad(value.getMinutes()) + '-' + pad(value.getSeconds());
}

function readJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp-' + process.pid + '-' + Date.now();
  try {
    fs.writeFileSync(temp, content, 'utf8');
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch {}
    throw error;
  }
}

function writeJsonAtomic(file, value) {
  atomicWrite(file, JSON.stringify(value, null, 2) + '\n');
}

function courseFields(course) {
  return {
    title: course.title || '',
    author: course.author || '',
    section: course.section || '',
    subsection: course.subsection || '',
    levels: Array.isArray(course.levels) ? course.levels : [],
    price: course.price || '',
    isPaid: Boolean(course.isPaid),
    note: course.note || '',
    url: course.url || '',
  };
}

function similarity(left, right) {
  let score = 0;
  if (left.title === right.title) score += 8;
  if (left.author === right.author) score += 3;
  if (left.section === right.section) score += 2;
  if ((left.subsection || '') === (right.subsection || '')) score += 1;
  if ((left.price || '') === (right.price || '')) score += 1;
  if ((left.levels || []).join(',') === (right.levels || []).join(',')) score += 1;
  return score;
}

function diffCatalogs(before = [], after = []) {
  const beforeIds = new Set(before.map(course => course.id));
  const afterIds = new Set(after.map(course => course.id));
  const removedRaw = before.filter(course => !afterIds.has(course.id));
  const addedRaw = after.filter(course => !beforeIds.has(course.id));
  const removed = new Set(removedRaw.map(course => course.id));
  const added = new Set(addedRaw.map(course => course.id));
  const pairs = [];

  const removedByUrl = new Map();
  const addedByUrl = new Map();
  for (const course of removedRaw) {
    if (!removedByUrl.has(course.url)) removedByUrl.set(course.url, []);
    removedByUrl.get(course.url).push(course);
  }
  for (const course of addedRaw) {
    if (!addedByUrl.has(course.url)) addedByUrl.set(course.url, []);
    addedByUrl.get(course.url).push(course);
  }
  for (const [url, oldCourses] of removedByUrl) {
    const newCourses = addedByUrl.get(url) || [];
    if (!newCourses.length) continue;
    const candidates = [];
    oldCourses.forEach((oldCourse, oldIndex) => newCourses.forEach((newCourse, newIndex) => {
      candidates.push({ oldCourse, newCourse, oldIndex, newIndex, score: similarity(oldCourse, newCourse) });
    }));
    candidates.sort((a, b) => b.score - a.score || a.oldIndex - b.oldIndex || a.newIndex - b.newIndex);
    const usedOld = new Set();
    const usedNew = new Set();
    for (const candidate of candidates) {
      if (usedOld.has(candidate.oldIndex) || usedNew.has(candidate.newIndex)) continue;
      usedOld.add(candidate.oldIndex);
      usedNew.add(candidate.newIndex);
      removed.delete(candidate.oldCourse.id);
      added.delete(candidate.newCourse.id);
      pairs.push({ oldCourse: candidate.oldCourse, newCourse: candidate.newCourse });
    }
  }

  const changed = [];
  const migrations = [];
  for (const { oldCourse, newCourse } of pairs) {
    const oldFields = courseFields(oldCourse);
    const newFields = courseFields(newCourse);
    const fields = [];
    for (const field of Object.keys(oldFields)) {
      if (JSON.stringify(oldFields[field]) !== JSON.stringify(newFields[field])) {
        fields.push({ field, from: oldFields[field], to: newFields[field] });
      }
    }
    if (oldCourse.id !== newCourse.id) fields.push({ field: 'id', from: oldCourse.id, to: newCourse.id });
    if (fields.length) changed.push({ oldCourse, newCourse, fields });
    if (oldCourse.id !== newCourse.id) {
      migrations.push({
        oldId: oldCourse.id,
        newId: newCourse.id,
        url: newCourse.url,
        title: newCourse.title,
        oldTitle: oldCourse.title,
      });
    }
  }

  return {
    added: addedRaw.filter(course => added.has(course.id)),
    removed: removedRaw.filter(course => removed.has(course.id)),
    changed,
    migrations,
    counts: {
      added: addedRaw.filter(course => added.has(course.id)).length,
      removed: removedRaw.filter(course => removed.has(course.id)).length,
      changed: changed.length,
      migrations: migrations.length,
    },
  };
}

function cloneState(state) {
  return state === null || state === undefined ? {} : JSON.parse(JSON.stringify(state));
}

function migrateState(state, migrations = []) {
  const next = cloneState(state);
  const warnings = [];
  const moved = { progress: 0, favorites: 0, notes: 0, tags: 0, ratings: 0, purchases: 0, reminders: 0, sessions: 0, lastOpened: 0 };

  for (const migration of migrations) {
    const { oldId, newId } = migration;
    if (!oldId || !newId || oldId === newId) continue;
    if (next.progress && Object.hasOwn(next.progress, oldId)) {
      if (Object.hasOwn(next.progress, newId)) {
        warnings.push('Конфликт прогресса для «' + (migration.title || newId) + '»: сохранена запись нового ID.');
      } else {
        next.progress[newId] = next.progress[oldId];
        delete next.progress[oldId];
        moved.progress++;
      }
    }
    if (Array.isArray(next.favorites) && next.favorites.includes(oldId)) {
      next.favorites = [...new Set(next.favorites.map(id => id === oldId ? newId : id))];
      moved.favorites++;
    }
    if (next.lastOpened && next.lastOpened.id === oldId) {
      next.lastOpened = { ...next.lastOpened, id: newId };
      moved.lastOpened++;
    }
    for (const key of ['notes', 'ratings', 'purchases']) {
      const map = next[key];
      if (!map || !Object.hasOwn(map, oldId)) continue;
      if (!Object.hasOwn(map, newId)) {
        map[newId] = map[oldId];
        delete map[oldId];
        moved[key]++;
      } else if (key === 'notes') {
        const oldAt = Date.parse(map[oldId]?.updatedAt || 0);
        const newAt = Date.parse(map[newId]?.updatedAt || 0);
        if (Number.isFinite(oldAt) && oldAt > newAt) map[newId] = map[oldId];
        delete map[oldId];
        moved.notes++;
      } else {
        warnings.push('Конфликт поля ' + key + ': сохранено значение нового ID.');
      }
    }
    if (next.tags && Object.hasOwn(next.tags, oldId)) {
      const merged = [...new Set([...(next.tags[newId] || []), ...(next.tags[oldId] || [])])];
      if (merged.length) next.tags[newId] = merged;
      delete next.tags[oldId];
      moved.tags++;
    }
    if (Array.isArray(next.reminders)) {
      const hadOld = next.reminders.some(item => item.id === oldId);
      const seen = new Set();
      next.reminders = next.reminders.map(item => item.id === oldId ? { ...item, id: newId } : item)
        .filter(item => {
          const key = item.id + '|' + item.at;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      if (hadOld) moved.reminders++;
    }
    if (Array.isArray(next.sessions)) {
      const hadOld = next.sessions.some(item => item.id === oldId);
      next.sessions = next.sessions.map(item => item.id === oldId ? { ...item, id: newId } : item);
      if (hadOld) moved.sessions++;
    }
  }
  return { state: next, warnings, moved };
}

function formatField(value) {
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (value === '' || value === null || value === undefined) return '—';
  return String(value);
}

function renderChangesMarkdown(diff, options = {}) {
  const at = options.generatedAt || new Date().toISOString();
  const lines = ['## ' + at + ' — ' + (options.sourceFile || 'README.md'), ''];
  if (!diff.counts.added && !diff.counts.removed && !diff.counts.changed) {
    lines.push('Изменений нет.', '');
    return lines.join('\n');
  }
  if (diff.added.length) {
    lines.push('### Добавлены');
    for (const course of diff.added) lines.push('- ' + course.title + ' — ' + course.url + ' (' + course.section + ')');
    lines.push('');
  }
  if (diff.removed.length) {
    lines.push('### Удалены');
    for (const course of diff.removed) lines.push('- ' + course.title + ' — ' + course.url + ' (' + course.section + ')');
    lines.push('');
  }
  if (diff.changed.length) {
    lines.push('### Изменены');
    for (const item of diff.changed) {
      lines.push('- ' + (item.newCourse.title || item.oldCourse.title));
      for (const field of item.fields) {
        lines.push('  - ' + field.field + ': ' + formatField(field.from) + ' → ' + formatField(field.to));
      }
    }
    lines.push('');
  }
  if (diff.migrations.length) {
    lines.push('### Миграция ID по URL');
    for (const migration of diff.migrations) {
      lines.push('- ' + migration.title + ': ' + migration.oldId + ' → ' + migration.newId);
    }
    lines.push('');
    lines.push('> Внимание: при смене ID статус мог потеряться. Связанные данные мигрированы по URL.');
    lines.push('');
  }
  if (options.migrationWarnings?.length) {
    lines.push('### Предупреждения миграции');
    for (const warning of options.migrationWarnings) lines.push('- ' + warning);
    lines.push('');
  }
  if (options.migrated && diff.migrations.length) {
    lines.push('Миграция состояния: выполнена. Резервная копия: ' + (options.backupPath || 'создана рядом с state.json') + '.');
    lines.push('');
  } else if (diff.migrations.length && options.migrated === false) {
    lines.push('Миграция состояния: не выполнялась.');
    lines.push('');
  }
  return lines.join('\n');
}

function notesToMarkdown(courses = [], notes = {}, options = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  const byId = new Map(courses.map(course => [course.id, course]));
  const ordered = [];
  const seen = new Set();
  for (const course of courses) {
    if (Object.hasOwn(notes, course.id)) {
      ordered.push([course.id, notes[course.id]]);
      seen.add(course.id);
    }
  }
  for (const [id, note] of Object.entries(notes)) {
    if (!seen.has(id)) ordered.push([id, note]);
  }
  const lines = ['# Заметки к курсам', '', 'Обновлено: ' + generatedAt, ''];
  let count = 0;
  for (const [id, note] of ordered) {
    const text = typeof note === 'string' ? note : note?.text || '';
    if (!text.trim()) continue;
    count++;
    const course = byId.get(id);
    lines.push('## ' + (course?.title || id));
    if (course) {
      lines.push('', '**Раздел:** ' + course.section + (course.author ? ' · **Автор:** ' + course.author : ''));
      lines.push('', '[' + course.url + '](' + course.url + ')');
    }
    const updatedAt = typeof note === 'object' && note?.updatedAt ? note.updatedAt : '';
    if (updatedAt) lines.push('', '_Обновлено: ' + updatedAt + '_');
    lines.push('', text.trim(), '', '---', '');
  }
  if (!count) lines.push('Заметок пока нет.', '');
  return { markdown: lines.join('\n'), count };
}

const NOTES_START = '<!-- NOTES:START -->';
const NOTES_END = '<!-- NOTES:END -->';

function updateReadmeNoteCount(readme, count, updatedAt) {
  const block = NOTES_START + '\nАктуальных заметок: ' + count + ' · обновлено ' + updatedAt + '\n' + NOTES_END;
  const pattern = /<!-- NOTES:START -->[\s\S]*?<!-- NOTES:END -->/;
  if (pattern.test(readme)) return readme.replace(pattern, block);
  return readme.replace(/\s*$/, '') + '\n\n' + block + '\n';
}

function readNoteCount(readme) {
  const match = readme.match(/<!-- NOTES:START -->[\s\S]*?Актуальных заметок: (\d+)[\s\S]*?<!-- NOTES:END -->/);
  return match ? Number(match[1]) : null;
}

function buildDigest({ state = {}, courses = null, now = new Date(), days = 7 } = {}) {
  const current = now instanceof Date ? now : new Date(now);
  const end = current.getTime();
  const start = end - days * 86400000;
  const ids = courses ? new Set(courses.map(course => course.id)) : null;
  const progress = state.progress || {};
  let completed = 0;
  let learning = 0;
  for (const [id, entry] of Object.entries(progress)) {
    if (ids && !ids.has(id)) continue;
    if (entry.status === 'learning') learning++;
    if (entry.status === 'done') {
      const at = Date.parse(entry.completedAt || entry.statusChangedAt || '');
      if (Number.isFinite(at) && at >= start && at <= end) completed++;
    }
  }
  const favorites = (state.favorites || []).filter(id => !ids || ids.has(id)).length;
  return {
    completed,
    learning,
    favorites,
    days,
    from: new Date(start).toISOString(),
    to: current.toISOString(),
    text: '+' + completed + ' завершено, ' + learning + ' learning, ' + favorites + ' в избранном',
  };
}

module.exports = {
  PROJECT_ROOT,
  parseArgs,
  numberOption,
  defaultStatePath,
  localDateStamp,
  timestampSlug,
  readJsonFile,
  atomicWrite,
  writeJsonAtomic,
  diffCatalogs,
  migrateState,
  renderChangesMarkdown,
  notesToMarkdown,
  updateReadmeNoteCount,
  readNoteCount,
  buildDigest,
};

