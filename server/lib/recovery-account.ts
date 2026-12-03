type AuthAccount = { id: string; email?: string | null };

export function findMatchingAuthAccount<T extends AuthAccount>(
  accounts: T[],
  email: string,
): T | null {
  const normalizedEmail = email.trim().toLowerCase();
  return (
    accounts.find((account) => account.email?.trim().toLowerCase() === normalizedEmail) ?? null
  );
}
