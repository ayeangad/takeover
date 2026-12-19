// Light or dark, decided before the first paint so the page never flashes the wrong one.
// A plain script (not a module) loaded in <head> ahead of the stylesheet. In order:
//   1. ?theme=dark or ?theme=light in the address
//   2. the choice the viewer made with the button in the top bar (kept in localStorage)
//   3. the system setting
// src/ui/theme.js takes over from here once the page is running.
(function () {
  var root = document.documentElement;
  var theme = null;
  var source = 'system';
  try {
    var asked = new URLSearchParams(location.search).get('theme');
    if (asked === 'dark' || asked === 'light') { theme = asked; source = 'url'; }
  } catch (e) { /* no URLSearchParams: fall through */ }
  if (!theme) {
    try {
      var saved = localStorage.getItem('takeover-theme');
      if (saved === 'dark' || saved === 'light') { theme = saved; source = 'saved'; }
    } catch (e) { /* storage blocked: fall through */ }
  }
  if (!theme) theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-theme-source', source);
})();
