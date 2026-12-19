// Light and dark. The colours themselves live in one place, the custom properties at the top of
// styles.css; `colors()` hands the drawing code (chart.js, stream.js) the values in force, so a
// canvas can never show a colour the stylesheet does not have.
//
// Which theme: src/ui/theme-boot.js has already set <html data-theme> before the first paint
// (address, then saved choice, then system setting). This module changes it afterwards: the
// button in the top bar, a change of the system setting while the viewer has made no choice,
// and a choice made in another tab.

const KEY = 'takeover-theme';
const root = document.documentElement;
const listeners = new Set();

// name used by the drawing code -> custom property in styles.css
const PROPERTIES = {
  ink: '--ink', ink2: '--ink-2', surface: '--surface', grid: '--grid', axis: '--axis',
  small: '--small', onSmall: '--on-small', big: '--big', onBig: '--on-big',
  agree: '--agree', claim: '--claim', good: '--good', critical: '--critical',
  shareWash: '--share-wash', alarmSpan: '--alarm-span', shutSpan: '--shut-span',
  laneLine: '--lane-line', eventMinor: '--event-minor', tipClaim: '--tip-claim',
};

let palette = null;

export function theme() {
  return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

// The palette of the theme in force, read once per theme.
export function colors() {
  if (palette) return palette;
  const style = getComputedStyle(root);
  const read = {};
  for (const [name, property] of Object.entries(PROPERTIES)) read[name] = style.getPropertyValue(property).trim();
  if (read.ink) palette = read;          // kept only once the stylesheet has answered
  return read;
}

export function onThemeChange(fn) {
  listeners.add(fn);
}

function apply(next, source) {
  const changed = next !== theme();
  root.setAttribute('data-theme', next);
  root.setAttribute('data-theme-source', source);
  if (!changed) return;
  palette = null;
  for (const fn of listeners) fn(next);
}

// the button: the other theme, remembered for next time
export function toggleTheme() {
  const next = theme() === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(KEY, next); } catch { /* storage blocked: the choice lasts for this visit */ }
  apply(next, 'saved');
}

// the system setting is followed until the viewer chooses (or the address names a theme)
const system = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
if (system && system.addEventListener) {
  system.addEventListener('change', (e) => {
    if (root.getAttribute('data-theme-source') === 'system') apply(e.matches ? 'dark' : 'light', 'system');
  });
}

// a choice made in another tab of this site
window.addEventListener('storage', (e) => {
  if (e.key !== KEY || (e.newValue !== 'dark' && e.newValue !== 'light')) return;
  if (root.getAttribute('data-theme-source') !== 'url') apply(e.newValue, 'saved');
});
