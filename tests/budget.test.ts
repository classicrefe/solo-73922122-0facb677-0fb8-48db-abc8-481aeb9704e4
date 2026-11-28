import { describe, expect, it } from 'vitest';
import {
  addReplacement,
  addTest,
  analyze,
  correctTest,
  createBudgetSheet,
  createState,
  inspectBudget,
  validatePrices,
  wouldExceedBudget,
  type MutationResult,
  type State,
} from '../src/logic';

function must(r: MutationResult): State {
  if (!r.ok) throw new Error('预期改动被接受，实际被拒绝');
  return r.state;
}

/** 孔 3 必漏；孔 1、2 必不漏；其余待查 */
function baseState(holeCount = 8): State {
  let s = createState(holeCount);
  s = must(addTest(s, [1, 2, 3], 'leak')); // #1
  s = must(addTest(s, [1], 'noleak')); // #2
  s = must(addTest(s, [2], 'noleak')); // #3
  return s;
}

const prices = (holeCount: number, byHole: Record<number, number>, rest: number): number[] =>
  Array.from({ length: holeCount }, (_, i) => byHole[i + 1] ?? rest);

describe('预算单开单与锁定', () => {
  it('单价与预算须为非负整数元，孔数须与乐器一致', () => {
    const s = createState(4);
    expect(() => validatePrices([0, 0, 0, 0], 4)).not.toThrow();
    expect(() => validatePrices([0, 0, 0], 4)).toThrow();
    expect(() => validatePrices([0, 0, -1, 0], 4)).toThrow();
    expect(() => validatePrices([0, 0, 1.5, 0], 4)).toThrow();
    expect(() => createBudgetSheet(s, [0, 0, 0, 0], -1)).toThrow();
    expect(() => createBudgetSheet(s, [0, 0, 0, 0], 1.2)).toThrow();
    expect(() => createBudgetSheet(s, [0, 0, 0, 0], 0)).not.toThrow();
  });

  it('开单后锁定单价、预算与各孔当时的垫版本（副本，不受后续修改影响）', () => {
    const s = must(addReplacement(baseState(), 4));
    const input = [10, 10, 100, 80, 10, 10, 10, 10];
    const sheet = createBudgetSheet(s, input, 150);
    input[0] = 999;
    expect(sheet.prices[0]).toBe(10);
    expect(sheet.budget).toBe(150);
    expect(sheet.lockedVersions[3]).toBe(2); // 孔 4 已换过一片垫
    expect(sheet.lockedVersions[0]).toBe(1);
  });
});

describe('已花费用', () => {
  it('只计开单后的换垫，同孔再换照计', () => {
    const s0 = baseState();
    const sheet = createBudgetSheet(s0, prices(8, { 3: 100 }, 10), 1000);
    // 开单前的换垫不计费：先开单再换
    let s = must(addReplacement(s0, 3)); // 开单后第 1 次，记 100
    expect(inspectBudget(s, sheet).spent).toBe(100);
    s = must(addReplacement(s, 3)); // 同孔再换，再记 100
    const info = inspectBudget(s, sheet);
    expect(info.spent).toBe(200);
    expect(info.entries).toEqual([
      { recordId: 4, hole: 3, version: 2, price: 100 },
      { recordId: 5, hole: 3, version: 3, price: 100 },
    ]);
  });

  it('开单前已发生的换垫不计入已花费用', () => {
    let s = baseState();
    s = must(addReplacement(s, 3)); // 开单前
    const sheet = createBudgetSheet(s, prices(8, { 3: 100 }, 10), 1000);
    expect(inspectBudget(s, sheet).spent).toBe(0);
    s = must(addReplacement(s, 3)); // 开单后
    expect(inspectBudget(s, sheet).spent).toBe(100);
  });

  it('已花费用 + 本次换垫费超过预算才拒绝，等于预算仍可登记', () => {
    const s = baseState();
    const sheet150 = createBudgetSheet(s, prices(8, { 3: 100 }, 10), 150);
    expect(wouldExceedBudget(s, sheet150, 3)).toBe(false); // 0 + 100 ≤ 150
    const after = must(addReplacement(s, 3)); // 已花 100
    expect(wouldExceedBudget(after, sheet150, 3)).toBe(true); // 100 + 100 > 150

    // 恰好用满预算：已花 100，本次 50，预算 150 → 不超，允许
    const sheetExact = createBudgetSheet(s, prices(8, { 3: 50 }, 10), 150);
    const one = must(addReplacement(s, 3)); // 已花 50
    expect(wouldExceedBudget(one, sheetExact, 3)).toBe(false); // 50 + 50 = 100 ≤ 150
    expect(wouldExceedBudget(s, sheetExact, 3)).toBe(false);
  });
});

describe('待换孔与总额区间', () => {
  it('待换孔为必漏与待查的在用垫，必不漏不计', () => {
    const s = baseState();
    const sheet = createBudgetSheet(s, prices(8, { 3: 100, 4: 80 }, 10), 150);
    const info = inspectBudget(s, sheet);
    expect(info.pending.map((p) => p.hole)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(info.pending[0]).toMatchObject({ hole: 3, status: 'mustLeak', price: 100 });
    expect(info.pending[1]).toMatchObject({ hole: 4, status: 'unknown', price: 80 });
  });

  it('最低总额＝已花＋解释历次报漏的最少换垫，最高总额＝已花＋全部待换单价，并各列一组孔', () => {
    const s = baseState();
    const sheet = createBudgetSheet(s, prices(8, { 3: 100, 4: 80 }, 10), 150);
    const info = inspectBudget(s, sheet);
    // 报漏组 #1 只剩孔3 未证明不漏 → 最低只需换孔3 = 100
    expect(info.minTotal).toBe(100);
    // 待查：孔4=80，孔5–8=10×4
    expect(info.maxTotal).toBe(100 + 80 + 40);
    expect(info.minHoles).toEqual([3]);
    expect(info.maxHoles).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('换垫后已花费用与仍漏的在用垫一并计入总额', () => {
    let s = baseState();
    const sheet = createBudgetSheet(s, prices(8, { 3: 100, 4: 80 }, 10), 1000);
    s = must(addReplacement(s, 3)); // 已花 100，孔3 新垫待查
    const info = inspectBudget(s, sheet);
    expect(info.spent).toBe(100);
    // 报漏组 #1 的孔3 旧垫已换下，可由它解释 → 最低只剩已花 100
    expect(info.minTotal).toBe(100);
    // 待换：孔3 新垫（待查=100）、孔4（80）、孔5–8（40）
    expect(info.maxTotal).toBe(100 + 100 + 80 + 40);
  });

  it('多个报漏组可由同一片垫解释：最低只计一次该孔单价', () => {
    let s = createState(8);
    s = must(addTest(s, [1, 2], 'leak')); // #1
    s = must(addTest(s, [1, 3], 'leak')); // #2
    const sheet = createBudgetSheet(s, prices(8, { 1: 100, 2: 200, 3: 200 }, 30), 999);
    const info = inspectBudget(s, sheet);
    // 换孔1 可同时解释 #1、#2，比换孔2＋孔3 便宜
    expect(info.minTotal).toBe(100);
    expect(info.minHoles).toEqual([1]);
  });

  it('历史报漏可由当时装着、现已换下的垫解释，无需再花换垫费', () => {
    let s = createState(8);
    s = must(addTest(s, [3], 'leak')); // #1 孔3 第 1 片必漏
    s = must(addReplacement(s, 3)); // #2 换下该垫，新垫待查
    const sheet = createBudgetSheet(s, prices(8, { 3: 100 }, 10), 999);
    const info = inspectBudget(s, sheet);
    // 报漏被已换下的旧垫解释；新垫待查只影响最高总额
    expect(info.minTotal).toBe(0);
    expect(info.minHoles).toEqual([]);
    expect(info.maxTotal).toBe(100 + 10 * 7);
  });

  it('最低总额并列时优先孔数更少、再按孔号最小的一组', () => {
    let s = createState(8);
    s = must(addTest(s, [1, 2], 'leak')); // #1
    const sheet = createBudgetSheet(s, prices(8, { 1: 100, 2: 100 }, 50), 999);
    const info = inspectBudget(s, sheet);
    expect(info.minTotal).toBe(100);
    expect(info.minHoles).toEqual([1]); // 单片即可，取孔号最小
  });
});

describe('预算结论', () => {
  it('最高总额未超预算 → 预算够用', () => {
    const s = baseState();
    const sheet = createBudgetSheet(s, prices(8, { 3: 100, 4: 80 }, 10), 220);
    expect(inspectBudget(s, sheet).maxTotal).toBe(220);
    expect(inspectBudget(s, sheet).verdict).toBe('sufficient');
  });

  it('最低总额已超预算 → 必超支', () => {
    const s = baseState();
    const sheet = createBudgetSheet(s, prices(8, { 3: 100, 4: 80 }, 10), 99);
    expect(inspectBudget(s, sheet).minTotal).toBe(100);
    expect(inspectBudget(s, sheet).verdict).toBe('mustOver');
  });

  it('其余（最低不超但最高超）→ 可能超支', () => {
    const s = baseState();
    const sheet = createBudgetSheet(s, prices(8, { 3: 100, 4: 80 }, 10), 150);
    expect(inspectBudget(s, sheet).verdict).toBe('mayOver');
  });

  it('更正试漏生效后总额与结论随之更新', () => {
    const s0 = baseState();
    const sheet = createBudgetSheet(s0, prices(8, { 3: 100, 4: 80 }, 10), 150);
    expect(inspectBudget(s0, sheet).verdict).toBe('mayOver');
    // 把 #3 的受测孔扩为 {2,4,5,6,7,8} 报不漏：孔4–8 变必不漏，只剩孔3必漏
    const s = must(correctTest(s0, 3, [2, 4, 5, 6, 7, 8], 'noleak'));
    const info = inspectBudget(s, sheet);
    expect(analyze(s).status.slice(3)).toEqual(Array(5).fill('clean'));
    expect(info.minTotal).toBe(100);
    expect(info.maxTotal).toBe(100);
    expect(info.verdict).toBe('sufficient');
  });
});
