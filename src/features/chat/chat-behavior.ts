/** Bring the selected conversation to the right without duplicating an open window. */
export function openChatWindow<T extends { id: string }>(current: T[], next: T): T[] {
  return [...current.filter((chat) => chat.id !== next.id), next].slice(-2);
}

/** Merge server history and realtime refreshes without duplicating or reordering messages. */
export function mergeChatHistory<T extends { id: string; createdAt: string }>(
  current: T[],
  incoming: T[],
): T[] {
  const merged = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) merged.set(message.id, message);
  return [...merged.values()].sort(
    (left, right) =>
      Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
      left.id.localeCompare(right.id),
  );
}
