'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

const DEFAULT_FOLDER = 'C:\\Users\\pisko\\Downloads\\Обучение';
const SOURCES = ['README.md', 'index.html', 'ссылки.txt'];
const LEVELS = { BEG: 'новичок', INT: 'средний', ADV: 'продвинутый' };

function isHttpUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\\<>"\x00-\x1f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function priceOf(text) {
  const digits = text.match(/(\d[\d\s]*)₽/u)?.[1].replace(/\s/g, '');
  return digits ? digits.replace(/\B(?=(\d{3})+$)/g, ' ') + ' ₽' : '';
}

// The HTML export adds a heading above the main list and abbreviates the paid heading.
// Use the same subsection and hence the same IDs whichever file was available.
function subsectionName(heading) {
  if (/^бесплатные$/iu.test(heading)) return '';
  return heading.replace(/^.+? — платные курсы \(для информации,\s*(цены на .+)\)$/iu, 'Платные — для информации ($1)');
}

function catalog() {
  const courses = [];
  const warnings = [];
  const byId = new Map();

  function add({ section, subsection = '', title, url, author = '', levels = [], price = '', note = '', isPaid }, location) {
    if (url.startsWith('#')) return;
    if (!isHttpUrl(url)) {
      warnings.push(location + ' — некорректная ссылка «' + url + '»');
      return;
    }
    if (!title) {
      warnings.push(location + ' — отсутствует название');
      return;
    }
    const identity = [section, subsection, title, url, price, author].join('|');
    const id = createHash('sha1').update(identity).digest('hex').slice(0, 12);
    const course = {
      id, section, subsection, title, url, author, levels,
      isPaid: Boolean(isPaid || price || /(?<!\p{L})платные(?!\p{L})/iu.test(subsection)),
      price,
      note: note.replace(/^·\s*/u, ''),
    };
    courses.push(course);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(course);
  }

  function finish() {
    // Sort only collision groups, never the source list. This also covers rows that
    // differ only by note or level, which deliberately aren't hashed.
    for (const group of byId.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'ru'));
      for (let i = 1; i < group.length; i++) group[i].id += '-' + (i + 1);
    }
    return { courses, warnings, expectedTotal: courses.length + warnings.length };
  }

  return { add, warnings, finish };
}

function parseMarkdown(text) {
  const output = catalog();
  let section = 'Без раздела';
  let subsection = '';
  for (const [i, raw] of text.replace(/^\uFEFF/u, '').split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line.startsWith('## ')) {
      section = line.slice(3).trim();
      subsection = '';
      continue;
    }
    if (line.startsWith('### ')) {
      subsection = subsectionName(line.slice(4).trim());
      continue;
    }
    if (/^содержание$/iu.test(section) || !line.startsWith('- [')) continue;
    const location = 'README.md, строка ' + (i + 1);
    const match = line.match(/^- \[(.*?)\]\((\S*)\)(?=\s|$)\s*(.*)$/u);
    if (!match) {
      output.warnings.push(location + ' — не удалось разобрать запись');
      continue;
    }
    const [, title, url, details] = match;
    const author = details.match(/^—\s*(.*?)(?=\s+_\(|\s+·|\s+\*\*|$)/u)?.[1].trim() || '';
    const price = priceOf(details.match(/\*\*([^*]+₽\s*)\*\*/u)?.[1] || '');
    const notes = [];
    const found = new Set();
    for (const [, group] of details.matchAll(/(?:^|\s)_(.+?)_(?=\s|$)/gu)) {
      const words = /^\(.*\)$/u.test(group) ? group.toLowerCase().match(/\p{L}+/gu) || [] : [];
      const codes = Object.keys(LEVELS).filter(code => words.includes(LEVELS[code]));
      if (codes.length) codes.forEach(code => found.add(code));
      else notes.push(group.trim());
    }
    const levels = Object.keys(LEVELS).filter(code => found.has(code));
    output.add({ section, subsection, title: title.trim(), url, author, levels, price, note: notes.join(' · ') }, location);
  }
  return output.finish();
}

const entities = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  laquo: '«', raquo: '»', hellip: '…', middot: '·', ldquo: '“', rdquo: '”', rsquo: '’',
};

function decode(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (raw, name) => {
    if (name[0] !== '#') return Object.hasOwn(entities, name) ? entities[name] : raw;
    const point = Number(name.slice(1).replace(/^x/i, '0x'));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '�';
  });
}

function textOf(html) {
  return decode(html.replace(/<[^>]+>/g, '')).trim().replace(/\s+/gu, ' ');
}

function attributes(raw) {
  const attrs = { href: '', class: '' };
  for (const [, key, double, single, bare] of raw.matchAll(/\s(class|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    attrs[key.toLowerCase()] = decode(double ?? single ?? bare);
  }
  return { href: attrs.href, classes: attrs.class.split(/\s+/u) };
}

function parseHtml(html) {
  const output = catalog();
  const clean = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  let index = 0;
  for (const [, block] of clean.matchAll(/<section\b[^>]*>([\s\S]*?)<\/section>/gi)) {
    let section = 'Без раздела';
    let subsection = '';
    for (const [, tag, body] of block.matchAll(/<(h2|h3|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      if (tag.toLowerCase() === 'h2') {
        section = textOf(body);
        subsection = '';
        continue;
      }
      if (tag.toLowerCase() === 'h3') {
        subsection = subsectionName(textOf(body));
        continue;
      }
      const row = { section, subsection };
      const found = new Set();
      for (const [, element, raw, content] of body.matchAll(/<(a|span)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
        const { href, classes } = attributes(raw);
        const value = textOf(content);
        if (element.toLowerCase() === 'a' && classes.includes('course')) {
          row.url = href;
          row.title = value;
        } else if (classes.includes('author')) {
          row.author = value.replace(/^—\s*/u, '');
        } else if (classes.includes('note')) {
          row.note = value;
        } else if (classes.includes('lvl')) {
          if (classes.includes('paid')) {
            row.isPaid = true;
            row.price = priceOf(value);
          }
          classes.forEach(name => found.add(name));
        }
      }
      if (row.url === undefined) continue;
      row.levels = Object.keys(LEVELS).filter(code => found.has(code));
      output.add(row, 'index.html, запись ' + (++index));
    }
  }
  return output.finish();
}

function parseLinks(text) {
  const output = catalog();
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const url = line.trim();
    if (!url) continue;
    output.add({ section: 'Без раздела', title: url.replace(/^https?:\/\//i, ''), url }, 'ссылки.txt, строка ' + (i + 1));
  }
  return output.finish();
}

async function readSource(folder, name, parse) {
  try {
    const result = parse(await fs.readFile(path.join(folder, name), 'utf8'));
    if (!result.courses.length) result.warnings.push(name + ' — нет доступных курсов');
    return result;
  } catch (error) {
    const missing = error.code === 'ENOENT';
    const reason = missing ? 'файл не найден' : 'ошибка чтения или разбора (' + (error.code || error.message) + ')';
    return { courses: [], expectedTotal: 0, warnings: [name + ' — ' + reason], missing, failed: true };
  }
}

async function loadCourses(folderPath = DEFAULT_FOLDER) {
  const [md, html] = await Promise.all([
    readSource(folderPath, SOURCES[0], parseMarkdown),
    readSource(folderPath, SOURCES[1], parseHtml),
  ]);
  const warnings = [...md.warnings];
  let selected = md;
  let sourceFile = SOURCES[0];
  if (md.courses.length) {
    if (!html.missing) warnings.push(...html.warnings);
    if (!html.failed && html.courses.length !== md.courses.length) {
      warnings.push('Количество записей различается. README.md — ' + md.courses.length + ', index.html — ' + html.courses.length + '. Использован README.md.');
    }
  } else {
    warnings.push(...html.warnings);
    selected = html;
    sourceFile = SOURCES[1];
    if (!html.courses.length) {
      selected = await readSource(folderPath, SOURCES[2], parseLinks);
      warnings.push(...selected.warnings);
      sourceFile = selected.courses.length ? SOURCES[2] : null;
    }
  }
  const { courses, expectedTotal } = selected;
  const paidCount = courses.filter(course => course.isPaid).length;
  const meta = {
    sourceFile, loadedAt: new Date().toISOString(), warnings, expectedTotal, total: courses.length,
    sectionsCount: new Set(courses.map(course => course.section)).size,
    freeCount: courses.length - paidCount, paidCount,
  };
  return { courses, meta };
}

async function sourceStamp(folderPath = DEFAULT_FOLDER) {
  const stamps = await Promise.all(SOURCES.map(async name => {
    try {
      const stat = await fs.stat(path.join(folderPath, name), { bigint: true });
      return stat.mtimeNs + ':' + stat.size;
    } catch (error) {
      return error.code || 'error';
    }
  }));
  return [folderPath, ...stamps].join('|');
}

module.exports = { DEFAULT_FOLDER, loadCourses, sourceStamp, parseMarkdown, parseHtml, parseLinks, isHttpUrl };
