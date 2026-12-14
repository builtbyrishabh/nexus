"use client";

import { createContext, type ReactNode } from "react";

export const GuestContext = createContext(false);

/** Share the layout’s viewer decision, including the first cookieless guest visit. */
export function GuestProvider({ isGuest, children }: { isGuest: boolean; children: ReactNode }) {
  return <GuestContext value={isGuest}>{children}</GuestContext>;
}
