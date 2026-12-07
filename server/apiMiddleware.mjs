import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDevAuthenticatedUser, handleDevAuthRequest } from './authMockService.mjs';
import { fetchNistPhysicalEntropy } from './entropyService.mjs';
import {
  deleteUserStateForUser,
  readAllDevUserStates,
  readDrawsCache,
  readUserStateForUser,
  syncDraws,
  writeUserStateForUser,
} from './lottoService.mjs';
import {
  deleteP720UserStateForUser,
  readAllDevP720UserStates,
  readP720DrawsCache,
  readP720UserStateForUser,
  syncP720Draws,
  writeP720UserStateForUser,
} from './p720Service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_AUTH_UI_DIR = path.resolve(__dirname, '..', '..', 'dothome-auth', 'src', 'html', 'auth');
const SHARED_AUTH_STATIC_FILES = {
  '/auth/auth-ui.js': { file: 'auth-ui.js', contentType: 'application/javascript; charset=utf-8' },
  '/auth/auth-ui.css': { file: 'auth-ui.css', contentType: 'text/css; charset=utf-8' },
  '/auth/admin.js': { file: 'admin.js', contentType: 'application/javascript; charset=utf-8' },
  '/auth/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8' },
  '/auth/style.css': { file: 'style.css', contentType: 'text/css; charset=utf-8' },
};

const P720_PRIZES = {
  1: 1680000000,
  2: 120000000,
  3: 1000000,
  4: 100000,
  5: 50000,
  6: 5000,
  7: 1000,
  bonus: 120000000,
};

function renderDevPhpHtml(rawPhp, returnTo = '') {
  // Strip top PHP bootstrap block cleanly and render normal HTML body for Vite dev mock
  const htmlStart = rawPhp.indexOf('<!doctype');
  let html = htmlStart >= 0 ? rawPhp.slice(htmlStart) : rawPhp;
  const appName = '공용 계정 센터 (Dev Mock)';
  html = html.replace(/<\?php echo \$safeAppName; \?>/g, appName);
  html = html.replace(/<\?php echo \$safeReturnTo; \?>/g, returnTo.replace(/"/g, '&quot;'));
  html = html.replace(/<\?php echo \$safeLoginReturnUrl; \?>/g, '/auth/?return_to=%2Fauth%2Fadmin');
  html = html.replace(/<\?php if \(\$bootError !== null\): \?>[\s\S]*?<\?php else: \?>/g, '');
  html = html.replace(/<\?php if \(\$bootError === null\): \?>/g, '');
  html = html.replace(/<\?php endif; \?>/g, '');
  html = html.replace(/href="\.\/"/g, 'href="/auth/"');
  html = html.replace(/href="style\.css"/g, 'href="/auth/style.css"');
  html = html.replace(/href="auth-ui\.css"/g, 'href="/auth/auth-ui.css"');
  html = html.replace(/src="admin\.js"/g, 'src="/auth/admin.js"');
  html = html.replace(/src="app\.js"/g, 'src="/auth/app.js"');
  html = html.replace(/src="auth-ui\.js"/g, 'src="/auth/auth-ui.js"');
  return html;
}

function emptyLottoStats() {
  return {
    userCount: 0,
    setCount: 0,
    evaluatedSets: 0,
    pendingSets: 0,
    totalGames: 0,
    evaluatedGames: 0,
    pendingGames: 0,
    purchaseAmount: 0,
    evaluatedCost: 0,
    totalPrize: 0,
    roiPct: 0,
    totalWins: 0,
    rankCounts: { rank1: 0, rank2: 0, rank3: 0, rank4: 0, rank5: 0 },
  };
}

function emptyP720Stats() {
  return {
    userCount: 0,
    setCount: 0,
    evaluatedSets: 0,
    pendingSets: 0,
    totalTickets: 0,
    totalSheets: 0,
    evaluatedSheets: 0,
    pendingSheets: 0,
    purchaseAmount: 0,
    evaluatedCost: 0,
    totalPrize: 0,
    roiPct: 0,
    totalWins: 0,
    rankCounts: {
      rank1: 0,
      rank2: 0,
      rank3: 0,
      rank4: 0,
      rank5: 0,
      rank6: 0,
      rank7: 0,
      bonus: 0,
    },
  };
}

function evalLottoTicket(numbers, draw) {
  const winSet = new Set(draw.numbers || []);
  let matchCount = 0;
  let bonusMatch = false;
  for (const n of numbers) {
    if (winSet.has(n)) matchCount += 1;
    else if (n === draw.bonus) bonusMatch = true;
  }
  if (matchCount === 6) return [1, draw.firstPrizeAmount > 0 ? draw.firstPrizeAmount : 2000000000];
  if (matchCount === 5 && bonusMatch) {
    return [2, draw.secondPrizeAmount > 0 ? draw.secondPrizeAmount : 55000000];
  }
  if (matchCount === 5) return [3, draw.thirdPrizeAmount > 0 ? draw.thirdPrizeAmount : 1450000];
  if (matchCount === 4) return [4, draw.fourthPrizeAmount > 0 ? draw.fourthPrizeAmount : 50000];
  if (matchCount === 3) return [5, draw.fifthPrizeAmount > 0 ? draw.fifthPrizeAmount : 5000];
  return [0, 0];
}

function countSuffix(a, b) {
  let matched = 0;
  for (let i = 5; i >= 0; i -= 1) {
    if (Number(a[i]) === Number(b[i])) matched += 1;
    else break;
  }
  return matched;
}

function evalP720Ticket(ticket, draw) {
  const digits = Array.isArray(ticket?.digits) ? ticket.digits : [];
  if (digits.length !== 6) {
    return { sheets: 0, prize: 0, ranks: {}, bonus: 0 };
  }
  const groups =
    Array.isArray(ticket.groups) && ticket.groups.length > 0
      ? ticket.groups
      : ticket.mode === 'allGroupsSet'
        ? [1, 2, 3, 4, 5]
        : [ticket.group ?? 1];

  const ranks = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  let bonusCount = 0;
  let totalPrize = 0;
  const suffixMain = countSuffix(digits, draw.digits);
  const bonusExact = countSuffix(digits, draw.bonusDigits) === 6;

  for (const g of groups) {
    const gi = Number(g);
    let mainRank = 0;
    if (suffixMain === 6) mainRank = gi === Number(draw.group) ? 1 : 2;
    else if (suffixMain === 5) mainRank = 3;
    else if (suffixMain === 4) mainRank = 4;
    else if (suffixMain === 3) mainRank = 5;
    else if (suffixMain === 2) mainRank = 6;
    else if (suffixMain === 1) mainRank = 7;

    if (mainRank > 0) {
      ranks[mainRank] += 1;
      totalPrize += P720_PRIZES[mainRank];
    }
    if (bonusExact) {
      bonusCount += 1;
      totalPrize += P720_PRIZES.bonus;
    }
  }
  return { sheets: groups.length, prize: totalPrize, ranks, bonus: bonusCount };
}

async function computeDevAdminData() {
  const [lottoMap, p720Map] = await Promise.all([
    readAllDevUserStates(),
    readAllDevP720UserStates(),
  ]);
  const userAppRowsMap = {};
  const addUsage = (uid, id, label, rows) => {
    if (rows <= 0) return;
    if (!userAppRowsMap[uid]) userAppRowsMap[uid] = [];
    userAppRowsMap[uid].push({ id, label, rows });
  };

  let lottoRows = 0;
  for (const [uid, st] of Object.entries(lottoMap)) {
    const cnt = (st.savedTickets?.length || 0) + (st.manualPickHistory?.length || 0) + 1;
    lottoRows += cnt;
    addUsage(uid, 'lotto', '로또 알고리즘 분석기', cnt);
  }
  let p720Rows = 0;
  for (const [uid, st] of Object.entries(p720Map)) {
    const cnt = (st.savedTickets?.length || 0) + (st.manualPickHistory?.length || 0) + 1;
    p720Rows += cnt;
    addUsage(uid, 'p720', '720PGC (연금복권 720+)', cnt);
  }

  return {
    appsStats: [
      {
        id: 'lotto',
        label: '로또 알고리즘 분석기',
        connected: true,
        distinctUsers: Object.keys(lottoMap).length,
        totalRows: lottoRows,
        tables: [{ name: 'dev_user_states.json', exists: true, rows: lottoRows }],
      },
      {
        id: 'p720',
        label: '720PGC (연금복권 720+)',
        connected: true,
        distinctUsers: Object.keys(p720Map).length,
        totalRows: p720Rows,
        tables: [{ name: 'dev_p720_user_states.json', exists: true, rows: p720Rows }],
      },
    ],
    userAppRowsMap,
  };
}

async function computeDevTicketStats({ users, selectedUserId }) {
  const [lottoDrawsPayload, p720DrawsPayload, lottoStates, p720States] = await Promise.all([
    readDrawsCache(),
    readP720DrawsCache(),
    readAllDevUserStates(),
    readAllDevP720UserStates(),
  ]);

  const lottoDrawMap = new Map((lottoDrawsPayload.draws || []).map((d) => [d.round, d]));
  const p720DrawMap = new Map((p720DrawsPayload.draws || []).map((d) => [d.round, d]));

  const perUserMap = new Map();
  for (const u of users) {
    perUserMap.set(u.id, {
      userId: u.id,
      email: u.email,
      isPremium: Boolean(u.isPremium),
      isAdmin: Boolean(u.isAdmin),
      lotto: emptyLottoStats(),
      p720: emptyP720Stats(),
    });
  }

  const overallLotto = emptyLottoStats();
  const overallP720 = emptyP720Stats();
  const lottoUsers = new Set();
  const p720Users = new Set();
  const selectedSetsLotto = [];
  const selectedSetsP720 = [];

  for (const [uidStr, st] of Object.entries(lottoStates)) {
    const uid = Number(uidStr);
    const uEntry = perUserMap.get(uid);
    if (!uEntry) continue;
    for (const set of st.savedTickets || []) {
      const tickets = Array.isArray(set.tickets) ? set.tickets : [];
      const games = tickets.length;
      const cost = games * 1000;
      const actual = lottoDrawMap.get(set.targetRound) || null;
      lottoUsers.add(uid);

      uEntry.lotto.userCount = 1;
      uEntry.lotto.setCount += 1;
      uEntry.lotto.totalGames += games;
      uEntry.lotto.purchaseAmount += cost;
      overallLotto.setCount += 1;
      overallLotto.totalGames += games;
      overallLotto.purchaseAmount += cost;

      let setPrize = 0;
      let setBestRank = 0;
      const setRanks = { rank1: 0, rank2: 0, rank3: 0, rank4: 0, rank5: 0 };

      if (actual) {
        uEntry.lotto.evaluatedSets += 1;
        uEntry.lotto.evaluatedGames += games;
        uEntry.lotto.evaluatedCost += cost;
        overallLotto.evaluatedSets += 1;
        overallLotto.evaluatedGames += games;
        overallLotto.evaluatedCost += cost;

        for (const t of tickets) {
          if (!Array.isArray(t.numbers) || t.numbers.length !== 6) continue;
          const [rk, prz] = evalLottoTicket(t.numbers, actual);
          if (rk >= 1 && rk <= 5) {
            const key = `rank${rk}`;
            setRanks[key] += 1;
            setPrize += prz;
            uEntry.lotto.rankCounts[key] += 1;
            uEntry.lotto.totalWins += 1;
            overallLotto.rankCounts[key] += 1;
            overallLotto.totalWins += 1;
            if (setBestRank === 0 || rk < setBestRank) setBestRank = rk;
          }
        }
        uEntry.lotto.totalPrize += setPrize;
        overallLotto.totalPrize += setPrize;
      } else {
        uEntry.lotto.pendingSets += 1;
        uEntry.lotto.pendingGames += games;
        overallLotto.pendingSets += 1;
        overallLotto.pendingGames += games;
      }

      if (selectedUserId > 0 && uid === selectedUserId) {
        selectedSetsLotto.push({
          id: set.id,
          targetRound: set.targetRound,
          presetName: set.presetName,
          createdAt: set.createdAt,
          games,
          cost,
          evaluated: Boolean(actual),
          bestRankLabel: !actual ? '추첨 대기' : setBestRank > 0 ? `${setBestRank}등` : '낙첨',
          prize: setPrize,
          rankCounts: setRanks,
        });
      }
    }
  }

  for (const [uidStr, st] of Object.entries(p720States)) {
    const uid = Number(uidStr);
    const uEntry = perUserMap.get(uid);
    if (!uEntry) continue;
    for (const set of st.savedTickets || []) {
      const allTickets = Array.isArray(set.tickets) ? set.tickets : [];
      const tickets = allTickets.filter((t) => Boolean(t?.purchased));
      const actual = p720DrawMap.get(set.targetRound) || null;
      const ticketCount = tickets.length;
      const sheets = tickets.reduce(
        (acc, t) =>
          acc +
          (Array.isArray(t.groups) && t.groups.length > 0
            ? t.groups.length
            : t.mode === 'allGroupsSet'
              ? 5
              : 1),
        0,
      );
      const cost = sheets * 1000;
      if (ticketCount > 0) {
        p720Users.add(uid);
        uEntry.p720.userCount = 1;
        uEntry.p720.setCount += 1;
        uEntry.p720.totalTickets += ticketCount;
        uEntry.p720.totalSheets += sheets;
        uEntry.p720.purchaseAmount += cost;
        overallP720.setCount += 1;
        overallP720.totalTickets += ticketCount;
        overallP720.totalSheets += sheets;
        overallP720.purchaseAmount += cost;
      }

      let setPrize = 0;
      let setBestRank = 0;
      let setBonus = 0;
      const setRanks = {
        rank1: 0,
        rank2: 0,
        rank3: 0,
        rank4: 0,
        rank5: 0,
        rank6: 0,
        rank7: 0,
        bonus: 0,
      };

      if (ticketCount > 0 && actual) {
        uEntry.p720.evaluatedSets += 1;
        uEntry.p720.evaluatedSheets += sheets;
        uEntry.p720.evaluatedCost += cost;
        overallP720.evaluatedSets += 1;
        overallP720.evaluatedSheets += sheets;
        overallP720.evaluatedCost += cost;

        for (const t of tickets) {
          const ev = evalP720Ticket(t, actual);
          setPrize += ev.prize;
          for (const rk of [1, 2, 3, 4, 5, 6, 7]) {
            const cnt = ev.ranks[rk] || 0;
            if (cnt > 0) {
              const key = `rank${rk}`;
              setRanks[key] += cnt;
              uEntry.p720.rankCounts[key] += cnt;
              uEntry.p720.totalWins += cnt;
              overallP720.rankCounts[key] += cnt;
              overallP720.totalWins += cnt;
              if (setBestRank === 0 || rk < setBestRank) setBestRank = rk;
            }
          }
          if (ev.bonus > 0) {
            setBonus += ev.bonus;
            setRanks.bonus += ev.bonus;
            uEntry.p720.rankCounts.bonus += ev.bonus;
            uEntry.p720.totalWins += ev.bonus;
            overallP720.rankCounts.bonus += ev.bonus;
            overallP720.totalWins += ev.bonus;
          }
        }
        uEntry.p720.totalPrize += setPrize;
        overallP720.totalPrize += setPrize;
      } else if (ticketCount > 0) {
        uEntry.p720.pendingSets += 1;
        uEntry.p720.pendingSheets += sheets;
        overallP720.pendingSets += 1;
        overallP720.pendingSheets += sheets;
      }

      if (selectedUserId > 0 && uid === selectedUserId) {
        const bestRankLabel =
          ticketCount === 0
            ? '실구매 미체크'
            : !actual
              ? '추첨 대기'
              : setBestRank > 0 && setBonus > 0
                ? `${setBestRank}등+보너스`
                : setBestRank > 0
                  ? `${setBestRank}등`
                  : setBonus > 0
                    ? '보너스'
                    : '낙첨';
        selectedSetsP720.push({
          id: set.id,
          targetRound: set.targetRound,
          presetName: set.presetName,
          createdAt: set.createdAt,
          sheets,
          cost,
          evaluated: ticketCount > 0 && Boolean(actual),
          bestRankLabel,
          prize: setPrize,
          rankCounts: setRanks,
        });
      }
    }
  }

  overallLotto.userCount = lottoUsers.size;
  overallLotto.roiPct =
    overallLotto.evaluatedCost > 0
      ? Math.round((overallLotto.totalPrize / overallLotto.evaluatedCost) * 1000) / 10
      : 0;

  overallP720.userCount = p720Users.size;
  overallP720.roiPct =
    overallP720.evaluatedCost > 0
      ? Math.round((overallP720.totalPrize / overallP720.evaluatedCost) * 1000) / 10
      : 0;

  const userSummaries = Array.from(perUserMap.values()).map((u) => {
    u.lotto.roiPct =
      u.lotto.evaluatedCost > 0
        ? Math.round((u.lotto.totalPrize / u.lotto.evaluatedCost) * 1000) / 10
        : 0;
    u.p720.roiPct =
      u.p720.evaluatedCost > 0
        ? Math.round((u.p720.totalPrize / u.p720.evaluatedCost) * 1000) / 10
        : 0;
    const evalCost = u.lotto.evaluatedCost + u.p720.evaluatedCost;
    const totalPrize = u.lotto.totalPrize + u.p720.totalPrize;
    return {
      ...u,
      combined: {
        totalSets: u.lotto.setCount + u.p720.setCount,
        totalPurchaseAmount: u.lotto.purchaseAmount + u.p720.purchaseAmount,
        totalEvaluatedCost: evalCost,
        totalPrize,
        totalWins: u.lotto.totalWins + u.p720.totalWins,
        roiPct: evalCost > 0 ? Math.round((totalPrize / evalCost) * 1000) / 10 : 0,
      },
    };
  });

  userSummaries.sort(
    (a, b) => b.combined.totalSets - a.combined.totalSets || a.userId - b.userId,
  );

  const selectedSummary =
    selectedUserId > 0 ? userSummaries.find((u) => u.userId === selectedUserId) || null : null;

  const combinedEvalCost = overallLotto.evaluatedCost + overallP720.evaluatedCost;
  const combinedPrize = overallLotto.totalPrize + overallP720.totalPrize;

  return {
    generatedAt: new Date().toISOString(),
    overall: {
      lotto: overallLotto,
      p720: overallP720,
      combined: {
        totalSets: overallLotto.setCount + overallP720.setCount,
        totalPurchaseAmount: overallLotto.purchaseAmount + overallP720.purchaseAmount,
        totalEvaluatedCost: combinedEvalCost,
        totalPrize: combinedPrize,
        totalWins: overallLotto.totalWins + overallP720.totalWins,
        roiPct: combinedEvalCost > 0 ? Math.round((combinedPrize / combinedEvalCost) * 1000) / 10 : 0,
      },
    },
    users: userSummaries,
    selectedUser: selectedSummary
      ? {
          summary: selectedSummary,
          lottoSets: selectedSetsLotto,
          p720Sets: selectedSetsP720,
        }
      : null,
  };
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function verifyCsrf(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string' || !expected || !provided) {
    return false;
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Shared Node Connect middleware for /auth/api.php and /lotto/api/index.php in Vite dev mode.
 * Returns true if the request was handled, false otherwise.
 */
export async function handleApiRequest(req, res) {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const urlPath = urlObj.pathname;

  if ((req.method || 'GET').toUpperCase() === 'GET') {
    if (urlPath === '/auth/admin' || urlPath === '/auth/admin/' || urlPath === '/auth/admin.php') {
      try {
        const rawPhp = await fs.readFile(path.join(SHARED_AUTH_UI_DIR, 'admin.php'), 'utf8');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(renderDevPhpHtml(rawPhp));
        return true;
      } catch {
        return false;
      }
    }

    if (urlPath === '/auth' || urlPath === '/auth/' || urlPath === '/auth/index.php') {
      try {
        const rawPhp = await fs.readFile(path.join(SHARED_AUTH_UI_DIR, 'index.php'), 'utf8');
        const returnTo = (urlObj.searchParams.get('return_to') || '').trim();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(renderDevPhpHtml(rawPhp, returnTo));
        return true;
      } catch {
        return false;
      }
    }

    if (SHARED_AUTH_STATIC_FILES[urlPath]) {
      const entry = SHARED_AUTH_STATIC_FILES[urlPath];
      try {
        const content = await fs.readFile(path.join(SHARED_AUTH_UI_DIR, entry.file), 'utf8');
        res.statusCode = 200;
        res.setHeader('Content-Type', entry.contentType);
        res.setHeader('Cache-Control', 'no-store');
        res.end(content);
        return true;
      } catch {
        return false;
      }
    }
  }

  if (urlPath === '/auth/api.php' || urlPath.startsWith('/auth/api/')) {
    const rewrittenUrl = urlPath.startsWith('/auth/api/')
      ? `/auth/api.php?action=${encodeURIComponent(urlPath.slice('/auth/api/'.length))}`
      : req.url;
    const reqForAuth = rewrittenUrl === req.url ? req : { ...req, url: rewrittenUrl };
    try {
      await handleDevAuthRequest(reqForAuth, res, {
        readBody,
        getDevAdminData: computeDevAdminData,
        getDevTicketStats: computeDevTicketStats,
        onDeleteUserData: async (userId) => {
          await Promise.all([deleteUserStateForUser(userId), deleteP720UserStateForUser(userId)]);
        },
      });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Internal auth error',
      });
    }
    return true;
  }

  const isLottoApi = urlPath === '/lotto/api/index.php' || urlPath === '/lotto/api/';
  const isP720Api = urlPath === '/720pgc/api/index.php' || urlPath === '/720pgc/api/';
  if (!isLottoApi && !isP720Api) {
    return false;
  }

  const appName = isP720Api ? '720PGC' : 'LottoPGC';
  const readAppDraws = isP720Api ? readP720DrawsCache : readDrawsCache;
  const syncAppDraws = isP720Api ? syncP720Draws : syncDraws;
  const readAppUserState = isP720Api ? readP720UserStateForUser : readUserStateForUser;
  const writeAppUserState = isP720Api ? writeP720UserStateForUser : writeUserStateForUser;

  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    sendJson(res, 405, { error: 'GET/POST 메서드만 허용됩니다.' });
    return true;
  }

  const action = (urlObj.searchParams.get('action') || '').trim();

  try {
    if (method === 'GET' && (action === 'health' || action === '')) {
      sendJson(res, 200, { ok: true, app: appName });
      return true;
    }

    if (method === 'GET' && action === 'draws') {
      const data = await readAppDraws();
      sendJson(res, 200, data);
      return true;
    }

    if (method === 'POST' && action === 'sync') {
      const data = await syncAppDraws();
      sendJson(res, 200, data);
      return true;
    }

    if (method === 'GET' && action === 'entropy') {
      const auth = await getDevAuthenticatedUser(req);
      if (!auth) {
        sendJson(res, 401, {
          error: '로그인이 필요한 기능입니다.',
          authRequired: true,
          authenticated: false,
        });
        return true;
      }
      const entropy = await fetchNistPhysicalEntropy();
      sendJson(res, 200, entropy);
      return true;
    }

    if (method === 'GET' && action === 'user-state') {
      const auth = await getDevAuthenticatedUser(req);
      if (!auth) {
        sendJson(res, 401, {
          error: '로그인이 필요한 기능입니다.',
          authRequired: true,
          authenticated: false,
        });
        return true;
      }
      const state = await readAppUserState(auth.user.id);
      sendJson(res, 200, state);
      return true;
    }

    if (method === 'POST' && action === 'user-state') {
      const auth = await getDevAuthenticatedUser(req);
      if (!auth) {
        sendJson(res, 401, {
          error: '로그인이 필요한 기능입니다.',
          authRequired: true,
          authenticated: false,
        });
        return true;
      }
      const csrfProvided = String(req.headers['x-csrf-token'] || '');
      if (!verifyCsrf(auth.csrfToken, csrfProvided)) {
        sendJson(res, 403, {
          error: '보안 토큰(CSRF)이 만료되었거나 올바르지 않습니다. 페이지를 새로고침해 주세요.',
        });
        return true;
      }
      const body = await readBody(req);
      const saved = await writeAppUserState(auth.user.id, body);
      sendJson(res, 200, saved);
      return true;
    }

    sendJson(res, 404, { error: `Unknown API action: ${action}` });
    return true;
  } catch (err) {
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Internal server error',
      ...(typeof err?.retryAfterSec === 'number' ? { retryAfterSec: err.retryAfterSec } : {}),
    });
    return true;
  }
}
