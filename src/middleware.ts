import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { GUEST_COOKIE } from "~/lib/guest";

const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_KEY
  ? new URL(process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com")
      .origin
  : undefined;
const toolbar = process.env.VERCEL_ENV === "preview"
  ? ["https://vercel.live"]
  : [];

// No page is behind auth: signed-out visitors use the app as guests (the public demo). Give each
// guest browser a stable ID on its first page load, before its chat and tRPC calls need one.
// Server code reads it through `getViewer`, and procedures decide what guests may do.
export default clerkMiddleware(
  async (auth, req) => {
    if ((await auth()).userId) {
      // Signing in ends the guest identity, so a signed-in user's API call with an expired session
      // token fails with a 401 instead of silently becoming a guest.
      if (!req.cookies.has(GUEST_COOKIE)) return;
      const res = NextResponse.next();
      res.cookies.delete(GUEST_COOKIE);
      return res;
    }
    // Only page loads and navigations mint an ID, never API calls.
    const isPageLoad = req.method === "GET" && !req.nextUrl.pathname.startsWith("/api/");
    if (req.cookies.has(GUEST_COOKIE) || !isPageLoad) return;
    const res = NextResponse.next();
    res.cookies.set(GUEST_COOKIE, crypto.randomUUID(), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return res;
  },
  {
    contentSecurityPolicy: {
      strict: true,
      reportOnly: true,
      directives: {
        "base-uri": ["none"],
        "frame-ancestors": ["none"],
        "object-src": ["none"],
        "script-src-attr": ["none"],
        "img-src": ["data:", "blob:", "https://i.ytimg.com"],
        "frame-src": ["https://www.youtube-nocookie.com", ...toolbar],
        ...(toolbar.length > 0 && {
          "script-src": toolbar,
          "style-src": toolbar,
          "font-src": ["self", ...toolbar, "https://assets.vercel.com"],
        }),
        "connect-src": [
          ...toolbar,
          ...(toolbar.length ? ["wss://ws-us3.pusher.com"] : []),
          ...(posthogHost ? [posthogHost] : []),
        ],
      },
    },
  },
);

export const config = {
  matcher: [
    // Skip Next internals and static files, unless found in search params.
    "/((?!_next|\\.well-known/workflow|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|txt|xml)).*)",
    // Always run for API/tRPC routes so `auth()` is available in the chat route + tRPC context.
    "/(api|trpc)(.*)",
  ],
};
