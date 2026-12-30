// Runs the practice page: draws the session, times the bots, and turns taps into actions.

import { createConfettiEffect } from '../lib/confetti';
import { NEWEST_FIRST_KEY } from '../lib/scoreLog';
import { nextDecision, teamOf, type Action } from '../sim/hand';
import { SUIT_OF } from '../sim/cards';
import { NOTHING, announce, type Talk } from '../sim/talk';
import { hint } from './hints';
import { reportText } from './report';
import { choices, judging, withEveryCardShowing } from './review';
import type { Review } from './reviewView';
import { gameHtml, sayonara, type Screen } from './render';
import {
  SAVE_KEY, botMove, dealNext, myDecision, myView, newSession, onlyMove, restore, save, submit, type Session,
} from './session';
import { readChoices } from './table';
import { SUIT_WORDS } from './words';

const HINTS_KEY = 'practiceHints';
const BOTS_KEY = 'practiceBots';
/** Milliseconds: long enough to follow, short enough not to drag. Tapping the table skips a wait. */
const PACE = { card: 750, talk: 2000, bid: 2000, other: 1500, trick: 1600, settle: 1600, finale: 2200, deal: 1700 };

/** Storage can be full or blocked (private browsing); the game should carry on without it. */
const store = {
  get: (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key: string, value: string): void => { try { localStorage.setItem(key, value); } catch { /* play on, unsaved */ } },
};

/** Run a score from what it was to what it is. The page already holds the final number. */
function countUp(el: HTMLElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const from = Number(el.dataset.from);
  const to = Number(el.textContent);
  const start = performance.now();
  const step = () => {
    const t = Math.min(1, (performance.now() - start) / 600);
    el.textContent = String(Math.round(from + (to - from) * t));
    if (t < 1 && el.isConnected) requestAnimationFrame(step);
  };
  step();
}

// The end screen is large, so it's split out of the main bundle. Fetched when a game starts rather than when it
// ends: each deploy replaces the file, so a page opened before one could no longer get it. A failed load is not
// kept, so the next call retries.
const importFinale = () => import('./finale');
let finaleModule: ReturnType<typeof importFinale> | null = null;
function loadFinale() {
  finaleModule ??= importFinale().catch(error => {
    finaleModule = null;
    throw error;
  });
  return finaleModule;
}

export function startPractice(): void {
  const start = document.getElementById('practice-start');
  const root = document.getElementById('practice-game');
  const startHints = document.getElementById('practice-start-hints') as HTMLInputElement | null;
  if (!start || !root) return;
  const newButtons = Array.from(document.querySelectorAll<HTMLElement>('.nav-new-practice'));
  const selects = Array.from(start.querySelectorAll<HTMLSelectElement>('select[data-bot]'));

  let s: Session;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | null = null;
  /** Has anyone moved since the page loaded or the game began? A finished game that's reopened gets no confetti. */
  let played = false;
  const screen: Screen = {
    holding: false, talk: { ...NOTHING }, hint: null, autoHints: store.get(HINTS_KEY) === 'on', newestFirst: store.get(NEWEST_FIRST_KEY) === 'true',
    notice: null, confirmingNew: false, settling: false, dealing: false, peeked: false, moved: null, just: null, report: null, review: null,
  };

  const draw = () => {
    // Redrawing replaces the buttons, so put keyboard focus back where it was.
    const focused = document.activeElement instanceof HTMLElement && root.contains(document.activeElement)
      ? document.activeElement.dataset : null;
    root.innerHTML = gameHtml(s, screen);
    Object.assign(screen, { moved: null, just: null }); // so the next redraw doesn't replay the animations
    root.querySelectorAll<HTMLElement>('[data-from]').forEach(countUp);
    if (focused?.do) {
      const same = root.querySelector<HTMLElement>(`[data-do="${focused.do}"][data-arg="${focused.arg ?? ''}"]`)
        ?? root.querySelector<HTMLElement>('.pt-panel button, .pt-hand button');
      same?.focus({ preventScroll: true });
    }
  };

  const wait = (ms: number, then: () => void) => {
    clearTimeout(timer);
    pending = () => { clearTimeout(timer); pending = null; then(); };
    timer = setTimeout(pending, ms);
  };

  /** Draw, then arrange whatever happens next without me. */
  const carryOn = () => {
    clearTimeout(timer);
    pending = null;
    if (screen.holding) {
      store.set(SAVE_KEY, save(s));
      draw();
      wait(PACE.trick, () => { screen.holding = false; screen.just = 'trick'; carryOn(); });
      return;
    }
    if (screen.dealing) {
      store.set(SAVE_KEY, save(s));
      draw();
      wait(PACE.deal, () => { screen.dealing = false; carryOn(); });
      return;
    }
    if (screen.settling) {
      store.set(SAVE_KEY, save(s));
      draw();
      wait(PACE.settle, () => { screen.settling = false; carryOn(); });
      return;
    }
    // The bots swap cards at once: nobody learns anything from watching, and my own pick and table talk needn't wait.
    let d = nextDecision(s.hand);
    while (d && d.seat !== s.me && (d.kind === 'pass' || d.kind === 'discard')) {
      botMove(s);
      d = nextDecision(s.hand);
    }
    store.set(SAVE_KEY, save(s));
    if (!d) {
      screen.just = 'hand';
      draw();
      lookOver();
      if (s.game.isGameComplete()) wait(PACE.finale, () => void showFinale(played));
      return;
    }
    const forced = onlyMove(s);
    if (d.seat === s.me && !forced) {
      if (screen.autoHints && !screen.hint) giveHint();
      draw();
      return;
    }
    draw();
    const talked = s.hand.talk.length > 0 && s.hand.trick.length === 0 && s.hand.tricks.length === 0;
    wait(talked ? PACE.talk : d.kind === 'card' ? PACE.card : d.kind === 'bid' || d.kind === 'trump' ? PACE.bid : PACE.other, () => {
      moved(() => (forced ? submit(s, forced) : botMove(s)));
    });
  };

  const moved = (move: () => void) => {
    const before = s.hand.tricks.length;
    const was = nextDecision(s.hand);
    played = true;
    move();
    // Let a bot's trump call sink in, and the last bot's bid before asking me anything.
    const others = was !== null && was.seat !== s.me;
    const asksMe = myDecision(s) !== null && !onlyMove(s);
    Object.assign(screen, {
      talk: { ...NOTHING }, hint: null, notice: null, report: screen.report === 'menu' ? 'menu' : null, holding: s.hand.tricks.length > before,
      settling: others && (was.kind === 'trump' || (was.kind === 'bid' && asksMe)), moved: was?.seat ?? null,
    });
    carryOn();
  };
  const mine = (action: Action) => moved(() => submit(s, action));

  const giveHint = () => {
    const d = myDecision(s);
    if (!d) return;
    screen.hint = hint(d, myView(s), s.game.getScores());
    if (s.log && !s.log.hints.some(h => h.at === s.log!.actions.length)) {
      s.log.hints.push({ at: s.log.actions.length, ...screen.hint });
      store.set(SAVE_KEY, save(s));
    }
  };

  /** Show the next hand being dealt. Without motion there's nothing to wait for. */
  const showDeal = () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    Object.assign(screen, { dealing: true, just: 'deal' });
  };

  const begin = (session: Session, fresh = true) => {
    loadFinale().catch(() => { /* retried when the game ends */ });
    s = session;
    played = false;
    Object.assign(screen, { holding: false, talk: { ...NOTHING }, hint: null, notice: null, confirmingNew: false, settling: false, dealing: false, peeked: false, moved: null, just: null, report: null, review: null });
    if (fresh) showDeal();
    start.hidden = true;
    root.hidden = false;
    for (const b of newButtons) b.classList.remove('hidden');
    carryOn();
  };

  /** The end of the game, over everything. */
  const showFinale = async (celebrate: boolean) => {
    const ended = s;
    try {
      const { finaleHtml, rain } = await loadFinale();
      // Unless I've gone on to something else.
      if (s !== ended || root.hidden || screen.review?.open || screen.confirmingNew || finale.open) return;
      finale.innerHTML = finaleHtml(s);
      finale.classList.toggle('lost', s.game.getWinner() !== teamOf(s.me));
      root.after(finale);
      finale.showModal();
      finale.scrollTop = 0;
      opened = Date.now();
      if (!celebrate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (finale.classList.contains('lost')) rain(finale); else createConfettiEffect(finale);
    } catch (error) {
      console.error('Could not show the end of the game:', error);
    }
  };
  const finale = document.createElement('dialog');
  finale.className = 'pt-end';
  finale.setAttribute('aria-labelledby', 'pt-end-title');
  let opened = 0;
  finale.addEventListener('close', () => { finale.innerHTML = ''; }); // and with it the confetti
  finale.addEventListener('click', e => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-do]') : null;
    if (!el || Date.now() - opened < 400) return; // a tap meant for the table
    finale.close();
    if (el.dataset.do !== 'close') press(el.dataset.do!, '');
  });

  /** Judge my choices and then the bots', in short bursts, so the screen never freezes. */
  const lookOver = () => {
    const { log } = s;
    if (!log || screen.review || nextDecision(s.hand)) return;
    const todo = choices(log, s.me);
    const bots = [1, 2, 3, 4].filter(seat => seat !== s.me).flatMap(seat => choices(log, seat));
    const review: Review = { open: false, step: null, items: [], total: todo.length, bots: [], botsTotal: bots.length, perfect: withEveryCardShowing(log) };
    screen.review = review;
    let work: ReturnType<typeof judging> | null = null;
    const next = () => {
      if (screen.review !== review) return; // moved on to another hand
      const end = performance.now() + 12;
      while (performance.now() < end) {
        if (!work) {
          const at = todo.shift() ?? bots.shift();
          if (at === undefined) { if (review.open) draw(); return; }
          work = judging(log, at);
        }
        const step = work.next();
        if (step.done) {
          const mine = step.value.seat === s.me;
          (mine ? review.items : review.bots).push(step.value);
          work = null;
          if (mine && todo.length === 0) draw(); // the prompt can show now
        }
      }
      setTimeout(next, 10);
    };
    setTimeout(next, 300);
  };

  const copyReport = async () => {
    const text = reportText(s);
    try {
      await navigator.clipboard.writeText(text);
      screen.report = 'copied';
    } catch {
      screen.report = { text };
    }
    draw();
    root.querySelector<HTMLTextAreaElement>('#pt-report')?.select();
  };

  let lastTap = 0;
  const tapCard = (card: number) => {
    // One tap commits. In clubs my lead follows straight after giving up a card, so don't let a double tap play it.
    if (Date.now() - lastTap < 400) return;
    const d = myDecision(s);
    if (!d || !('cards' in d)) return;
    if (!d.cards.includes(card)) {
      const led = SUIT_OF[s.hand.trump!][s.hand.trick[0].card];
      screen.notice = `You have to follow suit: play a ${SUIT_WORDS[led].slice(0, -1)}.`;
      draw();
    } else {
      lastTap = Date.now();
      mine({ kind: d.kind, card });
    }
  };

  const press = (what: string, arg: string) => {
    const kind = myDecision(s)?.kind;
    switch (what) {
      case 'skip': pending?.(); return;
      case 'card': if (!screen.holding && !screen.confirmingNew) tapCard(Number(arg)); return;
      case 'more': screen.report = screen.report ? null : 'menu'; draw(); return;
      case 'report': void copyReport(); return;
      case 'next': dealNext(s); Object.assign(screen, { peeked: false, report: null, review: null }); showDeal(); carryOn(); return;
      case 'review': case 'step':
        lookOver();
        if (!screen.review) return;
        Object.assign(screen.review, { open: true, step: what === 'review' ? null : Math.min(Math.max(Number(arg), 0), s.log!.actions.length) });
        draw();
        return;
      case 'review-close': if (screen.review) screen.review.open = false; draw(); return;
      case 'order': screen.newestFirst = !screen.newestFirst; store.set(NEWEST_FIRST_KEY, String(screen.newestFirst)); draw(); return;
      case 'summary': pending = null; clearTimeout(timer); void showFinale(false); return;
      case 'peek': screen.peeked = true; draw(); return;
      case 'again': begin(newSession(Math.random, readChoices(store.get(BOTS_KEY)))); return;
      case 'setup': setUp(); return;
      case 'new':
        if (s.game.isGameComplete()) { setUp(); return; }
        clearTimeout(timer);
        pending = null;
        screen.confirmingNew = true;
        draw();
        return;
      case 'keep': screen.confirmingNew = false; carryOn(); return;
      case 'hint': giveHint(); draw(); return;
      case 'stop': {
        const k = arg as keyof Talk;
        screen.talk = { ...screen.talk, [k]: (screen.talk[k] + 1) % (k === 'on' ? 3 : k === 'longOn' ? 2 : 5) };
        draw();
        return;
      }
      case 'clear': screen.talk = { ...NOTHING }; draw(); return;
      case 'finish':
        played = true;
        while (nextDecision(s.hand)) botMove(s);
        screen.holding = false;
        carryOn();
        return;
    }
    // The rest answer the question being asked; ignore a late tap on an old one.
    if (kind === 'bid' && what === 'bid') mine({ kind, level: arg === '' ? null : Number(arg) });
    else if (kind === 'trump' && what === 'trump') mine({ kind, trump: Number(arg) });
    else if (kind === 'talk' && what === 'talk') mine({ kind, talk: sayonara(s.hand, s.me) ? announce(myView(s).hand, s.hand.trump!) : screen.talk });
    else if (kind === 'defend' && what === 'ask') mine({ kind, choice: 'ask', tricks: Number(arg) });
    else if (kind === 'defend' && what === 'defend') mine({ kind, choice: arg === 'fold' ? 'fold' : 'play' });
    else if (kind === 'grant' && what === 'grant') mine({ kind, yes: arg === 'yes' });
    else if (kind === 'refused' && what === 'refused') mine({ kind, choice: arg === 'fold' || arg === 'ask' ? arg : 'play' });
  };

  const closeMenu = (redraw = true) => {
    if (!screen.report || root.hidden) return;
    screen.report = null;
    if (redraw) draw();
  };
  document.addEventListener('click', e => {
    // Taps on the game's own buttons are dealt with below, and may have replaced what was tapped.
    if (e.target instanceof Element && e.target.isConnected && !e.target.closest('.pt-more, [data-do]')) closeMenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
  root.addEventListener('click', e => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-do]') : null;
    if (!el) return;
    if (!el.closest('.pt-more')) closeMenu(el.dataset.do !== 'auto-hints'); // redrawing would lose the checkbox's change
    if (el.dataset.do === 'auto-hints') return; // handled as a change
    press(el.dataset.do!, el.dataset.arg ?? '');
  });
  const setAutoHints = (on: boolean) => { screen.autoHints = on; store.set(HINTS_KEY, on ? 'on' : 'off'); };
  root.addEventListener('change', e => {
    if (!(e.target instanceof HTMLInputElement) || e.target.dataset.do !== 'auto-hints') return;
    setAutoHints(e.target.checked);
    draw(); // this turn's hint stays, and so does the checkbox, in case that was a slip
  });

  /** The setup screen. The game in progress stays saved until the new one is dealt. */
  const setUp = () => {
    clearTimeout(timer);
    pending = null;
    const choices = readChoices(store.get(BOTS_KEY));
    for (const el of selects) el.value = choices[Number(el.dataset.bot)][el.dataset.trait as 'skill' | 'style'];
    if (startHints) startHints.checked = screen.autoHints;
    root.hidden = true;
    start.hidden = false;
    for (const b of newButtons) b.classList.add('hidden');
  };

  for (const b of newButtons) {
    b.addEventListener('click', () => {
      document.getElementById('mobile-menu')?.classList.add('hidden');
      press('new', '');
      root.querySelector('.pt-panel')?.scrollIntoView({ block: 'nearest' }); // where it asks if I'm sure
    });
  }
  document.getElementById('practice-surprise')?.addEventListener('click', () => {
    for (const el of selects) el.value = 'surprise';
  });
  document.getElementById('practice-start-btn')?.addEventListener('click', () => {
    const choices = readChoices(null);
    for (const el of selects) Object.assign(choices[Number(el.dataset.bot)], { [el.dataset.trait!]: el.value });
    store.set(BOTS_KEY, JSON.stringify(choices));
    if (startHints) setAutoHints(startHints.checked);
    begin(newSession(Math.random, choices));
  });

  const saved = restore(store.get(SAVE_KEY));
  if (saved) begin(saved, false);
  else setUp();
}
