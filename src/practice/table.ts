// Who sits at the practice table: each bot has a skill (how well it plays) and a style (how it likes to
// play). They are independent, so a cautious expert and a bold beginner both make sense.

/* eslint-disable no-unused-vars -- the base rule misreads parameter names in function types */
import { heuristicPlayer, type CardPlayer } from '../sim/cardplay';
import { SUIT_OF, legalPlays, type Rng } from '../sim/cards';
import type { Bot } from '../sim/bots';
import { PERSONALITIES } from '../sim/personalities';
import { expertPlayer } from '../sim/solver';
import { TUNED, type Strategy } from '../sim/strategy';

interface Skill {
  label: string;
  /** Standard deviation, in tricks, of misjudging a hand. */
  noise: number;
  /** Added to every bid's value. Whoever overrates their hand wins the auction, so a poor judge should hold back. */
  bidding: number;
  strategy: Strategy;
  cards: (rng: Rng) => CardPlayer;
}

/** Forgets what has been played, and sometimes just throws a card. */
const beginnerPlayer = (rng: Rng): CardPlayer => view => {
  if (rng() < 0.1) {
    const led = view.trick.length ? SUIT_OF[view.trump][view.trick[0].card] : null;
    const legal = legalPlays(view.hand, led, view.trump);
    return legal[Math.floor(rng() * legal.length)];
  }
  const seen = new Uint8Array(24);
  for (const c of view.hand) seen[c] = 1;
  for (const t of view.trick) seen[t.card] = 1;
  return heuristicPlayer({ ...view, seen, voids: view.voids.map(() => new Uint8Array(4)) });
};

/** Match results between the levels are in docs/bot-strategy.md. */
export const SKILLS = {
  beginner: { label: 'Beginner', noise: 0.45, bidding: 0, strategy: { ...TUNED, useScore: false, noBower: 0 }, cards: beginnerPlayer },
  regular: { label: 'Regular', noise: 0.35, bidding: -0.1, strategy: TUNED, cards: () => heuristicPlayer },
  expert: { label: 'Expert', noise: 0.05, bidding: 0, strategy: TUNED, cards: rng => expertPlayer(40, rng) },
} satisfies Record<string, Skill>;
export type SkillName = keyof typeof SKILLS;

/**
 * `traits` names an entry in PERSONALITIES; the wildcard draws a new one every hand. `calls` is how often they stay
 * after being refused (see Personality). Only bots at this table do: hints and the award simulator never do.
 */
export const STYLES = {
  balanced: { label: 'Balanced', about: 'even-tempered', traits: 'steady', calls: 0.3 },
  cautious: { label: 'Cautious', about: 'cautious', traits: 'cautious', calls: 0.15 },
  aggressive: { label: 'Aggressive', about: 'aggressive', traits: 'bold', calls: 0.4 },
  stubborn: { label: 'Stubborn', about: 'stubborn', traits: 'stubborn', calls: 0.4 },
  dreamer: { label: 'Moon chaser', about: 'moon-chasing', traits: 'moonshooter', calls: 0.3 },
  wildcard: { label: 'Wildcard', about: 'unpredictable', traits: null, calls: 0 },
} satisfies Record<string, { label: string; about: string; traits: string | null; calls: number }>;
export type StyleName = keyof typeof STYLES;

export interface Player { skill: SkillName; style: StyleName }
/** What the setup screen asks for; "surprise" is drawn when the game starts. */
export interface Choice { skill: SkillName | 'surprise'; style: StyleName | 'surprise' }
/** Partner, then the opponents on my left and right. */
export type Choices = [Choice, Choice, Choice];

export const DEFAULT_CHOICES: Choices = [
  { skill: 'regular', style: 'balanced' }, { skill: 'regular', style: 'balanced' }, { skill: 'regular', style: 'balanced' },
];

const pick = <T>(from: T[], rng: Rng): T => from[Math.floor(rng() * from.length)];
const skillNames = Object.keys(SKILLS) as SkillName[];
const styleNames = Object.keys(STYLES) as StyleName[];

export const drawPlayer = (c: Choice, rng: Rng): Player => ({
  skill: c.skill === 'surprise' ? pick(skillNames, rng) : c.skill,
  style: c.style === 'surprise' ? pick(styleNames, rng) : c.style,
});

/** The style a player brings to one hand. */
export const moodFor = (p: Player, rng: Rng): StyleName =>
  (p.style === 'wildcard' ? pick(styleNames.filter(s => s !== 'wildcard'), rng) : p.style);

export function makeBot(p: Player, mood: StyleName, rng: Rng): Bot {
  const skill: Skill = SKILLS[p.skill];
  const traits = PERSONALITIES[STYLES[mood].traits ?? 'steady'];
  return { strategy: skill.strategy, personality: { ...traits, calls: STYLES[mood].calls, noise: skill.noise, bidding: traits.bidding + skill.bidding }, cards: skill.cards(rng) };
}

/** "cautious expert" */
export const traitsOf = (p: Player): string => `${STYLES[p.style].about} ${p.skill}`;

/** "a cautious expert" */
export const describePlayer = (p: Player): string => `${/^[aeiou]/.test(traitsOf(p)) ? 'an' : 'a'} ${traitsOf(p)}`;

export const isPlayer = (p: unknown): p is Player => {
  const q = p as Player | null;
  return !!q && Object.hasOwn(SKILLS, q.skill) && Object.hasOwn(STYLES, q.style);
};

/** Saved choices, or the defaults if they can't be read. */
export function readChoices(json: string | null): Choices {
  try {
    const raw = JSON.parse(json ?? '');
    const ok = (c: Choice) => (c.skill === 'surprise' || Object.hasOwn(SKILLS, c.skill))
      && (c.style === 'surprise' || Object.hasOwn(STYLES, c.style));
    if (Array.isArray(raw) && raw.length === 3 && raw.every(ok)) return raw as Choices;
  } catch { /* fall through */ }
  return DEFAULT_CHOICES.map(c => ({ ...c })) as Choices;
}
