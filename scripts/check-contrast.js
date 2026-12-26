'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');

function blockIn(source, selector) {
  const start = source.indexOf(selector);
  assert.notEqual(start, -1, 'Не найден блок ' + selector);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    if (source[index] === '{') depth++;
    if (source[index] === '}' && --depth === 0) return source.slice(open + 1, index);
  }
  throw new Error('Не закрыт блок ' + selector);
}

function block(selector) {
  return blockIn(css, selector);
}

function variable(source, name) {
  const match = source.match(new RegExp('--' + name + '\\s*:\\s*([^;]+);'));
  assert.ok(match, 'Не найдена переменная --' + name);
  return match[1].trim();
}

function color(value) {
  const text = value.trim();
  const hex = text.match(/^#([\da-f]{6})$/i);
  if (hex) return { rgb: [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)), alpha: 1 };
  const shortHex = text.match(/^#([\da-f]{3})$/i);
  if (shortHex) return { rgb: [...shortHex[1]].map(value => parseInt(value + value, 16)), alpha: 1 };
  const rgba = text.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  assert.ok(rgba, 'Не удалось разобрать цвет ' + value);
  return { rgb: rgba.slice(1, 4).map(Number), alpha: rgba[4] == null ? 1 : Number(rgba[4]) };
}

function blend(foreground, background, alpha = foreground.alpha) {
  return foreground.rgb.map((channel, index) => Math.round(channel * alpha + background[index] * (1 - alpha)));
}

function luminance(rgb) {
  const linear = rgb.map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(left, right) {
  const a = luminance(left);
  const b = luminance(right);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function checkPairs(name, source, surfaces, tokens, minimum) {
  for (const [tokenName, min] of tokens) {
    const token = color(variable(source, tokenName));
    for (const [surfaceName, surface] of Object.entries(surfaces)) {
      const rendered = blend(token, surface);
      const ratio = contrast(rendered, surface);
      assert.ok(ratio >= min, name + ': --' + tokenName + ' на ' + surfaceName
        + ' имеет контраст ' + ratio.toFixed(2) + ' < ' + min);
    }
  }
}

const root = block(':root {');
const dark = block('html[data-theme=dark] {');
const more = css.slice(css.indexOf('@media (prefers-contrast: more)'), css.indexOf('@media (prefers-reduced-motion'));
const moreRoot = blockIn(more, ':root {');
const moreDark = blockIn(more, 'html[data-theme=dark] {');

const lightBase = color('#17263b').rgb;
const lightGlass = blend({ rgb: [255, 255, 255], alpha: 0.2 }, lightBase);
const darkBase = [0, 0, 0];
const darkGlass = blend({ rgb: [255, 255, 255], alpha: 0.08 }, darkBase);
const lightMoreGlass = blend({ rgb: [22, 32, 48], alpha: 0.94 }, lightBase);
const darkMoreGlass = blend({ rgb: [255, 255, 255], alpha: 0.12 }, darkBase);

checkPairs('Светлая тема', root, { 'база': lightBase, 'стекло': lightGlass },
  [['text-1', 4.5], ['text-2', 4.5], ['text-3', 4.5], ['ice', 3], ['ice-strong', 3], ['gold', 3], ['mint', 3], ['danger', 3]], 4.5);
checkPairs('Чёрная тема', root + '\n' + dark, {
  'база': darkBase, 'стекло': darkGlass,
}, [['text-1', 4.5], ['text-2', 4.5], ['text-3', 4.5], ['ice', 3], ['ice-strong', 3], ['gold', 3], ['mint', 3], ['danger', 3]], 4.5);

// Text colors inherit from :root; only glass, strokes and elevation are overridden in dark mode.
checkPairs('Контрастная светлая тема', root + '\n' + moreRoot, { 'база': lightBase, 'стекло': lightMoreGlass },
  [['text-1', 4.5], ['text-2', 4.5], ['text-3', 4.5]], 4.5);
checkPairs('Контрастная чёрная тема', root + '\n' + moreDark,
  { 'база': darkBase, 'стекло': darkMoreGlass }, [['text-1', 4.5], ['text-2', 4.5], ['text-3', 4.5]], 4.5);

const darkGlassAlphas = [...variable(dark, 'glass').matchAll(/rgba\(255,\s*255,\s*255,\s*([\d.]+)\)/g)].map(match => Number(match[1]));
assert.ok(darkGlassAlphas.length >= 2, 'В тёмном стекле не найдены белые слои');
assert.ok(darkGlassAlphas.every(alpha => alpha >= 0.04 && alpha <= 0.08), 'Тёмное стекло должно быть белым на 4–8%');
assert.match(css, /html\[data-theme=dark\] \.panel \{ background-color: #000;/);
assert.match(css, /html\[data-theme=dark\] \.background \{[\s\S]*?background: #000;/);
const highlightOpacities = [...css.matchAll(/opacity: calc\(var\(--background-opacity\) \* ([\d.]+)\)/g)].map(match => Number(match[1]));
assert.ok(highlightOpacities.length >= 2 && highlightOpacities.every(value => value <= 0.06),
  'Блики чёрной темы должны быть не ярче 6%');

console.log('Контраст проверен: светлая, чёрная и prefers-contrast темы; текст ≥ 4.5:1, крупные элементы и иконки ≥ 3:1.');
