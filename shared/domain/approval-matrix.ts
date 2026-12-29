import { splitDepartment } from './departments.js';
import { isLogisticsDepartment, LOGISTICS_APPROVAL_CEILING } from './logistics-approval.js';

export type Limits = Record<string, number>;
export type Matrix = {
  labels: string[];
  limits: Limits;
  heads: { department: string; position: number; uid: string }[];
};
export type Ranges = [string | null, string | null][];
export const columns = ['GEMCOR', 'Greenlight'] as const;
export function cutoff(limits: Limits, label: string): number | null {
  const key = label.toLowerCase();
  return Object.hasOwn(limits, key)
    ? limits[key]
    : isLogisticsDepartment(label)
      ? LOGISTICS_APPROVAL_CEILING
      : null;
}
export function position(limit: number | null, amount: number): 1 | 2 {
  return limit && amount > limit ? 2 : 1;
}
export function groups(snapshot: Matrix) {
  const names = new Map<string, string>();
  for (const label of snapshot.labels) {
    const { name } = splitDepartment(label);
    names.set(name.toLowerCase(), name);
  }
  return [...names.values()]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const labels = columns.map(
        (c) =>
          snapshot.labels.find((d) => d.toLowerCase() === (name + ' - ' + c).toLowerCase()) ??
          (snapshot.labels.includes(name) && !(isLogisticsDepartment(name) && c === 'Greenlight')
            ? name
            : ''),
      );
      const limit = cutoff(snapshot.limits, labels.find(Boolean) || name) ?? 0;
      const rows: Ranges = [];
      for (let i = 1; i <= (limit ? 2 : 1); i++) {
        const find = (c: number) =>
          snapshot.heads.find(
            (h) => h.department.toLowerCase() === labels[c].toLowerCase() && h.position === i,
          )?.uid ?? null;
        rows.push([find(0), find(1)]);
      }
      return { name, rows, limit };
    });
}
