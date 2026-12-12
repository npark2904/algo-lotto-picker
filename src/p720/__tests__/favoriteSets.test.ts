import { describe, expect, it } from 'vitest';
import {
  MAX_FAVORITE_PICK_SETS,
  normalizePersonalInput,
} from '../utils/personalInput';

type NodeNormalizer = (raw: unknown) => { favoriteSets: Array<Record<string, any>> };

async function loadNodeNormalizer(): Promise<NodeNormalizer> {
  const modPath = '../../../server/p720Service.mjs';
  const mod = (await import(/* @vite-ignore */ modPath)) as { normalizeP720PersonalInput: NodeNormalizer };
  return mod.normalizeP720PersonalInput;
}

const entry = (id: string, digits: number[], group: number | null = 1) => ({
  id,
  group,
  digits,
  fillType: 'manual',
});

const rawSet = (id: string, name: string) => ({
  id,
  name,
  gamesA: [entry('a1', [1, 2, 3, 4, 5, 6]), entry('a2', [9, 8, 7, 6, 5, 4], null)],
  gamesB: [entry('b1', [0, 0, 1, 1, 2, 2], 3)],
  createdAt: '2026-12-12T00:00:00.000Z',
});

describe('연금복권 자주 구매 번호 세트 정규화', () => {
  it('저장된 상태에 favoriteSets가 없어도 빈 배열이다', async () => {
    const normalizeP720PersonalInput = await loadNodeNormalizer();
    expect(normalizePersonalInput({}).favoriteSets).toEqual([]);
    expect(normalizePersonalInput(null).favoriteSets).toEqual([]);
    expect(normalizeP720PersonalInput({}).favoriteSets).toEqual([]);
  });

  it('클라이언트와 Node 정규화가 같은 결과를 낸다', async () => {
    const normalizeP720PersonalInput = await loadNodeNormalizer();
    const raw = { favoriteSets: [rawSet('f1', ' 내 번호 '), rawSet('f2', '')] };
    const client = normalizePersonalInput(raw as never).favoriteSets;
    const node = normalizeP720PersonalInput(raw).favoriteSets;
    expect(client).toEqual(node);
    expect(client?.[0].name).toBe('내 번호');
    expect(client?.[1].name).toBe('자주 구매 #2');
    expect(client?.[0].gamesA).toHaveLength(2);
    expect(client?.[0].gamesB[0].group).toBe(3);
  });

  it('잘못된 항목을 버리고 최대 20세트까지만 남긴다', async () => {
    const normalizeP720PersonalInput = await loadNodeNormalizer();
    const many = Array.from({ length: 25 }, (_, i) => rawSet(`f${i}`, `세트${i}`));
    const raw = {
      favoriteSets: [
        null,
        'x',
        { id: 'empty', name: 'e', gamesA: [], gamesB: [] },
        { id: 'bad', name: 'b', gamesA: [entry('z', [1, 2, 3])], gamesB: [] },
        ...many,
      ],
    };
    const client = normalizePersonalInput(raw as never).favoriteSets ?? [];
    const node = normalizeP720PersonalInput(raw).favoriteSets;
    expect(client).toHaveLength(MAX_FAVORITE_PICK_SETS);
    expect(node).toHaveLength(MAX_FAVORITE_PICK_SETS);
    expect(client[0].name).toBe('세트0');
  });

  it('세트 안 게임은 5개까지만 남는다', async () => {
    const normalizeP720PersonalInput = await loadNodeNormalizer();
    const games = Array.from({ length: 8 }, (_, i) => entry(`g${i}`, [1, 2, 3, 4, 5, i]));
    const raw = { favoriteSets: [{ id: 'f', name: 'n', gamesA: games, gamesB: [] }] };
    expect(normalizePersonalInput(raw as never).favoriteSets?.[0].gamesA).toHaveLength(5);
    expect(normalizeP720PersonalInput(raw).favoriteSets[0].gamesA).toHaveLength(5);
  });

  it('기존 필드는 그대로 유지된다', () => {
    const out = normalizePersonalInput({
      gamesA: [entry('a', [1, 2, 3, 4, 5, 6])] as never,
      keepMinDigits: 2,
      favoriteSets: [rawSet('f1', 'x')] as never,
    });
    expect(out.gamesA).toHaveLength(1);
    expect(out.keepMinDigits).toBe(2);
    expect(out.favoriteSets).toHaveLength(1);
  });
});
