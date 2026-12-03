type MailDeliveryResult = {
  accepted?: unknown[];
};

function mailboxAddress(value: unknown): string {
  if (typeof value === 'string') {
    const bracketed = value.match(/<([^<>]+)>/u)?.[1];
    return (bracketed || value).trim().toLowerCase();
  }
  if (value && typeof value === 'object' && 'address' in value) {
    return String((value as { address?: unknown }).address || '')
      .trim()
      .toLowerCase();
  }
  return '';
}

export function assertRecipientsAccepted(result: unknown, recipients: string[]): void {
  if (!result || typeof result !== 'object') {
    throw new Error('SMTP did not confirm acceptance of the intended recipients.');
  }

  const accepted = new Set(
    ((result as MailDeliveryResult).accepted || []).map(mailboxAddress).filter(Boolean),
  );
  if (recipients.some((recipient) => !accepted.has(mailboxAddress(recipient)))) {
    throw new Error('SMTP did not accept all intended recipients.');
  }
}
