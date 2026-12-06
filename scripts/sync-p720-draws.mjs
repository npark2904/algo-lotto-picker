import { syncP720Draws } from '../server/p720Service.mjs';

async function main() {
  console.log('[sync:p720] 동행복권 연금복권 720+ 전체 회차 동기화 시작...');
  const result = await syncP720Draws({ bypassCooldown: true });
  console.log(
    `[sync:p720] 완료: source=${result.source}, total=${result.draws.length}회차, latestRound=${result.latestRound}`,
  );
  if (result.warning) {
    console.warn(`[sync:p720] 경고: ${result.warning}`);
  }
}

main().catch((err) => {
  console.error('[sync:p720] 실패:', err);
  process.exit(1);
});
