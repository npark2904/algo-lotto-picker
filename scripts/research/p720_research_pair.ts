/* Phase 9 R1 보강: 끝 두 자리(자리5-6) 의존성이 실제 구조인지 우연인지 가르는 점검 (탐색적).
 * bundle: node_modules/.bin/esbuild scripts/research/p720_research_pair.ts --bundle --platform=node --format=esm --outfile=<tmp>/p720_pair.mjs
 * usage:  node <tmp>/p720_pair.mjs data/p720_draws.json > scripts/research/p720_pair_report.md
 * R1 에서 자리5-6 독립성 순열 p=0.0015(Holm 0.03)가 나왔다. 같은 검정을 앞·뒤 절반으로 나눠 반복하고,
 * 어떤 칸이 기대와 가장 다른지, 한 번 본 뒤 만든 가설이므로 새 회차(표본 밖)로 재확인해야 한다는 점을 명시한다.
 */
import fs from 'node:fs';
import type { PensionDraw } from '../../src/p720/types/p720';
import { mulberry32 } from './p720_stats';

const raw = JSON.parse(fs.readFileSync(process.argv[2] ?? 'data/p720_draws.json', 'utf8')) as { draws: PensionDraw[] };
const draws = [...raw.draws].sort((a, b) => a.round - b.round);

function chi2(a: number[], b: number[]): { x2: number; tab: number[][]; exp: number[][] } {
  const tab = Array.from({ length: 10 }, () => new Array(10).fill(0));
  for (let i = 0; i < a.length; i += 1) tab[a[i]][b[i]] += 1;
  const ra = new Array(10).fill(0);
  const cb = new Array(10).fill(0);
  for (let i = 0; i < 10; i += 1) for (let j = 0; j < 10; j += 1) { ra[i] += tab[i][j]; cb[j] += tab[i][j]; }
  const exp = Array.from({ length: 10 }, () => new Array(10).fill(0));
  let x2 = 0;
  for (let i = 0; i < 10; i += 1) for (let j = 0; j < 10; j += 1) {
    const e = (ra[i] * cb[j]) / a.length;
    exp[i][j] = e;
    if (e > 0) x2 += ((tab[i][j] - e) ** 2) / e;
  }
  return { x2, tab, exp };
}
function permP(a: number[], b0: number[], perms: number, seed: number): { x2: number; p: number } {
  const obs = chi2(a, b0).x2;
  const rng = mulberry32(seed);
  const b = [...b0];
  let ge = 0;
  for (let t = 0; t < perms; t += 1) {
    for (let i = b.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
    if (chi2(a, b).x2 >= obs) ge += 1;
  }
  return { x2: obs, p: (ge + 1) / (perms + 1) };
}

const out: string[] = [];
const P = (s = '') => out.push(s);
P('# 연금복권 R1 보강 보고서 (끝 두 자리 의존성 점검, 탐색적)');
P();
P('자리5-6 독립성은 R1 에서 순열 p=0.0015 였다(20개 검정 중 하나, Holm 0.03). **이것을 본 뒤에 만든 가설이므로 같은 표본 안의 반복은 독립 확인이 아니다.** 아래는 (1) 앞·뒤 절반 일관성, (2) 어느 칸이 다른가, (3) 이웃 자리쌍과의 비교다.');
P();
const N = draws.length;
const halves: [string, PensionDraw[]][] = [['전체', draws], ['앞 절반', draws.slice(0, Math.floor(N / 2))], ['뒤 절반', draws.slice(Math.floor(N / 2))]];
P('## 자리5-6 독립성 (순열 10000회)');
P();
P('| 구간 | 회차 수 | χ² | 순열 p |');
P('|---|---|---|---|');
for (const [name, d] of halves) {
  const r = permP(d.map((x) => x.digits[4]), d.map((x) => x.digits[5]), 10000, 77);
  P(`| ${name} | ${d.length} | ${r.x2.toFixed(1)} | ${r.p.toFixed(4)} |`);
}
P();
P('## 이웃 자리쌍 비교 (전체, 순열 10000회)');
P();
P('| 자리쌍 | χ² | 순열 p |');
P('|---|---|---|');
for (let pos = 0; pos < 5; pos += 1) {
  const r = permP(draws.map((x) => x.digits[pos]), draws.map((x) => x.digits[pos + 1]), 10000, 100 + pos);
  P(`| ${pos + 1}-${pos + 2} | ${r.x2.toFixed(1)} | ${r.p.toFixed(4)} |`);
}
P();
P('## 자리5-6 에서 기대와 가장 다른 칸 (전체)');
P();
const { tab, exp } = chi2(draws.map((x) => x.digits[4]), draws.map((x) => x.digits[5]));
const cells: { d4: number; d5: number; obs: number; e: number; res: number }[] = [];
for (let i = 0; i < 10; i += 1) for (let j = 0; j < 10; j += 1) cells.push({ d4: i, d5: j, obs: tab[i][j], e: exp[i][j], res: (tab[i][j] - exp[i][j]) / Math.sqrt(exp[i][j]) });
cells.sort((a, b) => Math.abs(b.res) - Math.abs(a.res));
P('| 끝 두 자리 | 관측 | 기대 | 표준화 잔차 |');
P('|---|---|---|---|');
for (const c of cells.slice(0, 8)) P(`| ${c.d4}${c.d5} | ${c.obs} | ${c.e.toFixed(2)} | ${c.res.toFixed(2)} |`);
P();
const same = cells.filter((c) => c.d4 === c.d5).reduce((a, c) => ({ o: a.o + c.obs, e: a.e + c.e }), { o: 0, e: 0 });
P(`- 같은 숫자 두 개(00,11,…,99): 관측 ${same.o}, 기대 ${same.e.toFixed(1)}.`);
P('- 100개 칸 중 |잔차|>2.5 인 칸은 우연히도 몇 개 나올 수 있다(100칸 × 1.2% ≈ 1개).');
P();
P('## 해석 규칙');
P('- 앞·뒤 절반이 모두 같은 방향이 아니면 우연으로 본다. 둘 다 약한 신호여도 이것은 가설을 만든 표본이다.');
P('- 이 의존성이 실제여도 앱은 "이 구조로 당첨 확률이 오른다"고 쓰지 않는다. 매주 새 회차가 쌓이면 표본 밖 재확인을 한다(`npm.cmd run sync:p720` 뒤 같은 스크립트를 다시 실행).');
process.stdout.write(out.join('\n') + '\n');
