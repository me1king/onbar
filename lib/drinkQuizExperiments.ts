import { createHash } from 'crypto';

export type DrinkQuizExperimentVariant = 'A' | 'B';

export function assignDrinkQuizExperimentVariant(experimentId: string, quizSessionId: string): DrinkQuizExperimentVariant {
  const bucket = createHash('sha256')
    .update(`${experimentId}:${quizSessionId}`)
    .digest()[0] % 2;
  return bucket === 0 ? 'A' : 'B';
}

export function wilsonInterval(successes: number, trials: number) {
  if (!Number.isSafeInteger(successes) || !Number.isSafeInteger(trials)
    || trials < 1 || successes < 0 || successes > trials) return null;

  const z = 1.96;
  const proportion = successes / trials;
  const denominator = 1 + z ** 2 / trials;
  const center = (proportion + z ** 2 / (2 * trials)) / denominator;
  const margin = z * Math.sqrt((proportion * (1 - proportion) + z ** 2 / (4 * trials)) / trials) / denominator;
  return {
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin)
  };
}

export function getDrinkQuizExperimentWinner(
  variantA: { exposures: number; orders: number },
  variantB: { exposures: number; orders: number }
): DrinkQuizExperimentVariant | null {
  if (variantA.exposures < 100 || variantB.exposures < 100) return null;
  const intervalA = wilsonInterval(variantA.orders, variantA.exposures);
  const intervalB = wilsonInterval(variantB.orders, variantB.exposures);
  if (!intervalA || !intervalB) return null;
  if (intervalA.lower > intervalB.upper) return 'A';
  if (intervalB.lower > intervalA.upper) return 'B';
  return null;
}
