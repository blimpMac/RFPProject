export const administrativeRoles: string[] = ['super_administrator'];
export const financeRoles: string[] = ['super_administrator', 'finance_reviewer'];
export const financeOversightRoles: string[] = ['super_administrator', 'finance_head'];
export const departmentDecisionRoles: string[] = ['department_approver', 'super_administrator'];
export const financeActionRoles: string[] = [...financeRoles];

const legacyProtectedStaffEmails = new Set(['gpigemcorqbbackup@gmail.com']);

export function isLegacyProtectedStaffEmail(email: string | null | undefined) {
  return legacyProtectedStaffEmails.has(email?.toLowerCase() || '');
}

export function protectedAccountLabel(email: string | undefined) {
  return email ? 'Signed-in staff inbox' : 'Staff inbox';
}
