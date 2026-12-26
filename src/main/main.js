'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, clipboard, dialog, Menu, screen, shell } = require('electron');
const { DEFAULT_FOLDER, loadCourses, sourceStamp, isHttpUrl } = require('./courses');
const {
  createStore, buildProgressReport, progressToMarkdown, mergeImportedState,
  exportNotesToFile, MIN_WIDTH, MIN_HEIGHT,
} = require('./store');

function writeAtomic(file, text) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, text, 'utf8');
  fs.renameSync(temp, file);
}

function dateStamp(date = new Date()) {
  const part = value => String(value).padStart(2, '0');
  return date.getFullYear() + '-' + part(date.getMonth() + 1) + '-' + part(date.getDate());
}

function latestLinkReport() {
  const directories = [...new Set([
    path.join(app.getAppPath(), 'reports'),
    path.resolve(app.getAppPath(), '..', '..', 'reports'),
    path.join(process.cwd(), 'reports'),
    path.join(path.dirname(app.getPath('exe')), 'reports'),
    path.join(app.getPath('userData'), 'reports'),
  ])];
  for (const directory of directories) {
    try {
      const file = fs.readdirSync(directory)
        .filter(name => /^links-\d{4}-\d{2}-\d{2}\.json$/.test(name))
        .sort().reverse()[0];
      if (!file) continue;
      const target = path.join(directory, file);
      const report = JSON.parse(fs.readFileSync(target, 'utf8'));
      return { ok: true, report, path: target };
    } catch {
      // A report is optional and may not have been generated yet.
    }
  }
  return { ok: false, error: 'Отчёт о проверке ссылок ещё не создан' };
}

function visibleBounds({ x, y, width, height }) {
  const placed = x !== null && y !== null;
  const display = placed
    ? screen.getDisplayMatching({ x, y, width, height })
    : screen.getPrimaryDisplay();
  const area = display.workArea;
  const onScreen = placed && x < area.x + area.width && x + width > area.x
    && y < area.y + area.height && y + height > area.y;
  const target = onScreen ? area : screen.getPrimaryDisplay().workArea;
  width = Math.max(MIN_WIDTH, Math.min(width, target.width));
  height = Math.max(MIN_HEIGHT, Math.min(height, target.height));
  function position(value, origin, space) {
    return onScreen ? Math.max(origin, Math.min(value, origin + space))
      : origin + Math.max(0, Math.round(space / 2));
  }
  return {
    x: position(x, target.x, target.width - width),
    y: position(y, target.y, target.height - height),
    width, height,
  };
}

function connectCatalog(win, store) {
  let cache;
  let pending = Promise.resolve();

  // Serialize manual and focus reloads. A slower old read cannot replace a newer result.
  async function read(force, notify) {
    const { folderPath } = store.getState();
    const stamp = await sourceStamp(folderPath);
    if (!force && cache?.stamp === stamp) return cache.data;
    const data = await loadCourses(folderPath);
    if (folderPath !== store.getState().folderPath) return read(force, notify);
    cache = { stamp, data };
    if (notify && !win.isDestroyed()) win.webContents.send('courses:changed', data);
    return data;
  }

  function request(force, notify = false) {
    const result = pending.then(() => read(force, notify));
    pending = result.catch(error => console.error('Ошибка обновления курсов', error));
    return result;
  }

  win.webContents.ipc.handle('courses:load', () => request(false));
  win.webContents.ipc.handle('courses:refresh', () => request(true));
  win.on('focus', () => request(false, true));
}

function connectWindow(win, store) {
  const { webContents } = win;
  const { ipc } = webContents;
  let painted = false;
  let populated = false;
  let notesQueue = Promise.resolve();
  function showWhenReady() {
    if (painted && populated) win.show();
  }
  win.once('ready-to-show', () => {
    painted = true;
    showWhenReady();
  });
  ipc.once('window:ready', () => {
    populated = true;
    showWhenReady();
  });

  function rememberBounds() {
    if (win.isMinimized()) return;
    const bounds = win.getNormalBounds();
    const saved = store.getState().window;
    if (Object.keys(bounds).some(key => saved[key] !== bounds[key])) {
      store.patchState({ window: { ...bounds, pinned: saved.pinned } });
    }
  }
  rememberBounds();
  win.on('move', rememberBounds);
  win.on('resize', rememberBounds);
  win.on('close', () => {
    rememberBounds();
    store.flush();
  });
  win.on('session-end', store.flush);

  async function syncNotes() {
    try {
      const data = await loadCourses(store.getState().folderPath);
      return exportNotesToFile(store.dir, store.getState(), data.courses);
    } catch (error) {
      console.error('Не удалось экспортировать заметки', error);
      return { ok: false, error: error.message };
    }
  }

  function scheduleNotesExport() {
    notesQueue = notesQueue.then(syncNotes).catch(error => ({ ok: false, error: error.message }));
    return notesQueue;
  }

  function setPin(pinned) {
    if (win.isAlwaysOnTop() !== pinned) win.setAlwaysOnTop(pinned);
    const active = win.isAlwaysOnTop();
    store.patchState({ window: { pinned: active } });
    webContents.send('window:pinChanged', active);
    return active;
  }
  ipc.handle('window:togglePin', () => setPin(!win.isAlwaysOnTop()));
  ipc.on('window:minimize', () => win.minimize());
  ipc.on('window:close', () => win.close());
  ipc.handle('state:get', store.getState);
  ipc.handle('state:patch', (_event, patch) => {
    const state = store.patchState(patch);
    if (state.window.pinned !== win.isAlwaysOnTop()) setPin(state.window.pinned);
    if (patch && typeof patch === 'object' && Object.hasOwn(patch, 'notes')) scheduleNotesExport();
    return store.getState();
  });
  ipc.handle('notes:export', () => scheduleNotesExport());
  ipc.handle('progress:export', async (_event, format) => {
    if (!['json', 'md'].includes(format)) return { ok: false, error: 'Неизвестный формат экспорта' };
    try {
      const picked = await dialog.showOpenDialog(win, {
        title: 'Куда экспортировать прогресс',
        buttonLabel: 'Сохранить сюда',
        properties: ['openDirectory'],
      });
      if (picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      const now = new Date();
      const data = await loadCourses(store.getState().folderPath);
      const payload = buildProgressReport(store.getState(), data.courses, now);
      const target = path.join(picked.filePaths[0], 'progress-' + dateStamp(now) + '.' + format);
      const body = format === 'json' ? JSON.stringify(payload, null, 2) : progressToMarkdown(payload, now);
      writeAtomic(target, body);
      return { ok: true, path: target, report: payload.report.summary };
    } catch (error) {
      console.error('Не удалось экспортировать прогресс', error);
      return { ok: false, error: error.message };
    }
  });
  ipc.handle('progress:import', async () => {
    try {
      const picked = await dialog.showOpenDialog(win, {
        title: 'Импорт прогресса обучения',
        buttonLabel: 'Импортировать',
        filters: [{ name: 'Экспорт прогресса', extensions: ['json'] }],
        properties: ['openFile'],
      });
      if (picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      const target = picked.filePaths[0];
      if (fs.statSync(target).size > 10 * 1024 * 1024) {
        return { ok: false, error: 'Файл слишком большой для импорта' };
      }
      const raw = JSON.parse(fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, ''));
      const merged = mergeImportedState(store.getState(), raw);
      const state = store.replaceState(merged.state);
      store.flush();
      scheduleNotesExport();
      return { ok: true, state, summary: merged.summary, path: target };
    } catch (error) {
      console.error('Не удалось импортировать прогресс', error);
      return { ok: false, error: error.message || 'Некорректный файл импорта' };
    }
  });
  ipc.handle('state:backups', () => ({ ok: true, backups: store.listBackups() }));
  ipc.handle('state:rollback-preview', (_event, index) => store.previewRollback(Number(index)));
  ipc.handle('state:rollback', (_event, index) => {
    const result = store.rollback(Number(index));
    if (result.ok) scheduleNotesExport();
    return result;
  });
  ipc.handle('reports:links', () => latestLinkReport());
  ipc.handle('folder:choose', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Выберите папку с курсами',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths.length) return null;
    const folderPath = filePaths[0];
    store.patchState({ folderPath });
    return folderPath;
  });
  ipc.handle('link:open', async (_event, url) => {
    if (!isHttpUrl(url)) return false;
    try {
      await shell.openExternal(new URL(url).href);
      return true;
    } catch (error) {
      console.error('Не удалось открыть ссылку', error);
      return false;
    }
  });
  ipc.handle('clipboard:copy', (_event, text) => {
    if (typeof text !== 'string') return false;
    clipboard.writeText(text);
    return true;
  });
}

async function start() {
  Menu.setApplicationMenu(null);
  let reported = false;
  const store = createStore(app.getPath('userData'), DEFAULT_FOLDER, error => {
    if (!reported) {
      reported = true;
      dialog.showErrorBox('Не удалось сохранить состояние', error.message);
    }
  });
  const saved = store.getState().window;
  const win = new BrowserWindow({
    ...visibleBounds(saved),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: 'Обучение',
    icon: path.join(__dirname, '../renderer/learning.ico'),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    show: false,
    alwaysOnTop: saved.pinned,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-frame-navigate', event => event.preventDefault());
  connectWindow(win, store);
  connectCatalog(win, store);
  app.on('before-quit', store.flush);
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    if (win.isVisible()) win.focus();
  });
  await win.loadFile(path.join(__dirname, '../renderer/index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('Не удалось запустить «Обучение»', error.message);
    app.quit();
  });
}
