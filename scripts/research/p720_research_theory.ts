/* Phase 9 R0(이론 확률·기대 회수율) + R1(데이터 점검). 마크다운을 표준출력으로 낸다.
 * bundle: node_modules/.bin/esbuild scripts/research/p720_research_theory.ts --bundle --platform=node --format=esm --outfile=<tmp>/p720_theory.mjs
 * usage:  node <tmp>/p720_theory.mjs data/p720_draws.json > scripts/research/p720_theory_report.md
 * 시드 고정, 외부 입력은 회차 파일 하나뿐이다.
 */
import fs from 'node:fs';
import type { PensionDraw } from '../../src/p720/types/p720';
import { evaluateGeneratedTicket } from '../../src/p720/utils/pensionRules';
import {
  anyHitProbFromD,
  chiSquareSf,
  holmAdjust,
  maxDistinct,
  mulberry32,
  normalCdf,
  singleTicketExpectedPrize,
  singleTicketPrizeVariance,
  singleTicketTheory,
  twoSidedP,
} from './p720_stats';

const file = process.argv[2] ?? 'data/p720_draws.json';
const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { draws: PensionDraw[] };
const draws = [...raw.draws].sort((a, b) => a.round - b.round);

const out: string[] = [];
const P = (s = '') => out.push(s);
const pct = (x: number, d = 4) => `${(x * 100).toFixed(d)}%`;
const won = (x: number) => Math.round(x).toLocaleString('en-US');

P('# 연금복권 R0·R1 보고서 (이론 확률, 기대 회수율, 데이터 점검)');
P();
P(`입력: ${draws.length}회 (${draws[0].round}~${draws[draws.length - 1].round}회). 시드 고정.`);
P();

// ───────── R0 ─────────
P('## R0. 이론 확률과 기대 회수율');
P();
P('가정: 추첨 6자리는 자리마다 독립 균등(0~9), 조 1~5 균등, 보너스 6자리도 독립 균등. 구매 번호는 추첨 전에 정해진다.');
P();
const { rows, bonus } = singleTicketTheory();
P('| 등수 | 조건 | 장당 확률 | 상금(원) | 장당 기대 상금(원) |');
P('|---|---|---|---|---|');
const cond: Record<string, string> = {
  '1등': '끝 6자리 + 조',
  '2등': '끝 6자리, 조 다름',
  '3등': '끝 5자리',
  '4등': '끝 4자리',
  '5등': '끝 3자리',
  '6등': '끝 2자리',
  '7등': '끝 1자리',
};
for (const r of rows) {
  P(`| ${r.label} | ${cond[r.label]}(정확히 이어서 일치) | ${r.prob.toExponential(4)} | ${won(r.prize)} | ${r.expected.toFixed(3)} |`);
}
P(`| 보너스 | 보너스 6자리 일치 | ${bonus.prob.toExponential(4)} | ${won(bonus.prize)} | ${bonus.expected.toFixed(3)} |`);
const ev = singleTicketExpectedPrize();
const evLow = rows.filter((r) => r.label !== '1등' && r.label !== '2등').reduce((a, r) => a + r.expected, 0);
P();
P(`- 본번호 등수 확률의 합 + 낙첨(끝 1자리도 불일치) 0.9 = ${(rows.reduce((a, r) => a + r.prob, 0) + 0.9).toFixed(12)} (보너스는 별개 사건).`);
P(`- **낱장 1장(1,000원) 기대 상금: ${ev.toFixed(1)}원, 세전 명목 회수율 ${(ev / 10).toFixed(1)}%.** 3~7등만 보면 ${evLow.toFixed(1)}원(${(evLow / 10).toFixed(1)}%).`);
P(`- 장당 상금 표준편차: 전체 ${won(Math.sqrt(singleTicketPrizeVariance(true)))}원, 3~7등만 ${won(Math.sqrt(singleTicketPrizeVariance(false)))}원 (1·2등·보너스를 뺀 값).`);
P('- 상금이 고정이므로 **어떤 번호를 사도 장당 기대 상금은 같다**(선형성). 번호 선택·배치가 바꾸는 것은 "하나라도 당첨될 확률"이다.');
P();

// 코드 규칙과 대조: 세트 모드의 상금 (1등 1장 + 2등 4장, 보너스는 장마다)
{
  const setDigits = [3, 1, 4, 1, 5, 9] as const;
  const mkDraw = (digits: number[], bonusDigits: number[], group: number): PensionDraw => ({
    round: 1,
    date: '2000-01-01',
    group,
    digits: digits as PensionDraw['digits'],
    bonusDigits: bonusDigits as PensionDraw['bonusDigits'],
  });
  const asSet = { mode: 'allGroupsSet' as const, group: null, groups: [1, 2, 3, 4, 5], digits: [...setDigits] as PensionDraw['digits'] };
  const six = evaluateGeneratedTicket(asSet, mkDraw([...setDigits], [0, 0, 0, 0, 0, 0], 3));
  const bon = evaluateGeneratedTicket(asSet, mkDraw([9, 9, 9, 9, 9, 9], [...setDigits], 3));
  P('코드(`evaluateGeneratedTicket`)와의 대조');
  P(`- 세트가 6자리를 맞히면 상금 ${won(six.totalPrize)}원, 비용 ${won(six.totalCost)}원 (1등 1장 + 2등 4장 = ${won(1680000000 + 4 * 120000000)}원이어야 함).`);
  P(`- 세트가 보너스 6자리를 맞히면 상금 ${won(bon.totalPrize)}원 (장마다 보너스가 적용되면 ${won(5 * 120000000)}원).`);
  // 세트 기대 상금: 6자리 일치(1·2등)와 보너스는 장마다, 나머지는 같다. 전수 조사로 확인(끝 4자리만 변하는 1만 가지 × 앞 2자리 일치/불일치는 확률로 환산)
  let sum = 0;
  const trial = [0, 0, 0, 0, 0, 0];
  for (let v = 0; v < 1_000_000; v += 1) {
    let x = v;
    for (let p = 5; p >= 0; p -= 1) {
      trial[p] = x % 10;
      x = Math.floor(x / 10);
    }
    const e = evaluateGeneratedTicket(asSet, mkDraw(trial, [-1, -1, -1, -1, -1, -1], 1));
    sum += e.totalPrize;
  }
  P(`- 세트(5장, 5,000원) 본번호 기대 상금 전수 평균: ${(sum / 1_000_000).toFixed(1)}원 (이론: 5 × (${ev.toFixed(1)} − ${bonus.expected.toFixed(1)}) = ${(5 * (ev - bonus.expected)).toFixed(1)}원). 보너스는 별도로 장당 ${bonus.expected.toFixed(1)}원이라 세트에서는 ${(5 * bonus.expected).toFixed(1)}원.`);
  P(`- 세트 기대 상금 합계 ${(5 * ev).toFixed(1)}원 → 회수율 ${((5 * ev) / 5000 * 100).toFixed(1)}%.`);
  P();
}

P('### 같은 돈으로 세트와 낱장 비교 (하나라도 당첨될 확률의 이론 최대값)');
P();
P('세트 n개(5,000n원)는 6자리 번호가 n개이고 낱장 5n장(5,000n원)은 번호가 최대 5n개다. 기대 상금은 같고, 서로 다른 끝자리 개수 D_k 의 상한이 다르다.');
P();
P('| 같은 돈 | 구성 | 끝 1자리 이상 | 끝 2자리 이상 | 끝 3자리 이상 |');
P('|---|---|---|---|---|');
for (const n of [1, 2, 4, 10]) {
  const set = [1, 2, 3].map((k) => pct(anyHitProbFromD(maxDistinct(n, k), k), 2));
  const single = [1, 2, 3].map((k) => pct(anyHitProbFromD(maxDistinct(5 * n, k), k), 2));
  P(`| ${won(5000 * n)}원 | 세트 ${n}개 | ${set.join(' | ')} |`);
  P(`| ${won(5000 * n)}원 | 낱장 ${5 * n}장 | ${single.join(' | ')} |`);
}
P();
P('주: 낱장은 서로 다른 번호 5n개를 산다고 가정한 상한이다. 위 값은 배치가 최선일 때이고, 현재 생성기의 실측은 R3 보고서에 있다.');
P();

// ───────── R1 ─────────
P('## R1. 데이터 점검');
P();
const N = draws.length;
type T = { name: string; stat: string; p: number };
const tests: T[] = [];

const chi2Uniform = (counts: number[], expectedEach: number): number =>
  counts.reduce((a, c) => a + ((c - expectedEach) * (c - expectedEach)) / expectedEach, 0);

for (let pos = 0; pos < 6; pos += 1) {
  const c = new Array(10).fill(0);
  for (const d of draws) c[d.digits[pos]] += 1;
  const x2 = chi2Uniform(c, N / 10);
  tests.push({ name: `자리 ${pos + 1} 숫자 균등성(자유도 9)`, stat: `χ²=${x2.toFixed(2)}`, p: chiSquareSf(x2, 9) });
}
for (let pos = 0; pos < 6; pos += 1) {
  const c = new Array(10).fill(0);
  for (const d of draws) c[d.bonusDigits[pos]] += 1;
  const x2 = chi2Uniform(c, N / 10);
  tests.push({ name: `보너스 자리 ${pos + 1} 균등성(자유도 9)`, stat: `χ²=${x2.toFixed(2)}`, p: chiSquareSf(x2, 9) });
}
{
  const c = new Array(5).fill(0);
  for (const d of draws) c[d.group - 1] += 1;
  const x2 = chi2Uniform(c, N / 5);
  tests.push({ name: '조 균등성(자유도 4)', stat: `χ²=${x2.toFixed(2)} (${c.join('/')})`, p: chiSquareSf(x2, 4) });
}

// 인접 자리 독립성: 순열 검정 (칸당 기대 도수가 작아 카이제곱 근사를 쓰지 않는다)
const contingencyChi2 = (a: number[], b: number[]): number => {
  const tab = Array.from({ length: 10 }, () => new Array(10).fill(0));
  for (let i = 0; i < a.length; i += 1) tab[a[i]][b[i]] += 1;
  const ra = new Array(10).fill(0);
  const cb = new Array(10).fill(0);
  for (let i = 0; i < 10; i += 1) {
    for (let j = 0; j < 10; j += 1) {
      ra[i] += tab[i][j];
      cb[j] += tab[i][j];
    }
  }
  let x2 = 0;
  for (let i = 0; i < 10; i += 1) {
    for (let j = 0; j < 10; j += 1) {
      const e = (ra[i] * cb[j]) / a.length;
      if (e > 0) x2 += ((tab[i][j] - e) * (tab[i][j] - e)) / e;
    }
  }
  return x2;
};
const rng = mulberry32(720_001);
const PERM = 4000;
for (let pos = 0; pos < 5; pos += 1) {
  const a = draws.map((d) => d.digits[pos]);
  const b0 = draws.map((d) => d.digits[pos + 1]);
  const obs = contingencyChi2(a, b0);
  let ge = 0;
  const b = [...b0];
  for (let t = 0; t < PERM; t += 1) {
    for (let i = b.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    if (contingencyChi2(a, b) >= obs) ge += 1;
  }
  tests.push({ name: `자리 ${pos + 1}-${pos + 2} 독립성(순열 ${PERM}회)`, stat: `χ²=${obs.toFixed(1)}`, p: (ge + 1) / (PERM + 1) });
}

// 직전 회차와 같은 숫자: 6자리 × (N-1)쌍, 기대 10%
{
  let same = 0;
  for (let i = 1; i < N; i += 1) {
    for (let pos = 0; pos < 6; pos += 1) if (draws[i].digits[pos] === draws[i - 1].digits[pos]) same += 1;
  }
  const n = 6 * (N - 1);
  const z = (same - 0.1 * n) / Math.sqrt(n * 0.1 * 0.9);
  tests.push({ name: '직전 회차와 같은 자리 숫자 비율(기대 10%)', stat: `${same}/${n}=${((same / n) * 100).toFixed(2)}%`, p: twoSidedP(z) });
}
// 끝 2자리 서로 다른 개수 (344개를 100칸에 던질 때): 시뮬레이션으로 분포를 만든다
{
  const obs = new Set(draws.map((d) => `${d.digits[4]}${d.digits[5]}`)).size;
  const sims: number[] = [];
  const r2 = mulberry32(720_002);
  for (let t = 0; t < 20000; t += 1) {
    const s = new Set<number>();
    for (let i = 0; i < N; i += 1) s.add(Math.floor(r2() * 100));
    sims.push(s.size);
  }
  const lower = sims.filter((v) => v <= obs).length / sims.length;
  const upper = sims.filter((v) => v >= obs).length / sims.length;
  tests.push({ name: '끝 2자리 서로 다른 개수(균등 가정 시뮬레이션 2만 회)', stat: `관측 ${obs}, 평균 ${(sims.reduce((a, b) => a + b, 0) / sims.length).toFixed(1)}`, p: Math.min(1, 2 * Math.min(lower, upper)) });
}

const adj = holmAdjust(tests.map((t) => t.p));
P(`검정 ${tests.length}개. 아래 p는 보정 전, Holm은 전체 ${tests.length}개 기준 보정 p다.`);
P();
P('| 검정 | 통계량 | p | Holm p |');
P('|---|---|---|---|');
tests.forEach((t, i) => P(`| ${t.name} | ${t.stat} | ${t.p.toFixed(4)} | ${adj[i].toFixed(4)} |`));
P();
const minAdj = Math.min(...adj);
P(`- 보정 후 가장 작은 p: ${minAdj.toFixed(4)}. ${minAdj < 0.05 ? '보정 후에도 5% 아래인 검정이 있다.' : '보정 후 5% 아래인 검정은 없다.'}`);
P('- 검정력(N=344, 자리별 균등성): 숫자 확률이 ±1%p 어긋나면 약 20%, ±2%p면 약 73%, ±3%p면 약 99% (검토 계산). 그래서 결론은 "큰 이탈은 보이지 않는다"까지만 쓴다.');
P(`- 정규 근사 참고: Φ(1.96)=${normalCdf(1.96).toFixed(4)}.`);
P();
P('주: 1·2등을 뺀 장당 상금 분산은 `singleTicketPrizeVariance(false)`가 낸 값이다(보너스 제외 3~7등만의 분산).');

process.stdout.write(out.join('\n') + '\n');
