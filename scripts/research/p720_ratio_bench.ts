/* Phase 9 R6: 연금복권 자동 비율 찾기(optimizeP720RatiosAsync)의 Node 단일 스레드 탐색 시간.
 * bundle: node_modules/.bin/esbuild scripts/research/p720_ratio_bench.ts --bundle --platform=node --format=esm --outfile=<tmp>/p720_bench.mjs
 * usage:  node <tmp>/p720_bench.mjs data/p720_draws.json > scripts/research/p720_ratio_bench_report.md
 * env: CASES="K:rounds:combos,..." (기본 "5:40:2,5:40:10,5:80:10"), RUN_LIMIT_S (이 시간을 넘길 것으로 예측되면 실행하지 않고 예측만 기록, 기본 400)
 * 시간 가드(`maxDurationMs`)를 켠 채로 예측값(estimatedSeconds)을 받고, 예측이 RUN_LIMIT_S 이하이면 가드를 끄고 실제로 돌린다.
 */
import fs from 'node:fs';
import { optimizeP720RatiosAsync } from '../../src/p720/analytics/ratioOptimizer';
import type { PensionAlgorithmParams, PensionDraw, PredictorId } from '../../src/p720/types/p720';
import { DEFAULT_PENSION_FILTER } from '../../src/p720/utils/pensionRules';

const file = process.argv[2] ?? 'data/p720_draws.json';
const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { draws: PensionDraw[] };
const draws = [...raw.draws].sort((a, b) => a.round - b.round);
const PARAMS: PensionAlgorithmParams = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 };
const IDS: PredictorId[] = ['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy', 'metaAdaptive'];
const cases = (process.env.CASES ?? '5:40:2,5:40:10,5:80:10')
  .split(',')
  .map((c) => c.split(':').map(Number) as [number, number, number]);
const RUN_LIMIT_S = Number(process.env.RUN_LIMIT_S ?? 400);

const out: string[] = [];
const P = (s = '') => out.push(s);
P('# 연금복권 R6 보고서 (자동 비율 찾기 탐색 시간, Node 단일 스레드)');
P();
P('알고리즘 K개(앞에서부터 meanReversion, gapHazard, emaMomentum, markovSynergy, metaAdaptive), 세트 모드, 직감 번호 없음, 필터 켬. 시간 가드 예측값을 먼저 받고, 예측이 한도 이하이면 실제로 돌린다.');
P();
P('| K | 테스트 회차 | 회차당 조합 | 후보 수(이론) | 모드 | 예측(초) | 실제(초) | 평가한 후보 수 |');
P('|---|---|---|---|---|---|---|---|');
for (const [k, rounds, combos] of cases) {
  const base = {
    allDraws: draws,
    testRoundCount: rounds,
    combosPerRound: combos,
    unitMode: 'allGroupsSet' as const,
    includeBonus: false,
    periodPreset: '1y' as const,
    params: PARAMS,
    filter: DEFAULT_PENSION_FILTER,
    selectedPredictorIds: IDS.slice(0, k),
  };
  const probe = await optimizeP720RatiosAsync({ ...base, maxDurationMs: 1000 });
  let est: number | null = null;
  let total = 0;
  if (probe.status === 'timeout_predicted') {
    est = probe.estimatedSeconds;
    total = probe.totalTheoreticalCombos;
  }
  if (est !== null && est > RUN_LIMIT_S) {
    P(`| ${k} | ${rounds} | ${combos} | ${total} | - | ${est.toFixed(0)} | (예측이 한도 ${RUN_LIMIT_S}초 초과로 실행 안 함) | - |`);
    continue;
  }
  const t0 = Date.now();
  const res = await optimizeP720RatiosAsync({ ...base, skipTimeGuard: true });
  const sec = (Date.now() - t0) / 1000;
  if (res.status === 'completed') {
    P(`| ${k} | ${rounds} | ${combos} | ${res.totalTheoreticalCombos} | ${res.mode} | ${est === null ? '(예측 없음, 1초 이내 완료로 판단)' : est.toFixed(0)} | ${sec.toFixed(1)} | ${res.evaluatedCount} |`);
  } else {
    P(`| ${k} | ${rounds} | ${combos} | ${total} | - | ${est === null ? '-' : est.toFixed(0)} | 상태 ${res.status} | - |`);
  }
}
P();
P('브라우저는 로또에서 Node 91초가 PC Chrome 124초(약 1.4배), 휴대폰 150초였다. 60초 기준은 PC 브라우저 기준이다.');
process.stdout.write(out.join('\n') + '\n');
