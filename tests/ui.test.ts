import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';

function setup() {
  document.body.innerHTML = '<div id="app"></div>';
  const root = document.getElementById('app')!;
  createApp(root);
  return root;
}

function registerInstrument(root: HTMLElement, holes: number) {
  const select = root.querySelector<HTMLSelectElement>('#hole-count')!;
  select.value = String(holes);
  select.dispatchEvent(new Event('change'));
  root.querySelector<HTMLButtonElement>('#register-btn')!.click();
}

function setRadio(form: HTMLFormElement, name: string, value: string) {
  form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((r) => {
    r.checked = r.value === value;
  });
}

function setHoles(form: HTMLFormElement, name: string, holes: number[]) {
  form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((c) => {
    c.checked = holes.includes(Number(c.value));
  });
}

function submitTest(root: HTMLElement, holes: number[], result: 'leak' | 'noleak') {
  const form = root.querySelector<HTMLFormElement>('#test-form')!;
  setHoles(form, 'hole', holes);
  setRadio(form, 'result', result);
  form.dispatchEvent(new Event('submit', { cancelable: true }));
}

function clickReplace(root: HTMLElement, hole: number) {
  root.querySelector<HTMLButtonElement>(`.replace-btn[data-hole="${hole}"]`)!.click();
}

function clickEdit(root: HTMLElement, id: number) {
  root.querySelector<HTMLButtonElement>(`.edit-btn[data-id="${id}"]`)!.click();
}

function submitEdit(root: HTMLElement, holes: number[], result: 'leak' | 'noleak') {
  const form = root.querySelector<HTMLFormElement>('.edit-form')!;
  setHoles(form, 'edit-hole', holes);
  setRadio(form, 'edit-result', result);
  form.dispatchEvent(new Event('submit', { cancelable: true }));
}

function badgeOf(root: HTMLElement, hole: number): string {
  const card = root.querySelectorAll<HTMLElement>('.hole-card')[hole - 1];
  return card.querySelector('.badge')!.textContent!.trim();
}

function padVersionOf(root: HTMLElement, hole: number): string {
  const card = root.querySelectorAll<HTMLElement>('.hole-card')[hole - 1];
  return card.querySelector('.pad-ver')!.textContent!.trim();
}

function recordTexts(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.records .rec')).map((li) => li.textContent!.trim());
}

function fillBudget(root: HTMLElement, prices: Record<number, number>, budget: number, defaultPrice = 0) {
  root.querySelectorAll<HTMLInputElement>('.price-input').forEach((input) => {
    const h = Number(input.dataset.hole);
    input.value = String(prices[h] ?? defaultPrice);
    input.dispatchEvent(new Event('input'));
  });
  const amount = root.querySelector<HTMLInputElement>('#budget-amount')!;
  amount.value = String(budget);
  amount.dispatchEvent(new Event('input'));
  root.querySelector<HTMLButtonElement>('#open-budget-btn')!.click();
}

function text(root: HTMLElement, selector: string): string {
  return root.querySelector<HTMLElement>(selector)!.textContent!.trim();
}

beforeEach(() => {
  localStorage.clear();
});

describe('换垫操作（界面实测）', () => {
  it('换垫后在用垫变为新垫且待查，未换的垫状态不变', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [1, 2], 'leak'); // #1
    expect(badgeOf(root, 1)).toBe('待查');
    expect(badgeOf(root, 2)).toBe('待查');
    submitTest(root, [1], 'noleak'); // #2 → 孔2 必漏
    expect(badgeOf(root, 1)).toBe('必不漏');
    expect(badgeOf(root, 2)).toBe('必漏');

    clickReplace(root, 2); // #3 换垫
    expect(padVersionOf(root, 2)).toBe('第 2 片垫');
    expect(badgeOf(root, 2)).toBe('待查'); // 新垫状态未知
    expect(badgeOf(root, 1)).toBe('必不漏'); // 未换的垫状态不变
    expect(recordTexts(root)).toHaveLength(3);
    expect(recordTexts(root)[2]).toContain('#3 换垫');
    expect(recordTexts(root)[2]).toContain('第 1 片 → 第 2 片');

    submitTest(root, [2], 'noleak'); // #4 约束新垫
    expect(badgeOf(root, 2)).toBe('必不漏');
  });
});

describe('更正试漏操作（界面实测）', () => {
  it('更正受测孔后重新推断在用垫状态', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [1, 2, 3], 'leak'); // #1
    submitTest(root, [1], 'noleak'); // #2
    submitTest(root, [2], 'noleak'); // #3 → 孔3 必漏
    expect(badgeOf(root, 3)).toBe('必漏');

    clickEdit(root, 3);
    expect(root.querySelector('.edit-form')).not.toBeNull();
    submitEdit(root, [3], 'noleak'); // #3 受测孔 {2}→{3}

    expect(badgeOf(root, 3)).toBe('必不漏');
    expect(badgeOf(root, 2)).toBe('必漏');
    expect(recordTexts(root)).toHaveLength(3);
    expect(recordTexts(root)[2]).toContain('受测孔：3');
  });

  it('更正导致矛盾时拒绝改动，列出报漏记录与不漏证明，保留原记录和结论', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [1, 2], 'leak'); // #1
    submitTest(root, [1], 'noleak'); // #2 → 孔2 必漏
    submitTest(root, [3, 4], 'noleak'); // #3
    expect(badgeOf(root, 2)).toBe('必漏');

    // 把 #3 的受测孔更正为 {2} → 孔2 也被证明不漏，与 #1 报漏矛盾
    clickEdit(root, 3);
    submitEdit(root, [2], 'noleak');

    const conflict = root.querySelector<HTMLElement>('#conflict-panel');
    expect(conflict).not.toBeNull();
    expect(conflict!.textContent).toContain('改动未生效');
    expect(conflict!.textContent).toContain('已保留改动前的记录和结论');
    expect(conflict!.textContent).toContain('报漏记录：#1 试漏');
    expect(conflict!.textContent).toContain('孔 1 第 1 片垫 ← 试漏 #2（报不漏）');
    expect(conflict!.textContent).toContain('孔 2 第 1 片垫 ← 试漏 #3（报不漏）');

    // 原记录与结论保持不变
    expect(recordTexts(root)).toHaveLength(3);
    expect(recordTexts(root)[2]).toContain('受测孔：3、4');
    expect(recordTexts(root)[2]).toContain('报不漏');
    expect(badgeOf(root, 2)).toBe('必漏');
    expect(badgeOf(root, 1)).toBe('必不漏');

    // 关闭提示后仍可继续操作
    root.querySelector<HTMLButtonElement>('#dismiss-conflict')!.click();
    expect(root.querySelector('#conflict-panel')).toBeNull();
  });

  it('追加与历史矛盾的报漏同样被拒绝', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [4], 'noleak'); // #1
    submitTest(root, [4], 'leak'); // 与 #1 矛盾，应被拒绝
    expect(root.querySelector('#conflict-panel')).not.toBeNull();
    expect(recordTexts(root)).toHaveLength(1);
    expect(badgeOf(root, 4)).toBe('必不漏');
  });
});

describe('返修预算单（界面实测）', () => {
  /** 孔 1、2 必不漏；孔 3 必漏；孔 4–8 待查 */
  function budgetSetup(holes: number) {
    const root = setup();
    registerInstrument(root, holes);
    submitTest(root, [1, 2, 3], 'leak'); // #1
    submitTest(root, [1], 'noleak'); // #2
    submitTest(root, [2], 'noleak'); // #3
    return root;
  }

  it('开单锁定单价与预算，显示已花、待换孔、最低/最高总额与结论', () => {
    const root = budgetSetup(8);
    // 孔 3 单价 100，其余孔 10；预算 150
    fillBudget(root, { 3: 100 }, 150, 10);

    expect(root.querySelector('.locked-tag')).not.toBeNull();
    expect(root.querySelector('#open-budget-btn')).toBeNull(); // 已锁定，表单消失
    expect(text(root, '.budget-amount-line')).toContain('客户预算：¥150');
    expect(text(root, '#spent-total')).toBe('¥0');
    // 必漏：孔3=100；待查：孔4–8 各 10，共 50
    expect(text(root, '#min-total')).toBe('¥100');
    expect(text(root, '#max-total')).toBe('¥150');
    expect(text(root, '#budget-verdict')).toBe('预算够用');
    // 各列一组能达到该金额的待换孔
    expect(text(root, '.budget-groups')).toContain('达到最低总额：孔 3（¥100）');
    expect(text(root, '.budget-groups')).toContain('达到最高总额：孔 3（¥100）、孔 4（¥10）、孔 5（¥10）、孔 6（¥10）、孔 7（¥10）、孔 8（¥10）');
    expect(text(root, '.budget-pending')).toContain('孔 3（第 1 片垫，必漏）← ¥100');
  });

  it('登记换垫计入已花费用，超出预算的换垫被退回且流水不变', () => {
    const root = budgetSetup(8);
    fillBudget(root, { 3: 100 }, 150, 10);

    // 先换孔 5（¥10）：成功，已花 10
    clickReplace(root, 5);
    expect(text(root, '#spent-total')).toBe('¥10');
    expect(recordTexts(root).some((t) => t.includes('#4 换垫') && t.includes('孔 5'))).toBe(true);

    // 换孔 3（¥100）：10 + 100 = 110 ≤ 150，成功
    clickReplace(root, 3);
    expect(text(root, '#spent-total')).toBe('¥110');

    // 再换孔 3（同孔再换，再计 ¥100）：110 + 100 > 150 → 退回
    const before = recordTexts(root);
    clickReplace(root, 3);
    expect(root.querySelector('#message')!.textContent).toContain('换垫未登记');
    expect(root.querySelector('#message')!.textContent).toContain('超过客户预算 ¥150');
    expect(recordTexts(root)).toEqual(before); // 换垫流水照旧
    expect(text(root, '#spent-total')).toBe('¥110'); // 已花费用照旧
    expect(padVersionOf(root, 3)).toBe('第 2 片垫'); // 在用垫未变
  });

  it('更正试漏生效后总额与结论随之更新', () => {
    const root = budgetSetup(8);
    fillBudget(root, { 3: 100 }, 150, 10);
    expect(text(root, '#budget-verdict')).toBe('预算够用');

    // 把 #3 的受测孔扩为 {2,4,5,6,7,8} 报不漏 → 孔4–8 变必不漏，只剩孔3
    clickEdit(root, 3);
    submitEdit(root, [2, 4, 5, 6, 7, 8], 'noleak');

    expect(badgeOf(root, 4)).toBe('必不漏');
    expect(text(root, '#min-total')).toBe('¥100');
    expect(text(root, '#max-total')).toBe('¥100'); // 最高总额随之下降
  });

  it('更正使最低总额降到预算内 → 结论从必超支变为预算够用', () => {
    const root = budgetSetup(8);
    fillBudget(root, { 3: 100 }, 90, 10);
    // 初始：最低 100 > 90 → 必超支
    expect(text(root, '#budget-verdict')).toBe('必超支');

    // 更正 #1 为报不漏（受测孔 {1,2,3}）：孔3 也变必不漏，无待换 → 总额 0
    clickEdit(root, 1);
    submitEdit(root, [1, 2, 3], 'noleak');
    expect(text(root, '#min-total')).toBe('¥0');
    expect(text(root, '#budget-verdict')).toBe('预算够用');
  });

  it('重新登记、清空记录、载入演示数据都会结束预算单', () => {
    for (const action of ['clear', 'demo', 'register'] as const) {
      const root = budgetSetup(8);
      fillBudget(root, {}, 999);
      expect(root.querySelector('.locked-tag')).not.toBeNull();

      if (action === 'clear') {
        root.querySelector<HTMLButtonElement>('#clear-btn')!.click();
        root.querySelector<HTMLButtonElement>('#clear-btn')!.click(); // 二次确认
      } else if (action === 'demo') {
        root.querySelector<HTMLButtonElement>('#demo-btn')!.click();
        root.querySelector<HTMLButtonElement>('#demo-btn')!.click();
      } else {
        registerInstrument(root, 8);
        root.querySelector<HTMLButtonElement>('#register-btn')!.click();
      }
      expect(root.querySelector('.locked-tag')).toBeNull();
      expect(root.querySelector('#open-budget-btn')).not.toBeNull();
    }
  });

  it('刷新（重建应用）后预算单不再存在；单价/预算非整数或负数时拒绝开单', () => {
    const root = budgetSetup(8);
    fillBudget(root, {}, 100);
    expect(root.querySelector('.locked-tag')).not.toBeNull();

    // 刷新：清空 DOM 后重建应用（localStorage 里只有乐器记录）
    const root2 = setup();
    expect(root2.querySelector('.locked-tag')).toBeNull();
    expect(recordTexts(root2)).toHaveLength(3);

    // 非法输入
    const input = root2.querySelector<HTMLInputElement>('.price-input[data-hole="1"]')!;
    input.value = '-1';
    input.dispatchEvent(new Event('input'));
    root2.querySelector<HTMLButtonElement>('#open-budget-btn')!.click();
    expect(root2.querySelector('#message')!.textContent).toContain('非负整数元');
    expect(root2.querySelector('.locked-tag')).toBeNull();

    fillBudget(root2, {}, 1.5);
    expect(root2.querySelector('#message')!.textContent).toContain('客户预算须为非负整数元');
  });
});

describe('乐器登记（界面）', () => {
  it('载入演示数据：含换垫记录，在用垫状态符合推断', () => {
    const root = setup();
    root.querySelector<HTMLButtonElement>('#demo-btn')!.click();
    expect(recordTexts(root)).toHaveLength(5);
    expect(recordTexts(root)[3]).toContain('#4 换垫');
    expect(padVersionOf(root, 4)).toBe('第 2 片垫');
    expect(badgeOf(root, 1)).toBe('必不漏');
    expect(badgeOf(root, 4)).toBe('必不漏'); // 新垫被 #5 证明不漏
    expect(badgeOf(root, 6)).toBe('待查');
  });

  it('音孔数量可选 1–12，重新登记需二次确认并清空记录', () => {
    const root = setup();
    registerInstrument(root, 12);
    expect(root.querySelectorAll('.hole-card').length).toBe(12);
    submitTest(root, [1], 'noleak');
    expect(recordTexts(root)).toHaveLength(1);

    registerInstrument(root, 6); // 第一次点击：仅提示确认
    expect(recordTexts(root)).toHaveLength(1);
    root.querySelector<HTMLButtonElement>('#register-btn')!.click(); // 第二次：确认重置
    expect(root.querySelectorAll('.hole-card').length).toBe(6);
    expect(recordTexts(root)).toHaveLength(0);
  });
});
