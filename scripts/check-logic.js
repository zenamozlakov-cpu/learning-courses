'use strict';

const assert = require('node:assert/strict');
const {
  getStatus, setStatus, applyStatus, openCourse, resetProgress, countStatuses,
  pickContinue, filterCourses, tokenize, highlightRanges, parseQuery, sortCourses,
  computeStreak, progressByWeek, suggestNext, findSameUrl, computeGoal,
  computeAchievements, minutesBetween, weekMinutes, purchasesTotal, dueReminders
} = require('../src/shared/logic');
const { loadCourses } = require('../src/main/courses');

const [a, b, c] = [
  {
    id: 'a', section: 'Kotlin', title: 'Всё о Kotlin', author: 'Пётр',
    url: 'https://school.example/course/34567', note: 'Версия курса 12345',
    levels: ['BEG', 'INT'], isPaid: false
  },
  {
    id: 'b', section: 'Kotlin', subsection: 'Мастерская', title: 'Практика',
    url: 'https://school.example/course/12345', author: 'Пётр',
    levels: ['INT'], isPaid: true
  },
  {
    id: 'c', section: 'C++', title: 'Уроки C++',
    url: 'https://video.example/advanced', author: '',
    levels: [], isPaid: false
  }
];
const courses = [a, b, c];
const [t1, t2, t3, t4, t5] = [10, 11, 12, 13, 14].map(hour =>
  `2026-12-25T${hour}:00:00.000Z`);
const initial = Object.freeze({
  progress: Object.freeze({}), favorites: Object.freeze(['a', 'c']), lastOpened: null
});
const counts = state => countStatuses(courses, state.progress);
const next = state => pickContinue(courses, state.progress, state.lastOpened);

assert.deepEqual(counts(initial), { total: 3, new: 3, learning: 0, done: 0 });
assert.equal(next(initial), null);
assert.equal(getStatus(initial.progress, 'a'), 'new');
assert.equal(applyStatus(initial, 'a', 'new', t1), initial);

const started = openCourse(initial, 'a', t1);
assert.deepEqual(started.progress.a, {
  status: 'learning', startedAt: t1, statusChangedAt: t1, lastOpenedAt: t1, completedAt: null
});
assert.deepEqual(started.lastOpened, { id: 'a', at: t1 });
assert.equal(applyStatus(started, 'a', 'learning', t2), started);
const reopened = openCourse(started, 'a', t2);
assert.deepEqual(reopened.progress.a, { ...started.progress.a, lastOpenedAt: t2 });
assert.equal(started.progress.a.lastOpenedAt, t1);
assert.deepEqual(reopened.lastOpened, { id: 'a', at: t2 });

const done = applyStatus(reopened, 'a', 'done', t3);
assert.deepEqual(done.progress.a, {
  status: 'done', startedAt: t1, completedAt: t3, statusChangedAt: t3, lastOpenedAt: t2
});
assert.equal(setStatus(done.progress, 'a', 'done', t4), done.progress);
assert.deepEqual(counts(done), { total: 3, new: 2, learning: 0, done: 1 });
const review = openCourse(done, 'a', t4);
assert.deepEqual(review.progress.a, { ...done.progress.a, lastOpenedAt: t4 });
assert.deepEqual(review.lastOpened, { id: 'a', at: t4 });
assert.equal(next(review), a);
const resumed = applyStatus(review, 'a', 'learning', t5);
assert.deepEqual(resumed.progress.a, {
  status: 'learning', startedAt: t1, completedAt: null, statusChangedAt: t5, lastOpenedAt: t4
});
assert.deepEqual(applyStatus(resumed, 'a', 'new', t5), initial);

const direct = applyStatus(initial, 'b', 'done', t1);
assert.deepEqual(direct.progress.b, {
  status: 'done', startedAt: null, completedAt: t1, statusChangedAt: t1, lastOpenedAt: null
});
assert.equal(next(direct), null);
assert.equal(applyStatus(direct, 'b', 'learning', t2).progress.b.startedAt, t2);

const two = applyStatus(started, 'b', 'learning', t2);
assert.deepEqual(counts(two), { total: 3, new: 1, learning: 2, done: 0 });
assert.equal(next(two), b);
assert.equal(next(openCourse(two, 'a', t2)), a); // При равенстве важен порядок источника.
assert.equal(next(openCourse(two, 'a', t3)), a);
assert.equal(next(applyStatus(applyStatus(two, 'a', 'done', t3), 'a', 'learning', t4)), b);
assert.equal(next(openCourse(applyStatus(two, 'c', 'done', t3), 'c', t4)), b);
assert.deepEqual(applyStatus(two, 'b', 'new', t3), started);
assert.deepEqual(resetProgress(two), initial);
assert.equal(two.progress.b.status, 'learning');

const missing = openCourse(initial, 'removed', t5);
assert.deepEqual(counts(missing), counts(initial));
assert.equal(next(missing), null);
assert.equal(next(applyStatus(missing, 'removed', 'done', t5)), null);
assert.deepEqual(countStatuses([], two.progress), { total: 0, new: 0, learning: 0, done: 0 });

const select = options => filterCourses(courses, options, two.favorites, two.progress);
assert.deepEqual(select({}), courses);
assert.deepEqual(select({ status: 'new' }), [c]);
assert.deepEqual(select({ category: 'free' }), [a, c]);
assert.deepEqual(select({ category: 'paid' }), [b]);
assert.deepEqual(select({ category: 'Kotlin', level: 'BEG' }), [a]);
assert.deepEqual(select({ query: '  ПЕТР  \t kotlin  мастерская ' }), [b]);
assert.deepEqual(select({ query: 'все  Версия 34567' }), [a]);
assert.deepEqual(select({ query: 'school 12345' }), [b]);
assert.deepEqual(select({ query: '12345' }), [a, b]);
assert.deepEqual(select({ query: 'C++ advanced' }), [c]);
const filters = { status: 'learning', category: 'favorites', level: 'INT', query: 'KOTLIN пётр' };
assert.deepEqual(select(filters), [a]);
assert.deepEqual(select({ ...filters, category: 'Kotlin' }), [a, b]);
assert.deepEqual(select({ ...filters, query: 'практика' }), []);
assert.deepEqual(select({ ...filters, level: 'ADV' }), []);
assert.deepEqual(select({ ...filters, status: 'done' }), []);
assert.deepEqual(filterCourses(courses, { ...filters, status: 'done', progress: done.progress },
  done.favorites), [a]);
assert.deepEqual(highlightRanges('Ёж, ёж и C++', tokenize('еЖ   c++')), [[0, 2], [4, 6], [9, 12]]);
assert.deepEqual(highlightRanges('Kotlin', tokenize('otlin kot')), [[0, 6]]);
assert.deepEqual(highlightRanges('Урок', tokenize('   ')), []);

// Расширенная фикстура из восьми курсов для серии, целей, сортировок и достижений.
const extended = [
  { id: 'e1', section: 'Kotlin', title: 'Kotlin старт', author: 'Яна', levels: ['BEG'], isPaid: false, price: '', url: 'https://school.example/e1' },
  { id: 'e2', section: 'Kotlin', title: 'Kotlin практика', author: 'Анна', levels: ['INT'], isPaid: true, price: '2 700 ₽', url: 'https://school.example/e2' },
  { id: 'e3', section: 'Kotlin', title: 'Kotlin ещё', author: '', levels: ['INT'], isPaid: true, price: '500 ₽', url: 'https://school.example/e3' },
  { id: 'e4', section: 'Kotlin', title: 'Kotlin профи', author: 'Борис', levels: ['ADV'], isPaid: true, price: '', url: 'https://school.example/e4' },
  { id: 'e5', section: 'Python', title: 'Python старт', author: 'Вера', levels: ['BEG'], isPaid: false, price: '', url: 'https://school.example/e5' },
  { id: 'e6', section: 'Python', title: 'Python средний', author: 'Глеб', levels: ['INT'], isPaid: false, price: '', url: 'https://school.example/e6' },
  { id: 'e7', section: 'Python', title: 'Python профи', author: 'Дарья', levels: ['ADV'], isPaid: false, price: '', url: 'https://school.example/e7' },
  { id: 'e8', section: 'SQL', title: 'SQL старт', author: 'Ева', levels: ['BEG'], isPaid: false, price: '', url: 'https://school.example/e8' },
];
const localDate = (day, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const localDay = (day, hour = 18) => new Date(2026, 11, day, hour, 0);
const doneAt = (id, day, hour = 12) => ({
  status: 'done', startedAt: null, completedAt: localDate(day, hour),
  statusChangedAt: localDate(day, hour), lastOpenedAt: null,
});
const learnedAt = (id, day, hour = 12) => ({
  status: 'learning', startedAt: localDate(day, hour), completedAt: null,
  statusChangedAt: localDate(day, hour), lastOpenedAt: localDate(day, hour),
});

// Серия дней: пустой progress, вчера/сегодня, разрыв и несколько дат активности.
assert.equal(computeStreak({}, localDay(25)), 0);
assert.equal(computeStreak({ e1: learnedAt('e1', 25) }, localDay(25)), 1);
assert.equal(computeStreak({ e1: learnedAt('e1', 24) }, localDay(25)), 1);
assert.equal(computeStreak({ e1: learnedAt('e1', 22) }, localDay(25)), 0);
assert.equal(computeStreak({
  e1: learnedAt('e1', 23), e2: learnedAt('e2', 24), e3: learnedAt('e3', 25),
}, localDay(25)), 3);
assert.equal(computeStreak({
  e1: learnedAt('e1', 22), e2: learnedAt('e2', 24), e3: learnedAt('e3', 25),
}, localDay(25)), 2);
assert.equal(computeStreak({
  e1: { status: 'learning', lastOpenedAt: localDate(25), statusChangedAt: localDate(23) },
}, localDay(25)), 1);

// Завершения по неделям: границы месяца, воскресенье и понедельник.
const weeklyProgress = {
  w0: doneAt('w0', 20), w1: doneAt('w1', 21), w2: doneAt('w2', 23),
  w3: doneAt('w3', 28), w4: doneAt('w4', 30),
};
assert.deepEqual(progressByWeek(weeklyProgress, '2026-12-20', '2026-12-28'), [
  { weekStart: '2026-12-14', weekEnd: '2026-12-20', from: '2026-12-20', to: '2026-12-20', count: 1 },
  { weekStart: '2026-12-21', weekEnd: '2026-12-27', from: '2026-12-21', to: '2026-12-27', count: 2 },
  { weekStart: '2026-12-28', weekEnd: '2027-01-03', from: '2026-12-28', to: '2026-12-28', count: 1 },
]);
assert.deepEqual(progressByWeek(weeklyProgress, '2026-12-28', '2026-12-20'), []);

// Следующий курс: только тот же раздел, только уровень выше, ближайший доступный.
assert.equal(suggestNext(extended, { e1: doneAt('e1', 24) }, 'e1'), extended[1]);
assert.equal(suggestNext(extended, {
  e1: doneAt('e1', 24), e2: doneAt('e2', 24), e3: doneAt('e3', 24),
}, 'e3'), extended[3]);
assert.equal(suggestNext(extended, {
  e1: doneAt('e1', 24), e2: doneAt('e2', 24), e3: doneAt('e3', 24), e4: doneAt('e4', 24),
}, 'e4'), null);
assert.equal(suggestNext(extended, {}, 'e1'), null);
assert.equal(suggestNext(extended, { e1: doneAt('e1', 24) }, 'missing'), null);

// Дубликаты по точному URL.
const duplicateCourses = [
  { id: 'd1', url: 'https://same.example/course' },
  { id: 'd2', url: 'https://other.example/course' },
  { id: 'd3', url: 'https://same.example/course' },
];
assert.deepEqual(findSameUrl(duplicateCourses).map(group => ({ url: group.url, ids: group.ids })), [
  { url: 'https://same.example/course', ids: ['d1', 'd3'] },
]);
assert.deepEqual(findSameUrl(extended), []);

// Умный поиск: фильтры извлекаются, обычные слова остаются AND-токенами.
assert.deepEqual(parseQuery('уровень:средний платно:нет раздел:kotlin тег:"по работе" Основы'), {
  raw: 'уровень:средний платно:нет раздел:kotlin тег:"по работе" Основы',
  normalized: 'уровень:средний платно:нет раздел:kotlin тег:"по работе" основы',
  tokens: ['основы'], text: 'основы', level: 'INT', paid: false,
  section: 'kotlin', tag: 'по работе',
  constraints: { level: 'INT', paid: false, section: 'kotlin', tag: 'по работе' },
});
assert.equal(parseQuery('раздел:"HTML and CSS"').section, 'html and css');
assert.equal(parseQuery('уровень:adv платно:да').level, 'ADV');
assert.equal(parseQuery('уровень:adv платно:да').paid, true);
assert.deepEqual(parseQuery('раздел:неизвестный').tokens, []);
assert.deepEqual(parseQuery('обычный запрос').tokens, ['обычный', 'запрос']);
assert.deepEqual(select({ query: 'уровень:средний платно:нет' }), [a]);
assert.deepEqual(select({ query: 'уровень:средний платно:да раздел:kotlin' }), [b]);
assert.deepEqual(select({ query: '"Всё о Kotlin"' }), [a]);
assert.deepEqual(select({ query: 'уровень:продвинутый' }), []);
assert.deepEqual(select({ query: 'уровень:средний', level: 'ADV' }), []);

// Личные теги: отдельное условие, комбинируется с уровнем и текстом.
const personalTags = { a: ['надо', 'по работе'], b: ['сложное'], c: ['надо'] };
assert.deepEqual(filterCourses(courses, { tag: 'надо' }, two.favorites, two.progress, personalTags), [a, c]);
assert.deepEqual(filterCourses(courses, { tag: 'надо', level: 'INT', query: 'пётр' },
  two.favorites, two.progress, personalTags), [a]);
assert.deepEqual(filterCourses(courses, { query: 'тег:"по работе"' }, two.favorites,
  two.progress, personalTags), [a]);
assert.deepEqual(filterCourses(courses, { tags: personalTags, query: 'тег:сложное' },
  two.favorites, two.progress), [b]);
assert.deepEqual(filterCourses(courses, { tag: 'отдых' }, two.favorites, two.progress, personalTags), []);

// Сортировки не меняют исходный массив и сохраняют порядок источника при равенстве.
const sortProgress = {
  e1: { lastOpenedAt: localDate(20) },
  e2: { lastOpenedAt: localDate(22) },
  e3: { lastOpenedAt: localDate(21) },
};
const byPrice = sortCourses(extended, sortProgress, 'price');
assert.deepEqual(byPrice.map(course => course.id), ['e1', 'e5', 'e6', 'e7', 'e8', 'e3', 'e2', 'e4']);
assert.deepEqual(sortCourses(extended, sortProgress, 'author').map(course => course.id),
  ['e2', 'e4', 'e5', 'e6', 'e7', 'e8', 'e1', 'e3']);
assert.deepEqual(sortCourses(extended, sortProgress, 'opened').map(course => course.id),
  ['e2', 'e3', 'e1', 'e4', 'e5', 'e6', 'e7', 'e8']);
const sourceCopy = sortCourses(extended, sortProgress, 'source');
assert.deepEqual(sourceCopy, extended);
assert.notEqual(sourceCopy, extended);
assert.deepEqual(sortCourses(extended, sortProgress, 'unknown'), extended);
assert.equal(pickContinue(sortCourses(courses, two.progress, 'price'), two.progress, two.lastOpened), b);

// Цели: завершения текущей недели или последовательные дни.
const goalProgress = { g1: doneAt('g1', 21), g2: doneAt('g2', 23), g3: doneAt('g3', 20) };
assert.deepEqual(computeGoal({ type: 'courses', target: 2, period: 'week' }, goalProgress, localDay(25)), {
  type: 'courses', target: 2, current: 2, period: 'week', remaining: 0, percent: 100, done: true,
});
assert.deepEqual(computeGoal({ type: 'courses', target: 3, period: 'week' }, goalProgress, localDay(25)), {
  type: 'courses', target: 3, current: 2, period: 'week', remaining: 1, percent: 67, done: false,
});
const twoDayStreak = { g1: learnedAt('g1', 24), g2: learnedAt('g2', 25) };
assert.equal(computeGoal({ type: 'days', target: 3, period: 'week' }, twoDayStreak, localDay(25)).current, 2);
assert.equal(computeGoal({ type: 'days', target: 2, period: 'week' }, twoDayStreak, localDay(25)).done, true);
assert.equal(computeGoal({ type: 'days', target: 0, period: 'week' }, twoDayStreak, localDay(25)).done, false);

// Достижения и тихие метрики привычек.
const fiveDone = Object.fromEntries(extended.slice(0, 5).map((course, index) => [
  course.id, doneAt(course.id, 19 + index),
]));
const achievements = computeAchievements(extended, fiveDone, localDay(25));
assert.deepEqual(achievements.map(item => [item.id, item.earned]), [
  ['first', true], ['five', true], ['week', false], ['section', true],
]);
assert.deepEqual(achievements[3].sections, ['Kotlin']);
const weekProgress = Object.fromEntries(Array.from({ length: 7 }, (_, index) => [
  'd' + index, learnedAt('d' + index, 19 + index),
]));
assert.equal(computeAchievements(extended, weekProgress, localDay(25))[2].earned, true);
assert.ok(computeAchievements([], {}, localDay(25)).every(item => !item.earned));

const sessions = [
  { id: 's1', at: localDate(20, 10), minutes: 25 },
  { id: 's2', at: localDate(21, 10), minutes: 30 },
  { id: 's3', at: localDate(25, 10), minutes: 45 },
  { id: 's4', at: localDate(28, 10), minutes: 20 },
  { id: 'bad', at: 'invalid', minutes: 100 },
];
assert.equal(weekMinutes(sessions, localDay(25)), 75);
assert.equal(minutesBetween(sessions, localDay(21, 0), localDay(25, 23)), 75);
assert.equal(weekMinutes([], localDay(25)), 0);
const purchases = {
  p1: { at: localDate(20), amount: 1000 },
  p2: { at: localDate(25), amount: 2700 },
  p3: { at: localDate(28), amount: 500 },
};
assert.equal(purchasesTotal(purchases), 4200);
assert.equal(purchasesTotal(purchases, localDay(21, 0), localDay(25, 23)), 2700);
assert.equal(purchasesTotal({ bad: { amount: -5 } }), 0);
const reminders = [
  { id: 'r2', at: localDate(25, 9), text: 'позже' },
  { id: 'r1', at: localDate(24, 9), text: 'раньше' },
  { id: 'r3', at: localDate(26, 9), text: 'будущее' },
];
assert.deepEqual(dueReminders(reminders, localDay(25)).map(item => item.id), ['r1', 'r2']);
assert.deepEqual(dueReminders(reminders, localDay(23)), []);

async function checkRealCatalog() {
  const { courses: real } = await loadCourses();
  const duplicateGroups = findSameUrl(real);
  assert.equal(duplicateGroups.length, 1);
  assert.equal(duplicateGroups[0].url, 'https://stepik.org/course/131507');
  assert.equal(duplicateGroups[0].ids.length, 2);
  const middleFree = filterCourses(real, { query: 'уровень:средний платно:нет' }, [], {}, {});
  assert.equal(middleFree.length, 32);
  assert.ok(middleFree.every(course => course.levels.includes('INT') && !course.isPaid));
  const tag = { [real[0].id]: ['надо'] };
  assert.deepEqual(filterCourses(real, { tag: 'надо' }, [], {}, tag).map(course => course.id), [real[0].id]);
  const priceSorted = sortCourses(real, {}, 'price');
  assert.equal(priceSorted.length, 111);
  const prices = priceSorted.map(course => course.isPaid ? Number(course.price.replace(/\D/g, '')) || Infinity : 0);
  assert.ok(prices.every((price, index) => index === 0 || prices[index - 1] <= price));
  const realProgress = { [real[0].id]: learnedAt(real[0].id, 25), [real[1].id]: learnedAt(real[1].id, 24) };
  assert.equal(pickContinue(sortCourses(real, realProgress, 'price'), realProgress, null).id, real[0].id);
  assert.equal(computeGoal({ type: 'courses', target: 1, period: 'week' }, {}, localDay(25)).current, 0);
}

checkRealCatalog().then(() => {
  console.log('Проверены переходы статусов, открытие, счётчики, «Продолжить», сброс, фильтры и поиск.');
  console.log('Проверены серия дней, недели, цели, достижения, стоимость, заметки-помощники, теги, умный поиск и сортировки.');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
