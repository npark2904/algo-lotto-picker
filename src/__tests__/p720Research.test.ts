import { describe, expect, it } from 'vitest';
import {
  anyHitProbFromD,
  chiSquareSf,
  distinctSuffixCounts,
  exactSuffixProb,
  holmAdjust,
  maxDistinct,
  nestedSuffixes,
  normalCdf,
  normalQuantile,
  poissonBinomialPmf,
  poissonBinomialUpperTail,
  rankStatTable,
  singleTicketExpectedPrize,
  singleTicketTheory,
} from '../../scripts/research/p720_stats';
import { countSuffixMatches } from '../p720/utils/pensionRules';

describe('연금복권 연구용 통계 함수 (Phase 9 R)', () => {
  it('끝자리 일치 길이 분포가 6자리 전수 조사와 같다', () => {
    const ticket = [3, 1, 4, 1, 5, 9];
    const counts = new Array<number>(7).fill(0);
    const draw = [0, 0, 0, 0, 0, 0];
    for (let v = 0; v < 1_000_000; v += 1) {
      let x = v;
      for (let p = 5; p >= 0; p -= 1) {
        draw[p] = x % 10;
        x = Math.floor(x / 10);
      }
      counts[countSuffixMatches(ticket, draw)] += 1;
    }
    for (let m = 0; m <= 6; m += 1) {
      expect(counts[m] / 1_000_000).toBeCloseTo(exactSuffixProb(m), 12);
    }
  });

  it('본번호 등수 확률 + 낙첨 = 1, 보너스는 따로, 장당 기대 상금 750원', () => {
    const { rows, bonus } = singleTicketTheory();
    const win = rows.reduce((a, r) => a + r.prob, 0);
    expect(win + exactSuffixProb(0)).toBeCloseTo(1, 12);
    expect(bonus.prob).toBeCloseTo(1e-6, 15);
    expect(singleTicketExpectedPrize()).toBeCloseTo(750, 9);
  });

  it('순위 통계량: 평균은 동점과 무관하게 0.5, 분산은 동점이 없으면 (K²-1)/(12(K-1)²)', () => {
    const distinct = rankStatTable([5, 1, 9, 3, 7, 2, 8, 4, 6, 0]);
    const mean = distinct.r.reduce((a, b) => a + b, 0) / 10;
    expect(mean).toBeCloseTo(0.5, 12);
    expect(distinct.variance).toBeCloseTo(99 / 12 / 81, 12);
    const tied = rankStatTable([5, 5, 5, 1, 1, 9, 9, 9, 9, 0]);
    expect(tied.r.reduce((a, b) => a + b, 0) / 10).toBeCloseTo(0.5, 12);
    expect(tied.variance).toBeLessThan(distinct.variance);
    const allTied = rankStatTable(new Array<number>(10).fill(50));
    expect(allTied.variance).toBeCloseTo(0, 12);
  });

  it('중첩 끝자리 구성이 모든 k 에서 D_k = min(n, 10^k) 를 달성한다', () => {
    for (const n of [1, 5, 10, 11, 15, 20, 30, 50, 100, 101, 250]) {
      const suffix = nestedSuffixes(n, 3).map((s) => [0, 0, 0, ...s]);
      const d = distinctSuffixCounts(suffix, 3);
      for (let k = 1; k <= 3; k += 1) {
        expect(d[k - 1]).toBe(maxDistinct(n, k));
      }
    }
    expect(anyHitProbFromD(10, 1)).toBeCloseTo(1, 12);
    expect(anyHitProbFromD(5, 2)).toBeCloseTo(0.05, 12);
  });

  it('Poisson-binomial 분포: 합이 1, 같은 p 면 이항분포', () => {
    const pmf = poissonBinomialPmf([0.3, 0.3, 0.3, 0.3]);
    expect(pmf.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(pmf[2]).toBeCloseTo(6 * 0.09 * 0.49, 12);
    const mixed = poissonBinomialPmf([0.1, 0.5, 0.9]);
    expect(poissonBinomialUpperTail(mixed, 0)).toBeCloseTo(1, 12);
    expect(poissonBinomialUpperTail(mixed, 3)).toBeCloseTo(0.045, 12);
  });

  it('분포 함수와 Holm 보정', () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 4);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 5);
    expect(chiSquareSf(16.919, 9)).toBeCloseTo(0.05, 3);
    expect(chiSquareSf(32.76, 44)).toBeGreaterThan(0.8);
    expect(holmAdjust([0.01, 0.04, 0.03])).toEqual([0.03, 0.06, 0.06]);
  });
});
