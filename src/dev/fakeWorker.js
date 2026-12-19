// Stand-in for src/worker.js, used when the page URL has ?fake=1.
// It speaks the protocol in PROTOCOL.md but nothing here is measured: the messages are
// invented, and the learning curve, the gate and the monitor are simple formulas shaped to
// look like a plausible run (slow start, takeover, a dip when the traffic changes, recovery).
// It exists so the page can be built and checked without the real engine or data.

const INTENTS = [
  'activate_my_card', 'age_limit', 'apple_pay_or_google_pay', 'atm_support', 'automatic_top_up',
  'balance_not_updated_after_bank_transfer', 'balance_not_updated_after_cheque_or_cash_deposit',
  'beneficiary_not_allowed', 'cancel_transfer', 'card_about_to_expire', 'card_acceptance',
  'card_arrival', 'card_delivery_estimate', 'card_linking', 'card_not_working',
  'card_payment_fee_charged', 'card_payment_not_recognised', 'card_payment_wrong_exchange_rate',
  'card_swallowed', 'cash_withdrawal_charge', 'cash_withdrawal_not_recognised', 'change_pin',
  'compromised_card', 'contactless_not_working', 'country_support', 'declined_card_payment',
  'declined_cash_withdrawal', 'declined_transfer', 'direct_debit_payment_not_recognised',
  'disposable_card_limits', 'edit_personal_details', 'exchange_charge', 'exchange_rate',
  'exchange_via_app', 'extra_charge_on_statement', 'failed_transfer', 'fiat_currency_support',
  'get_disposable_virtual_card', 'get_physical_card', 'getting_spare_card', 'getting_virtual_card',
  'lost_or_stolen_card', 'lost_or_stolen_phone', 'order_physical_card', 'passcode_forgotten',
  'pending_card_payment', 'pending_cash_withdrawal', 'pending_top_up', 'pending_transfer',
  'pin_blocked', 'receiving_money', 'refund_not_showing_up', 'request_refund',
  'reverted_card_payment', 'supported_cards_and_currencies', 'terminate_account',
  'top_up_by_bank_transfer_charge', 'top_up_by_card_charge', 'top_up_by_cash_or_cheque',
  'top_up_failed', 'top_up_limits', 'top_up_reverted', 'topping_up_by_card',
  'transaction_charged_twice', 'transfer_fee_charged', 'transfer_into_account',
  'transfer_not_received_by_recipient', 'transfer_timing', 'unable_to_verify_identity',
  'verify_my_identity', 'verify_source_of_funds', 'verify_top_up', 'virtual_card_not_working',
  'visa_or_mastercard', 'why_verify_identity', 'wrong_amount_of_cash_received',
  'wrong_exchange_rate_for_cash_withdrawal',
];

const HELD_OUT_NAMES = [
  'apple_pay_or_google_pay', 'card_swallowed', 'exchange_rate', 'lost_or_stolen_phone',
  'terminate_account', 'top_up_limits', 'verify_source_of_funds', 'disposable_card_limits',
];

// Invented messages in the style of banking customer queries. [text, intent name]
const RAW = [
  ['My new card still has not arrived, it has been two weeks', 'card_arrival'],
  ['I ordered a card ten days ago and nothing has come in the post', 'card_arrival'],
  ['Where is my card? I was told it would be here by now', 'card_arrival'],
  ['How long does it take for a card to be delivered?', 'card_delivery_estimate'],
  ['When should I expect my replacement card to show up?', 'card_delivery_estimate'],
  ['How do I activate the card I just received?', 'activate_my_card'],
  ['My card came today, what do I do to start using it?', 'activate_my_card'],
  ['I need to change my PIN, where do I do that?', 'change_pin'],
  ['Can I pick a new PIN from the app?', 'change_pin'],
  ['I typed the wrong PIN too many times and now it is blocked', 'pin_blocked'],
  ['I think someone has my card details, there are payments I did not make', 'compromised_card'],
  ['I lost my wallet and my card was in it', 'lost_or_stolen_card'],
  ['My card was stolen last night, please block it', 'lost_or_stolen_card'],
  ['The card machine in the shop refused my card', 'declined_card_payment'],
  ['Why was my card payment declined at the supermarket?', 'declined_card_payment'],
  ['My card is not working anywhere today', 'card_not_working'],
  ['Tapping my card does nothing, contactless seems broken', 'contactless_not_working'],
  ['I was charged twice for the same coffee', 'transaction_charged_twice'],
  ['There are two identical payments to the same shop on my statement', 'transaction_charged_twice'],
  ['There is a payment on my card that I do not recognise', 'card_payment_not_recognised'],
  ['I see a charge from a company I have never heard of', 'card_payment_not_recognised'],
  ['Why is my card payment still showing as pending?', 'pending_card_payment'],
  ['I was charged a fee for paying by card, why?', 'card_payment_fee_charged'],
  ['There is an extra charge on my statement that I cannot explain', 'extra_charge_on_statement'],
  ['I asked for a refund a week ago and it is not in my account', 'refund_not_showing_up'],
  ['The shop says they refunded me but I do not see the money', 'refund_not_showing_up'],
  ['How do I ask for a refund on something I bought?', 'request_refund'],
  ['The ATM gave me less cash than I asked for', 'wrong_amount_of_cash_received'],
  ['I took out cash and was charged a fee, why?', 'cash_withdrawal_charge'],
  ['The cash machine declined my withdrawal', 'declined_cash_withdrawal'],
  ['There is a cash withdrawal I did not make', 'cash_withdrawal_not_recognised'],
  ['Which cash machines can I use with this card?', 'atm_support'],
  ['My transfer has been pending since yesterday', 'pending_transfer'],
  ['I sent money to a friend and they have not received it', 'transfer_not_received_by_recipient'],
  ['The person I paid says the money never arrived', 'transfer_not_received_by_recipient'],
  ['How long does a bank transfer usually take?', 'transfer_timing'],
  ['My transfer failed and I do not know why', 'failed_transfer'],
  ['Why was my transfer declined?', 'declined_transfer'],
  ['I made a transfer by mistake, can I cancel it?', 'cancel_transfer'],
  ['I was charged a fee for a transfer, is that right?', 'transfer_fee_charged'],
  ['How do I move money into my account from another bank?', 'transfer_into_account'],
  ['I transferred money in but my balance has not changed', 'balance_not_updated_after_bank_transfer'],
  ['I paid in a cheque and my balance is still the same', 'balance_not_updated_after_cheque_or_cash_deposit'],
  ['My top-up did not go through', 'top_up_failed'],
  ['I topped up an hour ago and it still says pending', 'pending_top_up'],
  ['My top-up was sent back to my card, why?', 'top_up_reverted'],
  ['Is there a fee for topping up with a card?', 'top_up_by_card_charge'],
  ['Can I set my account to top up by itself when it runs low?', 'automatic_top_up'],
  ['How do I top up using my debit card?', 'topping_up_by_card'],
  ['The app will not accept my ID photo', 'unable_to_verify_identity'],
  ['How do I prove who I am to open the account?', 'verify_my_identity'],
  ['Why do you need to check my identity at all?', 'why_verify_identity'],
  ['I forgot the passcode for the app', 'passcode_forgotten'],
  ['I moved house, how do I update my address?', 'edit_personal_details'],
  ['How do I get a virtual card?', 'getting_virtual_card'],
  ['My virtual card is being rejected online', 'virtual_card_not_working'],
  ['Can I have a second card for my partner?', 'getting_spare_card'],
  ['How do I order a physical card?', 'order_physical_card'],
  ['My card expires next month, will I get a new one?', 'card_about_to_expire'],
  ['Which countries can I use my card in?', 'country_support'],
  ['Do you issue Visa or Mastercard?', 'visa_or_mastercard'],
  ['How old do I have to be to open an account?', 'age_limit'],
  ['Can someone send me money from abroad?', 'receiving_money'],
  ['The exchange rate on my card payment looks wrong', 'card_payment_wrong_exchange_rate'],
  ['Is there a charge for changing currency?', 'exchange_charge'],
  ['How do I swap pounds for euros in the app?', 'exchange_via_app'],
  ['Which currencies can I hold in my account?', 'fiat_currency_support'],
  // held-out kinds, only used after "Change the traffic"
  ['Can I add my card to Apple Pay?', 'apple_pay_or_google_pay'],
  ['Google Pay will not accept my card, does it work with you?', 'apple_pay_or_google_pay'],
  ['The cash machine kept my card and will not give it back', 'card_swallowed'],
  ['An ATM swallowed my card this morning', 'card_swallowed'],
  ['What exchange rate do you use for dollars today?', 'exchange_rate'],
  ['Where can I see the rate before I change money?', 'exchange_rate'],
  ['My phone was stolen and the banking app is on it', 'lost_or_stolen_phone'],
  ['I lost my phone, can I still get into my account?', 'lost_or_stolen_phone'],
  ['I want to close my account for good', 'terminate_account'],
  ['How do I delete my account and all my details?', 'terminate_account'],
  ['What is the most I can top up in one day?', 'top_up_limits'],
  ['Is there a limit on how much I can add each month?', 'top_up_limits'],
  ['Why are you asking where my money comes from?', 'verify_source_of_funds'],
  ['What documents do you need to show the source of my funds?', 'verify_source_of_funds'],
  ['How many disposable cards can I make in a day?', 'disposable_card_limits'],
  ['Is there a cap on single-use virtual cards?', 'disposable_card_limits'],
];

const intentId = new Map(INTENTS.map((name, i) => [name, i]));
const HELD_OUT = HELD_OUT_NAMES.map((n) => intentId.get(n));
const heldOutSet = new Set(HELD_OUT);
const MESSAGES = RAW.map(([text, name]) => ({ text, intent: intentId.get(name) }));
const OLD_POOL = MESSAGES.filter((m) => !heldOutSet.has(m.intent));
const NEW_POOL = MESSAGES.filter((m) => heldOutSet.has(m.intent));

const N_STREAM = 10000;
const TARGET = 0.95;
const AUDIT_RATE = 0.1;        // the default; a run may ask for 0.05
const WINDOW = 500;
const SIM_THRESHOLD = 0.45;     // typed messages less similar than this to anything learned count as unfamiliar
const QUERY = new URLSearchParams(self.location.search);
const FAIL_AT = QUERY.has('error') ? 300 : -1;
const LEGACY = QUERY.has('legacy');     // answer typed messages the way an older worker did, without the reason fields
// ?teacher=model makes the stand-in claim a recorded model, only so the page's wording for that case can be checked
const TEACHER = QUERY.get('teacher') === 'model'
  ? { kind: 'model', name: 'Made-up Model 1', note: 'Stand-in worker pretending a model was recorded; nothing here is measured.' }
  : { kind: 'stand-in', name: 'dataset labels (stand-in)', note: 'Stand-in worker: messages and behaviour are made up for page development.' };

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let run = null;      // state of the current run, or null
let runNo = 0;       // counts runs since the worker started; every tick, point, event and done carries it
let timer = null;
let lastTime = 0;

function newRun(seed, speed, monitorOn, audit) {
  return {
    audit: audit === 0.05 ? 0.05 : AUDIT_RATE,
    rand: mulberry32(seed || 1),
    speed: Math.max(0.1, speed || 50),
    paused: false,
    carry: 0,
    n: 0,
    bigCalls: 0, smallServed: 0, audits: 0, wrongServed: 0, auditedWrong: 0,
    labelsOld: 0, labelsNew: 0,
    gate: { open: false, threshold: null, claimed: null, lower: null, basis: 0 },
    monitor: { on: !!monitorOn, state: 'ok' },
    drift: { active: false, since: null, pending: false },
    alarmAt: 0,
    recovered: false,
    flapped: false,              // one early shut-and-reopen, as the real gate does while it has little to go on
    flapUntil: 0,
    trainedLabels: 0,            // answers the small model was last retrained on (changes every 100 requests)
    refit: null,                 // { at, labels, ms } of the last retraining
    recentAudits: [],              // 1 = audit disagreed
    win: new Int8Array(WINDOW).fill(-1), winPos: 0, winCount: 0,   // -1 empty, 0 big, 1 small right, 2 small wrong
    hundred: { small: 0, agree: 0, n: 0 },
    servedEma: null,
    pendingEvents: [],
    failed: false,
  };
}

function skillOld(r) { return 1 - Math.exp(-r.labelsOld / 900); }
function skillNew(r) { return 1 - Math.exp(-r.labelsNew / 300); }

function emit(kind, n, detail) { postMessage({ type: 'event', run: runNo, kind, n, detail }); }

function refitGate(r) {
  const q = skillOld(r);
  const labels = r.labelsOld + r.labelsNew;
  const basis = Math.min(labels, 800);
  const threshold = Math.round((0.975 - 0.105 * q) * 1000) / 1000;
  const truth = r.servedEma == null ? 0.955 + 0.01 * q : r.servedEma;
  const claimed = Math.min(0.995, Math.max(0.973, truth + 0.019));   // reads a little high, as the real gate does
  const lower = Math.max(0, claimed - 0.55 / Math.sqrt(Math.max(1, basis)));
  r.gate.threshold = threshold;
  r.gate.claimed = claimed;
  r.gate.lower = lower;
  r.gate.basis = basis;
}

function step(r) {
  const rand = r.rand;
  r.n += 1;
  const n = r.n;
  if (r.drift.pending) {
    r.drift.pending = false;
    r.drift.active = true;
    r.drift.since = n;
    r.recentAudits.length = 0;
    emit('drift-start', n, 'New kinds of message are now 30% of the traffic');
  }
  const isNew = r.drift.active && rand() < 0.3;
  const pool = isNew ? NEW_POOL : OLD_POOL;
  const msg = pool[Math.floor(rand() * pool.length)];

  // how good the small model is on this kind of message right now
  const q = isNew ? skillNew(r) : skillOld(r);
  const acc = isNew ? 0.04 + 0.88 * q : 0.5 + 0.45 * q;
  const correct = rand() < acc;
  let conf;
  if (correct) conf = 1 - 0.35 * Math.pow(rand(), 1 + 3 * q);
  else if (isNew) conf = 0.99 * Math.pow(rand(), 0.08 + 0.3 * q);   // confidently wrong on unseen kinds
  else conf = 0.97 * Math.pow(rand(), 0.6);
  conf = Math.min(0.999, Math.max(0.02, conf));
  let smallIntent = msg.intent;
  if (!correct) {
    const other = OLD_POOL[Math.floor(rand() * OLD_POOL.length)].intent;
    smallIntent = other === msg.intent ? (other + 1) % INTENTS.length : other;
  }

  // gate: open once there is enough to go on
  const labels = r.labelsOld + r.labelsNew;
  if (r.monitor.state !== 'alarm' && r.gate.open && !r.flapped && n === 600) {
    r.flapped = true;
    r.flapUntil = 1000;
    r.gate.open = false;
    r.gate.bestLower = 0.941;
    r.gate.bestBasis = 96;
    emit('gate-shut', n, 'No threshold reaches the 95% lower bound; big model answers all');
  }
  if (r.monitor.state !== 'alarm' && n >= r.flapUntil) {
    if (!r.gate.open && labels >= 350 && skillOld(r) > 0.3) {
      r.gate.open = true;
      r.gate.bestLower = null;
      r.gate.bestBasis = null;
      refitGate(r);
      emit('gate-open', n, `Small model may answer when at least ${Math.round(r.gate.threshold * 100)}% sure`);
    } else if (r.gate.open && n % 50 === 0) {
      refitGate(r);
    }
  }

  let route = 'big';
  let audited = false;
  if (r.gate.open && conf >= r.gate.threshold) {
    route = 'small';
    audited = rand() < r.audit;
  }

  if (route === 'big' || audited) {
    r.bigCalls += 1;
    if (isNew) r.labelsNew += 1; else r.labelsOld += 1;
  }
  if (route === 'small') {
    r.smallServed += 1;
    if (!correct) r.wrongServed += 1;
    r.servedEma = r.servedEma == null ? (correct ? 1 : 0.9) : r.servedEma * 0.995 + (correct ? 0.005 : 0);
    if (audited) {
      r.audits += 1;
      if (!correct) r.auditedWrong += 1;
      r.recentAudits.push(correct ? 0 : 1);
      if (r.recentAudits.length > 16) r.recentAudits.shift();
    }
  }

  // monitor: too many recent audits disagree -> hand everything back
  const fresh = r.drift.active && !r.recovered;      // the traffic has changed and nothing has been caught yet
  if (r.monitor.on && r.monitor.state === 'ok' && r.gate.open && r.recentAudits.length >= (fresh ? 3 : 8)) {
    // after a change of traffic three disagreeing audits are enough; before one, five of the last sixteen
    const bad = r.recentAudits.reduce((a, b) => a + b, 0);
    if (bad >= (fresh ? 3 : 5)) {
      r.monitor.state = 'alarm';
      r.alarmAt = n;
      r.gate.open = false;
      emit('alarm', n, `${bad} of the last ${r.recentAudits.length} audits disagreed with the big model`);
      r.recentAudits.length = 0;
      emit('gate-shut', n, 'Everything goes to the big model while the small model relearns');
    }
  }
  if (r.monitor.state === 'alarm' && n - r.alarmAt >= 300 && (!r.drift.active || skillNew(r) > 0.8)) {
    r.monitor.state = 'ok';
    r.gate.open = true;
    r.servedEma = null;
    r.recentAudits.length = 0;
    r.recovered = true;
    refitGate(r);
    emit('recovered', n, 'The small model has relearned the new kinds of message');
    emit('gate-open', n, `Small model may answer when at least ${Math.round(r.gate.threshold * 100)}% sure`);
  }

  // trailing window and per-100 bucket
  const code = route === 'big' ? 0 : correct ? 1 : 2;
  r.win[r.winPos] = code;
  r.winPos = (r.winPos + 1) % WINDOW;
  if (r.winCount < WINDOW) r.winCount += 1;
  r.hundred.n += 1;
  if (route === 'small') { r.hundred.small += 1; if (correct) r.hundred.agree += 1; }

  r.pendingEvents.push({
    n, text: msg.text, route, audited, conf,
    smallIntent,
    bigIntent: route === 'big' || audited ? msg.intent : null,
    agree: correct,
    isNew,
  });
  if (r.pendingEvents.length > 40) r.pendingEvents.shift();

  if (n % 100 === 0) {
    r.trainedLabels = r.labelsOld + r.labelsNew;
    r.refit = { at: n, labels: r.trainedLabels, ms: Math.round(9 + r.trainedLabels / 90 + rand() * 6) };
    const h = r.hundred;
    postMessage({
      type: 'point', run: runNo, n,
      share: h.small / h.n,
      agreement: h.small ? h.agree / h.small : null,
      claimed: r.gate.open ? r.gate.claimed : null,
      bigCalls: r.bigCalls,
      saved: n - r.bigCalls,
    });
    r.hundred = { small: 0, agree: 0, n: 0 };
  }
}

function sendTick(r) {
  let small = 0, agree = 0;
  for (let i = 0; i < WINDOW; i++) {
    const c = r.win[i];
    if (c === 1) { small += 1; agree += 1; } else if (c === 2) small += 1;
  }
  postMessage({
    type: 'tick',
    run: runNo,
    seen: r.n,
    nStream: N_STREAM,
    events: r.pendingEvents.splice(0),
    totals: {
      bigCalls: r.bigCalls, smallServed: r.smallServed, audits: r.audits,
      wrongServed: r.wrongServed, auditedWrong: r.auditedWrong, labels: r.trainedLabels,
    },
    refit: r.refit,
    window: { n: r.winCount, share: r.winCount ? small / r.winCount : 0, agreement: small ? agree / small : null },
    gate: r.gate.open
      ? { open: true, threshold: r.gate.threshold, claimed: r.gate.claimed, lower: r.gate.lower, basis: r.gate.basis }
      : { open: false, threshold: null, claimed: null, lower: null, basis: 0,
          bestLower: r.monitor.state === 'alarm' ? null : r.gate.bestLower ?? null,
          bestBasis: r.monitor.state === 'alarm' ? null : r.gate.bestBasis ?? null },
    monitor: { on: r.monitor.on, state: r.monitor.state },
    drift: { active: r.drift.active, since: r.drift.since },
    audit: r.audit,
  });
}

function loop() {
  const r = run;
  const now = performance.now();
  const dt = Math.min(0.25, (now - lastTime) / 1000);
  lastTime = now;
  if (!r || r.paused || r.failed) return;
  r.carry += r.speed * dt;
  let todo = Math.floor(r.carry);
  r.carry -= todo;
  todo = Math.min(todo, N_STREAM - r.n);
  if (todo <= 0) return;
  for (let i = 0; i < todo; i++) {
    step(r);
    if (r.n === FAIL_AT) {
      r.failed = true;
      sendTick(r);
      postMessage({ type: 'error', message: 'Made-up failure from the stand-in worker (the URL asked for one)' });
      return;
    }
  }
  sendTick(r);
  if (r.n >= N_STREAM) {
    postMessage({
      type: 'done', run: runNo,
      summary: { seen: r.n, bigCalls: r.bigCalls, saved: r.n - r.bigCalls, smallServed: r.smallServed, wrongServed: r.wrongServed },
    });
    stopTimer();
  }
}

function startTimer() {
  stopTimer();
  lastTime = performance.now();
  timer = setInterval(loop, 50);
}
function stopTimer() {
  if (timer != null) clearInterval(timer);
  timer = null;
}

// ---- typed messages --------------------------------------------------------------------------
const STOP = new Set(('a an the i my me you your is it its to of in on at for and or do does did has have had be been ' +
  'was were will would can could how what why when where which who that this with from as by not no so if are am ' +
  'hasn haven didn don doesn isn won still').split(' '));
function words(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/)
    .map((w) => w.replace(/(ing|ed|es|s)$/, '')).filter((w) => w.length > 1 && !STOP.has(w));
}
const MESSAGE_WORDS = MESSAGES.map((m) => new Set(words(m.text)));

function classify(msg) {
  const r = run;
  const okEmbedding = msg.embedding instanceof Float32Array && msg.embedding.length === 384;
  if (!okEmbedding) {
    postMessage({ type: 'error', id: msg.id, message: 'classify needs an embedding of 384 numbers (Float32Array)' });
    return;
  }
  const mine = new Set(words(msg.text));
  const learnedNew = r ? skillNew(r) : 0;
  const learnedOld = r ? skillOld(r) : 0;
  const scored = MESSAGES.map((m, i) => {
    let hit = 0;
    for (const w of mine) if (MESSAGE_WORDS[i].has(w)) hit += 1;
    const sizes = mine.size * MESSAGE_WORDS[i].size;
    const overlap = sizes ? hit / Math.sqrt(sizes) : 0;
    const learned = heldOutSet.has(m.intent) ? learnedNew : learnedOld;
    return { m, sim: learned > 0.05 ? 0.2 + 0.78 * Math.pow(overlap, 0.6) : 0, learned };
  }).filter((s) => s.learned > 0.05).sort((a, b) => b.sim - a.sim);

  const neighbours = scored.slice(0, 5).map((s) => ({ text: s.m.text, intent: s.m.intent, sim: Math.min(0.99, s.sim) }));
  const tally = new Map();
  for (const s of scored.slice(0, 8)) tally.set(s.m.intent, (tally.get(s.m.intent) || 0) + s.sim * s.sim);
  const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  let top;
  let conf;
  if (!ranked.length) {
    conf = 0;                    // nothing learned yet: no guesses to show
    top = [];
  } else {
    const best = scored[0];
    conf = Math.min(0.99, Math.max(0.05, (best.sim - 0.2) / 0.52)) * (0.25 + 0.75 * best.learned);
    const rest = 1 - conf;
    const fill = INTENTS.map((_, i) => i).filter((i) => !tally.has(i));
    top = [0, 1, 2].map((k) => ({
      intent: ranked[k] ? ranked[k][0] : fill[k],
      p: k === 0 ? conf : rest * (k === 1 ? 0.45 : 0.2),
    }));
  }
  const gate = r ? r.gate : { open: false, threshold: null };
  const nearestSim = neighbours.length ? neighbours[0].sim : 0;
  const simThreshold = r ? SIM_THRESHOLD : null;
  let reason;
  if (!gate.open) reason = 'gate-shut';
  else if (nearestSim < SIM_THRESHOLD) reason = 'unfamiliar';
  else if (conf < gate.threshold) reason = 'not-confident';
  else reason = 'confident';
  const answer = {
    type: 'classified', id: msg.id,
    route: reason === 'confident' ? 'small' : 'big',
    reason, nearestSim, simThreshold,
    conf, threshold: gate.threshold, gateOpen: gate.open,
    top, neighbours,
    seen: r ? r.n : 0,
    labels: r ? r.labelsOld + r.labelsNew : 0,
  };
  if (LEGACY) {
    delete answer.reason; delete answer.nearestSim; delete answer.simThreshold; delete answer.seen; delete answer.labels;
    answer.route = gate.open && conf >= gate.threshold ? 'small' : 'big';
  }
  postMessage(answer);
}

// ---- protocol --------------------------------------------------------------------------------
self.onmessage = (e) => {
  const msg = e.data || {};
  switch (msg.type) {
    case 'init':
      setTimeout(() => postMessage({
        type: 'ready',
        meta: {
          nStream: N_STREAM,
          intents: INTENTS,
          heldOut: HELD_OUT,
          weights: 30029,
          teacher: TEACHER,
          target: TARGET,
          audit: AUDIT_RATE, auditRates: [AUDIT_RATE, 0.05],
        },
      }), 250);
      break;
    case 'start':
      runNo += 1;
      run = newRun(msg.seed, msg.speed, msg.monitor, msg.audit);
      startTimer();
      sendTick(run);
      break;
    case 'pause':
      if (run) run.paused = true;
      break;
    case 'resume':
      if (run) run.paused = false;
      break;
    case 'speed':
      if (run && Number.isFinite(msg.speed)) run.speed = Math.max(0.1, msg.speed);
      break;
    case 'drift':
      if (run && !run.drift.active) run.drift.pending = true;
      break;
    case 'classify':
      classify(msg);
      break;
    case 'reset':
      stopTimer();
      run = null;
      break;
    default:
      postMessage({ type: 'error', message: `Unknown message type: ${String(msg.type)}` });
  }
};
