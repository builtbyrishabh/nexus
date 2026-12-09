import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_KEY
  ? new URL(process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com")
      .origin
  : undefined;
const toolbar = process.env.VERCEL_ENV === "preview"
  ? ["https://vercel.live"]
  : [];

// Everything is behind auth except the landing redirect and Clerk's own sign-in/up routes.
const isPublicRoute = createRouteMatcher([
  "/",
  "/sign-in(.*)",
  "/sign-up(.*)",
]);

export default clerkMiddleware(
  async (auth, req) => {
    if (!isPublicRoute(req)) await auth.protect();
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
        "img-src": ["data:", "blob:"],
        ...(toolbar.length > 0 && {
          "script-src": toolbar,
          "frame-src": toolbar,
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
