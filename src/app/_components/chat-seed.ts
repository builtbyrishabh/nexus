let pendingSeed: { threadId: string; text: string } | undefined;

const storageKey = (threadId: string) => `nexus:chat-seed:${threadId}`;

export function queueChatSeed(threadId: string, text: string) {
  pendingSeed = { threadId, text };
}

/** Preserve the prompt across an explicit reload of the conversation. */
export function saveChatSeedForReload(threadId: string | null) {
  if (!pendingSeed || pendingSeed.threadId !== threadId) return true;
  try {
    sessionStorage.setItem(storageKey(threadId), pendingSeed.text);
    return true;
  } catch {
    return false;
  }
}

/** Consuming the prompt before sending keeps retries and remounts from replaying it. */
export function takeChatSeed(threadId: string): string | null {
  const queuedText = pendingSeed?.threadId === threadId ? pendingSeed.text : null;
  if (queuedText !== null) pendingSeed = undefined;
  try {
    const key = storageKey(threadId);
    const savedText = sessionStorage.getItem(key);
    if (savedText !== null) sessionStorage.removeItem(key);
    return queuedText ?? savedText;
  } catch {
    return queuedText;
  }
}
