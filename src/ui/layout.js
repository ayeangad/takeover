// Which layout is in force. The stylesheet decides it with the same media queries; the few places
// where the drawing or the behaviour has to follow (the chart, where the details open, which controls
// sit in the dock) ask here, so the two cannot drift apart.
//
//   wide window (1000px and up)   the live view is exactly one screen
//   compact (under 1000px)        the sections stack and the page scrolls: small tablets, narrow windows;
//                                 also a tablet on its side (a finger, not a mouse) up to 1199px
//   handheld                      a phone, upright (under 600px wide) or on its side (under 1000px wide and
//                                 no taller than 520px): the first screen is the show (share, chart, state,
//                                 three counters), with a dock at the bottom edge for Start, the traffic
//                                 button and "more"; the chart shows one panel at a time

const compactQuery = window.matchMedia('(max-width: 999px), (pointer: coarse) and (max-width: 1199px)');
const handheldQuery = window.matchMedia('(max-width: 599px), (max-width: 999px) and (max-height: 520px)');
const coarseQuery = window.matchMedia('(pointer: coarse)');

export const compact = () => compactQuery.matches;
export const handheld = () => handheldQuery.matches;
export const touch = () => coarseQuery.matches;      // a finger, not a mouse

export function onLayoutChange(fn) {
  compactQuery.addEventListener('change', fn);
  handheldQuery.addEventListener('change', fn);
}

// A finger tap that lands outside `inside(target)`. A click listener on the document is not enough on
// a phone: iOS Safari sends no click for a tap on plain text or on a card, and a scroll that starts
// outside must not count. Mouse clicks are left to the page's own click listeners.
export function onTapOutside(inside, fn) {
  let down = null;
  document.addEventListener('pointerdown', (e) => {
    down = e.pointerType === 'mouse' || !e.isPrimary ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
  }, true);
  document.addEventListener('pointercancel', () => { down = null; }, true);      // it turned into a scroll
  document.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d || d.id !== e.pointerId) return;
    if (Math.abs(e.clientX - d.x) > 10 || Math.abs(e.clientY - d.y) > 10 || e.timeStamp - d.t > 700) return;
    if (e.target instanceof Node && !inside(e.target)) fn(e);
  }, true);
}
