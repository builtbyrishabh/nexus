import { cookies } from "next/headers";
import { NuqsAdapter } from "nuqs/adapters/next/app";

import { GuestProvider } from "~/app/_components/guest-context";
import { Sidebar } from "~/app/_components/sidebar";
import { TopBar } from "~/app/_components/top-bar";
import { SidebarInset, SidebarProvider } from "~/components/ui/sidebar";
import { TooltipProvider } from "~/components/ui/tooltip";
import { getViewer } from "~/server/viewer";
import { TRPCReactProvider } from "~/trpc/react";

// The chat shell for signed-in users and guests. Depends on the current viewer, so never prerender.
export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const defaultSidebarOpen =
    (await cookies()).get("sidebar_state")?.value === "true";
  // A browser holds one guest ID at a time, so all guests can share one cache key.
  const viewer = await getViewer();
  const viewerKey = !viewer || viewer.isGuest ? "guest" : viewer.id;

  return (
    <TooltipProvider>
      <TRPCReactProvider viewer={viewerKey}>
        <NuqsAdapter>
          <SidebarProvider defaultOpen={defaultSidebarOpen}>
            <a href="#content" className="sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:not-sr-only focus:bg-background focus:p-2">
              Skip to content
            </a>
            <Sidebar />
            <SidebarInset className="h-dvh min-w-0 overflow-hidden has-[#chat-landing]:h-auto has-[#chat-landing]:min-h-dvh">
              <TopBar />
              <GuestProvider isGuest={viewerKey === "guest"}>
                <div id="content" className="flex min-h-0 flex-1 flex-col">{children}</div>
              </GuestProvider>
            </SidebarInset>
          </SidebarProvider>
        </NuqsAdapter>
      </TRPCReactProvider>
    </TooltipProvider>
  );
}
