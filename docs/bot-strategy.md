# How the Pepper bots play, and what they say about the awards

`src/sim/` plays real Pepper: it deals 24 cards, runs the auction, exchanges cards, negotiates, and
plays out every trick. Results go through the app's own `GameManager`, so scoring and game end are
production code. This page covers the strategy, how it was found, and what it implies for awards.

```bash
npm run sim:awards                                   # award report (about 20 seconds)
npm run sim:awards -- --table cautious --series 0    # a different kind of table, games only
npm run sim:match -- '{"stay":[2,2,1.5,1.5,1]}'      # does a strategy change win?
```

## Rules the bots assume

The written rules leave these open. If your table does it differently, tell the bots, because each
affects the numbers:

- The card exchange happens **before** negotiation, so the bidder knows their final hand when asked for
  free tricks.
- Defenders announce honest stops, to the nearest half, and decide on the total.
- A granted ask ends the hand. After a refusal, defenders may still play or fold.
- A tie at 42 or more plays on with normal bidding.

## The heuristics

### Valuing a hand (bidder)

Count expected tricks for the trump you would call:

| Holding | Before the exchange | Final six |
| :-- | --: | --: |
| Start from | 0.7 (partner's card) | -1.75 |
| Right bower | 1.55 | 2.15 |
| Left bower | 1.15 | 1.5 |
| Trump ace / king / queen | 0.9 / 0.8 / 0.7 | 1.1 / 0.9 / 0.8 |
| Trump 10 or 9 | 0.7 | 0.7 |
| Side ace (with its king) | 0.7 (1.1) | 0.95 (1.3) |
| Side king, guarded | 0.25 | 0.3 |
| Side void | 0.2 | 0.5 |

No trump has its own weights: roughly 0.9 per ace, 0.65 more for ace-king (`evaluate.ts`).

These are regression fits, rounded. Before the exchange they explain about a third of the variation in
tricks; most of the rest is partner's card and where the opponents' cards lie. With the final six they
explain about two thirds.

### Bidding

| Bid | Minimum, trump suit | Judged on |
| :-- | --: | :-- |
| 4 | 3.85 | value before the exchange |
| 5 | 4.75 | value before the exchange |
| 6 | 5.75 | value before the exchange |
| Moon | 5.0 | your six **as they stand** ("final six" column) |
| Double moon | 5.75 | your six as they stand |

Average gain over passing, in net points (us minus them), as opening bidder with a non-club suit:

| Value | 4 | 5 | 6 | | Standing | 5 | Moon | Double |
| --: | --: | --: | --: | :-: | --: | --: | --: | --: |
| 3.75 | 0.0 | -1.5 | -5.1 | | 4.75 | 3.8 | 3.7 | -3.3 |
| 4.0 | 0.4 | -0.8 | -4.5 | | 5.0 | 4.0 | 4.5 | 1.3 |
| 4.5 | 1.1 | 0.6 | -2.7 | | 5.25 | 4.3 | 6.4 | 4.6 |
| 4.75 | 1.4 | 1.3 | -1.6 | | 5.5 | 4.3 | 7.1 | 3.8 |
| 5.0 | 1.9 | 2.9 | 0.4 | | 5.75 | 4.1 | 7.2 | 14.4 |

- **Don't raise partner without the hand for it.** Raising their 5 to 6 on a value of 4.5 costs 5 points.
- **Do compete with opponents.** Take a 5 over their 4 from 4.45, and a 6 over their 5 from 4.85.
- **A 6 is almost only a competing bid.** Hands good enough to open 6 are better off shooting a moon,
  which is the "Reeks of Weakness" joke, confirmed.
- **Strong hands love clubs.** Defenders can't fold, so a strong club hand gains 1-5 points more than
  the same hand in another suit.
- **No trump is underrated.** It is hard to defend, so it wins close calls against a suit.
- **Play to the score.** Bid about half a trick lighter when the opponents are one bid from winning, and
  never bid more than you need to win. Together with "never fold away the game", worth 1.5 points of win rate.

### The exchange

- Partner passes a bower or the trump ace, then a side ace, then their best other trump.
- Bidder discards the lowest card of their **shortest** side suit, to create a void.

### Defending

Count stops, then add your partner's:

| Holding | Stops |
| :-- | --: |
| Right bower (with left) | 1.55 (2.6) |
| Left bower, guarded (bare) | 1.4 (0.2) |
| Trump ace with two more (one more) | 1.4 (0.4) |
| Any other three trumps | 0.6 |
| Side ace, alone / 2 / 3 / 4 long | 0.4 / 0.35 / 0.25 / 0.15 |
| Against no trump: ace / guarded king | 1 / 0.45 |

| Against | Play with | Otherwise |
| :-- | --: | :-- |
| 4 | 1.5 | 1: ask for two, and play if refused. 0.5: ask for one, fold if refused. |
| 5 | 1.5 | 0.5 or more: ask for one, fold if refused |
| 6 | 1 | fold |
| Moon | 1.5 (2 against no trump) | fold |
| Double moon | 1 (1.5 against no trump) | fold |

Average net points for defenders who **play**, against a trump suit (folding costs exactly the bid):

| Stops | 4 (fold: -4) | 5 (fold: -5) | 6 (fold: -6) | Moon (fold: -7) |
| --: | --: | --: | --: | --: |
| 0.5 | -4.6 | -7.4 | -7.3 | -13.0 |
| 1 | -3.8 | -5.7 | -2.9 | -9.2 |
| 1.5 | -1.6 | -0.5 | +5.5 | +7.6 |
| 2 | 0.0 | +1.7 | +7.5 | +14.0 |

Bidders grant two tricks when their final hand is worth 4 or less, and one trick at 4.25 or less.

The double moon line is deliberately *not* the best reply to an honest bidder. At 1.5 or 2 stops
required, bots started bluffing double moons and profiting.

### Playing the cards

- **Bidder:** lead trump from the top while you hold the highest one out. Then run side winners from
  the longest suit, and give up losers while you still have a trump to get back in.
- **Defenders:** win as cheaply as possible, never beat partner needlessly, cash winners the bidder must
  follow to, and hang on to guarded kings.

## How we got here

Strategies were compared on duplicate deals: each sequence of cards is played twice with the teams
swapped. Each round's win rate is against the round before, so they don't add up.

| Round | What was wrong | Fix | Win rate |
| :-- | :-- | :-- | --: |
| 0 | - | An experienced player's guess: bid what you count, defend with 2-2.5 stops | - |
| 1 | Defenders folded far too often | Play with 1.5 stops | 57% |
| 2 | Bidding too timid | Lower the bar for a 5, compete over opponents | 55% |
| 3 | No trump undervalued | Prefer it in close calls | 51% |
| 4 | Defenders let double moons through | Defend them with fewer stops | 54% |
| 5 | Bidders hadn't reacted to that | Demand more for a double moon | 54% |
| 6 | Moons judged on *average* tricks | Judge them on the six cards as they stand | 50.3% |
| 7 | Small tuning steps got stuck, and overfit to honest bidders | Set thresholds from break-even tables | 52% |
| 8 | No-trump stops overrated; asks carried no threat | Separate no-trump bar; play with 1 stop if refused | 51% |

The result beats the round 0 guess in **about two games out of three**. Further single changes to the
thresholds all came out neutral (within 0.3 points) or worse.

Two ideas failed. Raising partner's 5 on general principle lost badly. A bonus for calling clubs when
strong made no difference, because the hand's own value already picks the right moments.

**How good is it?**

- *Card play:* defenders averaged 1.70 tricks with these rules and 1.67 when all three players were a
  sampling expert, over 4,000 hands. That is close enough that better card play would not move the awards.
- *Defense decisions:* an earlier version was within 0.1 points per hand of a bot that simulates every option.
- *Bidding:* the simulating bot still finds about 0.3 points per hand, so there is some room left.

## How real is this?

Bots aren't your friends. Temperament moves award rates more than strategy does, so
`personalities.ts` has several, and the default `mixed` table draws four at random. It leans cautious,
since the tuned strategy bids and defends harder than people usually do. **The mix is an educated guess, not a
fit to real games.** The report prints how the table played; compare that with your own games:

| Table | Hands | 4 / 5 / 6 / moon / double | Folded | Bidders set |
| :-- | --: | :-- | --: | --: |
| cautious | 18.7 | 46 / 43 / 6 / 4 / 1 % | 50% | 16% |
| **mixed** | 19.9 | 31 / 46 / 10 / 10 / 3 % | 38% | 25% |
| steady | 21.2 | 22 / 50 / 13 / 12 / 3 % | 31% | 29% |
| bold | 26.0 | 5 / 38 / 24 / 23 / 10 % | 22% | 45% |

## What it says about the awards

How often someone *earns* each award, at three tables (10,000 games or 4,000 series each).

### Too easy at every table

| Award | Cautious | Mixed | Steady | Cutoff now | Alternatives (mixed table) |
| :-- | --: | --: | --: | :-- | :-- |
| Trump Master | 100% | 99% | 99% | 3 suited bids | 6 bids: 59%, 7 bids: 38%. Better: also require a success rate |
| Bid Royalty | 76% | 81% | 78% | 3 bids, untied | 3 is always met; 8 bids: 41% before ties |
| Overreaching | 49% | 76% | 86% | 2 failed bids | 3: 42%, 4: 21% |
| Series MVP | 97% | 98% | 98% | net above 0 | Fine if you want an MVP every series; 50 points: 45% |
| Big Talker | 69% | 91% | 97% | 3 failed bids | 5: 57%, 6: 41% |
| Pepper Perfect | 85% | 83% | 80% | 1 pepper set | 3: 22% |
| Streak Masters | 79% | 83% | 83% | 4 hands, untied | 6: 48%, 8: 13%, before ties |
| Punching Bag | 77% | 78% | 82% | 2 shutouts | 4: 26%, or fix the clubs issue below |

### Rare at every table

| Award | Cautious | Mixed | Steady | Cutoff now | Note |
| :-- | --: | --: | --: | :-- | :-- |
| Brick Wall | 2% | 3% | 2% | all 6 tricks | Rare as intended; 5 tricks: 19% |
| Honeypot | 2% | 2% | 3% | 2 Big Fours | 1 would be 39%, so 2 seems right for a showcase award |
| Remember the Time | 1% | 4% | 6% | 30-point comeback | 25: 8%, 20: 14% |
| Great Minds | 3% | 4% | 6% | 3 calls each | 2: 24% |

### Depends on who is playing

Settle these with real games, not bots: Helping Hand (15% / 5% / 0.4%), Playing it Safe (9 / 3 / 1), Bid
Specialists (78 / 47 / 32), Defensive Fortress (12 / 39 / 53), Shoot for the Moons (4 / 24 / 32), Moonshot
(23 / 66 / 84), Bid Bullies (35 / 68 / 81), and Feast or Famine (1 / 20 / 25).

### Two mismatches between rule and description

- **Punching Bag** is for defenders shut out on hands that "could have been folded/negotiated instead",
  but the code also counts clubs, which can't be folded. Clubs are 48% of the shutouts it counts. Excluding
  them, it would be earned in 43% of series rather than 76% (a separate 4,000-series run).
- **Suit Specialist** says "min. 4 bids in that suit" but requires 5. Its stat line still uses 4, so the
  card can quote a different suit than the one that earned the award.

## Changing things

- Thresholds live in `TUNED` (`src/sim/strategy.ts`), temperaments in `personalities.ts`.
- When an award's rule changes, update its entry in `METRICS` (`src/sim/awardReport.ts`). A unit test
  compares the two over simulated games and fails if they drift.
- `src/sim/solver.ts` is an exact trick solver for grading card play. It is too slow for bulk simulation.
