'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  DEFAULT_FOLDER, loadCourses, sourceStamp, parseMarkdown, parseHtml, isHttpUrl,
} = require('../src/main/courses');

const sections = [
  ['Дизайн и Архитектура', 1], ['C#', 4], ['C++', 3], ['Clojure', 2], ['Dart', 2],
  ['Elixir', 2], ['Go', 3], ['Haskell', 2], ['HTML and CSS', 2], ['Java', 3],
  ['JavaScript', 20], ['Julia', 1], ['Kotlin', 31], ['Perl', 1], ['PHP', 4],
  ['PostgreSQL', 4], ['Python', 15], ['R', 3], ['Ruby', 3], ['Rust', 2], ['SQL', 3],
];

function checkSnapshot({ courses, meta }) {
  assert.equal(meta.sourceFile, 'README.md');
  assert.deepEqual(meta.warnings, []);
  assert.equal(meta.total, 111);
  assert.equal(meta.sectionsCount, 21);
  assert.equal(meta.freeCount, 99);
  assert.equal(meta.paidCount, 12);
  assert.equal(courses.length, 111);
  assert.deepEqual(courses.map(c => c.section), sections.flatMap(([name, count]) => Array(count).fill(name)));
  assert.equal(new Set(courses.map(c => c.url)).size, 110);
  assert.equal(new Set(courses.map(c => c.id)).size, courses.length);
  assert.ok(courses.every(c => /^[a-f0-9]{12}$/.test(c.id) && isHttpUrl(c.url)));
  assert.ok(courses.every(c => c.isPaid === Boolean(c.price)));
  const count = test => courses.filter(test).length;
  assert.equal(count(c => c.levels.includes('BEG')), 71);
  assert.equal(count(c => c.levels.includes('INT')), 36);
  assert.equal(count(c => c.levels.includes('ADV')), 7);
  assert.equal(count(c => !c.levels.length), 2);
  assert.equal(count(c => !c.author), 9);
  assert.equal(count(c => c.section === 'JavaScript' && c.title === 'Основы программирования'), 2);
  assert.equal(count(c => c.subsection === 'Node.js'), 2);
  assert.equal(count(c => c.subsection === 'React'), 3);

  const kotlin = courses.filter(c => c.section === 'Kotlin');
  assert.equal(kotlin.length, 31);
  assert.equal(kotlin.filter(c => c.isPaid).length, 12);
  assert.equal(kotlin.filter(c => !c.subsection).length, 20);
  assert.equal(kotlin.filter(c => c.subsection === 'Платные — для информации (цены на 25.12.2026)').length, 11);
  const paid = kotlin.filter(c => c.url === 'https://stepik.org/course/131507');
  assert.equal(paid.length, 2);
  assert.ok(paid.every(c => c.isPaid && c.price === '2 700 ₽'));
  assert.match(paid[1].title, /\(с наставником\)/);
  assert.equal(kotlin.find(c => c.url === 'https://stepik.org/course/309555').isPaid, false);
  const basics = kotlin.find(c => c.title === 'Основы Kotlin');
  assert.equal(basics.author, 'Хекслет (41 урок, 40 упражнений)');
  assert.equal(basics.note, 'для тех, кто уже программирует');
  assert.deepEqual(basics.levels, ['INT']);
  assert.equal(courses.find(c => c.title === 'Курс Clojure').author, '');
  const practice = kotlin.find(c => c.title === 'Практикум по Kotlin');
  assert.deepEqual(practice.levels, []);
  assert.equal(practice.author, 'Startgram EdTech, 21 урок');
  assert.equal(practice.price, '2 190 ₽');
}

function checkParsers() {
  const first = '- [Тест](https://example.org/course) _(продвинутый, новичок)_ _(средний)_';
  const second = '- [Тест](https://example.org/course) · _Проверка_';
  const prefix = '\uFEFF## Содержание\n- [Ссылка](#якорь)\n## Раздел\n### Платные\n';
  const forward = parseMarkdown(prefix + first + '\n' + second).courses;
  const reverse = parseMarkdown(prefix + second + '\n' + first).courses;
  assert.deepEqual(forward, reverse.reverse());
  assert.deepEqual(forward[0].levels, ['BEG', 'INT', 'ADV']);
  assert.ok(forward.every(c => c.isPaid && !c.price));
  assert.match(forward.map(c => c.id).sort()[1], /^[a-f0-9]{12}-2$/);
  const { courses } = parseHtml(
    '<section><h2>Книги &amp; курсы</h2><li><a href="https://example.org/?x=1&amp;y=2" ' +
    'class="course">&#x41; &#66;</a><span class="author">&mdash; Автор</span></li></section>'
  );
  assert.equal(courses[0].section, 'Книги & курсы');
  assert.equal(courses[0].title, 'A B');
  assert.equal(courses[0].url, 'https://example.org/?x=1&y=2');
  assert.equal(courses[0].author, 'Автор');
  for (const bad of [null, '#anchor', 'https://', 'file:///data', 'mailto:example.org', 'javascript:alert(1)']) {
    assert.equal(isHttpUrl(bad), false);
  }
}

// Exercise the real fallback sequence in an isolated folder. The course library stays read-only.
async function checkFallbacks(courses) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'learning-data-'));
  const linksFile = path.join(dir, 'ссылки.txt');
  const htmlFile = path.join(dir, 'index.html');
  const mdFile = path.join(dir, 'README.md');
  try {
    const empty = await loadCourses(dir);
    assert.equal(empty.meta.sourceFile, null);
    assert.equal(empty.courses.length, 0);
    const stamp = await sourceStamp(dir);
    await fs.copyFile(path.join(DEFAULT_FOLDER, 'ссылки.txt'), linksFile);
    assert.notEqual(await sourceStamp(dir), stamp);
    const text = await loadCourses(dir);
    assert.equal(text.meta.sourceFile, 'ссылки.txt');
    assert.equal(text.courses.length, 110);
    assert.ok(text.courses.every(c => c.section === 'Без раздела' && c.title === c.url.replace(/^https?:\/\//, '')));
    assert.deepEqual(new Set(text.courses.map(c => c.url)), new Set(courses.map(c => c.url)));

    await fs.copyFile(path.join(DEFAULT_FOLDER, 'index.html'), htmlFile);
    const html = await loadCourses(dir);
    assert.equal(html.meta.sourceFile, 'index.html');
    assert.equal(html.courses.length, 111);
    assert.deepEqual(html.courses, courses);
    await fs.writeFile(mdFile, '# Пустая база');
    assert.equal((await loadCourses(dir)).meta.sourceFile, 'index.html');
    await fs.writeFile(mdFile, '## Тест\n- [Курс](https://example.org)\n- [Ошибка](ftp://example.org)');
    const partial = await loadCourses(dir);
    assert.equal(partial.meta.sourceFile, 'README.md');
    assert.equal(partial.meta.total, 1);
    assert.equal(partial.meta.expectedTotal, 2);
    assert.equal(partial.meta.warnings.length, 2);
  } finally {
    for (const file of [linksFile, htmlFile, mdFile]) await fs.rm(file, { force: true });
    await fs.rmdir(dir);
  }
}

async function main() {
  const data = await loadCourses();
  checkSnapshot(data);
  checkParsers();
  await checkFallbacks(data.courses);
  console.log('Проверено 111 курсов в 21 разделе. README и HTML совпадают, в текстовом списке 110 уникальных ссылок.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
