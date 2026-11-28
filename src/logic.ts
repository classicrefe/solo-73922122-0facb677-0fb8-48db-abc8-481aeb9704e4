/**
 * 木管检漏领域逻辑（纯函数，无 DOM 依赖）。
 *
 * 模型：
 * - 一把乐器登记 1–MAX_HOLES 个音孔，每个音孔当前装着一片垫。
 * - 换垫会为该孔产生新的"垫版本"（version 递增），新垫状态未知；
 *   未换的垫版本不变，其已知状态保持不变。
 * - 试漏记录只约束"当时"装着的垫版本：
 *   - 报不漏：组内每片（当时的）垫都必不漏；
 *   - 报漏：组内至少一片（当时的）垫漏气；若组内其余垫都已知不漏，
 *     则剩下那片必漏。
 * - 若某条报漏记录的组内每片垫都被证明不漏，则记录间矛盾。
 */

export const MAX_HOLES = 12;

export type TestResult = 'leak' | 'noleak';

export interface TestRecord {
  kind: 'test';
  id: number;
  /** 受测孔，1 起始，升序去重 */
  holes: number[];
  result: TestResult;
}

export interface ReplaceRecord {
  kind: 'replace';
  id: number;
  hole: number;
  /** 换下的垫版本 / 换上的垫版本（追加时确定，之后不变） */
  fromVersion: number;
  toVersion: number;
}

export type AnyRecord = TestRecord | ReplaceRecord;

export interface State {
  holeCount: number;
  /** 按时间顺序排列，只允许追加试漏/换垫、更正试漏 */
  records: AnyRecord[];
  nextId: number;
}

export interface PadRef {
  hole: number;
  version: number;
}

export const padKey = (p: PadRef): string => `${p.hole}#${p.version}`;

export type PadStatus = 'mustLeak' | 'clean' | 'unknown';

export const STATUS_LABEL: Record<PadStatus, string> = {
  mustLeak: '必漏',
  clean: '必不漏',
  unknown: '待查',
};

export interface ContradictionPad {
  pad: PadRef;
  /** 证明该片垫不漏的试漏记录 id（均为报不漏记录） */
  provenBy: number[];
}

export interface Contradiction {
  /** 一条与其余记录矛盾的报漏记录 */
  leakRecord: TestRecord;
  /** 该组每片（当时的）垫及其"不漏"证明 */
  pads: ContradictionPad[];
}

export interface Analysis {
  /** 当前每孔在用的垫版本，下标 = 孔号 - 1 */
  versions: number[];
  /** 试漏记录 id -> 该次试漏约束的垫（当时的版本） */
  testPads: Map<number, PadRef[]>;
  /** 已知不漏的垫 */
  clean: Set<string>;
  /** 已知必漏的垫 */
  mustLeak: Set<string>;
  /** 垫 -> 证明其不漏的试漏记录 id 列表 */
  cleanBasis: Map<string, number[]>;
  /** 垫 -> 推出其必漏的报漏记录 id */
  leakBasis: Map<string, number>;
  /** 当前在用垫状态，下标 = 孔号 - 1 */
  status: PadStatus[];
  /** 当前在用垫状态的依据记录 id，下标 = 孔号 - 1 */
  statusBasis: number[][];
  contradiction: Contradiction | null;
}

export function createState(holeCount: number): State {
  if (!Number.isInteger(holeCount) || holeCount < 1 || holeCount > MAX_HOLES) {
    throw new Error(`音孔数量须为 1–${MAX_HOLES} 的整数`);
  }
  return { holeCount, records: [], nextId: 1 };
}

/** 规范化受测孔：去重、升序、校验范围与非空 */
export function normalizeHoles(state: State, holes: number[]): number[] {
  const uniq = [...new Set(holes)].sort((a, b) => a - b);
  if (uniq.length === 0) throw new Error('请至少选择一个受测音孔');
  for (const h of uniq) {
    if (!Number.isInteger(h) || h < 1 || h > state.holeCount) {
      throw new Error(`音孔号须在 1–${state.holeCount} 之间`);
    }
  }
  return uniq;
}

export function analyze(state: State): Analysis {
  const versions: number[] = Array(state.holeCount).fill(1);
  const testPads = new Map<number, PadRef[]>();
  const clean = new Set<string>();
  const cleanBasis = new Map<string, number[]>();

  // 第一遍：沿时间线推算每条试漏约束的垫版本，并收集"报不漏"事实
  for (const rec of state.records) {
    if (rec.kind === 'replace') {
      versions[rec.hole - 1] += 1;
      continue;
    }
    const pads = rec.holes.map((hole) => ({ hole, version: versions[hole - 1] }));
    testPads.set(rec.id, pads);
    if (rec.result === 'noleak') {
      for (const p of pads) {
        const k = padKey(p);
        clean.add(k);
        const arr = cleanBasis.get(k) ?? [];
        arr.push(rec.id);
        cleanBasis.set(k, arr);
      }
    }
  }

  // 第二遍：报漏约束做单元传播（组内仅剩一片未知垫时该片必漏），并检测矛盾
  const mustLeak = new Set<string>();
  const leakBasis = new Map<string, number>();
  let contradiction: Contradiction | null = null;
  let changed = true;
  while (changed) {
    changed = false;
    for (const rec of state.records) {
      if (rec.kind !== 'test' || rec.result !== 'leak') continue;
      const pads = testPads.get(rec.id)!;
      const candidates = pads.filter((p) => !clean.has(padKey(p)));
      if (candidates.length === 0) {
        if (!contradiction) {
          contradiction = {
            leakRecord: rec,
            pads: pads.map((p) => ({ pad: p, provenBy: cleanBasis.get(padKey(p)) ?? [] })),
          };
        }
        continue;
      }
      if (candidates.length === 1) {
        const k = padKey(candidates[0]);
        if (!mustLeak.has(k)) {
          mustLeak.add(k);
          leakBasis.set(k, rec.id);
          changed = true;
        }
      }
    }
  }

  const status: PadStatus[] = [];
  const statusBasis: number[][] = [];
  for (let h = 1; h <= state.holeCount; h++) {
    const k = `${h}#${versions[h - 1]}`;
    if (mustLeak.has(k)) {
      status.push('mustLeak');
      statusBasis.push([leakBasis.get(k)!]);
    } else if (clean.has(k)) {
      status.push('clean');
      statusBasis.push(cleanBasis.get(k) ?? []);
    } else {
      status.push('unknown');
      statusBasis.push([]);
    }
  }

  return { versions, testPads, clean, mustLeak, cleanBasis, leakBasis, status, statusBasis, contradiction };
}

export type MutationResult =
  | { ok: true; state: State; analysis: Analysis }
  | { ok: false; conflict: Contradiction };

// ---------- 返修预算单 ----------

/**
 * 预算单：开单时锁定每孔换垫单价、客户预算与各孔当时的垫版本。
 * 只存在于当前页面，不随乐器状态持久化。
 */
export interface BudgetSheet {
  /** 每孔换垫单价（非负整数元），下标 = 孔号 - 1；开单后只读 */
  prices: number[];
  /** 客户预算（非负整数元）；开单后只读 */
  budget: number;
  /** 开单时的在用垫版本，下标 = 孔号 - 1 */
  lockedVersions: number[];
}

/** 待换孔：当前在用、且未被证明不漏的垫（必漏或待查） */
export interface PendingPad {
  hole: number;
  version: number;
  /** 该孔换垫单价 */
  price: number;
  status: PadStatus;
}

export interface BudgetEntry {
  /** 触发这笔费用的换垫记录 id */
  recordId: number;
  hole: number;
  /** 换上的垫版本 */
  version: number;
  price: number;
}

export type BudgetVerdict = 'sufficient' | 'mayOver' | 'mustOver';

export const BUDGET_VERDICT_LABEL: Record<BudgetVerdict, string> = {
  sufficient: '预算够用',
  mayOver: '可能超支',
  mustOver: '必超支',
};

export interface BudgetInspection {
  /** 已花费用：开单后每次成功登记换垫按该孔单价累加（同孔再换照计） */
  spent: number;
  entries: BudgetEntry[];
  /** 待换孔（必漏或待查的在用垫） */
  pending: PendingPad[];
  /** 最低总额 = 已花费用 + 解释历次报漏所需的最少换垫费（minCover） */
  minTotal: number;
  /** 最高总额 = 已花费用 + 全部待换孔单价之和 */
  maxTotal: number;
  /** 达到最低总额的一组待换孔（最小权覆盖） */
  minHoles: number[];
  /** 达到最高总额的一组待换孔（全部待换孔） */
  maxHoles: number[];
  verdict: BudgetVerdict;
}

const isNonNegInt = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0;

/** 校验每孔单价（非负整数元） */
export function validatePrices(prices: number[], holeCount: number): void {
  if (!Array.isArray(prices) || prices.length !== holeCount) {
    throw new Error(`换垫单价须逐孔填写（共 ${holeCount} 个孔）`);
  }
  for (let h = 0; h < holeCount; h++) {
    if (!isNonNegInt(prices[h])) throw new Error(`孔 ${h + 1} 的换垫单价须为非负整数元`);
  }
}

/**
 * 开单并锁定：记录每孔单价、客户预算与当前各孔垫版本。
 * 单价与预算均为非负整数元，校验不通过时抛错、不产生预算单。
 */
export function createBudgetSheet(state: State, prices: number[], budget: number): BudgetSheet {
  validatePrices(prices, state.holeCount);
  if (!isNonNegInt(budget)) throw new Error('客户预算须为非负整数元');
  return {
    prices: prices.slice(),
    budget,
    lockedVersions: analyze(state).versions.slice(),
  };
}

/**
 * 解释历次报漏所需的最少换垫（最小权命中集）。
 *
 * 每条报漏只需组内至少一片垫漏气：
 * - 若该片是"当时装着、现已换下"的垫，则这次报漏已被既有换垫解释，无需再花钱；
 * - 否则需在当前在用的待换孔中选一片换掉；
 * - 同一片垫可同时解释多条报漏。
 * 报漏组内已证明不漏的垫不能作为解释。孔数 ≤ 12，直接枚举子集求最小费用。
 */
function minLeakCover(
  state: State,
  analysis: Analysis,
  prices: number[],
): { holes: number[]; cost: number } {
  const groups: number[][] = [];
  for (const rec of state.records) {
    if (rec.kind !== 'test' || rec.result !== 'leak') continue;
    const pads = analysis.testPads.get(rec.id)!;
    const candidates = pads.filter((p) => !analysis.clean.has(padKey(p)));
    if (candidates.length === 0) continue; // 矛盾状态不会提交，防御性跳过
    // 组内存在已换下的非"必不漏"垫 → 该报漏已由既有换垫解释
    if (candidates.some((p) => p.version !== analysis.versions[p.hole - 1])) continue;
    groups.push([...new Set(candidates.map((p) => p.hole))]);
  }
  const holes = [...new Set(groups.flat())].sort((a, b) => a - b);
  if (groups.length === 0) return { holes: [], cost: 0 };

  const better = (a: number[], b: number[]): boolean => {
    if (a.length !== b.length) return a.length < b.length;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i] < b[i];
    }
    return false;
  };

  let best: number[] | null = null;
  let bestCost = Infinity;
  for (let mask = 0; mask < 1 << holes.length; mask++) {
    const chosen: number[] = [];
    let cost = 0;
    for (let i = 0; i < holes.length; i++) {
      if (mask & (1 << i)) {
        chosen.push(holes[i]);
        cost += prices[holes[i] - 1];
      }
    }
    if (cost > bestCost) continue;
    if (!groups.every((g) => g.some((h) => chosen.includes(h)))) continue;
    if (cost < bestCost || best === null || better(chosen, best)) {
      best = chosen;
      bestCost = cost;
    }
  }
  return { holes: best ?? [], cost: bestCost === Infinity ? 0 : bestCost };
}

/**
 * 按当前记录试算预算：已花费用、待换孔、最低/最高总额与结论。
 * 纯函数；任何试漏/换垫/更正生效后重新调用即可得到更新后的总额。
 */
export function inspectBudget(state: State, sheet: BudgetSheet): BudgetInspection {
  const analysis = analyze(state);

  // 已花费用：开单后发生的换垫（fromVersion 达到开单时的版本）逐笔按孔单价计费
  const entries: BudgetEntry[] = [];
  for (const rec of state.records) {
    if (rec.kind !== 'replace') continue;
    if (rec.fromVersion < sheet.lockedVersions[rec.hole - 1]) continue;
    entries.push({
      recordId: rec.id,
      hole: rec.hole,
      version: rec.toVersion,
      price: sheet.prices[rec.hole - 1],
    });
  }
  const spent = entries.reduce((sum, e) => sum + e.price, 0);

  // 待换孔：当前在用垫中未证明不漏的（必漏或待查）
  const pending: PendingPad[] = [];
  for (let h = 1; h <= state.holeCount; h++) {
    const st = analysis.status[h - 1];
    if (st === 'clean') continue;
    pending.push({
      hole: h,
      version: analysis.versions[h - 1],
      price: sheet.prices[h - 1],
      status: st,
    });
  }

  const maxHoles = pending.map((p) => p.hole);
  const maxTotal = spent + pending.reduce((s, p) => s + p.price, 0);

  // 最低总额：解释所有历史报漏的最少换垫（多个报漏组可由同一片垫解释）
  const cover = minLeakCover(state, analysis, sheet.prices);
  const minHoles = cover.holes;
  const minTotal = spent + cover.cost;

  // 结论：最高总额未超预算 → 预算够用；最低总额已超 → 必超支；其余 → 可能超支
  const verdict: BudgetVerdict =
    maxTotal <= sheet.budget ? 'sufficient' : minTotal > sheet.budget ? 'mustOver' : 'mayOver';

  return { spent, entries, pending, minTotal, maxTotal, minHoles, maxHoles, verdict };
}

/** 换垫是否会使已花费用超出预算（开单后才需校验） */
export function wouldExceedBudget(state: State, sheet: BudgetSheet, hole: number): boolean {
  const { spent } = inspectBudget(state, sheet);
  return spent + sheet.prices[hole - 1] > sheet.budget;
}

/** 试算一组新记录：无矛盾才接受，否则返回矛盾证据，调用方保留原状态 */
function commit(state: State, records: AnyRecord[], nextId: number): MutationResult {
  const newState: State = { ...state, records, nextId };
  const analysis = analyze(newState);
  if (analysis.contradiction) return { ok: false, conflict: analysis.contradiction };
  return { ok: true, state: newState, analysis };
}

/** 追加一条试漏记录 */
export function addTest(state: State, holes: number[], result: TestResult): MutationResult {
  const rec: TestRecord = { kind: 'test', id: state.nextId, holes: normalizeHoles(state, holes), result };
  return commit(state, [...state.records, rec], state.nextId + 1);
}

/** 追加一条换垫记录：该孔换上新垫，新垫状态未知 */
export function addReplacement(state: State, hole: number): MutationResult {
  if (!Number.isInteger(hole) || hole < 1 || hole > state.holeCount) {
    throw new Error(`音孔号须在 1–${state.holeCount} 之间`);
  }
  const fromVersion = analyze(state).versions[hole - 1];
  const rec: ReplaceRecord = { kind: 'replace', id: state.nextId, hole, fromVersion, toVersion: fromVersion + 1 };
  return commit(state, [...state.records, rec], state.nextId + 1);
}

/** 更正任一条试漏记录的受测孔与结果，记录位置不变 */
export function correctTest(state: State, id: number, holes: number[], result: TestResult): MutationResult {
  const idx = state.records.findIndex((r) => r.id === id);
  if (idx < 0 || state.records[idx].kind !== 'test') {
    throw new Error(`找不到试漏记录 #${id}`);
  }
  const rec: TestRecord = { kind: 'test', id, holes: normalizeHoles(state, holes), result };
  const records = state.records.slice();
  records[idx] = rec;
  return commit(state, records, state.nextId);
}
