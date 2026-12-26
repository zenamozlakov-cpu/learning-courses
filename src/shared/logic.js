(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LearningLogic = factory();
})(globalThis, function () {
  'use strict';

  function getStatus(progress, id) {
    return progress[id]?.status ?? 'new';
  }

  function setStatus(progress, id, status, now) {
    if (getStatus(progress, id) === status) return progress;
    if (status === 'new') {
      const next = { ...progress };
      delete next[id];
      return next;
    }
    if (status !== 'learning' && status !== 'done') throw new RangeError('Неизвестный статус');
    const previous = progress[id];
    return {
      ...progress,
      [id]: {
        status,
        startedAt: previous?.startedAt ?? (status === 'learning' ? now : null),
        completedAt: status === 'done' ? now : null,
        statusChangedAt: now,
        lastOpenedAt: previous?.lastOpenedAt ?? null,
      },
    };
  }

  function applyStatus(state, id, status, now) {
    const progress = setStatus(state.progress, id, status, now);
    if (progress === state.progress) return state;
    const clearLast = status === 'new' && state.lastOpened?.id === id;
    return { ...state, progress, lastOpened: clearLast ? null : state.lastOpened };
  }

  function openCourse(state, id, now) {
    const progress = getStatus(state.progress, id) === 'new'
      ? setStatus(state.progress, id, 'learning', now)
      : state.progress;
    return {
      ...state,
      progress: { ...progress, [id]: { ...progress[id], lastOpenedAt: now } },
      lastOpened: { id, at: now },
    };
  }

  function resetProgress(state) {
    return { ...state, progress: {}, lastOpened: null };
  }

  function countStatuses(courses, progress) {
    const counts = { total: courses.length, new: 0, learning: 0, done: 0 };
    for (const course of courses) counts[getStatus(progress, course.id)]++;
    return counts;
  }

  function pickContinue(courses, progress, lastOpened) {
    let selected = null;
    let latest = -Infinity;
    for (const course of courses) {
      const entry = progress[course.id];
      if (entry?.status !== 'learning') continue;
      const time = Date.parse(entry.lastOpenedAt || entry.statusChangedAt);
      if (!selected || time > latest) {
        selected = course;
        latest = Number.isFinite(time) ? time : -Infinity;
      }
    }
    return selected ?? courses.find(course => course.id === lastOpened?.id) ?? null;
  }

  const normalize = text => String(text ?? '').toLowerCase().replaceAll('ё', 'е');

  function tokenize(query = '') {
    return [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
  }

  // Half-open ranges refer to the original text. The renderer supplies its own DOM nodes.
  function highlightRanges(text, tokens) {
    const value = normalize(text);
    const hits = [];
    for (const token of tokens) {
      if (!token) continue;
      let start = value.indexOf(token);
      while (start !== -1) {
        hits.push([start, start + token.length]);
        start = value.indexOf(token, start + 1);
      }
    }
    hits.sort((a, b) => a[0] - b[0]);
    const ranges = [];
    for (const [start, end] of hits) {
      const previous = ranges.at(-1);
      if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
      else ranges.push([start, end]);
    }
    return ranges;
  }

  function search(courses, tokens) {
    if (!tokens.length) return courses;
    const matches = courses.filter(({ title, author, section, subsection, note, url }) => {
      const text = normalize([title, author, section, subsection, note, url].join(' '));
      return tokens.every(token => text.includes(token));
    });

    // A site + course number identifies a URL. Notes can refer to another course's number.
    const number = tokens.length === 2 && tokens.find(token => /^\d+$/.test(token));
    if (!number) return matches;
    const site = tokens.find(token => token !== number);
    const direct = matches.filter(({ url }) => {
      const link = URL.parse(url);
      return link && (link.hostname === site || link.hostname.split('.').includes(site))
        && (link.pathname + link.search + link.hash).split(/\D+/).includes(number);
    });
    return direct.length ? direct : matches;
  }

  function toDate(value) {
    if (value instanceof Date) return new Date(value.getTime());
    if (typeof value === 'string') {
      const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (dateOnly) return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    }
    return new Date(value);
  }

  const validDate = value => Number.isFinite(value?.getTime?.());
  const dayStart = value => {
    const date = toDate(value);
    return validDate(date) ? new Date(date.getFullYear(), date.getMonth(), date.getDate()) : new Date(NaN);
  };
  const addDays = (value, days) => {
    const date = dayStart(value);
    if (validDate(date)) date.setDate(date.getDate() + days);
    return date;
  };
  const dayKey = value => {
    const date = toDate(value);
    if (!validDate(date)) return '';
    const pad = number => String(number).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  };
  const startOfWeek = value => {
    const date = dayStart(value);
    if (!validDate(date)) return date;
    const offset = (date.getDay() + 6) % 7;
    return addDays(date, -offset);
  };

  function activityDays(progress) {
    const days = new Set();
    for (const entry of Object.values(progress || {})) {
      for (const value of [entry?.lastOpenedAt, entry?.statusChangedAt]) {
        if (!value) continue;
        const key = dayKey(value);
        if (key) days.add(key);
      }
    }
    return days;
  }

  // Activity yesterday keeps the streak alive until the end of today.
  function computeStreak(progress, today) {
    const days = activityDays(progress);
    if (!days.size) return 0;
    const current = dayStart(today ?? new Date());
    if (!validDate(current)) return 0;
    let cursor = current;
    if (!days.has(dayKey(cursor))) {
      cursor = addDays(cursor, -1);
      if (!days.has(dayKey(cursor))) return 0;
    }
    let streak = 0;
    while (days.has(dayKey(cursor))) {
      streak++;
      cursor = addDays(cursor, -1);
    }
    return streak;
  }

  function progressByWeek(progress, from, to) {
    const first = dayStart(from);
    const last = dayStart(to);
    if (!validDate(first) || !validDate(last) || first > last) return [];
    const completions = Object.values(progress || {})
      .map(entry => toDate(entry?.completedAt))
      .filter(validDate);
    const weeks = [];
    let cursor = startOfWeek(first);
    while (cursor <= last) {
      const weekEnd = addDays(cursor, 6);
      const lower = cursor < first ? first : cursor;
      const upper = addDays(weekEnd, 1) > addDays(last, 1) ? addDays(last, 1) : addDays(weekEnd, 1);
      const count = completions.filter(date => date >= lower && date < upper).length;
      weeks.push({
        weekStart: dayKey(cursor),
        weekEnd: dayKey(weekEnd),
        from: dayKey(lower),
        to: dayKey(addDays(upper, -1)),
        count,
      });
      cursor = addDays(cursor, 7);
    }
    return weeks;
  }

  const levelRank = { BEG: 1, INT: 2, ADV: 3 };

  function suggestNext(courses, progress, id) {
    if (getStatus(progress, id) !== 'done') return null;
    const current = courses.find(course => course.id === id);
    if (!current) return null;
    const ranks = (current.levels || []).map(level => levelRank[level]).filter(Boolean);
    if (!ranks.length) return null;
    const currentRank = Math.max(...ranks);
    let best = null;
    let bestRank = Infinity;
    for (const course of courses) {
      if (course.id === id || course.section !== current.section) continue;
      if (getStatus(progress, course.id) === 'done') continue;
      const nextRank = Math.min(...(course.levels || []).map(level => levelRank[level])
        .filter(rank => rank && rank > currentRank));
      if (Number.isFinite(nextRank) && nextRank < bestRank) {
        best = course;
        bestRank = nextRank;
      }
    }
    return best;
  }

  function findSameUrl(courses) {
    const groups = new Map();
    for (const course of courses) {
      if (!groups.has(course.url)) groups.set(course.url, []);
      groups.get(course.url).push(course);
    }
    return [...groups.entries()]
      .filter(([, rows]) => rows.length > 1)
      .map(([url, rows]) => ({ url, ids: rows.map(course => course.id), courses: rows }));
  }

  function unquote(value) {
    const text = value.trim();
    if (text.length >= 2 && ((text[0] === '"' && text.at(-1) === '"')
      || (text[0] === "'" && text.at(-1) === "'"))) return text.slice(1, -1);
    return text;
  }

  function queryTokens(query) {
    const value = String(query ?? '').trim();
    return value ? value.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/gu) || [] : [];
  }

  function parseLevel(value) {
    const key = normalize(unquote(value)).trim();
    if (['новичок', 'начинающий', 'beg', 'b'].includes(key)) return 'BEG';
    if (['средний', 'int', 'i'].includes(key)) return 'INT';
    if (['продвинутый', 'adv', 'a'].includes(key)) return 'ADV';
    return null;
  }

  function parsePaid(value) {
    const key = normalize(unquote(value)).trim();
    if (['да', 'true', '1', 'yes'].includes(key)) return true;
    if (['нет', 'false', '0', 'no'].includes(key)) return false;
    return null;
  }

  function parseQuery(query = '') {
    const raw = String(query ?? '');
    const textTokens = [];
    let level = null;
    let paid = null;
    let section = null;
    let tag = null;
    for (const token of queryTokens(raw)) {
      const colon = token.indexOf(':');
      const key = colon > 0 ? normalize(unquote(token.slice(0, colon))).trim() : '';
      const value = colon > 0 ? unquote(token.slice(colon + 1)).trim() : '';
      let recognized = Boolean(value);
      if (recognized && ['уровень', 'level'].includes(key)) {
        const parsed = parseLevel(value);
        if (parsed) level = parsed;
        else recognized = false;
      } else if (recognized && ['платно', 'paid'].includes(key)) {
        const parsed = parsePaid(value);
        if (parsed !== null) paid = parsed;
        else recognized = false;
      } else if (recognized && ['раздел', 'section'].includes(key)) {
        section = normalize(value).trim();
      } else if (recognized && ['тег', 'tag'].includes(key)) {
        tag = normalize(value).trim();
      } else {
        recognized = false;
      }
      if (!recognized) {
        const text = normalize(unquote(token));
        if (text) textTokens.push(text);
      }
    }
    const tokens = [...new Set(textTokens)];
    return {
      raw, normalized: normalize(raw), tokens, text: tokens.join(' '),
      level, paid, section, tag,
      constraints: { level, paid, section, tag },
    };
  }

  function filterCourses(courses, options = {}, favorites = [], progress = options.progress ?? {},
    tags = options.tags ?? {}) {
    const {
      query, status = 'all', category = 'all', level = 'all', tag: selectedTag = null,
    } = options;
    const parsed = parseQuery(query);
    const starred = category === 'favorites' ? new Set(favorites) : null;
    const requiredLevels = [];
    if (parsed.level) requiredLevels.push(parsed.level);
    if (level !== 'all' && level != null) requiredLevels.push(String(level).toUpperCase());
    const requiredTags = [];
    if (selectedTag && selectedTag !== 'all') requiredTags.push(normalize(selectedTag));
    if (parsed.tag) requiredTags.push(parsed.tag);
    return search(courses, parsed.tokens).filter(course => {
      if (status !== 'all' && getStatus(progress, course.id) !== status) return false;
      if (requiredLevels.some(code => !(course.levels || []).includes(code))) return false;
      if (parsed.paid !== null && Boolean(course.isPaid) !== parsed.paid) return false;
      if (parsed.section && !normalize(course.section).includes(parsed.section)) return false;
      if (requiredTags.length) {
        const ownTags = new Set((tags?.[course.id] || []).map(normalize));
        if (requiredTags.some(tag => !ownTags.has(tag))) return false;
      }
      switch (category) {
        case 'all': return true;
        case 'free': return !course.isPaid;
        case 'paid': return course.isPaid;
        case 'favorites': return starred.has(course.id);
        default: return course.section === category;
      }
    });
  }

  function priceNumber(course) {
    if (!course.isPaid) return 0;
    const digits = String(course.price || '').replace(/[^\d]/g, '');
    return digits ? Number(digits) : Infinity;
  }

  function sortCourses(courses, progress = {}, by = 'source') {
    const indexed = courses.map((course, index) => ({ course, index }));
    const time = course => {
      const entry = progress?.[course.id];
      const value = Date.parse(entry?.lastOpenedAt || entry?.statusChangedAt);
      return Number.isFinite(value) ? value : -Infinity;
    };
    if (by === 'price') {
      indexed.sort((left, right) => priceNumber(left.course) - priceNumber(right.course)
        || left.index - right.index);
    } else if (by === 'author') {
      indexed.sort((left, right) => {
        const a = normalize(left.course.author).trim();
        const b = normalize(right.course.author).trim();
        if (!a && !b) return left.index - right.index;
        if (!a) return 1;
        if (!b) return -1;
        return a.localeCompare(b, 'ru', { sensitivity: 'base' }) || left.index - right.index;
      });
    } else if (by === 'opened') {
      indexed.sort((left, right) => {
        const a = time(left.course);
        const b = time(right.course);
        return a === b ? left.index - right.index : b - a;
      });
    }
    return indexed.map(item => item.course);
  }

  function computeGoal(goal, progress = {}, now = new Date()) {
    const type = goal?.type === 'days' ? 'days' : 'courses';
    const target = Number.isInteger(goal?.target) && goal.target > 0 ? goal.target : 0;
    const currentDate = toDate(now);
    let current = 0;
    if (target && validDate(currentDate)) {
      if (type === 'days') {
        current = computeStreak(progress, currentDate);
      } else {
        const start = startOfWeek(currentDate);
        const end = addDays(start, 7);
        current = Object.values(progress || {}).filter(entry => {
          const date = toDate(entry?.completedAt);
          return validDate(date) && date >= start && date < end;
        }).length;
      }
    }
    return {
      type, target, current, period: 'week',
      remaining: Math.max(0, target - current),
      percent: target ? Math.min(100, Math.round(current / target * 100)) : 0,
      done: target > 0 && current >= target,
    };
  }

  function computeAchievements(courses = [], progress = {}, today = new Date()) {
    const done = courses.filter(course => getStatus(progress, course.id) === 'done').length;
    const streak = computeStreak(progress, today);
    const groups = new Map();
    for (const course of courses) {
      if (!groups.has(course.section)) groups.set(course.section, []);
      groups.get(course.section).push(course);
    }
    const completedSections = [...groups.entries()]
      .filter(([, rows]) => rows.length && rows.every(course => getStatus(progress, course.id) === 'done'))
      .map(([section]) => section);
    return [
      { id: 'first', title: 'Первый курс', earned: done >= 1, current: Math.min(done, 1), target: 1 },
      { id: 'five', title: '5 завершено', earned: done >= 5, current: Math.min(done, 5), target: 5 },
      { id: 'week', title: 'Неделя подряд', earned: streak >= 7, current: Math.min(streak, 7), target: 7 },
      {
        id: 'section', title: 'Раздел пройден', earned: completedSections.length > 0,
        current: completedSections.length, target: 1, sections: completedSections,
      },
    ];
  }

  function sessionMinutes(sessions, from, to, inclusive = true) {
    if (!Array.isArray(sessions)) return 0;
    const lower = from == null ? null : toDate(from);
    const upper = to == null ? null : toDate(to);
    return sessions.reduce((total, session) => {
      const at = toDate(session?.at);
      const minutes = Number(session?.minutes);
      if (!validDate(at) || !Number.isFinite(minutes) || minutes <= 0) return total;
      if (lower && validDate(lower) && at < lower) return total;
      if (upper && validDate(upper) && (inclusive ? at > upper : at >= upper)) return total;
      return total + minutes;
    }, 0);
  }

  function minutesBetween(sessions, from, to) {
    return sessionMinutes(sessions, from, to, true);
  }

  function weekMinutes(sessions, now = new Date()) {
    const current = toDate(now);
    if (!validDate(current)) return 0;
    const start = startOfWeek(current);
    return sessionMinutes(sessions, start, addDays(start, 7), false);
  }

  function purchasesTotal(purchases = {}, from = null, to = null) {
    const lower = from == null ? null : toDate(from);
    const upper = to == null ? null : toDate(to);
    return Object.values(purchases || {}).reduce((total, purchase) => {
      const amount = Number(purchase?.amount);
      if (!Number.isFinite(amount) || amount < 0) return total;
      if (lower || upper) {
        const at = toDate(purchase?.at);
        if (!validDate(at)) return total;
        if (lower && validDate(lower) && at < lower) return total;
        if (upper && validDate(upper) && at > upper) return total;
      }
      return total + amount;
    }, 0);
  }

  function dueReminders(reminders = [], now = new Date()) {
    const current = toDate(now);
    if (!validDate(current) || !Array.isArray(reminders)) return [];
    return reminders.filter(reminder => {
      const at = toDate(reminder?.at);
      return validDate(at) && at <= current;
    }).sort((left, right) => toDate(left.at) - toDate(right.at));
  }

  return {
    getStatus, setStatus, applyStatus, openCourse, resetProgress, countStatuses,
    pickContinue, tokenize, highlightRanges, filterCourses, parseQuery, sortCourses,
    computeStreak, progressByWeek, suggestNext, findSameUrl, computeGoal,
    computeAchievements, minutesBetween, weekMinutes, purchasesTotal, dueReminders,
    normalize,
  };
});

