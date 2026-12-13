import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const primitives = fs.readFileSync(new URL('../src/styles/tokens/primitives.css', import.meta.url), 'utf8');
const semantic = fs.readFileSync(new URL('../src/styles/tokens/semantic.css', import.meta.url), 'utf8');
const css = (primitives + '\n' + semantic).replace(/\/\*[\s\S]*?\*\//g, '');
const values = new Map([...css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)].map(m => [m[1], m[2].trim()]));

function value(name: string): string {
  const v = values.get(name);
  assert.ok(v, 'missing ' + name);
  return v.replace(/var\((--[\w-]+)\)/g, (_, n) => value(n));
}

function rgb(hex: string) {
  assert.match(hex, /^#[\da-f]{6}$/i);
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}

function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test('dark-only token architecture contains no light-dark() branches or raw hex in semantic.css', () => {
  assert.doesNotMatch(semantic.replace(/\/\*[\s\S]*?\*\//g, ''), /light-dark\(/i);
  assert.doesNotMatch(semantic.replace(/\/\*[\s\S]*?\*\//g, ''), /#[\da-f]{3,8}/i);
  const boot = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(boot.includes('#1A1917'));
  assert.ok(!boot.includes('#D2D1CE'));
});

test('dark surfaces, ink contrast, and #98FF00 selection hierarchy hold', () => {
  const wanted: Record<string, string> = {
    '--bg-canvas': '#1A1917',
    '--bg-shell': '#2A2927',
    '--bg-shell-sunken': '#21201E',
    '--bg-panel': '#2B2B2A',
    '--paper-plain': '#33312E',
    '--paper-manuscript': '#3D3B38',
    '--paper-note': '#2C2A27',
    '--selection-ring': '#98FF00',
    '--selection-line': '#78C816',
    '--selection-indicator': '#88DF1C',
    '--selection-text': '#A6F03A',
  };
  for (const [name, expected] of Object.entries(wanted)) {
    assert.equal(value(name).toUpperCase(), expected, name);
  }
  for (const ink of ['--fg-1', '--fg-2', '--fg-3']) {
    for (const bg of ['--paper-plain', '--paper-manuscript', '--paper-note', '--paper-wall', '--bg-canvas', '--bg-shell-sunken']) {
      assert.ok(contrast(value(ink), value(bg)) >= 4.5, `${ink} on ${bg}`);
    }
  }
  assert.ok(contrast(value('--selection-text'), value('--bg-panel')) >= 7, 'selection text readable on panel');
});
