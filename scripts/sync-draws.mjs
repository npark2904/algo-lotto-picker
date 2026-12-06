import { syncDraws } from '../server/lottoService.mjs';

async function main() {
  console.log('동행복권 전체 로또 당첨 이력을 동기화하는 중...');
  const result = await syncDraws({ bypassCooldown: true });
  console.log(
    `완료: source=${result.source}, 총 ${result.draws.length}회차 (최신 ${result.latestRound}회차)`,
  );
  if (result.warning) {
    console.warn(`경고: ${result.warning}`);
  }
}

main().catch((err) => {
  console.error('동기화 오류:', err);
  process.exit(1);
});
