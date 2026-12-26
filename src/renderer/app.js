'use strict';

(() => {
  const { api, icon, LearningLogic: logic } = window;
  const $ = selector => document.querySelector(selector);
  const panel = $('.panel');
  const list = $('#list');
  const search = $('#search');
  const menu = $('#menu');
  const settings = $('#settings-panel');
  const notePanel = $('#note-panel');
  const tagsPanel = $('#tags-panel');
  const helpPanel = $('#help-panel');
  const historyBox = $('#search-history');
  const labels = { all: 'Все курсы', learning: 'Сейчас на обучении', new: 'Не начато', done: 'Завершено' };
  const levels = { all: 'Все уровни', BEG: 'Новичок', INT: 'Средний', ADV: 'Продвинутый' };
  const sortLabels = { source: 'Источник', price: 'Цена', author: 'Автор', opened: 'Дата открытия' };
  const statusOrder = ['all', 'learning', 'new', 'done'];
  const defaultTags = ['надо', 'по работе', 'сложное'];
  const defaults = { status: 'all', category: 'all', level: 'all', query: '', tag: null };
  const filters = { ...defaults };
  const plurals = new Intl.PluralRules('ru');
  const dateFormat = new Intl.DateTimeFormat('ru', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const moneyFormat = new Intl.NumberFormat('ru-RU', {
    style: 'currency', currency: 'RUB', maximumFractionDigits: 0,
  });
  const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  const notifiedReminders = new Set();
  let state;
  let courses = [];
  let byId = new Map();
  let visible = [];
  let duplicateIds = new Set();
  let meta;
  let loading = true;
  let sortBy = 'source';
  let layer = null;
  let toastTimer;
  let tipTimer;
  let historyTimer;
  let searchDirty = false;
  let suppressHistoryFocus = false;
  let activeNoteId = null;
  let activeTagsId = null;
  let noteTimer;
  let pomodoro = null;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(className, text, action) {
    const node = element('button', className, text);
    if (action) node.dataset.action = action;
    return node;
  }

  function labelIcon(node, title) {
    node.title = title;
    node.setAttribute('aria-label', title);
  }

  for (const node of document.querySelectorAll('[data-icon]')) {
    node.append(icon(node.dataset.icon));
    if (node.title) labelIcon(node, node.title);
  }

  function noun(n, one, few, many) {
    return ({ one, few })[plurals.select(n)] || many;
  }

  function toast(message, duration = 2600) {
    const target = $('#toast');
    clearTimeout(toastTimer);
    target.hidden = false;
    target.textContent = message;
    toastTimer = setTimeout(() => { target.hidden = true; }, duration);
  }

  function announce(message) {
    const target = $('#status-announcer');
    target.textContent = '';
    requestAnimationFrame(() => { target.textContent = message; });
  }

  function persist(patch) {
    state = { ...state, ...patch };
    return api.patchState(patch).catch(() => {
      toast('Не удалось сохранить изменения');
      return null;
    });
  }

  function normalizeTag(value) {
    return logic.normalize(String(value ?? '')).trim().replace(/\s+/g, ' ');
  }

  function cleanTags(values) {
    const result = [];
    const seen = new Set();
    for (const value of values || []) {
      const key = normalizeTag(value);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(String(value).trim().replace(/\s+/g, ' '));
    }
    return result;
  }

  function courseSelector(id) {
    return 'article[data-id="' + CSS.escape(id) + '"]';
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isFinite(+date) ? dateFormat.format(date) : '';
  }

  function applyAppearance() {
    const dark = state.theme === 'auto' ? themeMedia.matches : state.theme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.density = state.density || 'normal';
    document.documentElement.dataset.fontSize = state.fontSize || 'M';
    syncAppearanceControls();
  }

  function syncAppearanceControls() {
    for (const [id, key] of [
      ['#theme-options', 'theme'], ['#density-options', 'density'], ['#fontsize-options', 'fontSize'],
    ]) {
      for (const chip of $(id).children) {
        const active = chip.dataset.value === state[key];
        chip.classList.toggle('selected', active);
        chip.setAttribute('aria-pressed', active);
      }
    }
  }

  function initAppearance() {
    for (const [id, key] of [
      ['#theme-options', 'theme'], ['#density-options', 'density'], ['#fontsize-options', 'fontSize'],
    ]) {
      $(id).addEventListener('click', event => {
        const choice = event.target.closest('button[data-value]');
        if (!choice) return;
        persist({ [key]: choice.dataset.value });
        applyAppearance();
      });
    }
    themeMedia.addEventListener('change', () => {
      if (state.theme === 'auto') applyAppearance();
    });
  }

  function dot(status) {
    return element('span', 'dot ' + status);
  }

  function filterButton(value, title, count) {
    const node = button('chip', title);
    node.dataset.value = value;
    if (count != null) node.append(element('span', 'count', count));
    return node;
  }

  function initFilters() {
    for (const value of statusOrder) {
      const tab = filterButton(value, labels[value], '—');
      tab.id = 'tab-' + value;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'list');
      if (value !== 'all') tab.prepend(dot(value));
      $('#tabs').append(tab);
    }
    for (const value of ['new', 'learning', 'done']) {
      const row = filterButton(value, labels[value], '—');
      row.prepend(dot(value));
      $('#breakdown').append(row);
    }
    for (const [value, title] of Object.entries(levels)) {
      $('#levels').append(filterButton(value, title));
    }
    const groups = { tabs: 'status', breakdown: 'status', categories: 'category', levels: 'level', 'tag-filters': 'tag' };
    for (const [id, key] of Object.entries(groups)) {
      const group = document.getElementById(id);
      group.addEventListener('click', event => {
        const chip = event.target.closest('[data-value]');
        if (!chip) return;
        if (key === 'tag') selectFilter(key, chip.dataset.value === '__all__' ? null : chip.dataset.value);
        else selectFilter(key, chip.dataset.value);
      });
      group.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        const items = Array.from(group.children);
        const index = items.indexOf(event.target);
        if (index < 0) return;
        event.preventDefault();
        const target = {
          ArrowLeft: (index - 1 + items.length) % items.length,
          ArrowRight: (index + 1) % items.length,
          Home: 0, End: items.length - 1,
        }[event.key];
        items[target].focus();
        if (id === 'tabs') items[target].click();
      });
    }
    for (const ribbon of document.querySelectorAll('.ribbon')) {
      ribbon.addEventListener('wheel', event => {
        if (!event.deltaY || event.deltaX) return;
        event.preventDefault();
        ribbon.scrollLeft += event.deltaY * (event.deltaMode ? 24 : 1);
      }, { passive: false });
    }
    search.setAttribute('aria-controls', 'search-history');
    search.setAttribute('aria-expanded', 'false');
  }

  function renderCategories() {
    const categories = $('#categories');
    const left = categories.scrollLeft;
    const groups = Map.groupBy(courses, course => course.section);
    const children = [
      filterButton('all', 'Все разделы', courses.length),
      filterButton('free', 'Бесплатные', meta.freeCount),
      filterButton('paid', 'Платные', meta.paidCount),
      filterButton('favorites', 'Избранное', 0),
    ];
    for (const [section, rows] of groups) children.push(filterButton(section, section, rows.length));
    if (!children.some(chip => chip.dataset.value === filters.category)) {
      children.push(filterButton(filters.category, filters.category, 0));
    }
    categories.replaceChildren(...children);
    categories.scrollLeft = left;
  }

  function allPersonalTags() {
    const result = [...defaultTags];
    const seen = new Set(result.map(normalizeTag));
    for (const values of Object.values(state.tags || {})) {
      for (const value of values || []) {
        const key = normalizeTag(value);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        result.push(String(value).trim().replace(/\s+/g, ' '));
      }
    }
    return result;
  }

  function renderTagFilters() {
    const ribbon = $('#tag-filters');
    const left = ribbon.scrollLeft;
    const tags = allPersonalTags();
    const tagged = courses.filter(course => (state.tags?.[course.id] || []).length).length;
    const children = [filterButton('__all__', 'Все теги', tagged)];
    for (const tag of tags) {
      const key = normalizeTag(tag);
      const count = courses.filter(course =>
        (state.tags?.[course.id] || []).some(value => normalizeTag(value) === key)).length;
      children.push(filterButton(tag, tag, count));
    }
    if (filters.tag && !tags.some(tag => normalizeTag(tag) === normalizeTag(filters.tag))) {
      children.push(filterButton(filters.tag, filters.tag, 0));
    }
    ribbon.replaceChildren(...children);
    ribbon.scrollLeft = left;
  }

  function selectFilter(key, value) {
    filters[key] = value;
    renderList();
    const group = key === 'category' ? '#categories' : key === 'status' ? '#tabs'
      : key === 'tag' ? '#tag-filters' : null;
    if (group) {
      $(group).querySelector('.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function resetFilters() {
    Object.assign(filters, defaults);
    sortBy = 'source';
    search.value = '';
    searchDirty = false;
    clearTimeout(historyTimer);
    hideHistory();
    $('#categories').scrollLeft = $('#tabs').scrollLeft = $('#tag-filters').scrollLeft = 0;
    renderList(0);
    $('#tab-all').focus({ preventScroll: true });
  }

  function syncFilters() {
    for (const [group, key] of [
      ['#tabs', 'status'], ['#categories', 'category'], ['#levels', 'level'], ['#tag-filters', 'tag'],
    ]) {
      for (const chip of $(group).children) {
        let active;
        if (key === 'tag') active = filters.tag == null
          ? chip.dataset.value === '__all__'
          : normalizeTag(chip.dataset.value) === normalizeTag(filters.tag);
        else active = chip.dataset.value === filters[key];
        chip.classList.toggle('selected', active);
        chip.setAttribute(key === 'status' ? 'aria-selected' : 'aria-pressed', active);
        if (key === 'status') {
          chip.tabIndex = active ? 0 : -1;
          if (active) chip.setAttribute('aria-current', 'page');
          else chip.removeAttribute('aria-current');
        }
      }
    }
    list.setAttribute('aria-labelledby', 'tab-' + filters.status);
    $('#clear').hidden = !search.value || !$('#voice').hidden;
    $('#favorites').setAttribute('aria-pressed', filters.category === 'favorites');
    const clean = Object.keys(defaults).every(key => filters[key] === defaults[key]);
    $('#reset-filters').hidden = clean && sortBy === 'source';
    $('#sort-label').textContent = sortLabels[sortBy];
    $('#found').textContent = 'Найдено: ' + visible.length;
    $('#random').disabled = loading || !visible.length;
    const favCount = $('#categories [data-value="favorites"] .count');
    if (favCount) favCount.textContent = courses.filter(course => state.favorites.includes(course.id)).length;
  }

  function renderProgress() {
    const counts = logic.countStatuses(courses, state.progress);
    const { total, done } = counts;
    const percent = total ? done / total * 100 : 0;
    for (const chip of document.querySelectorAll('#tabs .chip, #breakdown .chip')) {
      const key = chip.dataset.value;
      chip.querySelector('.count').textContent = key === 'all' ? total : counts[key];
    }
    $('#completed').textContent = done + ' / ' + total;
    $('#percent').textContent = Math.round(percent) + '%';
    const bar = $('#progress-bar');
    bar.style.setProperty('--complete', percent + '%');
    bar.setAttribute('aria-valuemax', total);
    bar.setAttribute('aria-valuenow', done);
    bar.setAttribute('aria-valuetext', done + ' из ' + total);

    const now = new Date();
    const streak = logic.computeStreak(state.progress, now);
    const streakNode = $('#streak');
    streakNode.replaceChildren(icon('flame'), document.createTextNode(streak + ' ' + noun(streak, 'день', 'дня', 'дней')));
    labelIcon(streakNode, 'Серия дней подряд');

    const achievements = logic.computeAchievements(courses, state.progress, now);
    const shortNames = { first: 'Первый', five: '5', week: 'Неделя', section: 'Раздел' };
    $('#achievements').replaceChildren(...achievements.map(item => {
      const badge = element('span', 'achievement' + (item.earned ? ' earned' : ''));
      badge.append(icon('trophy'), shortNames[item.id] || item.title);
      const progress = item.id === 'section' && item.earned ? 'раздел пройден' : item.current + ' / ' + item.target;
      labelIcon(badge, item.title + ' · ' + progress + (item.earned ? ' · получено' : ''));
      return badge;
    }));

    const goal = logic.computeGoal(state.goal, state.progress, now);
    const goalValue = goal.current + '/' + goal.target + (goal.type === 'days' ? ' дней' : ' курсов');
    $('#goal-value').textContent = goalValue;
    $('#goal-fill').style.width = goal.percent + '%';
    const goalButton = $('#goal-summary');
    goalButton.setAttribute('aria-label', 'Цель недели: ' + goalValue + ', выполнено на ' + goal.percent + '%');
    goalButton.setAttribute('aria-valuenow', goal.percent);
    goalButton.setAttribute('aria-valuemax', 100);
    goalButton.title = goal.done ? 'Цель недели выполнена. Изменить цель' : 'Изменить цель недели';

    const minutes = logic.weekMinutes(state.sessions || [], now);
    $('#week-minutes').textContent = minutes + ' ' + noun(minutes, 'минута', 'минуты', 'минут') + ' за неделю';

    const selected = logic.pickContinue(courses, state.progress, state.lastOpened);
    let course = selected;
    let kicker = 'Продолжить';
    let info = '';
    if (selected && logic.getStatus(state.progress, selected.id) === 'done') {
      const next = logic.suggestNext(courses, state.progress, selected.id);
      if (next) {
        course = next;
        kicker = 'Учить дальше';
        info = 'Следующий шаг после «' + selected.title + '»';
      }
    }
    const resume = $('#continue');
    resume.disabled = !course;
    resume.dataset.id = course?.id || '';
    $('#resume-kicker').textContent = kicker;
    $('#resume-title').textContent = course?.title || 'Пока ничего не открывали';
    $('#resume-icon').replaceChildren(icon(course ? 'arrow' : 'shuffle'));
    if (course) {
      if (!info) {
        const entry = state.progress[course.id];
        const opened = entry?.lastOpenedAt || (state.lastOpened?.id === course.id && state.lastOpened.at);
        const dateText = formatDate(opened || entry?.statusChangedAt);
        info = labels[entry?.status || 'new'] + ' · ' + (opened ? 'открыт ' : 'добавлен ') + dateText;
      }
      $('#resume-info').textContent = info;
      resume.title = course.title + '\n' + info;
    } else {
      $('#resume-info').textContent = 'Начните с любого курса или нажмите кнопку случайного курса';
      resume.removeAttribute('title');
    }
  }

  function highlighted(node, text, tokens) {
    let previous = 0;
    for (const [start, end] of logic.highlightRanges(text, tokens)) {
      node.append(text.slice(previous, start), element('mark', '', text.slice(start, end)));
      previous = end;
    }
    node.append(text.slice(previous));
    node.title = text;
    return node;
  }

  function formatRemaining(milliseconds) {
    const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
    return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  }

  function reminderFor(id) {
    return [...(state.reminders || [])].reverse().find(item => item.id === id) || null;
  }

  function reminderDue(id) {
    const reminder = reminderFor(id);
    return Boolean(reminder && Date.parse(reminder.at) <= Date.now());
  }

  function updateDynamicMeta(card, course) {
    const info = card.querySelector('.meta');
    for (const node of info.querySelectorAll('.personal-tag, .rating-badge, .purchase-badge, .duplicate-badge, .reminder-button, .personal-note')) {
      node.remove();
    }
    const before = info.querySelector('.pomodoro-button') || info.querySelector('.status-chip');
    const insert = node => info.insertBefore(node, before);
    const noteText = state.notes?.[course.id]?.text?.trim().replace(/\s+/g, ' ');
    if (noteText) {
      const note = element('span', 'note personal-note muted', noteText);
      note.title = state.notes[course.id].text;
      insert(note);
    }
    for (const tag of state.tags?.[course.id] || []) {
      insert(element('span', 'personal-tag', tag));
    }
    const rating = state.ratings?.[course.id];
    if (rating) {
      const badge = element('span', 'rating-badge');
      badge.append(icon('star'), document.createTextNode(String(rating)));
      labelIcon(badge, 'Личная оценка: ' + rating + ' из 5');
      insert(badge);
    }
    if (state.purchases?.[course.id]) {
      const badge = element('span', 'badge purchase-badge', 'куплено');
      labelIcon(badge, 'Курс отмечен купленным');
      insert(badge);
    }
    if (duplicateIds.has(course.id)) {
      const badge = element('span', 'badge duplicate-badge', 'дубль ссылки');
      labelIcon(badge, 'Есть ещё одна запись с такой же ссылкой');
      insert(badge);
    }
    const reminder = reminderFor(course.id);
    if (reminder) {
      const due = reminderDue(course.id);
      const node = button('reminder-button', '', 'reminder');
      node.append(icon('bell'), due ? 'Пора повторить' : formatDate(reminder.at));
      labelIcon(node, due ? 'Напоминание наступило' : 'Напоминание на ' + formatDate(reminder.at));
      insert(node);
    }
  }

  function updatePomodoroButton(card, id) {
    const node = card.querySelector('.pomodoro-button');
    if (!node) return;
    const active = pomodoro?.id === id;
    node.classList.toggle('active', active);
    node.setAttribute('aria-pressed', active);
    node.title = active ? 'Остановить таймер' : 'Учить 25 минут';
    node.setAttribute('aria-label', active ? 'Остановить таймер: ' + formatRemaining(pomodoro.end - Date.now())
      : 'Учить 25 минут: ' + byId.get(id)?.title);
    node.replaceChildren(icon('clock'), active ? formatRemaining(pomodoro.end - Date.now()) : 'Учить 25 мин');
  }

  function updateCard(card, id) {
    const course = byId.get(id);
    if (!course) return;
    const status = logic.getStatus(state.progress, id);
    const chip = card.querySelector('.status-chip');
    chip.dataset.status = status;
    chip.replaceChildren(dot(status), labels[status]);
    chip.setAttribute('aria-label', 'Статус курса: ' + labels[status]);
    const fav = card.querySelector('.favorite');
    const active = state.favorites.includes(id);
    fav.setAttribute('aria-pressed', active);
    labelIcon(fav, active ? 'Убрать из избранного' : 'В избранное');
    const note = card.querySelector('.note-action');
    const hasNote = Boolean(state.notes?.[id]?.text?.trim());
    note.classList.toggle('has-note', hasNote);
    note.setAttribute('aria-pressed', hasNote);
    labelIcon(note, hasNote ? 'Открыть заметку' : 'Добавить заметку');
    card.classList.toggle('reminder-due', reminderDue(id));
    updateDynamicMeta(card, course);
    updatePomodoroButton(card, id);
  }

  function courseCard(course, tokens) {
    const card = element('article', 'course glass');
    card.dataset.id = course.id;
    card.tabIndex = 0;
    card.setAttribute('role', 'link');
    card.setAttribute('aria-label', 'Открыть курс «' + course.title + '» во внешнем браузере');
    const tile = element('span', 'book');
    tile.append(icon('book'));
    const details = element('div', 'details');
    const title = highlighted(element('h3', 'course-title'), course.title, tokens);
    const info = element('div', 'meta');
    info.append(course.author ? highlighted(element('span', 'author'), course.author, tokens)
      : element('span', 'muted', 'Автор не указан'));
    for (const level of course.levels) {
      info.append(element('span', 'badge ' + level, levels[level].toLowerCase()));
    }
    info.append(element('span', 'badge ' + (course.isPaid ? 'paid' : 'free'),
      course.isPaid ? course.price || 'платно' : 'бесплатно'));
    if (course.note) {
      const note = element('span', 'note muted', course.note);
      note.title = course.note;
      info.append(note);
    }
    const pomodoroButton = button('pomodoro-button', '', 'pomodoro');
    pomodoroButton.append(icon('clock'), 'Учить 25 мин');
    info.append(pomodoroButton);
    const status = button('status-chip', '', 'status');
    status.setAttribute('aria-haspopup', 'menu');
    status.setAttribute('aria-expanded', 'false');
    info.append(status);
    details.append(title, info);
    const actions = element('div', 'course-actions');
    const note = button('round note-action', '', 'note');
    note.append(icon('note'));
    labelIcon(note, 'Добавить заметку');
    const favorite = button('round favorite', '', 'favorite');
    favorite.append(icon('star'));
    const external = button('round external', '', 'open');
    labelIcon(external, 'Открыть в браузере');
    external.append(icon('external'));
    actions.append(note, favorite, external);
    card.append(tile, details, actions);
    updateCard(card, course.id);
    return card;
  }

  function groupHeading(title, count, sub = false) {
    const heading = element(sub ? 'h3' : 'h2', 'group-heading' + (sub ? ' sub' : ''), title);
    heading.append(element('span', '', count));
    return heading;
  }

  function emptyState() {
    const box = element('section', 'empty');
    const parsed = logic.parseQuery(filters.query);
    const hasConstraint = Boolean(parsed.tokens.length || parsed.level || parsed.paid !== null || parsed.section || parsed.tag);
    const plain = !hasConstraint && !filters.query.trim() && filters.category === 'all'
      && filters.level === 'all' && !filters.tag;
    const states = {
      learning: ['play', 'Сейчас ничего не изучается', 'Откройте любой курс или выберите «Сейчас на обучении» в его карточке'],
      done: ['check', 'Пока нет завершённых курсов', 'Отметьте пройденный курс как «Завершено» в его карточке'],
      new: ['book', 'Все курсы уже в работе или завершены', ''],
    };
    const special = plain && states[filters.status];
    const error = !courses.length;
    const [symbol, title, description] = error ? ['folder', 'Папка с курсами не найдена', state.folderPath]
      : special || ['search', 'Ничего не найдено', 'Попробуйте изменить запрос или сбросить фильтры'];
    const tile = element('div', 'glass');
    tile.append(icon(symbol));
    box.append(tile, element('h2', '', title), element('p', '', description));
    const actions = element('div', 'empty-actions');
    if (error) {
      const retry = button('small', 'Повторить', 'retry');
      retry.id = 'retry';
      actions.append(button('small', 'Выбрать папку', 'choose'), retry);
    } else {
      actions.append(button('small', special ? 'Показать все курсы' : 'Сбросить фильтры', 'reset'));
    }
    box.append(actions);
    return box;
  }

  function renderList(restoreScroll = 0, changedId = null) {
    if (loading) return;
    const old = visible;
    const filtered = logic.filterCourses(courses, filters, state.favorites, state.progress, state.tags);
    visible = sortBy === 'source' ? filtered : logic.sortCourses(filtered, state.progress, sortBy);
    renderTagFilters();
    syncFilters();
    if (changedId && old.length === visible.length && visible.every((course, i) => course === old[i])) {
      const card = list.querySelector(courseSelector(changedId));
      if (card) updateCard(card, changedId);
      return;
    }

    const fragment = document.createDocumentFragment();
    const parsed = logic.parseQuery(filters.query);
    const tokens = parsed.tokens;
    if (!visible.length) fragment.append(emptyState());
    if (sortBy !== 'source' && visible.length) {
      const group = element('section', 'group');
      group.append(groupHeading(sortLabels[sortBy], visible.length));
      for (const course of visible) group.append(courseCard(course, tokens));
      fragment.append(group);
    } else {
      for (const [section, rows] of Map.groupBy(visible, course => course.section)) {
        const group = element('section', 'group');
        group.append(groupHeading(section, rows.length));
        let previous = '';
        for (const course of rows) {
          if (course.subsection && course.subsection !== previous) {
            const count = rows.filter(row => row.subsection === course.subsection).length;
            group.append(groupHeading(course.subsection, count, true));
          }
          previous = course.subsection;
          group.append(courseCard(course, tokens));
        }
        fragment.append(group);
      }
    }
    list.replaceChildren(fragment);
    list.scrollTop = restoreScroll;
    if (layer?.kind === 'tags' && activeTagsId) {
      const replacement = list.querySelector(courseSelector(activeTagsId) + ' [data-action="tags"]');
      if (replacement) layer.anchor = replacement;
    }
  }

  function commitProgress(next, id = null) {
    if (next === state) return;
    const anchor = document.activeElement.closest('article');
    const index = anchor ? visible.findIndex(course => course.id === anchor.dataset.id) : -1;
    persist({ progress: next.progress, lastOpened: next.lastOpened });
    renderProgress();
    renderList(list.scrollTop, id);
    if (index >= 0 && anchor && !anchor.isConnected) {
      const cards = list.querySelectorAll('article');
      (cards[Math.min(index, cards.length - 1)] || list.querySelector('button'))?.focus({ preventScroll: true });
    }
  }

  function changeStatus(id, status) {
    const next = logic.applyStatus(state, id, status, new Date().toISOString());
    if (next === state) return;
    commitProgress(next, id);
    const message = {
      new: 'Курс возвращён в «Не начато»',
      learning: 'Курс добавлен в «Сейчас на обучении»',
      done: 'Курс перемещён в «Завершено»',
    }[status];
    toast(message);
    announce(message);
  }

  async function openCourse(id, random = false) {
    const course = byId.get(id);
    if (!course) return;
    const starting = logic.getStatus(state.progress, id) === 'new';
    commitProgress(logic.openCourse(state, id, new Date().toISOString()), id);
    if (random) toast('Открыт случайный курс');
    else if (starting) toast('Курс открыт и добавлен в «Сейчас на обучении»');
    if (!await api.openExternal(course.url).catch(() => false)) toast('Не удалось открыть ссылку в браузере');
  }

  function favorite(id) {
    persist({ favorites: state.favorites.includes(id)
      ? state.favorites.filter(value => value !== id) : [...state.favorites, id] });
    renderList(list.scrollTop, id);
  }

  function hideTip() {
    clearTimeout(tipTimer);
    $('#tooltip').hidden = true;
  }

  function flushNote() {
    clearTimeout(noteTimer);
    if (!activeNoteId) return;
    const id = activeNoteId;
    const text = $('#note-text').value;
    const current = state.notes?.[id]?.text || '';
    if (text === current) return;
    const next = { ...(state.notes || {}) };
    if (!text.trim()) delete next[id];
    else next[id] = { text, updatedAt: new Date().toISOString() };
    persist({ notes: next });
    $('#note-meta').textContent = next[id] ? 'Сохранено ' + formatDate(next[id].updatedAt) : 'Заметка удалена';
    renderList(list.scrollTop, id);
  }

  function closeLayer(restoreFocus = true) {
    hideTip();
    if (!layer) return;
    const current = layer;
    if (current.kind === 'note') flushNote();
    layer = null;
    if (current.kind === 'note') activeNoteId = null;
    if (current.kind === 'tags') activeTagsId = null;
    current.node.hidden = true;
    if (current.anchor?.hasAttribute('aria-expanded')) current.anchor.setAttribute('aria-expanded', 'false');
    if (current.kind === 'settings') confirmReset(false, false);
    if (restoreFocus) {
      if (current.anchor?.isConnected) current.anchor.focus({ preventScroll: true });
      else list.querySelector('article, button')?.focus({ preventScroll: true });
    }
  }

  function place(node, anchor, point, kind) {
    const area = panel.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    const clamp = (value, max) => Math.max(8, Math.min(value, max - 8));
    let x = (point?.x ?? rect.left) - area.left;
    let y = (point?.y ?? rect.bottom + 6) - area.top;
    if (node === settings) {
      x = rect.right - area.left - width;
    } else if (kind === 'help' || kind === 'note' || kind === 'tags') {
      x = (area.width - width) / 2;
      y = (area.height - height) / 2;
    } else if (!point && y + height > area.height - 8 && rect.top - area.top > height + 14) {
      y = rect.top - area.top - height - 6;
    }
    node.style.left = clamp(x, area.width - width) + 'px';
    node.style.top = clamp(y, area.height - height) + 'px';
  }

  function showLayer(node, anchor, point, kind) {
    closeLayer(false);
    layer = { node, anchor, point, kind, scroll: list.scrollTop };
    node.hidden = false;
    if (anchor?.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'true');
    place(node, anchor, point, kind);
  }

  function menuItem(action, text, symbol, hint = null) {
    const node = button('menu-item', '', action);
    node.setAttribute('role', 'menuitem');
    node.tabIndex = -1;
    const label = element('span', 'menu-label', text);
    node.append(symbol || element('span'), label);
    if (hint) node.append(element('span', 'menu-hint', hint));
    menu.append(node);
    return node;
  }

  function showSortMenu(trigger) {
    menu.dataset.mode = 'sort';
    delete menu.dataset.id;
    menu.classList.remove('context');
    menu.setAttribute('aria-label', 'Сортировка курсов');
    menu.replaceChildren(element('div', 'kicker', 'Сортировка'));
    for (const [value, title] of Object.entries(sortLabels)) {
      const active = sortBy === value;
      const row = menuItem(value, title, element('span', 'radio'));
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', active);
      if (active) row.append(icon('check'));
    }
    showLayer(menu, trigger, null, 'menu');
    menu.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
  }

  function showMenu(card, trigger, point, forcedMode = null) {
    const id = card.dataset.id;
    const course = byId.get(id);
    if (!course) return;
    const status = logic.getStatus(state.progress, id);
    const context = forcedMode === 'context' || Boolean(point);
    menu.dataset.mode = 'course';
    menu.dataset.id = id;
    menu.classList.toggle('context', context);
    menu.setAttribute('aria-label', context ? 'Действия с курсом' : 'Статус курса');
    menu.replaceChildren();
    if (context) {
      menuItem('open', 'Открыть в браузере', icon('external'));
      menuItem('copy', 'Скопировать ссылку', icon('copy'));
      menuItem('note', 'Заметка', icon('note'));
      menuItem('tags', 'Теги и оценка', icon('tag'));
      menuItem('remind', 'Напомнить через 3 дня', icon('bell'));
      if (reminderFor(id)) menuItem('unremind', 'Убрать напоминание', icon('bell'));
      if (course.isPaid) {
        menuItem('purchase', state.purchases?.[id] ? 'Снять отметку о покупке' : 'Отметить купленным', icon('checkCircle'));
      }
      if (status === 'done') {
        const next = logic.suggestNext(courses, state.progress, id);
        if (next) menuItem('next', 'Учить дальше', icon('arrow'), next.title);
      }
      menu.append(element('hr'));
    } else {
      menu.append(element('div', 'kicker', 'Статус курса'));
    }
    for (const value of ['learning', 'new', 'done']) {
      const active = value === status;
      const row = menuItem(value, labels[value], context ? element('span', 'radio') : dot(value));
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', active);
      if (active && !context) row.append(icon('check'));
    }
    if (context) {
      menu.append(element('hr'));
      menuItem('favorite', state.favorites.includes(id) ? 'Убрать из избранного' : 'В избранное', icon('star'));
    }
    showLayer(menu, trigger, point, 'menu');
    menu.querySelector(context ? 'button' : '[aria-checked="true"]')?.focus({ preventScroll: true });
  }

  function cardAnchor(id, action) {
    const card = list.querySelector(courseSelector(id));
    return card?.querySelector('[data-action="' + action + '"]') || card || null;
  }

  function openNote(id, anchor) {
    const course = byId.get(id);
    if (!course) return;
    activeNoteId = id;
    $('#note-course').textContent = course.title;
    $('#note-text').value = state.notes?.[id]?.text || '';
    $('#note-meta').textContent = state.notes?.[id]
      ? 'Сохранено ' + formatDate(state.notes[id].updatedAt) : 'Черновик сохраняется автоматически';
    showLayer(notePanel, anchor, null, 'note');
    $('#note-text').focus({ preventScroll: true });
    $('#note-text').setSelectionRange($('#note-text').value.length, $('#note-text').value.length);
  }

  function selectedTagsFor(id) {
    return cleanTags(state.tags?.[id] || []);
  }

  function renderTagPanel() {
    if (!activeTagsId) return;
    const selected = selectedTagsFor(activeTagsId);
    const selectedKeys = new Set(selected.map(normalizeTag));
    const tags = allPersonalTags();
    for (const tag of selected) {
      if (!tags.some(value => normalizeTag(value) === normalizeTag(tag))) tags.push(tag);
    }
    $('#tag-options').replaceChildren(...tags.map(tag => {
      const node = button('tag-option' + (selectedKeys.has(normalizeTag(tag)) ? ' selected' : ''), tag, 'tag-toggle');
      node.dataset.tag = tag;
      node.setAttribute('aria-pressed', selectedKeys.has(normalizeTag(tag)));
      return node;
    }));
    const rating = state.ratings?.[activeTagsId] || 0;
    const stars = [];
    for (let value = 1; value <= 5; value++) {
      const star = button('rating-star' + (value <= rating ? ' active' : ''), '', 'rating');
      star.dataset.value = value;
      star.setAttribute('role', 'radio');
      star.setAttribute('aria-checked', value === rating);
      star.setAttribute('aria-label', 'Оценка ' + value + ' из 5');
      star.append(icon('star'));
      stars.push(star);
    }
    $('#rating-stars').replaceChildren(...stars);
  }

  function openTags(id, anchor) {
    const course = byId.get(id);
    if (!course) return;
    activeTagsId = id;
    $('#tags-course').textContent = course.title;
    $('#tag-input').value = '';
    renderTagPanel();
    showLayer(tagsPanel, anchor, null, 'tags');
    $('#tag-options button')?.focus({ preventScroll: true });
  }

  function updateTagsForCourse(values) {
    if (!activeTagsId) return;
    const id = activeTagsId;
    const next = { ...(state.tags || {}) };
    const cleaned = cleanTags(values);
    if (cleaned.length) next[id] = cleaned;
    else delete next[id];
    persist({ tags: next });
    renderTagPanel();
    renderList(list.scrollTop, id);
  }

  function toggleTag(tag) {
    const selected = selectedTagsFor(activeTagsId);
    const key = normalizeTag(tag);
    const exists = selected.some(value => normalizeTag(value) === key);
    updateTagsForCourse(exists
      ? selected.filter(value => normalizeTag(value) !== key)
      : [...selected, tag]);
  }

  function setRating(value) {
    if (!activeTagsId) return;
    const id = activeTagsId;
    const next = { ...(state.ratings || {}) };
    if (value == null) delete next[id];
    else next[id] = value;
    persist({ ratings: next });
    renderTagPanel();
    renderList(list.scrollTop, id);
  }

  function setReminder(id) {
    const course = byId.get(id);
    if (!course) return;
    const at = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const next = (state.reminders || []).filter(item => item.id !== id);
    next.push({ id, at, text: 'Повторить курс «' + course.title + '»' });
    persist({ reminders: next });
    renderList(list.scrollTop, id);
    toast('Напоминание через 3 дня');
  }

  function clearReminder(id) {
    persist({ reminders: (state.reminders || []).filter(item => item.id !== id) });
    renderList(list.scrollTop, id);
    toast('Напоминание убрано');
  }

  function checkReminders() {
    if (!state || loading) return;
    const due = logic.dueReminders(state.reminders || [], new Date(Date.now()));
    for (const reminder of due) {
      const key = reminder.id + '|' + reminder.at;
      if (!notifiedReminders.has(key)) {
        notifiedReminders.add(key);
        const course = byId.get(reminder.id);
        const text = 'Напоминание: ' + (course ? 'пора повторить «' + course.title + '»' : reminder.text);
        toast(text, 4200);
        announce(text);
      }
      list.querySelector(courseSelector(reminder.id))?.classList.add('reminder-due');
    }
  }

  function togglePurchase(id) {
    const course = byId.get(id);
    if (!course || !course.isPaid) return;
    const next = { ...(state.purchases || {}) };
    if (next[id]) delete next[id];
    else {
      const amount = Number(String(course.price || '').replace(/[^\d]/g, '')) || 0;
      next[id] = { at: new Date().toISOString(), amount };
    }
    persist({ purchases: next });
    renderList(list.scrollTop, id);
    updateSpent();
    toast(next[id] ? 'Курс отмечен купленным' : 'Отметка о покупке снята');
  }

  function startPomodoro(id) {
    if (!byId.has(id)) return;
    if (pomodoro?.id === id) {
      stopPomodoro();
      return;
    }
    stopPomodoro();
    pomodoro = {
      id,
      end: Date.now() + 25 * 60 * 1000,
      interval: setInterval(tickPomodoro, 250),
    };
    tickPomodoro();
    const card = list.querySelector(courseSelector(id));
    if (card) updatePomodoroButton(card, id);
    toast('Таймер на 25 минут запущен');
  }

  function stopPomodoro() {
    if (!pomodoro) return;
    const old = pomodoro;
    clearInterval(old.interval);
    pomodoro = null;
    const card = list.querySelector(courseSelector(old.id));
    if (card) updatePomodoroButton(card, old.id);
  }

  function tickPomodoro() {
    if (!pomodoro) return;
    const remaining = pomodoro.end - Date.now();
    if (remaining <= 0) {
      const id = pomodoro.id;
      clearInterval(pomodoro.interval);
      pomodoro = null;
      const course = byId.get(id);
      const session = { id, at: new Date().toISOString(), minutes: 25 };
      persist({ sessions: [...(state.sessions || []), session] });
      renderProgress();
      const card = list.querySelector(courseSelector(id));
      if (card) updatePomodoroButton(card, id);
      const text = course ? '25 минут с курсом «' + course.title + '»' : '25 минут обучения завершены';
      toast(text, 4200);
      announce(text);
      return;
    }
    const card = list.querySelector(courseSelector(pomodoro.id));
    if (card) updatePomodoroButton(card, pomodoro.id);
  }

  function renderHistory() {
    const values = state.searchHistory || [];
    if (!values.length) {
      historyBox.hidden = true;
      search.setAttribute('aria-expanded', 'false');
      return;
    }
    const fragment = document.createDocumentFragment();
    fragment.append(element('div', 'history-title', 'Последние запросы'));
    values.forEach(value => {
      const row = button('history-item', '', 'history');
      row.dataset.query = value;
      row.setAttribute('role', 'option');
      row.tabIndex = -1;
      row.append(icon('clock'), element('span', '', value));
      fragment.append(row);
    });
    fragment.append(element('div', 'history-syntax', 'умный поиск: уровень:средний · платно:нет · раздел:kotlin'));
    historyBox.replaceChildren(fragment);
    historyBox.hidden = false;
    search.setAttribute('aria-expanded', 'true');
  }

  function showHistory() {
    if ((state.searchHistory || []).length) renderHistory();
  }

  function focusSearchClosed() {
    suppressHistoryFocus = true;
    search.focus({ preventScroll: true });
    suppressHistoryFocus = false;
  }

  function hideHistory() {
    historyBox.hidden = true;
    search.setAttribute('aria-expanded', 'false');
  }

  function recordSearch() {
    clearTimeout(historyTimer);
    const value = search.value.trim().replace(/\s+/g, ' ');
    searchDirty = false;
    if (!value) return;
    const key = logic.normalize(value);
    const next = [value, ...(state.searchHistory || []).filter(item => logic.normalize(item) !== key)].slice(0, 5);
    if (JSON.stringify(next) === JSON.stringify(state.searchHistory || [])) return;
    persist({ searchHistory: next });
  }

  function updateSpent() {
    const period = $('#spent-period').value || 'all';
    const now = new Date();
    let from = null;
    if (period === 'month') from = new Date(now.getFullYear(), now.getMonth(), 1);
    if (period === 'week') {
      const day = (now.getDay() + 6) % 7;
      from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
    }
    const total = logic.purchasesTotal(state.purchases || {}, from, null);
    $('#spent-summary').textContent = 'Потрачено на курсы: ' + moneyFormat.format(total);
  }

  function diagnostics() {
    if (!meta) return;
    $('#folder-path').textContent = $('#folder-path').title = state.folderPath;
    const { total, sectionsCount, sourceFile, warnings } = meta;
    $('#diagnostics').textContent = [
      'Источник: ' + (sourceFile || 'нет данных'),
      total + ' ' + noun(total, 'запись', 'записи', 'записей'),
      sectionsCount + ' ' + noun(sectionsCount, 'раздел', 'раздела', 'разделов'),
      'предупреждений: ' + warnings.length,
    ].join(' · ');
    if (warnings.length) $('#diagnostics').append(element('p', '', warnings.join('\n')));
  }

  function setOpacity(value) {
    panel.style.setProperty('--background-opacity', value);
    $('#opacity').value = Math.round(value * 100);
    $('#opacity-value').value = $('#opacity').value + '%';
  }

  function setPin(pinned) {
    $('#pin').setAttribute('aria-pressed', pinned);
    $('#toggle-pin').setAttribute('aria-checked', pinned);
  }

  function confirmReset(active, moveFocus = true) {
    $('#confirmation').hidden = !active;
    $('#reset-progress').hidden = active;
    if (layer?.node === settings) {
      place(settings, layer.anchor, null, 'settings');
      if (moveFocus) $(active ? '#cancel-reset' : '#reset-progress').focus();
    }
  }

  async function loadBackups() {
    const select = $('#backup-select');
    const result = await api.listBackups().catch(() => ({ ok: false, backups: [] }));
    const backups = result.backups || [];
    if (!backups.length) {
      select.replaceChildren(element('option', '', 'Нет копий'));
      select.options[0].value = '';
      select.disabled = $('#preview-backup').disabled = true;
      $('#rollback-state').disabled = true;
      return;
    }
    select.disabled = $('#preview-backup').disabled = false;
    select.replaceChildren(...backups.map(item => {
      const option = element('option', '', '№' + item.index + ' · ' + formatDate(item.mtime)
        + ' · ' + item.summary.done + ' завершено');
      option.value = item.index;
      return option;
    }));
    $('#rollback-state').disabled = true;
    $('#backup-diff').hidden = true;
  }

  async function loadLinkReport() {
    const target = $('#link-report');
    const result = await api.loadLinkReport().catch(() => ({ ok: false, error: 'Не удалось прочитать отчёт' }));
    if (!result.ok || !result.report) {
      target.textContent = result.error || 'Отчёт ещё не создан';
      return;
    }
    const report = result.report;
    const summary = report.summary || {};
    const ok = summary.ok ?? (report.results || []).filter(item => item.status === 'ok').length;
    const dead = summary.dead ?? (report.results || []).filter(item => item.status === 'dead').length;
    const silent = summary.silent ?? (report.results || []).filter(item => item.status === 'silent').length;
    const total = report.uniqueUrls ?? report.totalUrls ?? ((report.results || []).length);
    target.textContent = 'Проверено ' + formatDate(report.generatedAt || report.checkedAt) + ': '
      + total + ' ссылок · живых ' + ok + ' · мёртвых ' + dead + ' · без ответа ' + silent;
    target.title = result.path || '';
  }

  function populateSettings() {
    diagnostics();
    syncAppearanceControls();
    $('#goal-type').value = state.goal?.type === 'days' ? 'days' : 'courses';
    $('#goal-target').value = state.goal?.target || 3;
    setOpacity(state.bgOpacity);
    setPin(state.window.pinned);
    updateSpent();
    confirmReset(false, false);
    $('#backup-diff').hidden = true;
    $('#rollback-state').disabled = true;
    loadBackups();
    loadLinkReport();
  }

  function showSettings(focusGoal = false) {
    if (layer?.node === settings) return closeLayer();
    populateSettings();
    showLayer(settings, $('#settings'), null, 'settings');
    $(focusGoal ? '#goal-type' : '#choose-folder').focus({ preventScroll: true });
  }

  function applyState(next) {
    state = { ...state, ...next };
    if (pomodoro && !byId.has(pomodoro.id)) stopPomodoro();
    applyAppearance();
    setOpacity(state.bgOpacity);
    setPin(state.window?.pinned ?? true);
    renderCategories();
    renderProgress();
    renderList(list.scrollTop);
    checkReminders();
    if (layer?.node === settings) populateSettings();
  }

  function showTransfer(message) {
    $('#transfer-result').textContent = message;
  }

  async function exportNotes() {
    const result = await api.exportNotes().catch(error => ({ ok: false, error: error.message }));
    if (result.ok) showTransfer('Экспортировано заметок: ' + result.count + ' · ' + result.path);
    else showTransfer(result.error || 'Не удалось экспортировать заметки');
  }

  async function exportProgress(format) {
    const result = await api.exportProgress(format).catch(error => ({ ok: false, error: error.message }));
    if (result.canceled) return;
    if (result.ok) {
      const summary = result.report || {};
      showTransfer('Экспорт готов: ' + result.path + ' · завершено ' + (summary.done ?? '—')
        + ', изучается ' + (summary.learning ?? '—'));
      toast('Прогресс экспортирован');
    } else showTransfer(result.error || 'Не удалось экспортировать прогресс');
  }

  async function importProgress() {
    const result = await api.importProgress().catch(error => ({ ok: false, error: error.message }));
    if (result.canceled) return;
    if (!result.ok) return showTransfer(result.error || 'Не удалось импортировать прогресс');
    applyState(result.state);
    const summary = result.summary || {};
    showTransfer('Импортировано: статусов ' + (summary.progressAdded || 0) + '+' + (summary.progressUpdated || 0)
      + ', заметок ' + (summary.notesMerged || 0) + ' · ' + result.path);
    toast('Прогресс импортирован');
  }

  async function previewBackup() {
    const index = Number($('#backup-select').value);
    if (!index) return;
    const box = $('#backup-diff');
    const result = await api.previewRollback(index).catch(error => ({ ok: false, error: error.message }));
    box.hidden = false;
    if (!result.ok) {
      box.textContent = result.error || 'Не удалось прочитать резервную копию';
      $('#rollback-state').disabled = true;
      return;
    }
    const lines = result.diff?.lines || [];
    box.textContent = lines.length ? lines.map(line => ({
      added: '+ ', removed: '− ', changed: '~ ',
    }[line.kind] || '  ') + line.text).join('\n') : 'Различий с текущим состоянием нет';
    $('#rollback-state').disabled = false;
    if (layer?.node === settings) place(settings, layer.anchor, null, 'settings');
  }

  async function rollbackState() {
    const index = Number($('#backup-select').value);
    if (!index) return;
    const result = await api.rollbackState(index).catch(error => ({ ok: false, error: error.message }));
    if (!result.ok) return toast(result.error || 'Не удалось откатить состояние');
    applyState(result.state);
    $('#backup-diff').hidden = true;
    toast('Состояние восстановлено из копии №' + index);
    loadBackups();
  }

  function buildHelp() {
    const rows = [
      [['1', '2', '3', '4'], 'Вкладки статусов'],
      [['F'], 'Избранное'],
      [['R'], 'Случайный курс'],
      [['J'], 'Следующая карточка'],
      [['K'], 'Предыдущая карточка'],
      [['Enter'], 'Открыть выбранный курс'],
      [['S'], 'Меню статуса'],
      [['Ctrl', 'K'], 'Перейти к поиску'],
      [['Ctrl', 'R'], 'Обновить каталог'],
      [['?'], 'Эта подсказка'],
    ];
    const fragment = document.createDocumentFragment();
    for (const [keys, description] of rows) {
      const dt = element('dt');
      for (const key of keys) dt.append(element('kbd', '', key));
      fragment.append(dt, element('dd', '', description));
    }
    $('#help-list').replaceChildren(fragment);
  }

  function showHelp(anchor) {
    buildHelp();
    showLayer(helpPanel, anchor, null, 'help');
    $('#help-close').focus({ preventScroll: true });
  }

  menu.addEventListener('click', async event => {
    const choice = event.target.closest('button');
    if (!choice) return;
    const { action } = choice.dataset;
    if (menu.dataset.mode === 'sort') {
      closeLayer();
      sortBy = action;
      renderList(0);
      $('#sort').focus({ preventScroll: true });
      return;
    }
    const { id } = menu.dataset;
    closeLayer();
    if (action === 'open') return openCourse(id);
    if (action === 'favorite') return favorite(id);
    if (action === 'note') return openNote(id, cardAnchor(id, 'note'));
    if (action === 'tags') return openTags(id, cardAnchor(id, 'tags'));
    if (action === 'remind') return setReminder(id);
    if (action === 'unremind') return clearReminder(id);
    if (action === 'purchase') return togglePurchase(id);
    if (action === 'next') {
      const next = logic.suggestNext(courses, state.progress, id);
      return next ? openCourse(next.id) : toast('Подходящий следующий курс не найден');
    }
    if (action === 'copy') {
      const ok = await api.copyText(byId.get(id).url).catch(() => false);
      toast(ok ? 'Ссылка скопирована' : 'Не удалось скопировать ссылку');
      return;
    }
    if (['learning', 'new', 'done'].includes(action)) changeStatus(id, action);
  });

  list.addEventListener('click', event => {
    const trigger = event.target.closest('button');
    const card = event.target.closest('article');
    if (trigger) event.stopPropagation();
    switch (trigger?.dataset.action) {
      case 'reset': return resetFilters();
      case 'choose': return chooseFolder();
      case 'retry': return refresh();
      case 'favorite': return favorite(card.dataset.id);
      case 'note': return openNote(card.dataset.id, trigger);
      case 'tags': return openTags(card.dataset.id, trigger);
      case 'pomodoro': return startPomodoro(card.dataset.id);
      case 'reminder':
        if (layer?.anchor === trigger) return closeLayer();
        return showMenu(card, trigger, null, 'context');
      case 'status':
        if (layer?.anchor === trigger) return closeLayer();
        return showMenu(card, trigger);
      case 'open': return openCourse(card.dataset.id);
      default: if (card) openCourse(card.dataset.id);
    }
  });

  list.addEventListener('contextmenu', event => {
    const card = event.target.closest('article');
    if (!card) return;
    event.preventDefault();
    showMenu(card, card, { x: event.clientX, y: event.clientY }, 'context');
  });

  function focusCard(offset) {
    if (!visible.length) return;
    const cards = [...list.querySelectorAll('article')];
    if (!cards.length) return;
    const index = cards.indexOf(document.activeElement.closest('article'));
    const next = index < 0 ? 0 : Math.max(0, Math.min(cards.length - 1, index + offset));
    cards[next].focus({ preventScroll: true });
    cards[next].scrollIntoView({ block: 'nearest' });
  }

  list.addEventListener('keydown', event => {
    if (!event.target.matches('article')) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) openCourse(event.target.dataset.id);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusCard(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusCard(-1);
    }
  });

  list.addEventListener('scroll', () => {
    hideTip();
    if (layer?.node === menu && layer.scroll !== list.scrollTop) closeLayer(false);
  });

  historyBox.addEventListener('pointerdown', event => {
    if (event.target.closest('button')) event.preventDefault();
  });
  historyBox.addEventListener('click', event => {
    const row = event.target.closest('button[data-query]');
    if (!row) return;
    search.value = row.dataset.query;
    searchDirty = true;
    filters.query = search.value;
    recordSearch();
    hideHistory();
    renderList(0);
    focusSearchClosed();
  });
  historyBox.addEventListener('keydown', event => {
    const items = [...historyBox.querySelectorAll('button[data-query]')];
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      hideHistory();
      focusSearchClosed();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      event.target.closest('button[data-query]')?.click();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const index = items.indexOf(document.activeElement);
    const next = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0, End: items.length - 1,
    }[event.key];
    items[next]?.focus();
  });

  document.addEventListener('pointerdown', event => {
    hideTip();
    if (layer && !layer.node.contains(event.target) &&
        !(layer.anchor?.tagName === 'BUTTON' && layer.anchor.contains(event.target))) {
      closeLayer();
      if (!event.target.closest?.('button, input, select, textarea, a[href], [tabindex]')) event.preventDefault();
    }
    if (!historyBox.hidden && !$('.search-wrap').contains(event.target)) hideHistory();
  }, true);

  document.addEventListener('pointerover', event => {
    const node = event.target.closest('button.round');
    if (!node || node.contains(event.relatedTarget)) return;
    hideTip();
    if (layer || !node.title) return;
    tipTimer = setTimeout(() => {
      if (layer || !node.isConnected || !node.matches(':hover')) return;
      const tip = $('#tooltip');
      tip.textContent = node.title;
      tip.hidden = false;
      place(tip, node);
    }, 400);
  });
  document.addEventListener('pointerout', event => {
    const node = event.target.closest('button.round');
    if (node && !node.contains(event.relatedTarget)) hideTip();
  });
  window.addEventListener('resize', () => {
    hideTip();
    if (layer) place(layer.node, layer.anchor, layer.point, layer.kind);
  });
  window.addEventListener('blur', () => {
    closeLayer(false);
    hideHistory();
  });
  window.addEventListener('focus', checkReminders);
  window.addEventListener('beforeunload', flushNote);

  $('#settings').onclick = () => showSettings();
  $('#goal-summary').onclick = () => showSettings(true);
  $('#dismiss').onclick = () => closeLayer();
  $('#choose-folder').onclick = chooseFolder;
  $('#reset-progress').onclick = () => confirmReset(true);
  $('#cancel-reset').onclick = () => confirmReset(false);
  $('#confirm-reset').onclick = () => {
    commitProgress(logic.resetProgress(state));
    closeLayer();
    toast('Прогресс сброшен');
  };
  $('#opacity').oninput = event => {
    const bgOpacity = event.target.valueAsNumber / 100;
    setOpacity(bgOpacity);
    persist({ bgOpacity });
  };
  $('#pin').onclick = $('#toggle-pin').onclick = async () => setPin(await api.window.togglePin());
  $('#minimize').onclick = () => api.window.minimize();
  $('#close').onclick = () => api.window.close();
  $('#refresh').onclick = () => refresh();
  $('#favorites').onclick = () => selectFilter('category', filters.category === 'favorites' ? 'all' : 'favorites');
  $('#continue').onclick = event => openCourse(event.currentTarget.dataset.id);
  $('#random').onclick = () => {
    const course = visible[Math.floor(Math.random() * visible.length)];
    if (course) openCourse(course.id, true);
  };
  $('#sort').onclick = event => {
    if (layer?.anchor === event.currentTarget) return closeLayer();
    showSortMenu(event.currentTarget);
  };
  $('#goal-type').onchange = event => {
    const target = Math.max(1, Math.min(31, Number($('#goal-target').value) || 3));
    persist({ goal: { type: event.target.value === 'days' ? 'days' : 'courses', target, period: 'week' } });
    renderProgress();
  };
  $('#goal-target').onchange = event => {
    const target = Math.max(1, Math.min(31, Math.round(Number(event.target.value) || 1)));
    event.target.value = target;
    persist({ goal: { type: $('#goal-type').value === 'days' ? 'days' : 'courses', target, period: 'week' } });
    renderProgress();
  };
  $('#spent-period').onchange = updateSpent;
  $('#export-notes').onclick = exportNotes;
  $('#export-json').onclick = () => exportProgress('json');
  $('#export-md').onclick = () => exportProgress('md');
  $('#import-progress').onclick = importProgress;
  $('#preview-backup').onclick = previewBackup;
  $('#rollback-state').onclick = rollbackState;
  $('#backup-select').onchange = () => {
    $('#backup-diff').hidden = true;
    $('#rollback-state').disabled = true;
  };

  $('#note-text').oninput = () => {
    $('#note-meta').textContent = 'Сохранение…';
    clearTimeout(noteTimer);
    noteTimer = setTimeout(flushNote, 150);
  };
  $('#note-save').onclick = () => {
    flushNote();
    closeLayer();
  };
  $('#note-close').onclick = () => closeLayer();

  $('#tag-options').onclick = event => {
    const option = event.target.closest('button[data-tag]');
    if (option) toggleTag(option.dataset.tag);
  };
  $('#tag-add').onclick = () => {
    const value = $('#tag-input').value.trim().replace(/\s+/g, ' ');
    if (!value) return;
    toggleTag(value);
    $('#tag-input').value = '';
    $('#tag-input').focus();
  };
  $('#tag-input').onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('#tag-add').click();
    }
  };
  $('#rating-stars').onclick = event => {
    const star = event.target.closest('button[data-value]');
    if (star) setRating(Number(star.dataset.value));
  };
  $('#rating-clear').onclick = () => setRating(null);
  $('#tags-done').onclick = $('#tags-close').onclick = () => closeLayer();
  $('#help-done').onclick = $('#help-close').onclick = () => closeLayer();

  search.oninput = () => {
    searchDirty = true;
    filters.query = search.value;
    renderList();
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => { if (searchDirty) recordSearch(); }, 900);
  };
  search.onfocus = () => { if (!suppressHistoryFocus) showHistory(); };
  search.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      recordSearch();
      hideHistory();
    } else if (event.key === 'ArrowDown' && !historyBox.hidden) {
      event.preventDefault();
      historyBox.querySelector('button')?.focus();
    }
  };
  search.onblur = () => {
    if (searchDirty) recordSearch();
    setTimeout(() => {
      if (document.activeElement !== search && !historyBox.contains(document.activeElement)) hideHistory();
    }, 0);
  };
  $('#clear').onclick = () => {
    clearTimeout(historyTimer);
    search.value = '';
    searchDirty = false;
    filters.query = '';
    hideHistory();
    renderList();
    search.focus();
  };

  async function initSpeech() {
    const Speech = window.webkitSpeechRecognition;
    if (!Speech?.available || !('processLocally' in Speech.prototype)) return;
    const options = { langs: ['ru-RU'], processLocally: true };
    if (await Speech.available(options).catch(() => 'unavailable') !== 'available') return;
    const recognition = new Speech();
    const voice = $('#voice');
    recognition.processLocally = true;
    recognition.lang = 'ru-RU';
    $('#clear').hidden = true;
    voice.hidden = false;
    recognition.onresult = event => {
      search.value = event.results[0][0].transcript;
      searchDirty = true;
      filters.query = search.value;
      recordSearch();
      renderList();
      search.focus();
    };
    recognition.onend = () => voice.setAttribute('aria-pressed', 'false');
    recognition.onerror = event => {
      if (event.error === 'aborted') return;
      toast('Голосовой поиск недоступен');
      voice.hidden = true;
      syncFilters();
    };
    voice.onclick = () => {
      if (voice.getAttribute('aria-pressed') === 'true') return recognition.abort();
      try {
        recognition.start();
        voice.setAttribute('aria-pressed', 'true');
      } catch {
        voice.hidden = true;
        syncFilters();
        toast('Голосовой поиск недоступен');
      }
    };
  }

  function editableTarget(target) {
    return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
  }

  document.addEventListener('keydown', event => {
    const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
    if (key === 'Escape') {
      event.preventDefault();
      if (layer?.node === settings && !$('#confirmation').hidden) return confirmReset(false);
      if (layer || !$('#tooltip').hidden) return closeLayer();
      if (!historyBox.hidden) return hideHistory();
      if (search.value) $('#clear').click();
      return;
    }
    if ((ctrlKey || metaKey) && ['KeyK', 'KeyR'].includes(code)) {
      event.preventDefault();
      closeLayer(false);
      if (code === 'KeyR') return refresh();
      hideHistory();
      search.focus();
      search.select();
      showHistory();
      return;
    }
    if (layer) {
      if (layer.node === menu && (key === 'Enter' || key === ' ')) {
        event.preventDefault();
        if (!event.repeat) event.target.closest('.menu-item')?.click();
        return;
      }
      if (key === 'Tab') {
        if (layer.node === menu) {
          event.preventDefault();
          closeLayer();
          return;
        }
        const focusable = [...layer.node.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
          .filter(node => node.offsetWidth && !node.disabled);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable.at(-1);
        if (!layer.node.contains(document.activeElement)) {
          event.preventDefault();
          (shiftKey ? last : first).focus();
        } else if ((shiftKey && document.activeElement === first) || (!shiftKey && document.activeElement === last)) {
          event.preventDefault();
          (shiftKey ? last : first).focus();
        }
        return;
      }
      if (layer.node === menu && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
        event.preventDefault();
        const items = [...menu.querySelectorAll('button')];
        const index = items.indexOf(document.activeElement);
        const next = {
          ArrowDown: (index + 1) % items.length,
          ArrowUp: (index - 1 + items.length) % items.length,
          Home: 0, End: items.length - 1,
        }[key];
        items[next]?.focus();
      }
      return;
    }
    if (ctrlKey || metaKey || altKey || editableTarget(event.target)) return;
    if (event.repeat) return;
    if (['1', '2', '3', '4'].includes(key)) {
      event.preventDefault();
      selectFilter('status', statusOrder[Number(key) - 1]);
      return;
    }
    if (key.toLowerCase() === 'f') {
      event.preventDefault();
      $('#favorites').click();
      return;
    }
    if (key.toLowerCase() === 'r') {
      event.preventDefault();
      if (!visible.length) return;
      openCourse(visible[Math.floor(Math.random() * visible.length)].id, true);
      return;
    }
    if (key.toLowerCase() === 'j') {
      event.preventDefault();
      focusCard(1);
      return;
    }
    if (key.toLowerCase() === 'k') {
      event.preventDefault();
      focusCard(-1);
      return;
    }
    if (key.toLowerCase() === 's') {
      event.preventDefault();
      const card = document.activeElement.closest?.('article') || list.querySelector('article');
      if (card) showMenu(card, card.querySelector('.status-chip'));
      return;
    }
    if (key === '?' || (shiftKey && code === 'Slash')) {
      event.preventDefault();
      showHelp(document.activeElement instanceof HTMLElement ? document.activeElement : $('#search'));
    }
  });

  function showData(data, scroll) {
    if (layer?.node === menu) closeLayer(false);
    ({ courses, meta } = data);
    byId = new Map(courses.map(course => [course.id, course]));
    duplicateIds = new Set(logic.findSameUrl(courses).flatMap(group => group.ids));
    if (state.lastOpened && !byId.has(state.lastOpened.id)) persist({ lastOpened: null });
    loading = false;
    $('#refresh').disabled = false;
    list.setAttribute('aria-busy', 'false');
    $('#total').textContent = meta.total;
    $('#courses-unit').textContent = noun(meta.total, 'курс', 'курса', 'курсов');
    $('#sections').textContent = meta.sectionsCount;
    $('#sections-unit').textContent = noun(meta.sectionsCount, 'раздел', 'раздела', 'разделов');
    $('#prices').textContent = meta.freeCount + ' бесплатно · ' + meta.paidCount + ' платно';
    const warnings = $('#warnings');
    warnings.hidden = !courses.length || !meta.warnings.length;
    warnings.open = false;
    warnings.querySelector('summary').textContent = 'Загружено ' + courses.length + ' из ' + meta.expectedTotal
      + '; предупреждений: ' + meta.warnings.length;
    warnings.querySelector('ul').replaceChildren(...meta.warnings.map(message => element('li', '', message)));
    renderCategories();
    renderProgress();
    renderList(scroll);
    checkReminders();
    if (layer?.node === settings) {
      diagnostics();
      place(settings, layer.anchor, null, 'settings');
    }
  }

  async function refresh(initial = false) {
    if (loading && !initial) return;
    const scroll = list.scrollTop;
    loading = true;
    $('#refresh').disabled = $('#random').disabled = true;
    list.setAttribute('aria-busy', 'true');
    list.replaceChildren(...Array.from({ length: 4 }, () => element('div', 'skeleton glass')));
    let result;
    try {
      result = await (initial ? api.loadCourses() : api.refreshCourses());
    } catch (error) {
      result = { courses: [], meta: {
        warnings: [error.message], total: 0, sectionsCount: 0, freeCount: 0, paidCount: 0, expectedTotal: 0,
      } };
    }
    showData(result, scroll);
    if (!initial && courses.length) {
      toast('Данные обновлены: ' + courses.length + ' ' + noun(courses.length, 'курс', 'курса', 'курсов'));
    }
  }

  async function chooseFolder() {
    closeLayer();
    const folder = await api.chooseFolder().catch(() => {
      toast('Не удалось выбрать папку');
      return null;
    });
    if (!folder) return;
    state = { ...state, folderPath: folder };
    await refresh();
  }

  async function start() {
    state = await api.getState();
    state = {
      ...state,
      favorites: state.favorites || [],
      progress: state.progress || {},
      sessions: state.sessions || [],
      goal: state.goal || { type: 'courses', target: 3, period: 'week' },
      notes: state.notes || {},
      reminders: state.reminders || [],
      tags: state.tags || {},
      ratings: state.ratings || {},
      purchases: state.purchases || {},
      theme: ['auto', 'light', 'dark'].includes(state.theme) ? state.theme : 'auto',
      density: ['normal', 'compact'].includes(state.density) ? state.density : 'normal',
      fontSize: ['S', 'M', 'L'].includes(state.fontSize) ? state.fontSize : 'M',
      searchHistory: state.searchHistory || [],
    };
    initFilters();
    initAppearance();
    applyAppearance();
    initSpeech();
    setOpacity(state.bgOpacity);
    setPin(state.window.pinned);
    api.onPinChanged(setPin);
    api.onCoursesChanged(data => {
      if (!loading) showData(data, list.scrollTop);
    });
    $('#reset-filters').onclick = resetFilters;
    setInterval(checkReminders, 60000);
    await refresh(true);
    checkReminders();
    api.ready();
  }

  start().catch(error => {
    console.error(error);
    list.replaceChildren(element('p', 'empty', 'Не удалось загрузить данные. ' + error.message));
    api.ready();
  });
})();
