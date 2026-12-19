// The main chart, drawn on a canvas. Two panels share one x axis (requests):
//   top:    share of requests the small model answers (0-100%)
//   bottom: its agreement with the big model, the gate's own claim, and the target, zoomed in
// Two panels instead of two y scales on one plot, so neither line is distorted by the other.
// Timeline events (gate opens, traffic changed, alarm, recovered) are vertical markers across both.

import { num, pct, isNum } from './format.js';
import { colors } from './theme.js';
import { compact, handheld, onTapOutside } from './layout.js';

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// Every colour comes from the theme in force (styles.css through theme.js) and is looked up again
// when the theme changes. `color` below is a name in that palette.
let COLORS = colors();

const EVENT_STYLE = {
  'alarm':       { label: 'Alarm',           priority: 0, color: 'critical', shape: 'triangle' },
  'drift-start': { label: 'Traffic changed', priority: 1, color: 'ink',      shape: 'diamond' },
  'recovered':   { label: 'Recovered',       priority: 2, color: 'good',     shape: 'dot' },
  'gate-open':   { label: 'Gate opens',      priority: 3, color: 'ink2',     shape: 'ring' },
  'gate-shut':   { label: 'Gate shuts',      priority: 4, color: 'ink2',     shape: 'square' },
};

const X_STEPS = [1000, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000, 30000, 40000, 50000,
  60000, 80000, 100000, 150000, 200000, 300000, 500000, 1000000];

export function createChart({ canvas, body, tip, tableView, tableRows, tableBtn, viewBtns = [], figure = null }) {
  const ctx = canvas.getContext('2d');
  let points = [];
  let events = [];
  let target = 0.95;
  let nStream = null;
  let seen = 0;
  let W = 0, H = 0, dpr = 1;
  let dirty = true;
  let hover = -1;            // index into points, or -1
  let geom = null;           // layout from the last draw, used by the hover layer
  let tableOn = false;
  let view = 'share';        // on a phone one panel shows at a time: 'share' or 'agree'

  // A resized canvas is blank until it is drawn again. On a phone that is turned the redraw is done
  // at once, so the chart never flashes empty; in a wide window it waits for the next frame, as it always has.
  const resizeObserver = new ResizeObserver(() => { measure(); if (compact()) draw(); });
  resizeObserver.observe(body);
  measure();

  function measure() {
    const rect = body.getBoundingClientRect();
    const w = Math.max(10, Math.floor(rect.width));
    const h = Math.max(10, Math.floor(rect.height));
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    if (w === W && h === H && ratio === dpr) return;
    W = w; H = h; dpr = ratio;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    dirty = true;
  }

  // ---- data ---------------------------------------------------------------------------------
  function reset() {
    points = [];
    events = [];
    seen = 0;
    hover = -1;
    hideTip();
    tableRows.replaceChildren();
    if (tableOn) renderTable();
    dirty = true;
  }

  function addPoint(p) {
    if (!p || !isNum(p.n)) return;
    const clean = {
      n: p.n,
      share: isNum(p.share) ? clamp01(p.share) : 0,
      agreement: isNum(p.agreement) ? clamp01(p.agreement) : null,
      claimed: isNum(p.claimed) ? clamp01(p.claimed) : null,
      bigCalls: isNum(p.bigCalls) ? p.bigCalls : null,
      saved: isNum(p.saved) ? p.saved : null,
    };
    if (points.length && clean.n <= points[points.length - 1].n) return;   // ignore out-of-order repeats
    points.push(clean);
    if (tableOn) prependTableRow(clean);
    if (hover >= 0) showTip();
    dirty = true;
  }

  function addEvent(ev) {
    if (!ev || !EVENT_STYLE[ev.kind] || !isNum(ev.n)) return;
    events.push({ kind: ev.kind, n: ev.n, detail: typeof ev.detail === 'string' ? ev.detail : '' });
    if (events.length > 400) events.shift();
    dirty = true;
  }

  function setMeta(meta) {
    if (meta && isNum(meta.target)) target = meta.target;
    if (meta && isNum(meta.nStream) && meta.nStream > 0) nStream = meta.nStream;
    dirty = true;
  }

  // the theme changed: same data, new colours
  function repaint() {
    COLORS = colors();
    dirty = true;
    if (hover >= 0) showTip();
  }

  function setSeen(n) {
    if (isNum(n) && n !== seen) {
      seen = n;
      dirty = true;      // the x axis and an open alarm span both follow the live count
    }
  }

  // ---- scales -------------------------------------------------------------------------------
  function xMax() {
    const last = points.length ? points[points.length - 1].n : 0;
    const need = Math.max(1000, seen, last);
    let top = X_STEPS.find((s) => s >= need) || Math.ceil(need / 100000) * 100000;
    if (nStream && nStream >= need && nStream < top) top = nStream;
    return top;
  }

  function xTicks(max, width) {
    const most = Math.max(2, Math.min(6, Math.floor(width / 64)));      // as many labels as fit side by side
    const raw = max / 5;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10, 20, 25, 50].map((m) => m * mag).find((s) => max / s <= most) || max;
    const ticks = [];
    for (let v = 0; v <= max + 1e-6; v += step) ticks.push(Math.round(v));
    return ticks;
  }

  function agreementFloor() {
    let lo = Math.min(0.9, target - 0.05);
    for (const p of points) {
      if (p.agreement != null) lo = Math.min(lo, p.agreement);
      if (p.claimed != null) lo = Math.min(lo, p.claimed);
    }
    const options = [0.9, 0.85, 0.8, 0.7, 0.6, 0.5, 0.25, 0];
    return options.find((o) => o <= lo - 0.015) ?? 0;      // a little room under the lowest point
  }

  function agreementTicks(lo) {
    const span = 1 - lo;
    const step = span <= 0.2 ? 0.05 : span <= 0.5 ? 0.1 : 0.25;
    const ticks = [];
    for (let v = lo; v <= 1 + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
    return ticks;
  }

  // ---- drawing ------------------------------------------------------------------------------
  function draw() {
    if (!dirty) return;
    dirty = false;
    COLORS = colors();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (handheld()) { drawOne(); return; }
    if (W < 120 || H < 160) return;

    const left = 52, right = 88, markerBand = 44, xBand = 40, gap = 54;
    const plotH = Math.max(80, H - markerBand - xBand - gap);
    const hA = Math.round(plotH * 0.57);
    const A = { x: left, y: markerBand, w: W - left - right, h: hA };
    const B = { x: left, y: markerBand + hA + gap, w: A.w, h: plotH - hA };
    const max = xMax();
    const lo = agreementFloor();
    const X = (n) => A.x + (n / max) * A.w;
    const YA = (v) => A.y + A.h - v * A.h;
    const YB = (v) => B.y + B.h - ((Math.max(lo, v) - lo) / (1 - lo)) * B.h;
    geom = { A, B, X, YA, YB, max, lo };

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.textBaseline = 'middle';

    // spans where the gate is shut, shaded in both panels: grey while it cannot promise the target,
    // red while an alarm has handed the work back
    for (const span of shutSpans()) {
      const x0 = X(span.from), x1 = Math.max(X(span.to), x0 + 2);
      ctx.fillStyle = span.kind === 'alarm' ? COLORS.alarmSpan : COLORS.shutSpan;
      ctx.fillRect(x0, A.y, x1 - x0, A.h);
      ctx.fillRect(x0, B.y, x1 - x0, B.h);
    }

    // grid and y labels, top panel
    ctx.font = `500 14px ${FONT}`;
    ctx.textAlign = 'right';
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      const y = Math.round(YA(v)) + 0.5;
      hline(A.x, A.x + A.w, y, v === 0 ? COLORS.axis : COLORS.grid);
      ctx.fillStyle = COLORS.ink2;
      ctx.fillText(pct(v), A.x - 7, y);
    }
    // grid and y labels, bottom panel
    for (const v of agreementTicks(lo)) {
      const y = Math.round(YB(v)) + 0.5;
      hline(B.x, B.x + B.w, y, v === lo ? COLORS.axis : COLORS.grid);
      ctx.fillStyle = COLORS.ink2;
      ctx.fillText(pct(v), B.x - 7, y);
    }

    // x axis
    ctx.textAlign = 'center';
    const ticks = xTicks(max, A.w);
    for (const t of ticks) {
      const x = Math.round(X(t)) + 0.5;
      ctx.strokeStyle = COLORS.axis;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, B.y + B.h); ctx.lineTo(x, B.y + B.h + 5); ctx.stroke();
      ctx.fillStyle = COLORS.ink2;
      ctx.fillText(num(t), x, B.y + B.h + 15);
    }
    ctx.fillStyle = COLORS.ink2;
    ctx.font = `600 14px ${FONT}`;
    ctx.fillText('requests', A.x + A.w / 2, B.y + B.h + 31);

    drawEventLines(A, B, X);
    drawGateTicks(A, X);

    // bottom panel title and legend (sits in the gap between the panels)
    drawAgreementHeader(A, B);

    // target reference line, with its name and number at the end
    if (target >= lo) {
      const y = Math.round(YB(target)) + 0.5;
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = COLORS.ink2;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(B.x, y); ctx.lineTo(B.x + B.w, y); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = COLORS.ink;
      ctx.font = `700 14px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(`target ${pct(target)}`, B.x + B.w + 6, y);
    }

    if (!points.length) {
      ctx.fillStyle = COLORS.ink2;
      ctx.font = `500 14px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('starts after 100 requests', A.x + A.w / 2, A.y + A.h / 2);
    } else {
      // share: wash + line, starting from zero at request 0
      const sharePts = [{ n: 0, share: 0 }, ...points];
      ctx.beginPath();
      ctx.moveTo(X(0), YA(0));
      for (const p of sharePts) ctx.lineTo(X(p.n), YA(p.share));
      ctx.lineTo(X(sharePts[sharePts.length - 1].n), YA(0));
      ctx.closePath();
      ctx.fillStyle = COLORS.shareWash;
      ctx.fill();
      ctx.beginPath();
      sharePts.forEach((p, i) => (i ? ctx.lineTo(X(p.n), YA(p.share)) : ctx.moveTo(X(p.n), YA(p.share))));
      ctx.strokeStyle = COLORS.small;
      ctx.lineWidth = 3;
      ctx.stroke();

      // agreement lines (gaps where the small model answered nothing)
      ctx.save();
      ctx.beginPath();
      ctx.rect(B.x - 4, B.y - 4, B.w + 8, B.h + 8);
      ctx.clip();
      drawSeries('claimed', YB, COLORS.claim, 2);
      drawSeries('agreement', YB, COLORS.agree, 3);
      ctx.restore();

      // end marker and value for the share line
      const last = points[points.length - 1];
      endDot(X(last.n), YA(last.share), COLORS.small);
      ctx.fillStyle = COLORS.ink;
      ctx.font = `700 14px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(pct(last.share), X(last.n) + 10, clamp(YA(last.share), A.y + 8, A.y + A.h - 8));
    }

    drawEventLabels(A, X);
    drawHover(A, B, X, YA, YB);
  }

  // A phone has room for one panel, so it shows one at a time: the share, or the agreement with the big
  // model, chosen with the two buttons above the chart. Same data, same markers, same hover readout.
  // What the two-panel chart says in words beside its lines (the target, the panel's name) is said by
  // the buttons and the key next to them (index.html), so nothing here is drawn smaller than 14px.
  function drawOne() {
    if (W < 120 || H < 110) return;
    const agree = view === 'agree';
    const left = 46, right = 46, markerBand = 40, xBand = 24, keyBand = agree ? 22 : 0;
    const P = { x: left, y: markerBand, w: W - left - right, h: H - markerBand - xBand - keyBand };
    const max = xMax();
    const lo = agreementFloor();
    const X = (n) => P.x + (n / max) * P.w;
    const YA = (v) => P.y + P.h - v * P.h;
    const YB = (v) => P.y + P.h - ((Math.max(lo, v) - lo) / (1 - lo)) * P.h;
    geom = { A: P, B: P, X, YA, YB, max, lo };

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.textBaseline = 'middle';

    for (const span of shutSpans()) {
      const x0 = X(span.from), x1 = Math.max(X(span.to), x0 + 2);
      ctx.fillStyle = span.kind === 'alarm' ? COLORS.alarmSpan : COLORS.shutSpan;
      ctx.fillRect(x0, P.y, x1 - x0, P.h);
    }

    // grid and y labels; on a short plot every other label is left out so they never touch
    ctx.font = `500 14px ${FONT}`;
    ctx.textAlign = 'right';
    const floor = agree ? lo : 0;
    let levels = agree ? agreementTicks(lo) : [0, 0.25, 0.5, 0.75, 1];
    if (P.h / (levels.length - 1) < 20) levels = levels.filter((_, i) => i % 2 === 0 || i === levels.length - 1);
    const Y = agree ? YB : YA;
    for (const v of levels) {
      const y = Math.round(Y(v)) + 0.5;
      hline(P.x, P.x + P.w, y, v === floor ? COLORS.axis : COLORS.grid);
      ctx.fillStyle = COLORS.ink2;
      ctx.fillText(pct(v), P.x - 7, y);
    }

    // x axis: the numbers are requests (the counter under the chart says so)
    ctx.textAlign = 'center';
    for (const t of xTicks(max, P.w)) {
      const x = Math.round(X(t)) + 0.5;
      ctx.strokeStyle = COLORS.axis;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, P.y + P.h); ctx.lineTo(x, P.y + P.h + 5); ctx.stroke();
      ctx.fillStyle = COLORS.ink2;
      ctx.fillText(num(t), x, P.y + P.h + 15);
    }

    // markers for a change of traffic, the alarm and the recovery; a tick for every time the gate moved
    for (const ev of events) {
      if (!isMarked(ev)) continue;
      const x = Math.round(X(ev.n)) + 0.5;
      ctx.strokeStyle = COLORS[EVENT_STYLE[ev.kind].color];
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, P.y - 4); ctx.lineTo(x, P.y + P.h); ctx.stroke();
    }
    drawGateTicks(P, X);

    if (agree && target >= lo) {
      const y = Math.round(YB(target)) + 0.5;
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = COLORS.ink2;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(P.x, y); ctx.lineTo(P.x + P.w, y); ctx.stroke();
      ctx.restore();
    }

    if (!points.length) {
      ctx.fillStyle = COLORS.ink2;
      ctx.font = `500 14px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('starts after 100 requests', P.x + P.w / 2, P.y + P.h / 2);
    } else if (agree) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(P.x - 4, P.y - 4, P.w + 8, P.h + 8);
      ctx.clip();
      drawSeries('claimed', YB, COLORS.claim, 2);
      drawSeries('agreement', YB, COLORS.agree, 3);
      ctx.restore();
      // the latest agreement figure at the end of its line, as the share has
      let last = null;
      for (let i = points.length - 1; i >= 0 && !last; i--) if (points[i].agreement != null) last = points[i];
      if (last) {
        endDot(X(last.n), YB(last.agreement), COLORS.agree);
        ctx.fillStyle = COLORS.ink;
        ctx.font = `700 14px ${FONT}`;
        ctx.textAlign = 'left';
        const text = pct(last.agreement);
        const tx = X(last.n) + 10;
        if (tx + ctx.measureText(text).width <= W - 1) ctx.fillText(text, tx, clamp(YB(last.agreement), P.y + 8, P.y + P.h - 8));
      }
    } else {
      const sharePts = [{ n: 0, share: 0 }, ...points];
      ctx.beginPath();
      ctx.moveTo(X(0), YA(0));
      for (const p of sharePts) ctx.lineTo(X(p.n), YA(p.share));
      ctx.lineTo(X(sharePts[sharePts.length - 1].n), YA(0));
      ctx.closePath();
      ctx.fillStyle = COLORS.shareWash;
      ctx.fill();
      ctx.beginPath();
      sharePts.forEach((p, i) => (i ? ctx.lineTo(X(p.n), YA(p.share)) : ctx.moveTo(X(p.n), YA(p.share))));
      ctx.strokeStyle = COLORS.small;
      ctx.lineWidth = 3;
      ctx.stroke();
      const last = points[points.length - 1];
      endDot(X(last.n), YA(last.share), COLORS.small);
      ctx.fillStyle = COLORS.ink;
      ctx.font = `700 14px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(pct(last.share), X(last.n) + 10, clamp(YA(last.share), P.y + 8, P.y + P.h - 8));
    }

    // the two lines of the agreement panel, named under the plot
    if (agree) {
      let x = 2;
      const y = H - 9;
      ctx.font = `500 14px ${FONT}`;
      ctx.textAlign = 'left';
      for (const it of [{ color: COLORS.agree, width: 3, name: 'checked afterwards' }, { color: COLORS.claim, width: 2, name: 'gate\u2019s claim' }]) {
        ctx.strokeStyle = it.color;
        ctx.lineWidth = it.width;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 16, y); ctx.stroke();
        x += 22;
        ctx.fillStyle = COLORS.ink;
        ctx.fillText(it.name, x, y);
        x += ctx.measureText(it.name).width + 14;
      }
    }

    drawEventLabels(P, X);

    if (hover >= 0 && hover < points.length) {
      const p = points[hover];
      const x = Math.round(X(p.n)) + 0.5;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, P.y); ctx.lineTo(x, P.y + P.h); ctx.stroke();
      if (!agree) endDot(x, YA(p.share), COLORS.small);
      if (agree && p.claimed != null) endDot(x, YB(p.claimed), COLORS.claim);
      if (agree && p.agreement != null) endDot(x, YB(p.agreement), COLORS.agree);
    }
  }

  // the two buttons above the chart on a phone
  function setView(next) {
    view = next === 'agree' ? 'agree' : 'share';
    for (const btn of viewBtns) btn.setAttribute('aria-pressed', String(btn.dataset.view === view));
    if (figure) figure.dataset.view = view;
    dirty = true;
  }
  for (const btn of viewBtns) {                 // index.html starts on 'share'
    btn.addEventListener('click', () => {
      if (tableOn) tableBtn.click();            // asked for a panel while the table is up: back to the chart
      setView(btn.dataset.view);
    });
  }

  function hline(x0, x1, y, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
  }

  function endDot(x, y, color) {
    ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fillStyle = COLORS.surface; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  }

  function drawSeries(key, Y, color, width) {
    const { X } = geom;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    let run = [];
    const flush = () => {
      if (run.length === 1) {
        ctx.beginPath(); ctx.arc(X(run[0].n), Y(run[0][key]), width + 0.5, 0, Math.PI * 2); ctx.fill();
      } else if (run.length > 1) {
        ctx.beginPath();
        run.forEach((p, i) => (i ? ctx.lineTo(X(p.n), Y(p[key])) : ctx.moveTo(X(p.n), Y(p[key]))));
        ctx.stroke();
      }
      run = [];
    };
    for (const p of points) {
      if (p[key] == null) flush(); else run.push(p);
    }
    flush();
  }

  function drawAgreementHeader(A, B) {
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.ink;
    ctx.font = `700 15px ${FONT}`;
    ctx.fillText('Agrees with big model', A.x - 44, B.y - 37);

    // names only: the figures live in the tiles above, so the two can never disagree
    const items = [
      { color: COLORS.agree, width: 3, name: 'checked afterwards' },
      { color: COLORS.claim, width: 2, name: 'gate\u2019s claim' },
    ];
    let x = A.x - 44;
    const y = B.y - 16;
    ctx.font = `500 14px ${FONT}`;
    for (const it of items) {
      ctx.strokeStyle = it.color;
      ctx.lineWidth = it.width;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 18, y); ctx.stroke();
      x += 24;
      ctx.fillStyle = COLORS.ink;
      ctx.fillText(it.name, x, y);
      x += ctx.measureText(it.name).width + 18;
    }
  }

  // The gate starts shut. 'gate-open' and 'recovered' open it; 'gate-shut' and 'alarm' shut it.
  function shutSpans() {
    const spans = [];
    let since = 0;
    let kind = 'shut';
    const ordered = [...events].sort((a, b) => a.n - b.n);
    for (const ev of ordered) {
      if (ev.kind === 'gate-open' || ev.kind === 'recovered') {
        if (since != null && ev.n > since) spans.push({ from: since, to: ev.n, kind });
        since = null;
      } else if (ev.kind === 'gate-shut') {
        if (since == null) { since = ev.n; kind = 'shut'; }
      } else if (ev.kind === 'alarm') {
        if (since != null && ev.n > since) spans.push({ from: since, to: ev.n, kind });
        since = ev.n;
        kind = 'alarm';
      }
    }
    if (since != null && seen > since) spans.push({ from: since, to: seen, kind });
    return spans;
  }

  // The shading already shows every time the gate shuts and reopens, so those moments get only a
  // small unlabelled tick; the hover readout says what happened. Lines and names are kept for the
  // change of traffic, the alarm and the recovery.
  function isMarked(ev) {
    return ev.kind !== 'gate-shut' && ev.kind !== 'gate-open';
  }

  function drawGateTicks(A, X) {
    ctx.strokeStyle = COLORS.ink2;
    ctx.lineWidth = 2;
    for (const ev of events) {
      if (isMarked(ev)) continue;
      const x = Math.round(X(ev.n));
      ctx.beginPath(); ctx.moveTo(x, A.y + 1); ctx.lineTo(x, A.y + 7); ctx.stroke();
    }
  }

  function drawEventLines(A, B, X) {
    for (const ev of events) {
      if (!isMarked(ev)) continue;
      const style = EVENT_STYLE[ev.kind];
      const x = Math.round(X(ev.n)) + 0.5;
      const minor = ev.kind === 'gate-open' || ev.kind === 'gate-shut';
      ctx.strokeStyle = minor ? COLORS.eventMinor : COLORS[style.color];
      ctx.lineWidth = minor ? 1 : 2;
      ctx.beginPath(); ctx.moveTo(x, A.y - 4); ctx.lineTo(x, A.y + A.h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, B.y); ctx.lineTo(x, B.y + B.h); ctx.stroke();
    }
  }

  function drawEventLabels(A, X) {
    // Most important labels are placed first. Each label tries the right of its line, then the
    // left, in three rows; it must not sit on another label or across another label's stem.
    // An event whose label finds no room keeps its marker, and the hover readout names it.
    const rows = [[], [], []];             // placed boxes per row: [x0, x1]
    const stems = [[], [], []];            // x of stems that pass through each row
    const rowY = [A.y - 31, A.y - 13, A.y + 13];           // a third name, when it is needed, sits just inside the plot
    const ordered = events.filter(isMarked).map((ev, i) => ({ ev, i }))
      .sort((a, b) => EVENT_STYLE[a.ev.kind].priority - EVENT_STYLE[b.ev.kind].priority || a.i - b.i);
    ctx.font = `700 14px ${FONT}`;
    const marked = new Set();              // one marker per x position is enough
    const named = new Set();               // the gate opening and shutting are named once each
    const majors = events.filter((e) => EVENT_STYLE[e.kind].priority <= 2).map((e) => X(e.n));
    for (const { ev } of ordered) {
      const style = EVENT_STYLE[ev.kind];
      const x = X(ev.n);
      const px = Math.round(x);
      const textW = ctx.measureText(style.label).width;
      const minor = style.priority >= 3;
      let placed = false;
      // lean away from a crowd: if other main events sit just to the right and none to the left, go left
      const crowdRight = majors.some((mx) => mx > x + 1 && mx < x + textW + 20);
      const crowdLeft = majors.some((mx) => mx < x - 1 && mx > x - textW - 20);
      const sides = crowdRight && !crowdLeft ? ['left', 'right'] : ['right', 'left'];
      for (let r = 0; r < rows.length && !placed && !(minor && named.has(ev.kind)); r++) {
        for (const side of sides) {
          const box = side === 'right' ? [x - 7, x + 12 + textW] : [x - 12 - textW, x + 7];
          const words = side === 'right' ? [x + 8, x + 12 + textW] : [x - 12 - textW, x - 8];
          if (box[0] < 2 || box[1] > W - 2) continue;
          if (rows[r].some(([a, b]) => box[0] < b && box[1] > a)) continue;
          if (stems[r].some((sx) => sx > words[0] - 2 && sx < words[1] + 2)) continue;   // a stem must not cut through the words
          // this label's own stem runs down through the rows below it
          let blocked = false;
          for (let below = r + 1; below < rows.length; below++) {
            if (rows[below].some(([a, b]) => x > a + 7 && x < b - 7)) blocked = true;
          }
          if (blocked) continue;
          rows[r].push(box);
          for (let below = r + 1; below < rows.length; below++) stems[below].push(x);
          const y = rowY[r];
          ctx.strokeStyle = COLORS[style.color];
          ctx.lineWidth = 1.5;
          if (y < A.y) { ctx.beginPath(); ctx.moveTo(px + 0.5, y + 6); ctx.lineTo(px + 0.5, A.y - 4); ctx.stroke(); }
          drawGlyph(style.shape, x, y, COLORS[style.color]);
          ctx.fillStyle = COLORS.ink;
          ctx.textAlign = side === 'right' ? 'left' : 'right';
          ctx.fillText(style.label, side === 'right' ? x + 10 : x - 10, y);
          marked.add(px);
          named.add(ev.kind);
          placed = true;
          break;
        }
      }
      // a main event without room for its name keeps its shape; a repeat of the gate opening or
      // shutting keeps only its thin line (the hover readout names every event)
      if (!placed && !minor && !marked.has(px)) {
        marked.add(px);
        drawGlyph(style.shape, x, A.y - 6, COLORS[style.color]);
      }
    }
  }

  function drawGlyph(shape, x, y, color, scale = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    x = 0; y = 0;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (shape === 'triangle') {
      ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y + 5); ctx.lineTo(x - 6, y + 5); ctx.closePath(); ctx.fill();
    } else if (shape === 'diamond') {
      ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 6, y); ctx.closePath(); ctx.fill();
    } else if (shape === 'dot') {
      ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fill();
    } else if (shape === 'ring') {
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.surface; ctx.fill();
      ctx.lineWidth = 2.5; ctx.stroke();
    } else {
      ctx.rect(x - 4.5, y - 4.5, 9, 9); ctx.fill();
    }
    ctx.restore();
  }

  function drawHover(A, B, X, YA, YB) {
    if (hover < 0 || hover >= points.length) return;
    const p = points[hover];
    const x = Math.round(X(p.n)) + 0.5;
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, A.y); ctx.lineTo(x, A.y + A.h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, B.y); ctx.lineTo(x, B.y + B.h); ctx.stroke();
    endDot(x, YA(p.share), COLORS.small);
    if (p.claimed != null) endDot(x, YB(p.claimed), COLORS.claim);
    if (p.agreement != null) endDot(x, YB(p.agreement), COLORS.agree);
  }

  // ---- hover / keyboard readout ---------------------------------------------------------------
  function nearestIndex(clientX) {
    if (!geom || !points.length) return -1;
    const rect = canvas.getBoundingClientRect();
    const n = ((clientX - rect.left - geom.A.x) / geom.A.w) * geom.max;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < points.length; i++) {
      const d = Math.abs(points[i].n - n);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function showTip() {
    if (hover < 0 || hover >= points.length || !geom) { hideTip(); return; }
    const p = points[hover];
    const prev = hover > 0 ? points[hover - 1].n : 0;
    tip.replaceChildren();
    const title = el('div', 'tip-title', `Requests ${num(prev + 1)} to ${num(p.n)}`);
    tip.append(title);
    const span = p.n - prev;
    const answered = Math.round(p.share * span);
    tip.append(tipRow(COLORS.small, pct(p.share), `answered by the small model (${num(answered)} of ${num(span)})`));
    tip.append(tipRow(COLORS.agree, p.agreement == null ? 'none' : pct(p.agreement, 1),
      p.agreement == null ? 'no answers to check' : `agreed with the big model, checked afterwards (${num(Math.round(p.agreement * answered))} of ${num(answered)})`));
    tip.append(tipRow(COLORS.tipClaim, p.claimed == null ? 'none' : pct(p.claimed, 1), 'the gate\u2019s own claim'));
    tip.append(tipRow(null, pct(target), 'target', true));
    if (p.bigCalls != null) {
      tip.append(el('div', 'tip-event', `${num(p.bigCalls)} big-model calls so far, ${num(p.saved)} saved`));
    }
    for (const ev of events) {
      if (ev.n > prev && ev.n <= p.n) {
        const text = `${EVENT_STYLE[ev.kind].label} at request ${num(ev.n)}${ev.detail ? ': ' + ev.detail : ''}`;
        tip.append(el('div', 'tip-event', text));
      }
    }
    tip.hidden = false;
    const x = geom.X(p.n);
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let leftPx = x + 14;
    if (leftPx + tw > W - 4) leftPx = x - tw - 14;
    if (leftPx < 4 && compact()) leftPx = clamp(x - tw / 2, 4, Math.max(4, W - tw - 4));   // no room on either side: over the point
    tip.style.left = `${Math.max(4, leftPx)}px`;
    tip.style.top = `${Math.max(4, Math.min(H - th - 4, geom.A.y + 8))}px`;
  }

  function tipRow(color, value, name, dashed) {
    const row = el('div', 'tip-row');
    const key = el('span', 'tip-key' + (dashed ? ' dashed' : ''));
    if (color) key.style.borderTopColor = color;
    row.append(key, el('span', 'tip-val', value), el('span', 'tip-name', name));
    return row;
  }

  function hideTip() { tip.hidden = true; }

  function setHover(i) {
    if (i === hover) return;
    hover = i;
    dirty = true;
    if (hover >= 0) showTip(); else hideTip();
  }

  // By mouse the readout follows the pointer. By finger: a tap reads the nearest point (a second tap on
  // it, or a tap anywhere else, puts the readout away) and a sideways drag moves along the line; an
  // up-and-down drag is left to scroll the page (touch-action: pan-y in styles.css).
  let finger = null;          // { x, was, scrub } from the moment a finger lands on the chart until its click
  let fingerAt = -1e9;
  const byFinger = () => performance.now() - fingerAt < 1000;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') { finger = null; return; }
    finger = { x: e.clientX, was: hover, scrub: false };
    fingerAt = performance.now();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') {
      if (!finger || (!finger.scrub && Math.abs(e.clientX - finger.x) < 8)) return;
      finger.scrub = true;
      fingerAt = performance.now();
    }
    setHover(nearestIndex(e.clientX));
  });
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== canvas) setHover(-1); });
  canvas.addEventListener('click', (e) => {
    const f = finger;
    finger = null;
    if (!f || f.scrub || !byFinger()) return;
    const i = nearestIndex(e.clientX);
    setHover(i === f.was ? -1 : i);
  });
  onTapOutside((target) => target === canvas, () => setHover(-1));
  canvas.addEventListener('focus', () => { if (hover < 0 && points.length && !byFinger()) setHover(points.length - 1); });
  canvas.addEventListener('blur', () => setHover(-1));
  canvas.addEventListener('keydown', (e) => {
    if (!points.length) return;
    if (e.key === 'ArrowLeft') { setHover(Math.max(0, (hover < 0 ? points.length : hover) - 1)); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { setHover(Math.min(points.length - 1, hover + 1)); e.preventDefault(); }
    else if (e.key === 'Home') { setHover(0); e.preventDefault(); }
    else if (e.key === 'End') { setHover(points.length - 1); e.preventDefault(); }
    else if (e.key === 'Escape') setHover(-1);
  });

  // ---- table view (the same numbers without the picture) --------------------------------------
  function tableCells(p) {
    const tr = document.createElement('tr');
    const values = [
      num(p.n), pct(p.share), p.agreement == null ? 'none answered' : pct(p.agreement, 1),
      p.claimed == null ? 'gate shut' : pct(p.claimed, 1), num(p.bigCalls), num(p.saved),
    ];
    for (const v of values) tr.append(el('td', '', v));
    return tr;
  }
  function prependTableRow(p) {
    const empty = tableRows.querySelector('.table-empty');
    if (empty) empty.remove();
    tableRows.prepend(tableCells(p));
  }
  function renderTable() {
    tableRows.replaceChildren();
    if (!points.length) {
      const tr = document.createElement('tr');
      tr.className = 'table-empty';
      const td = el('td', '', 'A row is added for every 100 requests once the run starts.');
      td.colSpan = 6;
      tr.append(td);
      tableRows.append(tr);
      return;
    }
    for (let i = points.length - 1; i >= 0; i--) tableRows.append(tableCells(points[i]));
  }
  tableBtn.addEventListener('click', () => {
    tableOn = !tableOn;
    tableBtn.setAttribute('aria-pressed', String(tableOn));
    tableBtn.textContent = tableOn ? 'Chart' : 'Table';
    tableView.hidden = !tableOn;
    if (tableOn) { renderTable(); setHover(-1); }
  });

  return { reset, addPoint, addEvent, setMeta, setSeen, draw, measure, repaint, relayout: () => { dirty = true; } };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
function clamp01(v) { return clamp(v, 0, 1); }
