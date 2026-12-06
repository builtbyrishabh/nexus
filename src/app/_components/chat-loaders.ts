function retryableImport<Module>(load: () => Promise<Module>) {
  let pending: Promise<Module> | undefined;

  return () => {
    if (!pending) {
      pending = load();
      pending.catch(() => {
        // A failed preload must leave the next render or retry free to load again.
        pending = undefined;
      });
    }
    return pending;
  };
}

export const loadChatConversation = retryableImport(() =>
  import("./chat-conversation").then((m) => ({ default: m.ChatConversation })),
);

export const loadChatMessageList = retryableImport(() =>
  import("./chat-message-list").then((m) => ({ default: m.ChatMessageList })),
);
