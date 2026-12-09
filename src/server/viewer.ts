import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";

import { GUEST_COOKIE } from "~/lib/guest";

export type Viewer = { id: string; isGuest: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Who is making this request: the signed-in Clerk user, else the guest whose browser carries the
 * cookie the middleware mints. Guest IDs are prefixed so they can never collide with a Clerk ID.
 */
export async function getViewer(): Promise<Viewer | null> {
  const { userId } = await auth();
  if (userId) return { id: userId, isGuest: false };

  const guestId = (await cookies()).get(GUEST_COOKIE)?.value;
  return guestId && UUID.test(guestId)
    ? { id: `guest_${guestId}`, isGuest: true }
    : null;
}
