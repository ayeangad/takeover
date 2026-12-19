// "Try your own message": turn typed text into numbers, ask the worker how the small model
// would route it right now, and show the answer in one short line with three small bars.
// What is behind it (similar messages it learned from) sits under a "Why?" toggle.

import { sure, surePair, chance, intentLabel, isNum } from './format.js';
import { compact, handheld, touch, onLayoutChange } from './layout.js';

const WORKER_TIMEOUT = 15000;
const REASONS = ['confident', 'not-confident', 'gate-shut', 'unfamiliar'];

export function createTry({ form, input, button, out, chips, embedText, post, onError, getPhase }) {
  let intents = [];
  let nextId = 1;
  let pending = null;          // { id, text, timer, quiet }
  let last = null;             // { text, embedding } of the message whose card is on screen
  let warmedUp = false;        // the language model has answered at least once
  let ready = false;
  let whyOpen = false;

  function setMeta(meta) {
    intents = meta && Array.isArray(meta.intents) ? meta.intents : [];
    ready = true;
  }

  function reset() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    last = null;
    button.disabled = false;
    input.value = '';
    autosize();
    clearCard();
  }

  // an empty card shows the example chips; as soon as it has something to say they make room,
  // and an "Examples" button in the card's foot brings them back
  function clearCard() {
    delete out.dataset.routed;
    delete out.dataset.reason;
    out.replaceChildren();
    chips.classList.remove('tucked');
    setWhy(false);
  }

  function foot(withWhy) {
    chips.classList.add('tucked');
    const box = el('div', 'card-foot');
    if (withWhy) {
      const why = el('button', 'why', 'Why?');
      why.type = 'button';
      why.setAttribute('aria-expanded', 'false');
      box.append(why);
    }
    const again = el('button', 'why again', 'Examples');
    again.type = 'button';
    box.append(again);
    return box;
  }

  // the text box grows to a second line rather than hide the end of a message
  // (in the compact layout the box is taller and its type larger: styles.css)
  function autosize() {
    const [least, most] = compact() ? [44, 68] : [36, 56];
    input.style.height = 'auto';
    input.style.height = `${Math.min(most, Math.max(least, input.scrollHeight + 3))}px`;
  }
  input.addEventListener('input', autosize);
  onLayoutChange(autosize);
  // a phone: while the keyboard is up the dock steps aside (styles.css), and the box is kept at the
  // top of what is left of the screen, with room under it for the answer
  const keepInView = () => {
    if (document.activeElement === input && handheld()) form.closest('.card').scrollIntoView({ block: 'start' });
  };
  input.addEventListener('focus', () => { document.documentElement.classList.add('typing'); keepInView(); });
  input.addEventListener('blur', () => document.documentElement.classList.remove('typing'));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', keepInView);
  window.addEventListener('resize', keepInView);
  // by finger: a tap on the box after a message has been routed selects that message, so typing the
  // next one replaces it (deleting a sentence on a phone keyboard is slow). A second tap places the caret.
  input.addEventListener('focus', () => {
    if (!touch() || !input.value || input.value !== out.dataset.routed) return;
    setTimeout(() => { if (document.activeElement === input) input.setSelectionRange(0, input.value.length); }, 0);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(input.value); }
  });

  function setWhy(open) {
    whyOpen = open;
    out.classList.toggle('open', open);
    const btn = out.querySelector('.why:not(.again)');
    if (btn) {
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = open ? 'Hide why' : 'Why?';
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(input.value);
  });
  chips.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    input.value = chip.textContent;
    autosize();
    submit(input.value);
  });
  out.addEventListener('click', (e) => {
    if (e.target.closest('.again')) clearCard();
    else if (e.target.closest('.why')) setWhy(!whyOpen);
  });

  async function submit(raw) {
    const text = String(raw || '').trim().slice(0, 200);
    if (!text) { input.focus(); return; }
    if (touch()) input.blur();                      // on a phone: put the keyboard away so the answer can be seen
    if (!ready) { showMessage('try-note', 'Still loading. Try again in a moment.'); return; }
    if (pending) clearTimeout(pending.timer);
    const id = nextId++;
    pending = { id, text, timer: null };
    button.disabled = true;
    showLoading(warmedUp
      ? ['Routing\u2026', '']
      : ['Loading the language model\u2026', 'First time only.']);
    let embedding;
    try {
      embedding = await embedText(text);
    } catch (err) {
      if (pending && pending.id === id) {
        pending = null;
        button.disabled = false;
        showMessage('try-error', `Could not read typed text: ${err && err.message ? err.message : 'the language model did not load'}.`);
      }
      return;
    }
    if (!pending || pending.id !== id) return;      // a newer message replaced this one
    warmedUp = true;
    last = { text, embedding };
    pending.timer = setTimeout(() => {
      if (pending && pending.id === id) {
        pending = null;
        button.disabled = false;
        showMessage('try-error', 'No answer came back. Try again.');
      }
    }, WORKER_TIMEOUT);
    try {
      post({ type: 'classify', id, text, embedding });
    } catch (err) {
      clearTimeout(pending.timer);
      pending = null;
      button.disabled = false;
      onError(err);
    }
  }

  // The gate has opened or shut, or a run has started, since the card on screen was made:
  // ask again, quietly, so the card says what would happen to that message now.
  function refresh() {
    if (!last || pending || !out.dataset.routed) return;
    const id = nextId++;
    pending = { id, text: last.text, timer: null, quiet: true };
    pending.timer = setTimeout(() => { if (pending && pending.id === id) pending = null; }, WORKER_TIMEOUT);
    try {
      post({ type: 'classify', id, text: last.text, embedding: last.embedding });
    } catch {
      clearTimeout(pending.timer);
      pending = null;
    }
  }

  // called by main.js for every 'classified' message
  function onClassified(msg) {
    if (!pending || !msg || msg.id !== pending.id) return;
    clearTimeout(pending.timer);
    const text = pending.text;
    pending = null;
    button.disabled = false;
    render(text, msg);
  }

  // an error that names a typed message: shown in the card, the run carries on. True if it was ours.
  function onClassifyError(id, message) {
    if (!pending || pending.id !== id) return false;
    clearTimeout(pending.timer);
    const quiet = pending.quiet;
    pending = null;
    button.disabled = false;
    if (!quiet) showMessage('try-error', `Could not route that message: ${message}`);
    return true;
  }

  // any other error from the worker may be about our request; release the form either way
  function onWorkerError() {
    if (!pending) return;
    clearTimeout(pending.timer);
    const quiet = pending.quiet;
    pending = null;
    button.disabled = false;
    if (!quiet) showMessage('try-error', 'Could not route that message. See the error above.');
  }

  function showLoading([head, sub]) {
    clearCard();
    chips.classList.add('tucked');
    const box = el('div', 'try-loading');
    const words = el('div');
    words.append(document.createTextNode(head));
    if (sub) words.append(el('small', '', sub));
    box.append(el('span', 'spinner'), words);
    out.append(box);
  }

  function showMessage(cls, text) {
    clearCard();
    out.append(el('p', cls, text), foot(false));
  }

  // Why the message went where it did. Newer workers say so in `reason`; for an older worker
  // (no `reason`) it is worked out from the route and the gate, and nothing is claimed about
  // whether the small model has seen similar messages.
  function reasonOf(msg) {
    const small = msg.route === 'small';
    const given = REASONS.includes(msg.reason) ? msg.reason : null;
    if (given && (given === 'confident') === small) return { reason: given, stated: true };
    if (small) return { reason: 'confident', stated: false };
    return { reason: msg.gateOpen === false ? 'gate-shut' : 'not-confident', stated: false };
  }

  function render(text, msg) {
    const keepOpen = whyOpen && out.dataset.routed === text;      // a quiet refresh keeps the toggle as it was
    clearCard();
    out.dataset.routed = text;
    const conf = isNum(msg.conf) ? Math.min(1, Math.max(0, msg.conf)) : null;
    const threshold = isNum(msg.threshold) ? msg.threshold : null;
    const top = Array.isArray(msg.top) ? msg.top.slice(0, 3) : [];
    const neighbours = Array.isArray(msg.neighbours) ? msg.neighbours.slice(0, 5) : [];
    const { reason, stated } = reasonOf(msg);

    // The small model has learned nothing it could answer from: before Start, after Restart, or
    // (with some workers) once a run has ended. Say what to do instead of quoting a 0% guess.
    const nothingLearned = isNum(msg.labels) ? msg.labels === 0 : (!top.length && !neighbours.length);
    if (reason !== 'confident' && nothingLearned) {
      out.dataset.reason = 'untrained';
      const phase = getPhase();
      out.append(el('p', 'try-note', phase === 'idle' || phase === 'loading'
        ? 'Press Start first: the small model has not learned anything yet.'
        : phase === 'done'
          ? 'This run has ended. Press Run again, then try a message.'
          : 'Too early: the small model has not learned anything yet.'), foot(false));
      return;
    }

    out.dataset.reason = reason;
    const small = reason === 'confident';
    // the two numbers are compared, so they are printed with enough decimals never to read the same
    const [confText, atText] = threshold != null && conf != null ? surePair(conf, threshold) : [sure(conf), sure(threshold)];

    const verdict = el('div', 'verdict');
    verdict.append(el('span', `lane ${small ? 'small' : 'big'}`, small ? 'S' : 'B'));
    const words = el('div');
    words.append(el('div', 'verdict-head', small ? 'The small model takes it' : 'Goes to the big model'));
    let why;
    if (reason === 'confident') why = `${confText} sure` + (threshold != null ? `, answers at ${atText} or more` : '');
    else if (reason === 'not-confident') why = `Small model only ${confText} sure` + (threshold != null ? `, answers at ${atText} or more` : '');
    else if (reason === 'gate-shut') why = 'The small model is not answering right now';
    else why = 'The small model has seen nothing like it';
    words.append(el('div', 'verdict-why', why));
    verdict.append(words);
    out.append(verdict);

    // three small bars: its best guesses, with the gate's level as a tick. For an unfamiliar message
    // the guess is not an answer, so it is left out here and shown under "Why?", labelled as such.
    if (top.length && reason !== 'unfamiliar') {
      const ul = el('ul', 'answers' + (reason === 'gate-shut' ? ' denied' : ''));
      ul.setAttribute('aria-label', reason === 'gate-shut' ? 'What it would have guessed (not used)' : 'The small model\u2019s best guesses');
      for (const t of top) {
        const li = el('li');
        const p = isNum(t.p) ? Math.min(1, Math.max(0, t.p)) : 0;
        const bar = el('span', 'a-bar');
        const inner = document.createElement('i');
        inner.style.width = `${(p * 100).toFixed(1)}%`;
        bar.append(inner);
        if (threshold != null && reason !== 'gate-shut') {
          const mark = document.createElement('b');
          mark.style.left = `${(Math.min(1, Math.max(0, threshold)) * 100).toFixed(1)}%`;
          mark.title = `It answers at ${atText} or more`;
          bar.append(mark);
        }
        const name = el('span', 'a-name', intentLabel(intents, t.intent));
        name.title = name.textContent;
        li.append(name, bar, el('span', 'a-p', chance(p)));
        ul.append(li);
      }
      out.append(ul);
    }

    // behind the answer, one click away
    const body = el('div', 'why-body');
    if (reason === 'unfamiliar') {
      // weak matches are not listed as "similar": at most the single nearest, with how far off it is
      const nearest = neighbours.length ? neighbours[0] : null;
      const nearestSim = isNum(msg.nearestSim) ? msg.nearestSim : (nearest && isNum(nearest.sim) ? nearest.sim : null);
      const simThreshold = isNum(msg.simThreshold) ? msg.simThreshold : null;
      let line = nearestSim != null ? `Nearest learned message is only ${nearestSim.toFixed(2)} similar (1.00 = same)` : 'Nothing similar learned';
      if (simThreshold != null) line += `; it needs ${simThreshold.toFixed(2)} or more`;
      body.append(el('p', 'why-note', line + '.'));
      if (nearest && typeof nearest.text === 'string' && nearest.text) {
        const quote = el('p', 'nearest-text', `\u201C${nearest.text}\u201D`);
        quote.title = quote.textContent;
        body.append(quote);
      }
      if (top.length) {
        const guess = el('p', 'why-note');
        guess.append(el('strong', '', 'A guess it was not allowed to give: '));
        guess.append(document.createTextNode(`${intentLabel(intents, top[0].intent)}` + (conf != null ? ` (${sure(conf)} sure)` : '') + '.'));
        body.append(guess);
      }
    } else if (neighbours.length) {
      body.append(el('p', 'why-note', (reason === 'confident' && stated ? 'It has seen messages like it. ' : '') + 'Similar ones it learned from (1.00 = same):'));
      const ul = el('ul', 'neighbours');
      for (const nb of neighbours) {
        const li = el('li');
        const t = el('span', 'n-text', typeof nb.text === 'string' ? nb.text : '(no text)');
        t.title = t.textContent;
        const sim = el('span', 'n-sim', isNum(nb.sim) ? nb.sim.toFixed(2) : '');
        li.append(t, sim, el('span', 'n-intent', `learned as: ${intentLabel(intents, nb.intent)}`));
        ul.append(li);
      }
      body.append(ul);
    }
    out.append(foot(body.childNodes.length > 0));
    if (body.childNodes.length) {
      out.append(body);
      if (keepOpen) setWhy(true);
    }
  }

  return { setMeta, reset, refresh, onClassified, onClassifyError, onWorkerError };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
