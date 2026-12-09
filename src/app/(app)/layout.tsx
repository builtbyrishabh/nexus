import { cookies } from "next/headers";
import { NuqsAdapter } from "nuqs/adapters/next/app";

import { Sidebar } from "~/app/_components/sidebar";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "~/components/ui/sidebar";
import { TooltipProvider } from "~/components/ui/tooltip";
import { getViewer } from "~/server/viewer";
import { TRPCReactProvider } from "~/trpc/react";

// The chat shell for signed-in users and guests. Depends on the current viewer, so never prerender.
export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const defaultSidebarOpen =
    (await cookies()).get("sidebar_state")?.value !== "false";
  // A browser holds one guest ID at a time, so all guests can share one cache key.
  const viewer = await getViewer();
  const viewerKey = !viewer || viewer.isGuest ? "guest" : viewer.id;

  return (
    <TooltipProvider>
      <TRPCReactProvider viewer={viewerKey}>
        <NuqsAdapter>
          <SidebarProvider defaultOpen={defaultSidebarOpen}>
            <Sidebar />
            <SidebarInset className="h-dvh min-w-0 overflow-hidden">
              <header className="flex h-12 shrink-0 items-center border-b px-3 md:hidden">
                <SidebarTrigger aria-label="Toggle navigation" />
              </header>
              <div className="flex min-h-0 flex-1 flex-col">{children}</div>
            </SidebarInset>
          </SidebarProvider>
        </NuqsAdapter>
      </TRPCReactProvider>
    </TooltipProvider>
  );
}
