import type { Criterion } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { printedAnyOne, selectionFor } from "./rubric-selection.js";

export type Pool = { kind: "capped" | "alternatives" | "joint"; ids: string[]; marks: number | null; count?: number };
type PoolSource = Pick<GradableUnit, "markGroups" | "criteria" | "scoringRule" | "selectionInstruction">;
export function soleAnyOnePool(u: PoolSource) {
  const g = u.markGroups?.[0];
  return u.criteria.length === 0 && u.markGroups?.length === 1 && g?.kind === "alternatives" &&
    u.scoringRule === "any_k_of_n" && printedAnyOne(u.selectionInstruction) && printedAnyOne(g.instruction);
}
/** Compile only disjoint, source-allocated awards. Keep the original group evidence on the unit. */
export function groupPlan(unit: GradableUnit) {
  const criteria = [...unit.criteria], pools: Pool[] = [];
  const groups = unit.markGroups ?? [];
  const ids = new Set(criteria.map(c => c.id));
  const groupIds = new Set<string>();
  for (const g of groups) {
    if (groupIds.has(g.id) || g.kind === "unresolved" || !g.rows.length ||
        ((unit.scoringRule !== "sum_all" || unit.selectionInstruction !== null) && !soleAnyOnePool(unit))) return null;
    groupIds.add(g.id);
    const { marks, scope } = g;
    let count: number | undefined;
    let printedRate: number | undefined;
    // Nontrivial prose could impose an additional choice/condition. Don't ignore it.
    if (g.instruction !== null) {
      if (g.kind === "capped") {
        const max = /^(?:max(?:imum)?|maks(?:imum)?)\s*(\d+(?:\.\d+)?)\s*(?:m|marks?|markah)?$/iu.exec(g.instruction.trim());
        if (max) { if (Number(max[1]) !== marks) return null; }
        else {
          // A rate after × is printed, unlike cap divided by candidate count.
          const rate = /[x×]\s*(\d+(?:\.\d+)?)/iu.exec(g.instruction);
          if (rate) printedRate = Number(rate[1]);
          const candidates = g.rows.map(r => ({ ...r, marks: r.marks ?? printedRate ?? NaN }));
          const rule = selectionFor({ ...unit, criteria: candidates, scoringRule: "any_k_of_n",
            selectionInstruction: g.instruction })?.selection;
          if (rule?.kind !== "count" || rule.limit > candidates.length ||
            (rule.criterionIds && rule.criterionIds.length !== candidates.length)) return null;
          count = rule.limit;
        }
      } else if (g.kind !== "alternatives" || (!printedAnyOne(g.instruction) && !/^(?:or|atau)$/iu.test(g.instruction.trim()))) return null;
    }
    if (marks === null && (g.kind !== "capped" || count === undefined)) return null;
    const rows: Criterion[] = [];
    for (const row of g.rows) {
      if (ids.has(row.id)) return null;
      ids.add(row.id);
      if (g.kind === "capped") {
        const allocation = row.marks ?? printedRate;
        if (allocation === undefined) return null;
        rows.push({ ...row, marks: allocation, scope });
      } else if (g.kind === "alternatives") {
        if (marks === null || row.marks !== null && row.marks !== marks) return null;
        rows.push({ ...row, marks, scope });
      } else if (row.marks !== null) return null; // individual and joint credit cannot be conflated
    }
    if (g.kind === "joint") {
      if (marks === null || ids.has(g.id)) return null;
      ids.add(g.id);
      rows.push({ id: g.id, text: g.rows.map(r => r.text).join("\n"), marks, scope });
    }
    if (g.kind === "capped" && marks !== null && poolCapacity(rows, marks, count) < marks) return null;
    criteria.push(...rows);
    pools.push({ kind: g.kind, ids: rows.map(r => r.id), marks, ...(count === undefined ? {} : { count }) });
  }
  return { criteria, pools };
}

function poolCapacity(rows: Criterion[], cap: number | null, count?: number) {
  const ordered = rows.map(r => r.marks).sort((a,b) => b-a);
  return Math.min(cap ?? Infinity, ordered.slice(0,count ?? ordered.length).reduce((a,b) => a+b, 0));
}

export type RubricIssue = "rubric_undercoverage" | "group_unresolved";
/** Capacity is a veto only, never a denominator. A surplus of candidates is not drift. */
export function rubricIssue(unit: GradableUnit): RubricIssue | null {
  if (unit.driftFlags.includes("group_unresolved")) return "group_unresolved";
  const plan = groupPlan(unit);
  if (!plan) return "group_unresolved";
  const { criteria, pools } = plan;
  const parsed = selectionFor({ ...unit, criteria });
  const sum = (rows: Criterion[]) => rows.reduce((n, r) => n + r.marks, 0);
  const capacity = (rows: Criterion[]) => {
    let total = sum(rows);
    // A sole any-one pool already enforces the identical unit-wide limit below.
    const selection = soleAnyOnePool(unit) ? null : parsed?.selection;
    if (selection?.kind === "count") {
      const selected = rows.filter(r => !selection.criterionIds || selection.criterionIds.includes(r.id));
      total -= sum(selected.sort((a, b) => b.marks - a.marks).slice(selection.limit));
    } else if (selection?.kind === "marks") total = Math.min(total, selection.limit);
    else if (selection?.kind === "one_group" && parsed) {
      const allowed = new Set(rows);
      const branches = new Map<string | null, number>();
      criteria.forEach((r,i) => { if (allowed.has(r)) {
        const key = parsed.groups[i]!; branches.set(key, (branches.get(key) ?? 0) + r.marks);
      } });
      total = Math.max(0, ...branches.values());
    }
    for (const pool of pools) {
      const members = rows.filter(r => pool.ids.includes(r.id));
      total -= sum(members) - poolCapacity(members, pool.marks, pool.count);
    }
    return total;
  };
  let total = capacity(criteria);
  // Independent child caps and selections both bound the possible award. A missing
  // or ambiguous scope is handled separately by the scope resolver.
  const children = unit.questionScope?.children ?? [];
  let scopedTotal = sum(criteria.filter(c => !children.some(child => child.label === c.scope)));
  for (const child of children) {
    const rows = criteria.filter(c => c.scope === child.label);
    const available = capacity(rows);
    if (child.maxMarks !== null && available < child.maxMarks && criteria.every(c => c.scope != null)) return "rubric_undercoverage";
    scopedTotal += Math.min(available, child.maxMarks ?? Infinity);
  }
  total = Math.min(total, scopedTotal);
  return [unit.schemeMaxMarks, unit.questionMarks, unit.questionScope?.parentMaxMarks].some(n => n != null && total + 1e-8 < n)
    ? "rubric_undercoverage" : null;
}
