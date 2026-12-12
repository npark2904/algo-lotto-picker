import { useEffect, useState } from 'react';
import { generateTickets, type SlipEvaluationInput } from '../algorithms/ticketGenerator';
import { averageCrowdMultiplier } from '../analytics/crowdScore';
import { estimateRoundHitProbability } from '../analytics/roundHitProbability';
import type { ArrangementMetric } from '../components/ArrangementCard';
import type {
  CombinationFilterConfig,
  CompositeEvaluation,
  GeneratedTicket,
  PersonalCondenserInput,
  PurchasePlan,
} from '../types/lotto';
import { normalizePurchasePlan } from '../utils/purchasePlan';

const SAMPLES = 20000;
const DEBOUNCE_MS = 300;

function distinctGames(tickets: GeneratedTicket[]): number[][] {
  return Array.from(new Map(tickets.map((t) => [t.numbers.join(','), t.numbers])).values());
}

/**
 * Round-hit probability of the final games under random draws, and of the same plan spread over
 * all 45 numbers (the most the game count allows). Recomputed 300ms after the inputs settle.
 */
export function useArrangementMetric(input: {
  tickets: GeneratedTicket[];
  evaluation: CompositeEvaluation;
  personalInput: PersonalCondenserInput;
  filterConfig: CombinationFilterConfig;
  purchasePlan: PurchasePlan;
  slipEvaluations: SlipEvaluationInput[];
  arrangementSeed: number;
}): ArrangementMetric | null {
  const { tickets, evaluation, personalInput, filterConfig, purchasePlan, slipEvaluations, arrangementSeed } =
    input;
  const [metric, setMetric] = useState<ArrangementMetric | null>(null);

  useEffect(() => {
    if (tickets.length === 0) {
      setMetric(null);
      return;
    }
    const timer = window.setTimeout(() => {
      const hitProb = estimateRoundHitProbability(distinctGames(tickets), SAMPLES, 1);
      const maxTickets = generateTickets(evaluation, personalInput, filterConfig, {
        samplingMode: 'top',
        purchasePlan: {
          ...normalizePurchasePlan(purchasePlan),
          arrangement: { mode: 'spread', poolSize: 45 },
        },
        slipEvaluations,
        arrangementSeed,
      });
      const maxHitProb = estimateRoundHitProbability(distinctGames(maxTickets), SAMPLES, 1);
      setMetric({
        hitProb,
        maxHitProb: Math.max(hitProb, maxHitProb),
        crowdMultiplier: averageCrowdMultiplier(distinctGames(tickets)),
      });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [tickets, evaluation, personalInput, filterConfig, purchasePlan, slipEvaluations, arrangementSeed]);

  return metric;
}
