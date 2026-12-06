import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
// Clerk encodes its instance's Frontend API hostname in the publishable key.
const clerkOrigin = clerkKey
  ? new URL(`https://${atob(clerkKey.replace(/^pk_(?:test|live)_/, "")).replace(/\$$/, "")}`).origin
  : "";
const clerkProtection = "https://*.protect.clerk.com";
const cloudflareChallenges = "https://challenges.cloudflare.com";
const clerkScriptAndFrameSources = [clerkOrigin, clerkProtection, cloudflareChallenges]
  .filter(Boolean)
  .join(" ");
const clerkConnectSources = [
  clerkOrigin,
  `${clerkProtection}:*`,
  cloudflareChallenges,
  "https://clerk-telemetry.com",
  "https://*.clerk-telemetry.com",
  "https://img.clerk.com",
].filter(Boolean).join(" ");
const policyHeader = "Content-Security-Policy-Report-Only";

// Everything is behind auth except the landing redirect and Clerk's own sign-in/up routes.
const isPublicRoute = createRouteMatcher([
  "/",
  "/sign-in(.*)",
  "/sign-up(.*)",
]);

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) await auth.protect();

  // Next reads the policy from the request to put the nonce on its rendered scripts.
  if (req.nextUrl.pathname.startsWith("/api/")) return;

  const nonce = btoa(crypto.randomUUID());
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' ${clerkScriptAndFrameSources}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'", // Clerk's runtime CSS and component style attributes.
    "img-src 'self' data: blob: https://img.clerk.com https://i.ytimg.com https://img.youtube.com",
    `connect-src 'self' ${clerkConnectSources}`,
    `frame-src 'self' ${clerkScriptAndFrameSources} https://www.youtube.com https://www.youtube-nocookie.com`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete("Content-Security-Policy");
  requestHeaders.set(policyHeader, policy);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(policyHeader, policy);
  return response;
});

export const config = {
  matcher: [
    // Skip Next internals and static files, unless found in search params.
    "/((?!_next|\\.well-known/workflow|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|txt|xml)).*)",
    // Always run for API/tRPC routes so `auth()` is available in the chat route + tRPC context.
    "/(api|trpc)(.*)",
  ],
};
