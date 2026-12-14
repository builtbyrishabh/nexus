import { sql } from "drizzle-orm";

import { GUEST_DAILY_CHAT_LIMIT } from "~/lib/chat-limits";
import { db } from "~/server/db";
import { dailyUsage } from "~/server/db/schema";
import type { Viewer } from "~/server/viewer";

export const DAILY_LIMITS = {
  chat: 100,
  import: 3,
  // Public demo: each guest browser, plus one pool shared by all guests to cap total spend.
  guestChat: GUEST_DAILY_CHAT_LIMIT,
  guestChatTotal: 1000,
} as const;

/** The quota row every guest draws `guestChatTotal` from. */
const GUEST_POOL_ID = "guests";

export type MeteredAction = keyof typeof DAILY_LIMITS;

/** Atomically consume one daily allowance, including under concurrent requests. */
export async function consumeDailyQuota(
  userId: string,
  action: MeteredAction,
): Promise<boolean> {
  const limit = DAILY_LIMITS[action];
  const rows = await db.execute<{ count: number }>(sql`
    INSERT INTO ${dailyUsage} (user_id, day, action, count)
    VALUES (${userId}, (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, ${action}, 1)
    ON CONFLICT (user_id, day, action)
    DO UPDATE SET count = ${dailyUsage.count} + 1
    WHERE ${dailyUsage.count} < ${limit}
    RETURNING count
  `);

  return rows.length > 0;
}

/** Consume one chat message: the user's own allowance, or a guest's plus the shared guest pool. */
export async function consumeChatQuota(viewer: Viewer): Promise<boolean> {
  if (!viewer.isGuest) return consumeDailyQuota(viewer.id, "chat");
  return (
    (await consumeDailyQuota(viewer.id, "guestChat")) &&
    (await consumeDailyQuota(GUEST_POOL_ID, "guestChatTotal"))
  );
}
