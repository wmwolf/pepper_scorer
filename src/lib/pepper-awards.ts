// pepper-awards.ts - Award definitions for Pepper Scorer
// These types are used for typing functions internally in this module
// eslint-disable-next-line @typescript-eslint/no-unused-vars, no-unused-vars
import type { AwardTrackingData, PlayerStats, TeamStats } from './statistics-util';
import { decodeHand, calculateScore, isPepperRound, isHandComplete } from './gameState';
import { rngFromHands } from './awardRng';

export interface AwardDefinition {
  id: string;               // Unique identifier
  name: string;             // Display name
  description: string;      // User-friendly description for display
  technicalDefinition: string; // Detailed criteria for implementation
  type: 'team' | 'player';  // Whether award is for a team or player
  scope: 'game' | 'series'; // Whether award applies to a single game or series
  important: boolean;       // If true, will be prioritized for display
  icon: string;             // Icon name for displaying with award
}

export interface AwardWithWinner extends AwardDefinition {
  winner: string;           // Name of player or team who won the award
  statDetails?: string;     // Specific statistics for this award (e.g., "Player X had 3 Big Fours")
}

// ==============================
// Shared Award Logic
// ==============================
// Anything needed both to decide a winner and to describe the win lives here, so the text on the
// card can't drift from the rule that awarded it.

// Players and teams in SEAT order. Don't use Object.keys/values on the stats records for this: JS
// lists number-like names ("7") first, which would hand awards to the wrong person.
const playerNamesOf = (data: AwardTrackingData): string[] => data.players ?? Object.keys(data.playerStats);
const teamsOf = (data: AwardTrackingData): TeamStats[] =>
  data.teams ? data.teams.map(name => data.teamStats[name]!) : Object.values(data.teamStats);
const playersOf = (data: AwardTrackingData): PlayerStats[] =>
  playerNamesOf(data).map(name => data.playerStats[name]!);

/**
 * The best candidate by `rank`, compared left to right. A dead heat is settled by a draw seeded from
 * the hands: identical on every device and refresh, but not always the same seat or the
 * alphabetically-first name, which is what "take the first one" amounts to.
 */
function pickBest<T>(candidates: T[], rank: (_candidate: T) => number[], awardId: string, data: AwardTrackingData): T | null {
  let best: T[] = [];
  let bestRank: number[] = [];
  for (const candidate of candidates) {
    const r = rank(candidate);
    const diff = best.length === 0 ? 1 : r.map((v, i) => v - bestRank[i]!).find(d => d !== 0) ?? 0;
    if (diff > 0) { best = [candidate]; bestRank = r; }
    else if (diff === 0) best.push(candidate);
  }
  if (best.length <= 1) return best[0] ?? null;
  return best[Math.floor(rngFromHands([...data.hands, awardId])() * best.length)]!;
}

const SUITS = ['C', 'D', 'H', 'S'];
const TRUMP_NAMES: Record<string, string> = { C: 'Clubs', D: 'Diamonds', H: 'Hearts', S: 'Spades', N: 'No-trump' };

// Bids in actual suits, i.e. everything but no-trump.
function suitedBids(player: PlayerStats): { attempts: number; successes: number } {
  return SUITS.reduce((sum, suit) => ({
    attempts: sum.attempts + (player.trumpBids[suit]?.attempts ?? 0),
    successes: sum.successes + (player.trumpBids[suit]?.successes ?? 0),
  }), { attempts: 0, successes: 0 });
}

// A player's best suit among those they bid at least 5 times.
function bestSuit(player: PlayerStats): { suit: string; rate: number; attempts: number; successes: number } | null {
  return SUITS
    .map(suit => ({ suit, ...(player.trumpBids[suit] ?? { attempts: 0, successes: 0 }) }))
    .filter(s => s.attempts >= 5)
    .map(s => ({ ...s, rate: s.successes / s.attempts }))
    .sort((a, b) => b.rate - a.rate || b.attempts - a.attempts)[0] ?? null;
}

// The trump both partners called most often (each 3+ times). A partner may have several favorites.
function sharedFavoriteTrump(a: PlayerStats, b: PlayerStats): { trump: string; bids: number } | null {
  const favorites = (p: PlayerStats) => {
    const most = Math.max(...Object.values(p.trumpBids).map(r => r.attempts));
    return Object.keys(p.trumpBids).filter(t => most >= 3 && p.trumpBids[t]!.attempts === most);
  };
  return favorites(a)
    .filter(t => favorites(b).includes(t))
    .map(trump => ({ trump, bids: a.trumpBids[trump]!.attempts + b.trumpBids[trump]!.attempts }))[0] ?? null;
}

// Values of the failed bids a player CHOSE to make. Pepper bids are forced on the player, so going
// set on one says nothing about their judgment.
function failedChosenBids(name: string, data: AwardTrackingData): number[] {
  const seat = playerNamesOf(data).indexOf(name) + 1;
  return data.hands.flatMap(hand => {
    if (!isHandComplete(hand)) return [];
    const { bidWinner, bid } = decodeHand(hand);
    if (bidWinner !== seat || bid === 'P') return [];
    const bidderScore = calculateScore(hand)[(seat - 1) % 2]!;
    return bidderScore < 0 ? [-bidderScore] : [];
  });
}

// Times a team was shut out defending a 4 or 5 bid it could have folded (clubs must be played).
function avoidableShutouts(teamIndex: number, data: AwardTrackingData): number {
  return data.hands.filter(hand => {
    if (!isHandComplete(hand)) return false;
    const { bidWinner, bid, trump, decision, tricks } = decodeHand(hand);
    return bidWinner > 0 && 1 - (bidWinner - 1) % 2 === teamIndex &&
      (bid === 4 || bid === 5 || bid === 'P') && trump !== 'C' && decision === 'P' && tricks === 0;
  }).length;
}

// Bids each seat won after the pepper round, or null if there were too few to call anyone quiet.
function unforcedBidsWon(data: AwardTrackingData): number[] | null {
  const won = playerNamesOf(data).map(() => 0);
  for (const hand of data.hands) {
    if (!isHandComplete(hand)) continue;
    const { bidWinner, bid } = decodeHand(hand);
    if (bidWinner > 0 && bid !== 'P') won[bidWinner - 1]!++;
  }
  return won.reduce((sum, n) => sum + n, 0) >= 8 ? won : null;
}

// Times a team folded and got no free tricks for it.
function emptyHandedFolds(teamIndex: number, data: AwardTrackingData): number {
  return data.hands.filter(hand => {
    if (!isHandComplete(hand)) return false;
    const { bidWinner, decision, tricks } = decodeHand(hand);
    return bidWinner > 0 && 1 - (bidWinner - 1) % 2 === teamIndex && decision === 'F' && tricks === 0;
  }).length;
}

// Single game only: the final margin, and the biggest lead the losing team ever held.
function gameMargins(data: AwardTrackingData): { winner: number; margin: number; blownLead: number } | null {
  const winner = data.winningTeam;
  const final = data.pointsHistory[data.pointsHistory.length - 1];
  if ((winner !== 0 && winner !== 1) || !final) return null;
  const loserLead = (score: [number, number]) => score[1 - winner]! - score[winner]!;
  return { winner, margin: -loserLead(final), blownLead: Math.max(...data.pointsHistory.map(loserLead)) };
}

const average = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

// The two partners on a team, or null if the data doesn't have exactly two.
function partners(teamIndex: number, data: AwardTrackingData): [PlayerStats, PlayerStats] | null {
  const mates = playersOf(data).filter(p => p.team === teamIndex);
  return mates.length === 2 ? [mates[0]!, mates[1]!] : null;
}

// ==============================
// Stat Calculation Functions
// ==============================

/**
 * Calculate specific statistics for each award type
 */
function calculateAwardStats(awardId: string, winnerName: string, data: AwardTrackingData): string {
  const playerStats = data.playerStats[winnerName];
  const teamStats = data.teamStats[winnerName];
  
  switch (awardId) {
    // Team Awards
    case 'defensive_fortress': {
      const sets = teamStats?.setsAgainstOpponents || 0;
      return `${winnerName} set opponents ${sets} times`;
    }
    
    case 'bid_specialists': {
      if (!teamStats) return `${winnerName} had excellent bid success rate`;
      
      // Calculate non-pepper bid success rate
      let nonPepperBids = 0;
      let nonPepperSets = 0;
      
      data.hands.forEach((hand, handIndex) => {
        if (isPepperRound(handIndex) || !isHandComplete(hand)) return;
        
        try {
          const { bidWinner } = decodeHand(hand);
          const bidderTeamIndex = (bidWinner - 1) % 2;
          const teamIndex = teamsOf(data).indexOf(teamStats);
          
          if (bidderTeamIndex === teamIndex) {
            nonPepperBids++;
            const [score1, score2] = calculateScore(hand);
            const teamScore = teamIndex === 0 ? score1 : score2;
            if (teamScore < 0) {
              nonPepperSets++;
            }
          }
        } catch {
          // Skip invalid hands
        }
      });
      
      const successRate = nonPepperBids > 0 ? Math.round((1 - (nonPepperSets / nonPepperBids)) * 100) : 0;
      return `${winnerName} had ${successRate}% bid success rate (${nonPepperBids - nonPepperSets}/${nonPepperBids} bids)`;
    }
    
    case 'remember_the_time': {
      const deficit = teamStats?.maxDeficit || 0;
      return `${winnerName} overcame a ${deficit}-point deficit`;
    }
    
    case 'helping_hand': {
      let pointsGiven = 0;
      const teamIndex = teamsOf(data).indexOf(teamStats!);
      
      data.hands.forEach(hand => {
        if (!isHandComplete(hand)) return;
        
        try {
          const { bidWinner, decision, tricks } = decodeHand(hand);
          const bidderTeamIndex = (bidWinner - 1) % 2;
          
          if (bidderTeamIndex === teamIndex && decision === 'F' && tricks > 0) {
            pointsGiven += tricks;
          }
        } catch {
          // Skip invalid hands
        }
      });
      
      return `${winnerName} gave away ${pointsGiven} points in negotiations`;
    }
    
    case 'bid_bullies': {
      const successes = teamStats?.highValueBids.successes || 0;
      return `${winnerName} made ${successes} successful high-value bids`;
    }
    
    case 'streak_masters': {
      const streak = teamStats?.longestStreak || 0;
      return `${winnerName} won ${streak} hands in a row`;
    }
    

    
    case 'defensive_specialists': {
      const rate = Math.round((teamStats?.defensiveSuccessRate || 0) * 100);
      const successful = teamStats?.successfulDefenses || 0;
      const total = teamStats?.totalDefenses || 0;
      return `${winnerName} had ${rate}% defensive success rate (${successful}/${total} defenses)`;
    }
    
    // Player Awards
    case 'trump_master': {
      if (!playerStats) return `${winnerName} mastered trump suits`;
      const { attempts, successes } = suitedBids(playerStats);
      return `${winnerName} had ${Math.round((successes / attempts) * 100)}% success rate with trump suits (${successes}/${attempts} bids)`;
    }
    

    
    case 'bid_royalty': {
      const bids = playerStats?.bidsWon || 0;
      return `${winnerName} won ${bids} bids`;
    }
    
    case 'clutch_player': {
      return `${winnerName} made the winning bid`;
    }
    
    case 'honeypot': {
      const bigFours = playerStats?.bigFours || 0;
      return `${winnerName} had ${bigFours} Big Four${bigFours === 1 ? '' : 's'}`;
    }
    
    case 'series_mvp': {
      const netPoints = playerStats?.netPoints || 0;
      const sign = netPoints >= 0 ? '+' : '';
      return `${winnerName} had ${sign}${netPoints} net points`;
    }
    
    case 'suit_specialist': {
      const best = playerStats && bestSuit(playerStats);
      if (!best) return `${winnerName} specialized in one suit`;
      return `${winnerName} had ${Math.round(best.rate * 100)}% ${TRUMP_NAMES[best.suit]} success rate (${best.successes}/${best.attempts} bids)`;
    }
    

    
    case 'pepper_perfect': {
      const opponentsSets = playerStats?.pepperRoundBids.opponents_set || 0;
      return `${winnerName} never failed a pepper bid and set opponents ${opponentsSets} times`;
    }
    
    // Dubious Awards
    case 'overreaching': {
      const failed = failedChosenBids(winnerName, data);
      if (failed.length === 0) return `${winnerName} had ambitious failed bids`;
      return `${winnerName} averaged ${average(failed).toFixed(1)} points on ${failed.length} failed bids`;
    }
    

    
    case 'false_confidence': {
      if (!playerStats) return `${winnerName} struggled with no-trump bids`;
      
      const failedNoTrumps = playerStats.trumpBids['N'] 
        ? playerStats.trumpBids['N'].attempts - playerStats.trumpBids['N'].successes 
        : 0;
      
      return `${winnerName} failed ${failedNoTrumps} no-trump bids`;
    }
    
    case 'moon_struck': {
      if (!playerStats) return `${winnerName} reached for the moon too often`;

      // We need to analyze the actual failed bids to separate Moon vs Double Moon
      let moonFailed = 0;
      let doubleMoonFailed = 0;

      // Count from failedBidValues (7 = Moon, 14 = Double Moon)
      playerStats.failedBidValues.forEach(value => {
        if (value === 7) moonFailed++;
        else if (value === 14) doubleMoonFailed++;
      });

      const totalMoonFailed = moonFailed + doubleMoonFailed;

      if (doubleMoonFailed > 0 && moonFailed > 0) {
        return `${winnerName} failed ${moonFailed} Moon bids and ${doubleMoonFailed} Double Moon bid${doubleMoonFailed > 1 ? 's' : ''}`;
      } else if (doubleMoonFailed > 0) {
        return `${winnerName} failed ${doubleMoonFailed} Double Moon bid${doubleMoonFailed > 1 ? 's' : ''}`;
      } else if (moonFailed > 0) {
        return `${winnerName} failed ${moonFailed} Moon bid${moonFailed > 1 ? 's' : ''}`;
      } else {
        return `${winnerName} failed ${totalMoonFailed} Moon/Double Moon bids`;
      }
    }
    
    case 'punching_bag': {
      const shutouts = avoidableShutouts(teamsOf(data).indexOf(teamStats!), data);
      return `${winnerName} went set ${shutouts} times defending 4/5 bids they could have folded`;
    }
    

    
    case 'feast_or_famine': {
      if (!playerStats || playerStats.pointsPerBid.length === 0) {
        return `${winnerName} was spectacularly inconsistent`;
      }
      
      const mean = playerStats.pointsPerBid.reduce((sum, val) => sum + val, 0) / playerStats.pointsPerBid.length;
      const squaredDiffs = playerStats.pointsPerBid.map(val => Math.pow(val - mean, 2));
      const variance = squaredDiffs.reduce((sum, val) => sum + val, 0) / playerStats.pointsPerBid.length;
      const stdDev = Math.sqrt(variance);
      
      return `${winnerName} had ${stdDev.toFixed(1)}-point swing variance per bid`;
    }
    
    case 'playing_it_safe': {
      if (!playerStats) return `${winnerName} played it safe with 4-bids`;
      
      // Count successful non-pepper 4-bids vs total successful non-pepper bids
      let successfulNonPepper4Bids = 0;
      let totalSuccessfulNonPepperBids = 0;
      
      data.hands.forEach((hand, handIndex) => {
        if (isPepperRound(handIndex) || !isHandComplete(hand)) return;
        
        try {
          const { bidWinner, bid } = decodeHand(hand);
          const playerNames = playerNamesOf(data);
          if (bidWinner === playerNames.indexOf(winnerName) + 1) {
            const [score1, score2] = calculateScore(hand);
            const bidderTeamIndex = (bidWinner - 1) % 2;
            const bidderScore = bidderTeamIndex === 0 ? score1 : score2;
            
            // If bid was successful (not set)
            if (bidderScore >= 0) {
              totalSuccessfulNonPepperBids++;
              if (bid === 4) {
                successfulNonPepper4Bids++;
              }
            }
          }
        } catch {
          // Skip invalid hands
        }
      });
      
      const percentage = totalSuccessfulNonPepperBids > 0 ? Math.round((successfulNonPepper4Bids / totalSuccessfulNonPepperBids) * 100) : 0;
      return `${winnerName} played it safe with ${percentage}% 4-bids (${successfulNonPepper4Bids}/${totalSuccessfulNonPepperBids} successful bids)`;
    }
    
    case 'no_trump_no_problem': {
      if (!playerStats) return `${winnerName} relied heavily on no-trump bids`;
      
      // Count all no-trump bids vs total bids (including pepper rounds)
      let noTrumpBids = 0;
      let totalBids = 0;
      
      data.hands.forEach(hand => {
        if (!isHandComplete(hand)) return;
        
        try {
          const { bidWinner, trump } = decodeHand(hand);
          const playerNames = playerNamesOf(data);
          if (bidWinner === playerNames.indexOf(winnerName) + 1) {
            totalBids++;
            if (trump === 'N') {
              noTrumpBids++;
            }
          }
        } catch {
          // Skip invalid hands
        }
      });
      
      const percentage = totalBids > 0 ? Math.round((noTrumpBids / totalBids) * 100) : 0;
      return `${winnerName} went no-trump ${percentage}% of the time (${noTrumpBids}/${totalBids} bids)`;
    }
    
    case 'footprints_in_the_sand': {
      if (!playerStats) return `${winnerName} carried their team to victory`;
      
      // Find partner's net points
      const playerTeam = playerStats.team;
      const partnerStats = playersOf(data).find(p => p.team === playerTeam && p.name !== winnerName);
      const partnerNetPoints = partnerStats?.netPoints || 0;
      const playerNetPoints = playerStats.netPoints;
      
      // Use signed net points to match the (fixed) award evaluation, which only fires
      // when the team's combined net contribution is positive.
      const totalNetPoints = playerNetPoints + partnerNetPoints;
      const partnerPercentage = totalNetPoints > 0 ?
        Math.round((partnerNetPoints / totalNetPoints) * 100) : 0;
      
      return `${winnerName} dominated while partner contributed ${partnerPercentage}% (${partnerNetPoints > 0 ? '+' : ''}${partnerNetPoints} vs ${playerNetPoints > 0 ? '+' : ''}${playerNetPoints} net points)`;
    }
    
    case 'shoot_for_the_moons': {
      if (!playerStats) return `${winnerName} successfully bid multiple moons`;
      
      // Count successful Moon and Double Moon bids
      let successfulMoons = 0;
      let successfulDoubleMoons = 0;
      
      data.hands.forEach(hand => {
        if (!isHandComplete(hand)) return;
        
        try {
          const { bidWinner, bid } = decodeHand(hand);
          const playerNames = playerNamesOf(data);
          if (bidWinner === playerNames.indexOf(winnerName) + 1) {
            const [score1, score2] = calculateScore(hand);
            const bidderTeamIndex = (bidWinner - 1) % 2;
            const bidderScore = bidderTeamIndex === 0 ? score1 : score2;
            
            // If bid was successful (not set)
            if (bidderScore >= 0) {
              if (bid === 'M') successfulMoons++;
              else if (bid === 'D') successfulDoubleMoons++;
            }
          }
        } catch {
          // Skip invalid hands
        }
      });
      
      const totalMoonBids = successfulMoons + successfulDoubleMoons;
      if (successfulDoubleMoons > 0 && successfulMoons > 0) {
        return `${winnerName} successfully bid ${successfulMoons} Moon${successfulMoons > 1 ? 's' : ''} and ${successfulDoubleMoons} Double Moon${successfulDoubleMoons > 1 ? 's' : ''}`;
      } else if (successfulDoubleMoons > 0) {
        return `${winnerName} successfully bid ${successfulDoubleMoons} Double Moon${successfulDoubleMoons > 1 ? 's' : ''}`;
      } else if (successfulMoons > 0) {
        return `${winnerName} successfully bid ${successfulMoons} Moon${successfulMoons > 1 ? 's' : ''}`;
      } else {
        return `${winnerName} successfully bid ${totalMoonBids} high-value bids`;
      }
    }
    
    case 'dynamic_duo': {
      const teamIndex = teamsOf(data).findIndex(t => t.name === winnerName);
      const mates = playersOf(data).filter(p => p.team === teamIndex);
      const pts = mates.map(p => `${p.name} ${p.netPoints >= 0 ? '+' : ''}${p.netPoints}`).join(', ');
      return `A balanced attack — ${pts} net offensive points`;
    }

    case 'great_minds': {
      const mates = partners(teamsOf(data).findIndex(t => t.name === winnerName), data);
      const shared = mates && sharedFavoriteTrump(...mates);
      return `Both partners leaned on ${shared ? TRUMP_NAMES[shared.trump] : 'the same trump'}`;
    }


    case 'misery_loves_company':
      return `Both partners on ${winnerName} went set at least twice on offense`;

    case 'brick_wall':
      return `${winnerName} took all six tricks on defense — a total shutout`;

    case 'cut_to_the_quick':
      return `${winnerName} swept the series 2-0`;

    case 'moonshot':
      return `${winnerName} landed multiple moons across the series`;

    case 'big_talker':
      return `${winnerName} came up short on ${failedChosenBids(winnerName, data).length} bids`;


    case 'reeks_of_weakness': {
      let sixBids = 0;
      const playerNames = playerNamesOf(data);
      data.hands.forEach(hand => {
        if (!isHandComplete(hand)) return;
        if (hand.length >= 2 && hand[1] === '0') return; // throw-in
        try {
          const { bidWinner, bid } = decodeHand(hand);
          if (bid === 6 && playerNames[bidWinner - 1] === winnerName) sixBids++;
        } catch { /* skip malformed hands */ }
      });
      return `${winnerName} hedged with ${sixBids} six-bids`;
    }

    case 'shoat': {
      const net = playerStats?.netPoints ?? 0;
      return `${winnerName} finished ${net} net points on offense`;
    }

    case 'wallflower': {
      const won = unforcedBidsWon(data)?.[playerNamesOf(data).indexOf(winnerName)] ?? 0;
      return `${winnerName} won ${won === 0 ? 'no bids' : 'just 1 bid'} after the pepper round`;
    }

    case 'cold_feet':
    case 'folding_chairs':
      return `${winnerName} folded ${emptyHandedFolds(teamsOf(data).indexOf(teamStats!), data)} times for nothing`;

    case 'snatched_defeat':
      return `${winnerName} led by ${gameMargins(data)?.blownLead ?? 0} and still lost`;

    case 'steamroller':
      return `${winnerName} won by ${gameMargins(data)?.margin ?? 0} points`;

    case 'flawless':
      return `${winnerName} made all ${playerStats?.bidsWon ?? 0} bids`;

    default:
      return `${winnerName} earned this award`;
  }
}

// ==============================
// Individual Game Awards
// ==============================

export const gameAwards: AwardDefinition[] = [
  // Team Awards
  {
    id: 'defensive_fortress',
    name: 'Defensive Fortress',
    description: 'Masters of stopping opponents in their tracks',
    technicalDefinition: 'Team that set the bidding team the most times when the opponents bid. Minimum 4 sets required; no award for a tie.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'shield'
  },
  {
    id: 'bid_specialists',
    name: 'Bid Specialists',
    description: 'Masters of calculated risk, rarely overreaching',
    technicalDefinition: 'Team that made at least 4 bids (excluding pepper round) with a success rate of 87.5% or better - at most 1 set per 8 bids. The ultimate demonstration of knowing when to bid and when to pass.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'check-circle'
  },
  {
    id: 'remember_the_time',
    name: 'Remember the Time...',
    description: 'Overcame a massive deficit to claim victory',
    technicalDefinition: 'Team that won after trailing by at least 30 points at some point during the game. If no team qualifies, award is not given.',
    type: 'team',
    scope: 'game',
    important: true,
    icon: 'clock-rewind'
  },
  {
    id: 'dynamic_duo',
    name: 'Dynamic Duo',
    description: 'A genuinely balanced two-player attack',
    technicalDefinition: 'Team whose BOTH players each scored at least 10 net offensive points (net points on the hands they bid). The opposite of one partner carrying the other.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'medal'
  },
  {
    id: 'great_minds',
    name: 'Great Minds Think Alike',
    description: 'Partners who independently leaned on the very same trump',
    technicalDefinition: 'Both teammates called the same suit (or no-trump) as their most-frequent trump choice, with at least 3 bids each in that choice.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'scale'
  },
  {
    id: 'misery_loves_company',
    name: 'Misery Loves Company',
    description: 'Both partners crashed and burned on offense',
    technicalDefinition: 'Team whose BOTH players each went set on at least 2 unforced (non-pepper-round) bids.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'thumbs-down'
  },
  {
    id: 'brick_wall',
    name: 'Brick Wall',
    description: 'Defenders who swept every trick to bury a bid',
    technicalDefinition: 'The defending team took ALL SIX tricks on a played hand, setting the bidders completely. Exceedingly rare.',
    type: 'team',
    scope: 'game',
    important: true,
    icon: 'shield-check'
  },
  {
    id: 'steamroller',
    name: 'Steamroller',
    description: 'Flattened the competition',
    technicalDefinition: 'Team that won the game by at least 30 points.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'steamroller'
  },

  // Player Awards
  {
    id: 'flawless',
    name: 'Flawless',
    description: 'Never bid what they could not deliver',
    technicalDefinition: 'Player who made every bid they won, including pepper bids. Minimum 5 bids.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'gem'
  },
  {
    id: 'trump_master',
    name: 'Trump Master',
    description: 'Unmatched skill with trump suits',
    technicalDefinition: 'Player with highest percentage of successful bids where a trump suit was called (explicitly excluding no-trump bids). Minimum 5 suited bids and a 70% success rate required.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'heart'
  },
  {
    id: 'bid_royalty',
    name: 'Bid Royalty',
    description: 'Dominated the bidding all game long',
    technicalDefinition: 'Player who won the most bids in a game, regardless of outcome. Minimum 6 bids; no award for a tie.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'crown'
  },
  {
    id: 'clutch_player',
    name: 'Clutch Player',
    description: 'Delivered when it mattered most',
    technicalDefinition: 'Player who made the successful bid that won the game for their team.',
    type: 'player',
    scope: 'game',
    important: true,
    icon: 'zap'
  },
  {
    id: 'honeypot',
    name: 'Honeypot',
    description: 'Master of the dangerous Big Four',
    technicalDefinition: 'Player with the most "Big Four" hands - 4-bids (including Pepper) where opponents chose to play and got zero tricks, excluding clubs bids. Minimum 1.',
    type: 'player',
    scope: 'game',
    important: true,
    icon: 'honey-pot'
  },
  {
    id: 'shoot_for_the_moons',
    name: 'Shoot for the Moons',
    description: 'Successfully bid multiple moons in one game',
    technicalDefinition: 'Player with the most successful Moon or Double Moon bids in a single game, minimum 2.',
    type: 'player',
    scope: 'game',
    important: true,
    icon: 'target'
  },
  {
    id: 'footprints_in_the_sand',
    name: 'Footprints in the Sand',
    description: 'Carried their team while partner contributed little',
    technicalDefinition: 'Player whose team won but their partner contributed 25% or less of the combined net points.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'footprints'
  },
  
  // Dubious Awards
  {
    id: 'overreaching',
    name: 'Overreaching',
    description: 'Eyes bigger than their hand',
    technicalDefinition: 'Player with the highest average value among their failed bids, not counting forced pepper bids. Minimum 2 failed bids averaging at least 5.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'hand-grabbing'
  },
  {
    id: 'false_confidence',
    name: 'The Art of the Fail',
    description: 'Kept calling no-trump — and kept getting set',
    technicalDefinition: 'Player with the most failed no-trump bids in a single game. Minimum 2 failed no-trump bids required.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'thumbs-down'
  },
  {
    id: 'helping_hand',
    name: 'Helping Hand',
    description: 'Extraordinarily generous at the negotiating table',
    technicalDefinition: 'Team that gave away the most points in negotiations (minimum 5 points). These diplomats believe in keeping opponents happy - one free trick at a time.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'hand'
  },
  {
    id: 'playing_it_safe',
    name: 'Playing it Safe',
    description: 'Overwhelmingly conservative with 4-bids',
    technicalDefinition: 'Player who made 80% or more of their successful non-pepper bids as 4-bids. Minimum 5 successful non-pepper bids required.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'shield-check'
  },
  {
    id: 'no_trump_no_problem',
    name: 'No Trump? No Problem!',
    description: 'Excessive reliance on no-trump bids',
    technicalDefinition: 'Player who called no-trump on 60% or more of their bids (including pepper rounds). Minimum 3 no-trump bids required.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'ban'
  },
  {
    id: 'reeks_of_weakness',
    name: 'Reeks of Weakness',
    description: 'Sly or non-committal?',
    technicalDefinition: 'Player who won the bid with at least two 6-bids in a single game. A genuinely strong hand just bids a moon; a 6-bid hedges — it only makes sense when you fear the opponents might steal a trick or two and you would rather cap the damage. Most 6-bids in the game wins (minimum 2).',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'skunk'
  },
  {
    id: 'wallflower',
    name: 'Wallflower',
    description: 'Perfectly happy to let everyone else do the bidding',
    technicalDefinition: 'Player who won the fewest bids after the pepper round, with no more than 1. The game must have at least 8 such bids.',
    type: 'player',
    scope: 'game',
    important: false,
    icon: 'flower'
  },
  {
    id: 'cold_feet',
    name: 'Cold Feet',
    description: 'Folded early, folded often, got nothing for it',
    technicalDefinition: 'Team that folded the most hands without being given a free trick. Minimum 5.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'ice'
  },
  {
    id: 'snatched_defeat',
    name: 'Snatched Defeat',
    description: '...from the jaws of victory',
    technicalDefinition: 'Team that lost the game after leading by at least 15 points.',
    type: 'team',
    scope: 'game',
    important: false,
    icon: 'broken-heart'
  }
];

// ==============================
// Series Awards
// ==============================

export const seriesAwards: AwardDefinition[] = [
  // Team Awards
  {
    id: 'defensive_specialists',
    name: 'Defensive Specialists',
    description: 'The team you didn\'t want to bid against',
    technicalDefinition: 'Team with highest percentage of successful defenses across all games in the series. A successful defense is when a team either sets the bidders or negotiates for tricks. Minimum 5 defenses and a 50% success rate required.',
    type: 'team',
    scope: 'series',
    important: false,
    icon: 'shield-check'
  },
  {
    id: 'bid_bullies',
    name: 'Bid Bullies',
    description: 'Go big or go home was their motto',
    technicalDefinition: 'Team with the most successful bids of 6, Moon, or Double Moon across the series. Minimum 3; no award for a tie.',
    type: 'team',
    scope: 'series', 
    important: true,
    icon: 'trophy'
  },
  {
    id: 'streak_masters',
    name: 'Streak Masters',
    description: 'Unstoppable momentum',
    technicalDefinition: 'Team with the longest run of consecutive hands won across the series, by making its own bid or setting the opponents. Minimum 4; no award for a tie.',
    type: 'team',
    scope: 'series',
    important: false,
    icon: 'flame'
  },
  
  // Player Awards
  {
    id: 'series_mvp',
    name: 'Series MVP',
    description: 'The backbone of their team\'s success',
    technicalDefinition: 'Player with highest net points from successful bids minus points lost from failed bids across the series. Must be positive; no award for a tie.',
    type: 'player',
    scope: 'series',
    important: true,
    icon: 'medal'
  },
  {
    id: 'suit_specialist',
    name: 'Suit Specialist',
    description: 'Mastered their favorite suit',
    technicalDefinition: 'Player with the highest success rate in any one suit (not no-trump) across the series. Minimum 5 bids in that suit and a 70% success rate required.',
    type: 'player',
    scope: 'series',
    important: false,
    icon: 'spade'
  },
  {
    id: 'pepper_perfect',
    name: 'Pepper Perfect',
    description: 'Unbeatable during the pepper round',
    technicalDefinition: 'Player who never went set on their own pepper round bids AND whose team set the opponents on at least two of the opponents\' pepper round bids across the series.',
    type: 'player',
    scope: 'series',
    important: true,
    icon: 'chili-hot'
  },
  
  // Dubious Awards
  {
    id: 'moon_struck',
    name: 'Moon Struck',
    description: 'Reached for the moon but fell short... repeatedly',
    technicalDefinition: 'Player with most failed moon/double moon attempts in the series, minimum of two failures required.',
    type: 'player',
    scope: 'series',
    important: true,
    icon: 'moon'
  },
  {
    id: 'punching_bag',
    name: 'Punching Bag',
    description: 'Kept getting shut out instead of folding',
    technicalDefinition: 'Team that most frequently got shut out (took zero tricks, losing the bid value) when defending played bids of 4 or 5, which could have been folded/negotiated instead (so not clubs). Minimum 2.',
    type: 'team',
    scope: 'series',
    important: false,
    icon: 'boxing-glove'
  },
  {
    id: 'feast_or_famine',
    name: 'Feast or Famine',
    description: 'Spectacularly inconsistent',
    technicalDefinition: 'Player with highest standard deviation in points earned/lost per bid across the series. Minimum 4 bids and a deviation of 6 points.',
    type: 'player',
    scope: 'series',
    important: false,
    icon: 'scale'
  },
  {
    id: 'cut_to_the_quick',
    name: 'Cut to the Quick',
    description: 'Swept the series without breaking a sweat',
    technicalDefinition: 'The team that won the best-of-three series in a 2-0 sweep (the opponents never won a game).',
    type: 'team',
    scope: 'series',
    important: true,
    icon: 'zap'
  },
  {
    id: 'moonshot',
    name: 'Moonshot',
    description: 'Reached for the moon — and grabbed it, repeatedly',
    technicalDefinition: 'Player who made the most SUCCESSFUL Moon or Double Moon bids across the series, minimum 2.',
    type: 'player',
    scope: 'series',
    important: true,
    icon: 'moon'
  },
  {
    id: 'big_talker',
    name: 'Big Talker',
    description: 'Plenty of bids, plenty of misses',
    technicalDefinition: 'Player with the most failed bids across the series, not counting forced pepper bids. Minimum 3.',
    type: 'player',
    scope: 'series',
    important: false,
    icon: 'megaphone'
  },
  {
    id: 'shoat',
    name: 'SHOAT',
    description: 'What do YOU think it stands for?',
    technicalDefinition: 'Player who finished the series net-negative on their offensive bids — the summed team score across every hand they won the bid on is below zero. The most-negative net offensive total wins.',
    type: 'player',
    scope: 'series',
    important: false,
    icon: 'poop'
  },
  {
    id: 'folding_chairs',
    name: 'Folding Chairs',
    description: 'Spent the whole series folding',
    technicalDefinition: 'Team that folded the most hands across the series without being given a free trick. Minimum 10.',
    type: 'team',
    scope: 'series',
    important: false,
    icon: 'chair'
  }
];

/**
 * Returns all award definitions (both game and series)
 */
export function getAllAwards(): AwardDefinition[] {
  return [...gameAwards, ...seriesAwards];
}

/**
 * Returns all awards matching the specified criteria
 */
export function getAwards(options: {
  scope?: 'game' | 'series',
  type?: 'team' | 'player',
  important?: boolean
}): AwardDefinition[] {
  const allAwards = getAllAwards();
  
  return allAwards.filter(award => {
    if (options.scope && award.scope !== options.scope) return false;
    if (options.type && award.type !== options.type) return false;
    if (options.important !== undefined && award.important !== options.important) return false;
    return true;
  });
}

/**
 * Evaluates a specific award with the tracked data to determine if it was achieved
 * and who achieved it. Returns the award with the winner or null if no one qualifies.
 * Exported so tests can verify each award's eligibility logic directly (separate from the
 * selection algorithm, which only surfaces a capped, prioritized subset).
 */
export function evaluateAward(award: AwardDefinition, data: AwardTrackingData): AwardWithWinner | null {
  const { id, type } = award;
  
  // Team-specific awards
  if (type === 'team') {
    const teamStats = teamsOf(data);
    if (teamStats.length === 0) return null;
    
    switch (id) {
      case 'defensive_fortress': {
        // Count how many times each team set the bidding team
        // A team gets credit for setting opponents when they successfully defend
        
        const teamArray = teamsOf(data);
        if (teamArray.length < 2) return null;
        
        // Calculate sets against opponents by analyzing actual hands
        teamArray.forEach((team, teamIndex) => {
          let setsAgainstOpponents = 0;
          
          // Look through each hand to count when this team set the bidders
          data.hands.forEach(hand => {
            if (!isHandComplete(hand)) {
              return; // Skip incomplete hands
            }
            
            // Skip throw-in hands
            if (hand.length >= 2 && hand[1] === '0') {
              return;
            }
            
            try {
              const { bidWinner } = decodeHand(hand);
              const bidderTeam = (bidWinner - 1) % 2;
              const defendingTeam = 1 - bidderTeam;
              
              // Check if this team was defending and set the bidders
              if (defendingTeam === teamIndex) {
                const [score1, score2] = calculateScore(hand);
                const bidderScore = bidderTeam === 0 ? score1 : score2;
                
                // If bidder score is negative, they were set by defenders
                if (bidderScore < 0) {
                  setsAgainstOpponents++;
                }
              }
            } catch (e) {
              console.error('Error processing hand for defensive fortress:', hand, e);
            }
          });
          
          team.setsAgainstOpponents = setsAgainstOpponents;
        });
        
        // Find teams that meet the threshold (4+ sets)
        const qualifyingTeams = teamArray.filter(team => (team.setsAgainstOpponents || 0) >= 4);
        if (qualifyingTeams.length === 0) return null;
        
        // Find the team with the most sets
        const winner = qualifyingTeams.reduce((best, current) => 
          (current.setsAgainstOpponents || 0) > (best.setsAgainstOpponents || 0) ? current : best, qualifyingTeams[0]
        );
        
        // Check for a tie
        const secondBest = qualifyingTeams.find(team => 
          team !== winner && (team.setsAgainstOpponents || 0) === (winner.setsAgainstOpponents || 0)
        );
        
        // If there's a tie, return null (no award)
        if (secondBest) return null;
        
        return { 
          ...award, 
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'bid_specialists': {
        // Team with highest bid success rate (min 4 non-pepper bids, success rate >= 87.5%)
        const teamsWithRatios = teamStats.map((team, teamIndex) => {
          // Count non-pepper bids and sets
          let nonPepperBids = 0;
          let nonPepperSets = 0;
          
          // We need to analyze hand by hand to exclude pepper rounds
          data.hands.forEach((hand, handIndex) => {
            // Skip pepper rounds (first four hands)
            if (isPepperRound(handIndex) || !isHandComplete(hand)) return;
            
            try {
              const { bidWinner } = decodeHand(hand);
              const bidderTeamIndex = (bidWinner - 1) % 2;
              
              // Only count bids made by this team
              if (bidderTeamIndex === teamIndex) {
                nonPepperBids++;
                
                // Check if bid was successful (not set)
                const [score1, score2] = calculateScore(hand);
                const teamScore = teamIndex === 0 ? score1 : score2;
                if (teamScore < 0) {
                  nonPepperSets++;
                }
              }
            } catch (e) {
              console.error('Error processing hand for bid specialists:', hand, e);
            }
          });
          
          const successRatio = nonPepperBids > 0 ? 1 - (nonPepperSets / nonPepperBids) : 0;
          return { team, nonPepperBids, successRatio };
        });
        
        // Filter to only teams meeting the criteria
        const qualifyingTeams = teamsWithRatios.filter(item => 
          item.nonPepperBids >= 4 && item.successRatio >= 0.875
        );
        
        if (qualifyingTeams.length === 0) return null;
        
        // Highest success ratio, then the one that did it over more bids
        const best = pickBest(qualifyingTeams, t => [t.successRatio, t.nonPepperBids], id, data)!;
        return { 
          ...award, 
          winner: best.team.name,
          statDetails: calculateAwardStats(award.id, best.team.name, data)
        };
      }
      
      case 'remember_the_time': {
        // Team that overcame a 30+ point deficit
        const comebackTeam = teamStats.find(team => team.comebackAchieved);
        return comebackTeam ? {
          ...award,
          winner: comebackTeam.name,
          statDetails: calculateAwardStats(award.id, comebackTeam.name, data)
        } : null;
      }

      case 'dynamic_duo': {
        // Both teammates each scored >=10 net offensive points (net points on hands they bid).
        // The opposite of footprints_in_the_sand (one partner carrying the other).
        const duos = teamStats.flatMap((team, teamIndex) => {
          const mates = partners(teamIndex, data);
          return mates && mates.every(p => p.netPoints >= 10)
            ? [{ name: team.name, total: mates[0].netPoints + mates[1].netPoints }] : [];
        });
        const best = pickBest(duos, d => [d.total], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }


      case 'great_minds': {
        // Both teammates share a most-called trump (incl. no-trump), each with >=3 bids in it.
        const pairs = teamStats.flatMap((team, teamIndex) => {
          const mates = partners(teamIndex, data);
          const shared = mates && sharedFavoriteTrump(...mates);
          return shared ? [{ name: team.name, bids: shared.bids }] : [];
        });
        const best = pickBest(pairs, p => [p.bids], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }


      case 'misery_loves_company': {
        // Both teammates each went set on >=2 unforced (non-pepper-round) offensive bids.
        const playerNames = playerNamesOf(data);
        const setsByName: Record<string, number> = {};
        data.hands.forEach((hand, handIndex) => {
          if (isPepperRound(handIndex) || !isHandComplete(hand)) return;
          if (hand.length >= 2 && hand[1] === '0') return; // throw-in — nobody bid
          try {
            const { bidWinner } = decodeHand(hand);
            const bidderTeamIndex = (bidWinner - 1) % 2;
            const [score1, score2] = calculateScore(hand);
            const bidderScore = bidderTeamIndex === 0 ? score1 : score2;
            if (bidderScore < 0) { // the bidder's team went set (a fold would be non-negative)
              const name = playerNames[bidWinner - 1];
              setsByName[name] = (setsByName[name] ?? 0) + 1;
            }
          } catch { /* skip malformed hands */ }
        });
        const sunk = teamStats.flatMap((team, teamIndex) => {
          const sets = (partners(teamIndex, data) ?? []).map(p => setsByName[p.name] ?? 0);
          return sets.length === 2 && sets.every(n => n >= 2) ? [{ name: team.name, total: sets[0]! + sets[1]! }] : [];
        });
        const worst = pickBest(sunk, t => [t.total], id, data);
        return worst && {
          ...award,
          winner: worst.name,
          statDetails: calculateAwardStats(award.id, worst.name, data)
        };
      }

      case 'brick_wall': {
        // Defending team took ALL 6 tricks on a played hand (blanked the bidders). Very rare.
        const walls = [0, 0];
        data.hands.forEach(hand => {
          if (!isHandComplete(hand)) return;
          if (hand.length >= 2 && hand[1] === '0') return; // throw-in
          try {
            const { bidWinner, decision, tricks } = decodeHand(hand);
            if (decision !== 'P' || tricks !== 6) return; // must be played, defenders take all 6
            const bidderTeamIndex = (bidWinner - 1) % 2;
            walls[1 - bidderTeamIndex]++;
          } catch { /* skip malformed hands */ }
        });
        if (walls[0] === 0 && walls[1] === 0) return null;
        const best = pickBest([0, 1], team => [walls[team]!], id, data)!;
        return {
          ...award,
          winner: teamStats[best].name,
          statDetails: calculateAwardStats(award.id, teamStats[best].name, data)
        };
      }

      case 'steamroller': {
        // Won by 30+ points.
        const best = pickBest(teamStats.filter((_, i) => { const g = gameMargins(data); return g?.winner === i && g.margin >= 30; }), () => [], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }

      case 'snatched_defeat': {
        // Lost after leading by 15+ points. The mirror image of remember_the_time, at a lower bar.
        const best = pickBest(teamStats.filter((_, i) => { const g = gameMargins(data); return g && g.winner !== i && g.blownLead >= 15; }), () => [], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }

      case 'cold_feet':
      case 'folding_chairs': {
        // Most folds that earned nothing: min 5 in a game, 10 in a series.
        const folders = teamStats
          .map((team, teamIndex) => ({ name: team.name, folds: emptyHandedFolds(teamIndex, data) }))
          .filter(t => t.folds >= (id === 'cold_feet' ? 5 : 10));
        const best = pickBest(folders, t => [t.folds], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }

      case 'helping_hand': {
        // Team that gave away the most points in negotiations
        const teamsWithNegotiations = teamStats.map(team => {
          let pointsGivenInNegotiations = 0;
          
          // Analyze hands to count points given in negotiations
          data.hands.forEach(hand => {
            if (!isHandComplete(hand)) return;
            
            try {
              const { bidWinner, decision, tricks } = decodeHand(hand);
              // Only count hands where this team was bidding and negotiated
              const bidderTeamIndex = (bidWinner - 1) % 2;
              const teamIndex = teamsOf(data).indexOf(team);
              
              if (bidderTeamIndex === teamIndex && decision === 'F' && tricks > 0) {
                // This was a negotiation where the team gave away tricks
                pointsGivenInNegotiations += tricks;
              }
            } catch (e) {
              console.error('Error processing hand for helping hand:', hand, e);
            }
          });
          
          return { team, pointsGivenInNegotiations };
        });
        
        // Filter to teams meeting minimum threshold
        const qualifyingTeams = teamsWithNegotiations.filter(item => 
          item.pointsGivenInNegotiations >= 5
        );
        
        if (qualifyingTeams.length === 0) return null;
        
        // Find team that gave away the most points
        const winner = pickBest(qualifyingTeams, t => [t.pointsGivenInNegotiations], id, data)!;
        
        return { 
          ...award, 
          winner: winner.team.name,
          statDetails: calculateAwardStats(award.id, winner.team.name, data)
        };
      }
      
      case 'bid_bullies': {
        // Team with the most successful high-value bids (6, Moon, Double Moon). Require a real habit
        // of it (3+ across the series) and a clear untied lead — not just "made one more than you".
        const qualifyingTeams = teamStats.filter(team => team.highValueBids.successes >= 3);
        if (qualifyingTeams.length === 0) return null;

        const winner = qualifyingTeams.reduce((most, current) =>
          current.highValueBids.successes > most.highValueBids.successes ? current : most
        );
        const tiedForLead = qualifyingTeams.some(
          t => t !== winner && t.highValueBids.successes === winner.highValueBids.successes
        );
        if (tiedForLead) return null;

        return {
          ...award, 
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'streak_masters': {
        // Team with the longest scoring streak — require a genuine run (4+), not a lucky pair.
        const winner = teamStats.reduce((longest, current) =>
          current.longestStreak > longest.longestStreak ? current : longest
        );

        if (winner.longestStreak < 4) return null;
        const tiedForLead = teamStats.some(t => t !== winner && t.longestStreak === winner.longestStreak);
        if (tiedForLead) return null;

        return {
          ...award, 
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'defensive_specialists': {
        // Team with highest defensive success rate (series)
        const qualifyingTeams = teamStats.filter(team => team.totalDefenses >= 5); // Higher minimum for series
        if (qualifyingTeams.length === 0) return null;

        const winner = pickBest(qualifyingTeams, t => [t.defensiveSuccessRate, t.totalDefenses], id, data)!;

        // A "specialist" must defend better than a coin flip — not merely be the highest of two poor
        // rates. Without a floor this fires every series.
        if (winner.defensiveSuccessRate < 0.5) return null;

        return {
          ...award,
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }

      case 'cut_to_the_quick': {
        // Won the best-of-three series in a 2-0 sweep: the winner has 2 wins and the opponent 0.
        if (data.winningTeam === null || data.winningTeam === undefined) return null;
        const score = data.seriesScore;
        if (!score) return null;
        if (score[1 - data.winningTeam] !== 0 || score[data.winningTeam] < 2) return null;
        const name = data.winningTeamName || teamStats[data.winningTeam]?.name;
        if (!name) return null;
        return {
          ...award,
          winner: name,
          statDetails: calculateAwardStats(award.id, name, data)
        };
      }

      case 'punching_bag': {
        // Team most often shut out defending a 4/5 bid it could have folded (min 2). NOTE: this is
        // declared `type: 'team'`, so its case MUST live in the team switch (evaluateAward
        // dispatches on award.type) — it was once in the player switch and could never be given.
        const bags = teamStats
          .map((team, teamIndex) => ({ name: team.name, shutouts: avoidableShutouts(teamIndex, data) }))
          .filter(t => t.shutouts >= 2);
        const worst = pickBest(bags, t => [t.shutouts], id, data);
        return worst && {
          ...award,
          winner: worst.name,
          statDetails: calculateAwardStats(award.id, worst.name, data)
        };
      }

    }
  }

  // Player-specific awards
  if (type === 'player') {
    const playerStats = playersOf(data);
    if (playerStats.length === 0) return null;
    
    switch (id) {
      case 'flawless': {
        // Made every bid (min 5). Most bids wins.
        const best = pickBest(playerStats.filter(p => p.bidsWon >= 5 && p.bidsFailed === 0), p => [p.bidsWon], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }

      case 'wallflower': {
        // Fewest unforced bids won, at most 1.
        const won = unforcedBidsWon(data);
        const quiet = playerStats.map((p, i) => ({ name: p.name, bids: won?.[i] ?? Infinity })).filter(p => p.bids <= 1);
        const best = pickBest(quiet, p => [-p.bids], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }

      case 'trump_master': {
        // Highest suited (non-no-trump) success rate, min 5 bids. A "master" must actually be good:
        // with only 3 bids required, someone made 70% of them in ~96% of games.
        const masters = playerStats
          .map(player => ({ name: player.name, ...suitedBids(player) }))
          .filter(p => p.attempts >= 5 && p.successes / p.attempts >= 0.7);
        const best = pickBest(masters, p => [p.successes / p.attempts, p.attempts], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }
      

      
      case 'bid_royalty': {
        // Player who DOMINATED the bidding: the most bids won (min 6), with a clear untied lead.
        // Without these floors this award trivially fires every game (someone always bids the most).
        const winner = playerStats.reduce((most, current) =>
          current.bidsWon > most.bidsWon ? current : most
        );

        if (winner.bidsWon < 6) return null;
        const tiedForLead = playerStats.some(p => p !== winner && p.bidsWon === winner.bidsWon);
        if (tiedForLead) return null;

        return {
          ...award,
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'clutch_player': {
        // Player who made winning bid
        const clutchPlayer = playerStats.find(player => player.wonFinalBid);
        return clutchPlayer ? { 
          ...award, 
          winner: clutchPlayer.name,
          statDetails: calculateAwardStats(award.id, clutchPlayer.name, data)
        } : null;
      }
      
      case 'honeypot': {
        // Player with most Big Fours, minimum 1 required
        const qualifyingPlayers = playerStats.filter(player => player.bigFours >= 1);
        if (qualifyingPlayers.length === 0) return null;
        
        const winner = pickBest(qualifyingPlayers, p => [p.bigFours], id, data)!;
        
        return { 
          ...award, 
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'shoot_for_the_moons': {
        // Player with the most successful moons/double moons in a single game (min 2)
        const shooters = playerStats
          .map((player, index) => ({
            name: player.name,
            moons: data.hands.filter(hand => {
              if (!isHandComplete(hand)) return false;
              const { bidWinner, bid } = decodeHand(hand);
              return bidWinner === index + 1 && (bid === 'M' || bid === 'D') &&
                calculateScore(hand)[index % 2]! > 0;
            }).length
          }))
          .filter(p => p.moons >= 2);
        const best = pickBest(shooters, p => [p.moons], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }

      


      case 'footprints_in_the_sand': {
        // Player whose team won but partner contributed 25% or less of combined net points
        if (data.winningTeam === undefined) return null;
        
        const winningTeamPlayers = playerStats.filter(player => player.team === data.winningTeam);
        if (winningTeamPlayers.length !== 2) return null;
        
        const [player1, player2] = winningTeamPlayers;
        // Use signed net points: a player who bled points should NOT count as a dominant contributor.
        const totalContribution = player1.netPoints + player2.netPoints;

        // If the team's combined net contribution isn't positive, "carried the team" is meaningless.
        if (totalContribution <= 0) return null;

        const player1Percentage = player1.netPoints / totalContribution;
        const player2Percentage = player2.netPoints / totalContribution;
        
        // Check if one player dominated (75%+) while partner contributed little (25% or less)
        if (player1Percentage >= 0.75 && player2Percentage <= 0.25) {
          return { 
            ...award, 
            winner: player1.name,
            statDetails: calculateAwardStats(award.id, player1.name, data)
          };
        } else if (player2Percentage >= 0.75 && player1Percentage <= 0.25) {
          return { 
            ...award, 
            winner: player2.name,
            statDetails: calculateAwardStats(award.id, player2.name, data)
          };
        }
        
        return null;
      }
      
      case 'playing_it_safe': {
        // Player with 80%+ of successful non-pepper bids as 4-bids, min 5 successful.
        // Compute each player's ratio in a single pass, then qualify and rank.
        const playerNames = playerNamesOf(data);
        const playersWithRatios = playerStats.map(player => {
          let successfulNonPepper4Bids = 0;
          let totalSuccessfulNonPepperBids = 0;
          const playerIndex = playerNames.indexOf(player.name) + 1;

          data.hands.forEach((hand, handIndex) => {
            if (isPepperRound(handIndex) || !isHandComplete(hand)) return;

            try {
              const { bidWinner, bid } = decodeHand(hand);
              if (bidWinner === playerIndex) {
                const [score1, score2] = calculateScore(hand);
                const bidderTeamIndex = (bidWinner - 1) % 2;
                const bidderScore = bidderTeamIndex === 0 ? score1 : score2;

                // If bid was successful (not set)
                if (bidderScore >= 0) {
                  totalSuccessfulNonPepperBids++;
                  if (bid === 4) {
                    successfulNonPepper4Bids++;
                  }
                }
              }
            } catch {
              // Skip invalid hands
            }
          });

          const ratio = totalSuccessfulNonPepperBids > 0 ? successfulNonPepper4Bids / totalSuccessfulNonPepperBids : 0;
          return { player, ratio, totalSuccessfulNonPepperBids };
        });

        const qualifyingPlayers = playersWithRatios.filter(
          p => p.totalSuccessfulNonPepperBids >= 5 && p.ratio >= 0.8
        );
        if (qualifyingPlayers.length === 0) return null;

        // Find player with highest percentage of 4-bids
        const winner = pickBest(qualifyingPlayers, p => [p.ratio, p.totalSuccessfulNonPepperBids], id, data)!;

        return {
          ...award,
          winner: winner.player.name,
          statDetails: calculateAwardStats(award.id, winner.player.name, data)
        };
      }
      
      case 'no_trump_no_problem': {
        // Player who bid no-trump 60%+ of the time, with at least 3 no-trump bids.
        // Compute each player's ratio in a single pass, then qualify and rank.
        const playerNames = playerNamesOf(data);
        const playersWithRatios = playerStats.map(player => {
          let noTrumpBids = 0;
          let totalBids = 0;
          const playerIndex = playerNames.indexOf(player.name) + 1;

          data.hands.forEach(hand => {
            if (!isHandComplete(hand)) return;

            try {
              const { bidWinner, trump } = decodeHand(hand);
              if (bidWinner === playerIndex) {
                totalBids++;
                if (trump === 'N') {
                  noTrumpBids++;
                }
              }
            } catch {
              // Skip invalid hands
            }
          });

          const ratio = totalBids > 0 ? noTrumpBids / totalBids : 0;
          return { player, ratio, noTrumpBids };
        });

        const qualifyingPlayers = playersWithRatios.filter(
          p => p.noTrumpBids >= 3 && p.ratio >= 0.6
        );
        if (qualifyingPlayers.length === 0) return null;

        // Find player with highest percentage of no-trump bids
        const winner = pickBest(qualifyingPlayers, p => [p.ratio, p.noTrumpBids], id, data)!;

        return {
          ...award,
          winner: winner.player.name,
          statDetails: calculateAwardStats(award.id, winner.player.name, data)
        };
      }
      
      case 'overreaching': {
        // Highest average value among failed bids the player chose to make (min 2). The average must
        // be at least 5: failing a couple of minimum bids isn't reaching for much.
        const reachers = playerStats
          .map(player => ({ name: player.name, failed: failedChosenBids(player.name, data) }))
          .filter(p => p.failed.length >= 2 && average(p.failed) >= 5);
        const worst = pickBest(reachers, p => [average(p.failed), p.failed.length], id, data);
        return worst && {
          ...award,
          winner: worst.name,
          statDetails: calculateAwardStats(award.id, worst.name, data)
        };
      }
      

      
      case 'false_confidence': {
        // Player with the most failed no-trump bids — min 2, so it rewards a PATTERN of over-
        // confident no-trump bidding, not a single unlucky one.
        const qualifyingPlayers = playerStats.filter(player => {
          const failedNoTrumps = player.trumpBids['N'] ? player.trumpBids['N'].attempts - player.trumpBids['N'].successes : 0;
          return failedNoTrumps >= 2;
        });
        
        if (qualifyingPlayers.length === 0) return null;
        
        const winner = pickBest(qualifyingPlayers, p => [p.trumpBids['N']!.attempts - p.trumpBids['N']!.successes], id, data)!;
        
        return { 
          ...award, 
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'series_mvp': {
        // Player with the highest net points — but an MVP must be a net-POSITIVE contributor and the
        // clear (untied) leader, not merely "least bad". Without these floors this fires every series.
        if (playerStats.length === 0) return null;

        const winner = playerStats.reduce((best, current) =>
          current.netPoints > best.netPoints ? current : best
        );

        if (winner.netPoints <= 0) return null;
        const tiedForLead = playerStats.some(p => p !== winner && p.netPoints === winner.netPoints);
        if (tiedForLead) return null;

        return {
          ...award,
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'suit_specialist': {
        // Best success rate in a single suit (not no-trump) bid at least 5 times. They must actually
        // be GOOD in it (>=70%), not merely the least-bad of the qualifiers.
        const specialists = playerStats.flatMap(player => {
          const best = bestSuit(player);
          return best && best.rate >= 0.7 ? [{ name: player.name, ...best }] : [];
        });
        const best = pickBest(specialists, p => [p.rate, p.attempts], id, data);
        return best && {
          ...award,
          winner: best.name,
          statDetails: calculateAwardStats(award.id, best.name, data)
        };
      }
      

      
      case 'pepper_perfect': {
        // Perfect pepper round record, with at least 2 sets (one alone happened in ~84% of series)
        const qualifyingPlayers = playerStats.filter(player => 
          player.pepperRoundBids.attempts > 0 && 
          player.pepperRoundBids.attempts === player.pepperRoundBids.successes &&
          player.pepperRoundBids.opponents_set >= 2
        );
        
        if (qualifyingPlayers.length === 0) return null;

        // Most successful pepper bids; partners often tie on opponents set, since they share those.
        const player = pickBest(
          qualifyingPlayers, p => [p.pepperRoundBids.successes, p.pepperRoundBids.opponents_set], id, data);
        return player ? {
          ...award, 
          winner: player.name,
          statDetails: calculateAwardStats(award.id, player.name, data)
        } : null;
      }
      
      case 'moon_struck': {
        // Most failed moon/double moon attempts.
        // Count only failed Moon (7) and Double Moon (14) bids from failedBidValues,
        // NOT 6-bids (which highValueBids would also include).
        const countMoonFailures = (player: typeof playerStats[number]) =>
          player.failedBidValues.filter(value => value === 7 || value === 14).length;

        const qualifyingPlayers = playerStats.filter(player => {
          // At least 2 failed moon/double moon bids (lowered from 3 — 3 almost never happens in real,
          // conservative play, so the award could never fire off the aggressive random sim).
          return countMoonFailures(player) >= 2;
        });

        if (qualifyingPlayers.length === 0) return null;

        const winner = pickBest(qualifyingPlayers, p => [countMoonFailures(p)], id, data)!;
        
        return { 
          ...award, 
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
      
      case 'feast_or_famine': {
        // Player with highest standard deviation in points
        const qualifyingPlayers = playerStats.filter(player => player.pointsPerBid.length >= 4);
        if (qualifyingPlayers.length === 0) return null;
        
        const playersWithStdDev = qualifyingPlayers.map(player => {
          // Calculate standard deviation
          const mean = player.pointsPerBid.reduce((sum, val) => sum + val, 0) / player.pointsPerBid.length;
          const squaredDiffs = player.pointsPerBid.map(val => Math.pow(val - mean, 2));
          const variance = squaredDiffs.reduce((sum, val) => sum + val, 0) / player.pointsPerBid.length;
          const stdDev = Math.sqrt(variance);
          
          return { player, stdDev };
        });
        
        const winnerData = pickBest(playersWithStdDev, p => [p.stdDev], id, data)!;

        // Require genuinely wild swings, not just the highest of several steady players.
        if (winnerData.stdDev < 6) return null;

        return {
          ...award,
          winner: winnerData.player.name,
          statDetails: calculateAwardStats(award.id, winnerData.player.name, data)
        };
      }

      case 'moonshot': {
        // Player with the most SUCCESSFUL moon/double-moon bids across the series (min 2). The
        // positive counterpart to moon_struck.
        const playerNames = playerNamesOf(data);
        const moonsByName: Record<string, number> = {};
        data.hands.forEach(hand => {
          if (!isHandComplete(hand)) return;
          if (hand.length >= 2 && hand[1] === '0') return; // throw-in
          try {
            const { bidWinner, bid } = decodeHand(hand);
            if (bid !== 'M' && bid !== 'D') return;
            const bidderTeamIndex = (bidWinner - 1) % 2;
            const [s1, s2] = calculateScore(hand);
            const bidderScore = bidderTeamIndex === 0 ? s1 : s2;
            if (bidderScore > 0) { // made the moon
              const name = playerNames[bidWinner - 1];
              moonsByName[name] = (moonsByName[name] ?? 0) + 1;
            }
          } catch { /* skip malformed hands */ }
        });
        const qualifying = playerStats.filter(p => (moonsByName[p.name] ?? 0) >= 2);
        if (qualifying.length === 0) return null;
        const winner = pickBest(qualifying, p => [moonsByName[p.name] ?? 0], id, data)!;
        return {
          ...award,
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }

      case 'big_talker': {
        // Player with the most failed bids across the series (min 3), counting only bids they chose
        // to make: forced pepper bids alone used to qualify someone in nearly every series.
        const talkers = playerStats
          .map(player => ({ name: player.name, failed: failedChosenBids(player.name, data).length }))
          .filter(p => p.failed >= 3);
        const worst = pickBest(talkers, p => [p.failed], id, data);
        return worst && {
          ...award,
          winner: worst.name,
          statDetails: calculateAwardStats(award.id, worst.name, data)
        };
      }

      


      case 'reeks_of_weakness': {
        // Player who WON THE BID (not necessarily the hand) with >=2 six-bids in a single game.
        // A strong hand bids a moon; a 6-bid hedges against the opponents stealing a trick or two.
        const playerNames = playerNamesOf(data);
        const sixBidsByName: Record<string, number> = {};
        data.hands.forEach(hand => {
          if (!isHandComplete(hand)) return;
          if (hand.length >= 2 && hand[1] === '0') return; // throw-in — nobody bid
          try {
            const { bidWinner, bid } = decodeHand(hand);
            // decodeHand returns numeric bids as NUMBERS, so a 6-bid is `6`, not '6'.
            if (bid !== 6) return;
            const name = playerNames[bidWinner - 1];
            if (name) sixBidsByName[name] = (sixBidsByName[name] ?? 0) + 1;
          } catch { /* skip malformed hands */ }
        });
        const qualifying = playerStats.filter(p => (sixBidsByName[p.name] ?? 0) >= 2);
        if (qualifying.length === 0) return null;
        const winner = pickBest(qualifying, p => [sixBidsByName[p.name] ?? 0], id, data)!;
        return {
          ...award,
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }

      case 'shoat': {
        // Player who finished the series net-negative on their offensive bids (netPoints is the
        // summed team score across every hand they bid). Most-negative total wins.
        const qualifying = playerStats.filter(p => p.netPoints < 0);
        if (qualifying.length === 0) return null;
        const winner = pickBest(qualifying, p => [-p.netPoints], id, data)!;
        return {
          ...award,
          winner: winner.name,
          statDetails: calculateAwardStats(award.id, winner.name, data)
        };
      }
    }
  }

  return null; // No winner determined for this award
}

// ==============================
// Award Selection
// ==============================

// Awards fall into three display buckets. "Dubious" (tongue-in-cheek) awards are identified by id;
// everything else is bucketed by `type`. Kept as id sets rather than a schema field to avoid
// touching every award definition.
const GAME_DUBIOUS_IDS = new Set([
  'overreaching', 'false_confidence', 'helping_hand', 'playing_it_safe', 'no_trump_no_problem',
  'reeks_of_weakness', 'wallflower', 'cold_feet', 'snatched_defeat',
]);
const SERIES_DUBIOUS_IDS = new Set([
  'moon_struck', 'punching_bag', 'feast_or_famine', 'big_talker', 'shoat', 'folding_chairs',
]);

type AwardCategory = 'team' | 'player' | 'dubious';

/**
 * Single source of truth for which awards belong in the tongue-in-cheek "dubious" bucket.
 * Consumers that need this classification (the amber card styling in `game.ts`, the award-selection
 * regression test) MUST import this rather than keeping a parallel id list — those copies drifted.
 */
export function isDubiousAward(id: string): boolean {
  return GAME_DUBIOUS_IDS.has(id) || SERIES_DUBIOUS_IDS.has(id);
}

function awardCategory(award: AwardDefinition): AwardCategory {
  if (isDubiousAward(award.id)) return 'dubious';
  return award.type;
}

// Selection weights: when several awards in a category are eligible, higher-weighted ones are more
// likely to be picked. Rarer / more notable awards are weighted UP so they aren't drowned out by
// the always-on generic ones (e.g. bid_royalty). Anything not listed defaults to weight 1. These
// only affect which eligible award SURFACES — never whether it's eligible. Tune freely.
const AWARD_WEIGHTS: Record<string, number> = {
  // Rare + notable — showcase these.
  remember_the_time: 3, shoot_for_the_moons: 3, moon_struck: 3, pepper_perfect: 3,
  brick_wall: 3, great_minds: 3, dynamic_duo: 3, moonshot: 3, reeks_of_weakness: 3, shoat: 3,
  // Uncommon / characterful.
  honeypot: 2, footprints_in_the_sand: 2, playing_it_safe: 2, bid_specialists: 2, no_trump_no_problem: 2,
  false_confidence: 2, helping_hand: 2, clutch_player: 2, suit_specialist: 2, misery_loves_company: 2,
  cut_to_the_quick: 2, flawless: 2, cold_feet: 2, snatched_defeat: 2,
  // Everything else (bid_royalty, trump_master, overreaching, defensive_fortress,
  // defensive_specialists, bid_bullies, streak_masters, series_mvp, feast_or_famine,
  // punching_bag, wallflower, steamroller, folding_chairs) defaults to weight 1.
};
const awardWeight = (id: string): number => AWARD_WEIGHTS[id] ?? 1;

// Weighted random pick. `rng()` returns a float in [0, 1). Weight 0 or a single item still works.
function weightedPick(items: AwardWithWinner[], rng: () => number): AwardWithWinner | null {
  if (items.length === 0) return null;
  const weights = items.map(a => awardWeight(a.id));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1]; // floating-point safety net
}

/**
 * Shared core: select up to three awards — one team, one player, one "dubious" — chosen at RANDOM
 * from among all awards that are actually eligible in each bucket.
 *
 * Why random: the previous algorithm walked a fixed list and took the FIRST eligible award per
 * bucket, which structurally starved most awards — e.g. `footprints_in_the_sand` was eligible in
 * ~half of games yet surfaced in none, because `bid_royalty`/`trump_master` always came first.
 * Weighted sampling among the eligible gives every award a shot (with rarer/notable ones favoured
 * via AWARD_WEIGHTS) and adds variety across games.
 *
 * When nobody earned anything in a category, its slot goes to another eligible award from any
 * category, so three awards show whenever three were earned.
 *
 * `rng` is injectable so tests can seed it for determinism; production uses Math.random.
 */
function selectAwardsByCategory(
  awards: AwardDefinition[],
  data: AwardTrackingData,
  rng: () => number,
): AwardWithWinner[] {
  const selected: AwardWithWinner[] = [];
  const earned = awards.map(a => evaluateAward(a, data)).filter((r): r is AwardWithWinner => r !== null);
  const pickFrom = (candidates: AwardWithWinner[]) => {
    const pick = weightedPick(candidates.filter(a => !selected.includes(a)), rng);
    if (pick) selected.push(pick);
  };
  const categories: AwardCategory[] = ['team', 'player', 'dubious'];
  for (const category of categories) pickFrom(earned.filter(a => awardCategory(a) === category));
  for (let empty = categories.length - selected.length; empty > 0; empty--) pickFrom(earned);
  return selected;
}

/**
 * Select awards for a completed single game (up to 3: one team, one player, one dubious, with gaps filled).
 */
export function selectGameAwards(
  data: AwardTrackingData,
  rng: () => number = Math.random,
): AwardWithWinner[] {
  if (!data || !data.playerStats || !data.teamStats) {
    console.error('Invalid award data provided to selectGameAwards');
    return [];
  }
  return selectAwardsByCategory(getAwards({ scope: 'game' }), data, rng);
}

/**
 * Select awards for a completed series (up to 3: one team, one player, one dubious, with gaps filled).
 */
export function selectSeriesAwards(
  data: AwardTrackingData,
  rng: () => number = Math.random,
): AwardWithWinner[] {
  if (!data || !data.playerStats || !data.teamStats) {
    console.error('Invalid award data provided to selectSeriesAwards');
    return [];
  }
  return selectAwardsByCategory(getAwards({ scope: 'series' }), data, rng);
}
