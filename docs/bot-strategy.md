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

The card exchange happens **before** negotiation, so the bidder knows their final hand when asked for free
tricks (confirmed, and now stated in the rules). The written rules leave these open; if your table does it
differently, tell the bots, because each affects the numbers:

- Defenders announce honest stops and decide on the total.
- A granted ask ends the hand. After a refusal, defenders may still play or fold.
- A tie at 42 or more plays on with normal bidding.

## The heuristics

### Valuing a hand (bidder)

Count expected tricks for the trump you would call:

| Holding | Before the exchange | Final six |
| :-- | --: | --: |
| Start: neither bower | 0 (partner's card included) | -2.4 |
| Start: left / right / both | 0.6 / 1.0 / 1.7 | -1.75 / -1.6 / 0 |
| Each trump, bowers included | 0.9 | about 1 |
| Trump ace / king, extra | 0.2 / 0.1 | 0.4 / 0.1 |
| Fourth trump / fifth trump, less | 0.2 / 0.3 | 0.3 / 0.55 |
| Side ace (with its king) | 0.7 to 1.1 (0.3 more) | 0.95 (0.25 more) |
| Side king, guarded | 0.25 | 0.35 |
| Side void | 0.15 | 0.5 |

**A missing right bower cancels a trump.** Bill's rule of thumb, and the fit agrees: with the same number of
trumps, holding the right instead of neither bower is worth one trick. A bower you don't hold is with an opponent
two times in three.

**No trump** starts at 1.75. An ace adds 0.8 alone or 1.45 in a suit of three, 2.35 in four and 3.1 in five, because the small
cards behind it win once the suit is led out. The king under it adds 0.6 to 0.85 more.

**Never call a suit without a bower** (`noBower`), unless it's a forced pepper bid or the other team is one bid from
winning. Average net points for a hand with no bower and an ace-high suit, by what it bids:

| Ace-high suit of | Other aces | 4 in the suit | 5 in the suit | 4 in no trump | 5 in no trump |
| :-- | --: | --: | --: | --: | --: |
| 3 | 1 | 0.0 | -3.0 | 1.9 | 0.1 |
| 3 | 2 | 1.7 | -0.4 | 4.9 | 3.7 |
| 4 | 0 | 0.3 | -3.3 | 2.1 | -0.2 |
| 4 | 1 | 2.7 | 0.8 | 5.7 | 5.2 |

The rule isn't free: it costs about 0.25 points of win rate. The exception it misses is four small trumps with a side
ace, where a 4 gains 2.3 on average. Bill
wouldn't bid it either, so only the aggressive personality does (`gambler`).

These are regression fits, rounded. Before the exchange they explain about a third of the variation in
tricks; most of the rest is partner's card and where the opponents' cards lie. With the final six they
explain about two thirds.

### After a refusal

Folding is right on average: from 164,000 refusals at 10-10, staying cost 0.7-2.2 points on a 4 and 2.2-3.6 on a 5. But if nobody
ever stays, a bidder can refuse on any hand for free. So the bots in practice mode stay some of the time (`calls` in `table.ts`,
`callsBluff`): with 1¾ stops on a 4, 15% (cautious), 30% (balanced, moon chaser) or 40% (aggressive, stubborn), less with
fewer stops, and half as often on a 5. Hints and the award simulator never do.

What a bidder nets by refusing a request for two on a 4, by how many tricks their final hand is worth (agreeing nets 2):

| Holds | Nobody stays | 30% | Set at 30% |
| :-- | --: | --: | --: |
| under 3 | 4 | 2.3 | 14% |
| 3.5 | 4 | 2.7 | 10% |
| 4 | 4 | 3.6 | 2% |
| 5 or more | 4 | 4.4 | 0% |

### Bidding

| Bid | Minimum, trump suit | Judged on |
| :-- | --: | :-- |
| 4 | 4.0 | value before the exchange |
| 5 | 4.85 | value before the exchange |
| 6 | 6.0 | value before the exchange |
| Moon | 5.0 | your six **as they stand** ("final six" column) |
| Double moon | 5.75 | your six as they stand |

No trump differs for the moons: 4.7 for a moon and 5.45 for a double.

**Never bid 6 or more in a suit without the right bower** (`sixNeedsRight`), short of desperation. Those bids went set 70%
of the time and lost 3 points each. The rule costs nothing.

**Bids right at the bar are close calls.** 4s and 5s within 0.2 of it go set about one time in four, against 6-10% from
0.3 up (more in no trump). Right-king-nine of clubs with two bare side kings is worth exactly 4.0: a 4 gains 0.0 to 0.6 points
over passing, depending on the seat, and goes set 25-29% of the time. Raising the bar for suited 4s to 4.1 costs 0.2 points of win rate and
to 4.3 costs 0.9, and overall set rates don't fall, so the bar stays and the hint says it's close.

**Two trumps need 0.4 more** (`twoTrumps`). Such a hand is worth what it looks like, but passing it costs nothing, where passing
three or more trumps costs about a point. Right bower and 9 with an ace-10 on the side, and nothing else, loses 2 points on a 4.

**These bars are a little higher than the numbers alone suggest.** Lighter bids win slightly more games, because a made
5 is worth so much, but they go set far more often. Being careful costs about 1 point of win rate.

The tables from here to the exchange were measured before rounds 11 and 12 changed how hands are valued, so read them as
approximate. Average gain over passing, in net points (us minus them), as opening bidder with a non-club suit:

| Value | 4 | 5 | 6 | | Standing | 5 | Moon | Double |
| --: | --: | --: | --: | :-: | --: | --: | --: | --: |
| 3.75 | 0.0 | -1.5 | -5.1 | | 4.75 | 3.8 | 3.7 | -3.3 |
| 4.0 | 0.4 | -0.8 | -4.5 | | 5.0 | 4.0 | 4.5 | 1.3 |
| 4.5 | 1.1 | 0.6 | -2.7 | | 5.25 | 4.3 | 6.4 | 4.6 |
| 4.75 | 1.4 | 1.3 | -1.6 | | 5.5 | 4.3 | 7.1 | 3.8 |
| 5.0 | 1.9 | 2.9 | 0.4 | | 5.75 | 4.1 | 7.2 | 14.4 |

- **Don't raise partner without the hand for it.** Raising their 5 to 6 on a value of 4.5 costs 5 points.
- **Do compete with opponents.** Take a 5 over their 4 from 4.65, and a 6 over their 5 from 5.3.
- **With a trump suit, a 6 is a competing bid.** Hands good enough to open 6 do at least as well as a moon,
  which is the "Reeks of Weakness" joke, confirmed. The next section covers when a 6 is right.
- **Strong hands love clubs.** Defenders can't fold, so a strong club hand gains 1-5 points more than
  the same hand in another suit.
- **No trump is underrated.** It is hard to defend, so it wins close calls against a suit. The steady bots
  now call it on 32% of hands, up from 15% before round 11.
- **Play to the score.** Bid about a third of a trick lighter when the opponents are one bid from winning, and
  never bid more than you need to win. Together with "never fold away the game", worth 1.5 points of win rate.

### Near the end of the game

**A made bid can still lose.** With them at 41 one trick wins it, at 40 two, whatever you bid. So:

- **So never bid a 4 that lets them win by losing** (`allOrNothing`). Chance of winning at 27-41, first to speak, by hand value:

  | Value | Pass | 4 | 5 | Moon |
  | :-- | --: | --: | --: | --: |
  | 3.5 | 9.4% | 8.6% | 5.3% | 5.9% |
  | 4 | 8.8% | 8.7% | 7.5% | 8.6% |
  | 4.5 | 9.1% | 9.8% | 10.3% | 11.6% |
  | 5 | 8.4% | 12.3% | 16.3% | 18.3% |

  Below 4.4 (4.8 once partner has passed) or without a bower, pass. Above it bid what the hand must really do: a 5 at 40, a
  moon at 41, where a 5 needs every trick too. Worth 4 to 5 points of winning chance on a hand at 35-41 and 36-41, 1.5 at
  27-41 and 38-41, and under half a point with them at 40.
- **At 41 and well behind, a moon can beat a safe 5.** Right, left, king, queen of spades and king-jack of diamonds, chance of
  winning the game (rest of the game played out by bots):

  | Score (us-them) | 20-20 | 20-41 | 30-41 | 33-41 | 35-41 | 37-41 | 38-41 | 40-41 |
  | :-- | --: | --: | --: | --: | --: | --: | --: | --: |
  | 5 | 56% | 7% | 16% | 31% | 33% | 50% | 58% | 74% |
  | Moon | 52% | 8% | 29% | 37% | 31% | 31% | 32% | 32% |

  From 35 up a moon would win us the game, so they can't fold to it. At even scores, two or more side cards without the
  ace make a moon worse than a 5 (`moonLosers`).
- **No bower needs the full bar even when desperate.** King-10-9, a side ace and a side king at 36-41 wins 17% with a 4 and 21% with a pass.
- **Overbid to stop a winning 4, once partner is done.** Win chance passing / bidding 5, at 25 points, by hand value:

  | Their score | 2 | 3 | 3.5 | 4 | Bar (`lastFive`) |
  | :-- | :-: | :-: | :-: | :-: | --: |
  | 37 | 10 / 6 | 12 / 12 | 12 / 16 | 14 / 20 | 3.1 |
  | 38 | 0.5 / 1.7 | 1 / 6 | 2 / 11 | 3 / 15 | 2 |
  | 39 | 0.3 / 0.3 | 1 / 3 | 2 / 7 | 3 / 12 | 3 |
  | 40 | 0.3 / 0.1 | 1 / 2 | 2 / 4 | 2 / 7 | 3 |
  | 41 | 0.4 / 0.1 | 1 / 0.4 | 2 / 1 | 2 / 3 | 3.9, or 3 when we have 37+ |

  With partner still to bid, junk takes away their chance, so the bar is 4 (`suicideFive`).
- **Don't stop at a bid that only ties.** At 38-41 a made 4 is 42 to their 42 after one trick; a 5 wins (58% against 37%).
- **Defenders who need one trick stay on one stop less** (`oneToWin`), and nobody, beginners included, folds away the game.
- **The "big four"** (bid 4 on a huge hand with them at 40, so they stay for two tricks and get swept) works only if they
  bite. With right-left-ace-king and a side ace at 20-40, bidding last, a 4 wins 15% against these bots (a moon 20%), and 22%
  if they always stay. The same trap with a 5 does better, 26%. These bots mostly fold, so hints never suggest it.

### When to bid 6

1. **No trump.** Partner's card is less likely to help, so a moon is riskier. Standing at 4.75 to 5.5, a
   no-trump hand bids 6, not a moon (`noTrumpSix`). Average gain over passing, as opening bidder:

   | Standing, no trump | 5 | 6 | Moon | Double |
   | --: | --: | --: | --: | --: |
   | 4.5 | 3.4 | 2.2 | 3.8 | -4.4 |
   | 4.75 | 4.6 | 6.0 | 3.0 | -8.7 |
   | 5.0 | 4.7 | 6.0 | 5.0 | 1.3 |
   | 5.25 | 5.6 | 6.6 | 5.2 | 1.6 |

2. **The spiteful six,** over an opponent's 5. It pays from a value of about 5. The `spiteful` personality does
   it on half a trick less.
3. **The suicide six.** Their 5 would win the game, so go set on purpose and live to fight another day. It
   only works if the tricks they take while setting you don't win it for them anyway, so the hand needed
   depends on their score:

   | Their score | 37 | 38 | 39 | 40 | 41 |
   | :-- | --: | --: | --: | --: | --: |
   | Bid 6 with a value of | 3.5 | 4.0 | 4.4 | 4.7 | 4.9 |

   These sit about half a trick above break-even, which costs nothing measurable. The same trick works with a
   5 over a game-winning 4 (see "Near the end of the game"). A suicide *moon* over a game-winning 6 is nearly
   always wrong: defending the 6 gives better odds.

### The exchange

- Partner passes their best trump, always, even a nine ahead of a side ace. With no trump, their highest card.
  This is Bill's rule. Against passing a side ace first it is close to a tie: the bid is made 87.8% of the time
  instead of 87.2% (90.6% and 89.6% when the trump is the king), but the bidder takes 0.05 fewer tricks. It matters
  most when the bidder has only two trumps (88% and 77%). In whole games it scored 49.8% ± 0.1.
- Bidder discards the lowest card of their **shortest** side suit, to create a void.

### Defending

Each defender announces stops the way people do: "one on", "one off", or "long" for a doubtful one, as in "one
off and one long off" (`talk.ts`). Suits are never named. Bluffing is legal but nobody does it, since it fools
partner too, so bots are honest.

| Holding | Announced as | Counts as |
| :-- | :-- | --: |
| Right bower, guarded left, ace three deep, king four deep (trump) | one on, always (two for both bowers) | 1.5 |
| Shorter trump king or queen, ace with one | long on, or nothing | 0.5 |
| Side ace alone | one off, always | 0.5 |
| Side ace guarded, side king guarded | one off | 0.5 |
| Side ace three or four deep, side queen three deep | long off | 0.25 |
| Side king three deep | nothing (long off to a stubborn player) | 0.25 |
| No trump: ace up to three deep, king guarded | one stop | 1 |
| No trump: longer ace, king or queen three deep | one long stop | 0.5 |

"Guarded" is one card under it; from three cards on, count the suit ("three deep"). Bill counts a guarded king as a plain
stop, so the bots do too, although it takes a trick less often than an ace does. It costs them about 0.3 points of win rate.

**A sure on-suit stop always means play,** at every bid and for every temperament. Net points when one defender
holds it and partner has nothing in trump:

| Holding | Against 4 (fold: -4) | Against 5 (fold: -5) | Tricks taken against a 5 |
| :-- | --: | --: | --: |
| Right bower, alone | -2.0 | -1.6 | 1.2 |
| Right bower, one more | 0.0 | +1.5 | 1.6 |
| Left bower, one more | -0.5 | +0.9 | 1.5 |
| Ace three deep | +0.1 | +1.5 | 1.6 |
| King four deep | (too rare) | +5.4 | 2.2 |
| King three deep | -2.1 | -3.7 | 0.9 |
| Left bower, alone | -4.3 | -7.2 | 0.5 |

Side stops are worth much less, because the bidder ruffs: about 0.36 tricks for a lone ace, 0.30 with one more,
0.22 three deep and 0.10 four deep. So a lone ace is good enough to ask for a trick, not to stay.

| Against | Play with | Otherwise |
| :-- | --: | :-- |
| 4 | 2 (1.75 against no trump) | 1 or more: ask for two, then one if refused, then fold. 0.5: ask for one, then fold. |
| 5 | 2 (1.75 against no trump) | 0.5 or more: ask for one, fold if refused |
| 6 | 1.5 (2 against no trump) | fold |
| Moon | 1.5 (2.25 against no trump) | fold |
| Double moon | 1.5 (2.25 against no trump) | fold |

What staying gains over folding, without a sure stop in trump (at 10-10, about 850,000 hands):

| Stops | 4, suit | 4, no trump | 5, suit | 5, no trump | 6, suit | 6, no trump |
| --: | --: | --: | --: | --: | --: | --: |
| 1 | -1.2 | -1.3 | -2.7 | -2.3 | +0.3 | -3.0 |
| 1.5 | -0.5 | -0.5 | -1.6 | -1.3 | +2.1 | -1.5 |
| 2 | +0.2 | +0.9 | -0.4 | +0.7 | +3.9 | +0.5 |
| 2.5 | +0.7 | +1.7 | +0.6 | +2.0 | +5.6 | +1.5 |

**Stops don't just add up** (Bill's question; `hear` and `combined` in `talk.ts`). What staying gains over folding, by who holds them:

| No trump | 4 | 5 | 6 |
| :-- | --: | --: | --: |
| 1 | -1.2 | -2.3 | -3.2 |
| 2, split | +0.9 | +0.8 | +1.6 |
| 2 in one hand | +0.9 | +0.5 | -0.4 |
| 3, split | +3.6 | +4.4 | +3.8 |
| 3 in one hand | +4.4 | +3.6 | +2.5 |

A third stop is worth as much as a second, but what they are matters more than how many. Staying on a 5 in no trump:

| Stops | One hand | Split |
| :-- | --: | --: |
| Ace / guarded king | -2.6 / -2.2 | |
| Two aces | +2.3 | +2.1 |
| Ace and king | -0.9 | -0.6 |
| Two kings | -1.0 | +0.2 |
| Two aces and a king | +5.2 | +3.4 to +4.7 |
| Ace and two kings | +0.9 | +1.3 to +1.8 |
| Three kings | -1.5 | +3.2 |

Aces multiply, wherever they are. Kings crowd: each needs a guard, and their owner can't keep them all while the bidder runs
a suit. Nobody says which they have, so partner's stops after the first count a quarter less (`hear`), and whoever decides
counts their own as 1 for an ace, 0.7 for a king and 0.5 for each king after that (`ownStops`).

| Side stops, against a suit | 4, nothing in trump | 4, one long on | 5, nothing in trump | 5, one long on |
| --: | --: | --: | --: | --: |
| 2 | -1.2 | -0.5 | -2.7 | -1.2 |
| 3 | -0.5 | +0.3 | -1.9 | +0.2 |
| 4 | 0.0 | +0.8 | -1.2 | +1.2 |
| 5 | +0.1 | +1.0 | -0.8 | +1.6 |

More side stops keep helping less and less (a square root fits best), and alone they never pay on a 5 and break even at best on a 4, so without a hope in trump they count for 1.75 at most.

Bidders grant two tricks when their final hand is worth 4 or less, and one trick at 4.25 or less.

The double moon line is deliberately *not* the best reply to an honest bidder. At 1.5 or 2 stops
required, bots started bluffing double moons and profiting.

### Playing the cards

- **Bidder:** lead trump from the top while you hold the highest one out. Then run side winners,
  short suits first, and lead whatever is likeliest to win.
- **Count cards.** Everyone tracks what has been played and who has run out of each suit. A 9 is a sure winner once both
  defenders are out of its suit. That alone is worth a quarter of a trick to a no-trump bidder.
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
| 9 | No-trump moons where a 6 is safer; one flat bar for blocking a game-winning bid | `noTrumpSix`, `suicideFive`, `suicideSix` | 50.7% |
| 10 | Decimal stops nobody would say aloud; king four deep in trump undervalued | "One on, one long off" table talk; stay on any sure on-suit stop | 50.4% |
| 11 | Trumps counted the same with or without bowers; long suits ignored in no trump (Bill's catch, from a hint) | New hand values, `noBower`, no-trump moons and doubles bid sooner | 54.8% |
| 12 | Card play ignored who was out of a suit; light bids on two trumps; 6s without the right bower (all Bill's catches) | Counting voids, `twoTrumps`, `sixNeedsRight`, higher bars | 55.2% |
| 13 | Refused two meant play or fold; guarded kings called long (Bill) | Ask for one next, new talk and stay thresholds | 49.6% (kept: it's how people play) |
| 14 | Card play, from Bill's description of his own (below) | New leads, trumping in low, guarding only live stops | 51.5% |
| 15 | Moons with losers; late scores treated all alike (Bill's catches) | "Near the end of the game", above | 50.5% (51.1% from late scores) |
| 16 | Defenders stayed and went set too often (Bill's catch) | Stay on a 4 or 5 with 2 stops, not 1.5 | 51.3% |
| 17 | Stops were simply added up (Bill's question) | Crowded stops count less, my own kings less than aces; side stops alone aren't enough | 50.3% (two steps of 0.1 and 0.2) |

The result beats the round 0 guess in **about two games out of three**. Further single changes to the
thresholds all came out neutral (within 0.3 points) or worse.

**Round 14, card play.** Tricks gained per hand, replaying the same deals with only one side changed:

| Idea | Bidder | Defenders |
| :-- | --: | --: |
| Without the top trump but three or more deep, lead the second-highest to lure it out | +0.016 suit | |
| The same with only two trumps, or leading the lowest | -0.02 to -0.04 suit | |
| Trump in with a low one if the last player probably has to follow | +0.018 suit | |
| No trump: lead the king from king-queen three deep before cashing winners elsewhere | +0.029 NT | |
| Lead the top trump first | already did | +0.014 suit |
| Guard only stops that can still come up; throw from long suits | about 0 | +0.005 suit, +0.015 NT |
| Cover partner only if the bidder will probably beat their card and not yours | | +0.002 suit |
| Save a low card under an ace when it's the only stop | about 0 | -0.001 to -0.02 |

Together: bidder +0.037 in a suit and +0.030 in no trump, defenders +0.023 and +0.013. After it, moving the
main bid and stay thresholds (4 bids, the 5 in no trump, staying on a 4, granting one) still gained nothing
clear, so bidding advice does not hang on these details.

**Leading with no sure winner** (bidder, trumps still out, tricks to spare; strong players finish the hand):

| Trumps held | Lead | Effect on making the bid |
| :-- | :-- | :-- |
| 3 or more | trump, to lure out the higher one | about 5 to 10 points better than a side card in the commonest spots |
| 1 or 2 | the likeliest side card, saving the trumps | about 7 points better from two trumps, 25 to 35 from one |

The solver behind the hints sees every hand face up, so it doesn't value luring. Overriding it with this rule
gains about 5 points in the spots where they differ from two trumps (12 if two or more trumps beat ours) and ties from
three. With only one trick to spare and two trumps the solver is better, so it decides (`leadWithoutWinner` in `hints.ts`).

**Take the trick, or duck and hope for partner?** Take it. A reported hint ducked a ten with the nine, holding the
ace, because partner might have had something higher. Over 8,800 real positions (a defender second to play holds the
ace and a card below the bidder's side-suit lead), playing the ace averages 2.8 defender tricks against 2.1, and sets
the bidder 69% of the time against 41%. The gap closes as more unseen cards beat the lead: with two or more it is about even.
Two things misled the solver. It dealt the hidden cards evenly, so the player sitting out held trumps they would have
passed; and it plays each deal face up, which always knows whether partner can cover. It now weighs deals by what people
did, and its pick must also win clearly when nobody sees the other hands. Against the old version on the same deals:
experts give up about 0.05 fewer tricks as bidder and take about 0.05 more as defenders (each about 2-3 standard errors).

**Once trumps are drawn, run them before leading a loser.** The defenders have to throw cards away, and may throw the one
that beats it. Tricks taken from there, by leading the loser right away or after running trumps:

| Holding | Right away | After 1 | After 2 | After 3 | After 4 |
| :-- | --: | --: | --: | --: | --: |
| 4 trumps, 1 loser | 5.15 | 5.16 | 5.17 | 5.23 | **5.44** |
| 2 trumps, 1 loser | 5.06 | 5.11 | **5.29** | | |
| 3 trumps, 2 losers | 4.52 | 4.64 | **4.84** | 4.31 | |
| 2 trumps, 2 losers | 4.71 | **4.87** | 4.47 | | |

So run them all with one loser, and keep one back with more. It mostly turns 5 tricks into a sweep.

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
since the tuned strategy bids and defends harder than people usually do, and was made a little tamer after
Bill called the first version "a tad aggressive". **The mix is an educated guess, not a fit to real games.** The report prints how the table played; compare that with your own games:

| Table | Hands | 4 / 5 / 6 / moon / double | Folded | Bidders set |
| :-- | --: | :-- | --: | --: |
| cautious | 19.5 | 45 / 43 / 9 / 3 / 1 % | 43% | 20% |
| **mixed** | 20.3 | 33 / 46 / 14 / 5 / 2 % | 38% | 26% |
| steady | 22.2 | 21 / 49 / 18 / 8 / 3 % | 28% | 31% |
| bold | 27.8 | 5 / 37 / 32 / 16 / 9 % | 23% | 46% |

## Practice-mode bots

Each has a skill and a style (`src/practice/table.ts`). Skill sets how badly they misjudge a hand and how they play
their cards; measured with balanced styles, both partners at the same level:

| Skill | Misjudges a hand by (sd, tricks) | Card play | Against the level below |
| :-- | --: | :-- | --: |
| Beginner | 0.45 | rules of thumb, no memory of cards played, one card in ten at random, ignores the score | |
| Regular | 0.35 | rules of thumb | wins 80% ± 1 |
| Expert | 0.05 | solver over 40 sampled deals | wins 61% ± 3 |

Regular bots also bid a tenth of a trick lower: whoever overrates their hand wins the auction, so a poor judge should hold back.
They go set on 23% of bids, down from 32% before round 12.

Style matters less. Regular teams of each style against a balanced one win: stubborn 50%, moon chaser 50%,
wildcard 47%, cautious 33%, aggressive 53% (all ± 1).

## What it says about the awards

How often someone *earns* each award, at three tables (10,000 games or 4,000 series each).

These use the current award rules: the 2026-12-29 audit (PR 23) plus the additions described below.
The rates below predate rounds 10 to 12. Round 10 is the table-talk change and made cautious players defend a little more. Most
moved by a few points; the largest changes at the mixed table are Punching Bag (36% to 21%), Suit Specialist
(70% to 62%), Dynamic Duo (61% to 55%), Defensive Fortress (40% to 46%) and Helping Hand (8% to 4%). Three awards
still show in 98% of games. Run `npm run sim:awards` for current figures.

### Easy at every table

| Award | Cautious | Mixed | Steady | Cutoff now | Alternatives (mixed table) |
| :-- | --: | --: | --: | :-- | :-- |
| Series MVP | 97% | 97% | 98% | net above 0, untied | Fine if you want an MVP every series; 50 points: 46% |
| Streak Masters | 79% | 80% | 83% | 4 hands, untied | 6: 48%, 8: 13%, before ties |
| Suit Specialist | 70% | 70% | 69% | 5 bids, 70% made | 90% made: 37% |

Three awards came off this list with tighter cutoffs. At the mixed table, Trump Master (5 suited bids) went from
96% to 69%, Bid Royalty (6 bids) from 82% to 71%, and Pepper Perfect (2 pepper sets) from 84% to 59%.

### Always three awards to show

A result should show one team, one player and one dubious award. Single games often couldn't: nearly every
dubious award mocked *aggressive* play, so a quiet game had nothing to tease. Two changes fixed that.

1. **New awards for the gaps.** Tested against about two dozen ideas, these filled the most empty slots:

   | Award | Type | Given for | Cautious | Mixed | Steady |
   | :-- | :-- | :-- | --: | --: | --: |
   | Wallflower | dubious | at most 1 bid won after the pepper round | 36% | 38% | 26% |
   | Cold Feet | dubious | 5 folds without a free trick | 36% | 34% | 29% |
   | Snatched Defeat | dubious | led by 15, lost | 17% | 24% | 31% |
   | Steamroller | team | won by 30 | 23% | 40% | 56% |
   | Flawless | player | made every bid, at least 5 | 53% | 35% | 24% |
   | Folding Chairs (series) | dubious | 10 folds without a free trick | 45% | 45% | 36% |

2. **Gap filling.** If nobody earned anything in a category, its slot goes to another earned award.

| All three shown | Cautious | Mixed | Steady |
| :-- | --: | --: | --: |
| Games, before | 48% | 63% | 78% |
| Games, now | 98.3% | 98.7% | 99.0% |
| Series, before | 58% | 84% | 97% |
| Series, now | 98.5% | 99.7% | 100% |

Even without gap filling, the dubious slot at the mixed table is now empty in 10% of games rather than 32%. Check
the "all three awards shown" line of the report after changing any cutoff.

Not worth adding: winning by 3 or less happens in 2% of games, and always calling the same trump in 3%.

Honeypot now needs one Big Four rather than two: two in a game is a 2% event, one is about 31%, and a Big Four is
worth celebrating whenever it happens.

### Rare at every table

| Award | Cautious | Mixed | Steady | Cutoff now | Note |
| :-- | --: | --: | --: | :-- | :-- |
| Brick Wall | 2% | 3% | 3% | all 6 tricks | Rare as intended; 5 tricks: 20% |
| Remember the Time | 1% | 3% | 6% | 30-point comeback | 25: 7%, 20: 13% |
| Great Minds | 4% | 6% | 10% | 3 calls each | 2: 35% |
| No Trump? No Problem! | 3% | 4% | 6% | 3 no-trump bids, 60% | 2: 10% |

### Depends on who is playing

Settle these with real games, not bots (cautious / mixed / steady): Big Talker (50 / 80 / 94), Overreaching
(24 / 51 / 74), Punching Bag (19 / 36 / 54), Reeks of Weakness (16 / 36 / 53), Helping Hand (17 / 8 / 0.3),
Playing it Safe (9 / 4 / 1), Bid Specialists (81 / 56 / 35), Defensive Fortress (17 / 40 / 60), Shoot for the
Moons (2 / 12 / 22), Moonshot (14 / 46 / 71), Bid Bullies (37 / 65 / 83), and Feast or Famine (1 / 15 / 26).

## Changing things

- Thresholds live in `TUNED` (`src/sim/strategy.ts`), temperaments in `personalities.ts`.
- When an award's rule changes, update its entry in `METRICS` (`src/sim/awardReport.ts`). A unit test
  compares the two over simulated games and fails if they drift.
- `src/sim/solver.ts` is an exact trick solver for grading card play. It is too slow for bulk simulation.
