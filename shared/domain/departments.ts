import { companies } from '../constants/companies.js';

export const companyLabels = ['Greenlight', 'GEMCOR'] as const;
export type CompanyLabel = (typeof companyLabels)[number];
export type DepartmentScope = CompanyLabel | 'both' | 'shared';

export function splitDepartment(label: string) {
  const match = /^(.*) - (Greenlight|GEMCOR)$/iu.exec(label.trim());
  const company = companyLabels.find((item) => item.toLowerCase() === match?.[2].toLowerCase());
  return { name: match?.[1] ?? label, company };
}

export function departmentMatchesCompany(label: string, company: string) {
  if (label.trim().toLowerCase() === 'logistics') return company === companies[1];
  const scope = splitDepartment(label).company;
  return !scope || (scope === 'Greenlight' ? company === companies[0] : company === companies[1]);
}

export function departmentLabels(name: string, scope: DepartmentScope) {
  const clean = name.trim().replace(/\s+/gu, ' ');
  if (scope === 'shared') return [clean];
  return (scope === 'both' ? companyLabels : [scope]).map((company) => clean + ' - ' + company);
}
