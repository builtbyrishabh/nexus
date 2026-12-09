import "~/styles/globals.css";

import { ClerkProvider } from "@clerk/nextjs";
import { type Metadata } from "next";
import { Geist } from "next/font/google";
import { headers } from "next/headers";
import { NuqsAdapter } from "nuqs/adapters/next/app";

import { ThemeProvider } from "~/app/_components/theme-provider";
import { TooltipProvider } from "~/components/ui/tooltip";
import { TRPCReactProvider } from "~/trpc/react";

export const metadata: Metadata = {
  title: {
    default: "Nexus — ask a creator's catalog",
    template: "%s · Nexus",
  },
  description:
    "Grounded, cited answers from a YouTube creator's own videos — every claim deep-links to the second it was said.",
  applicationName: "Nexus",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "64x64" },
      { url: "/nexus-logo.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <ClerkProvider dynamic>
      <html lang="en" className={geist.variable} suppressHydrationWarning>
        <body className="bg-background text-foreground antialiased">
          <ThemeProvider nonce={nonce}>
            <TooltipProvider>
              <TRPCReactProvider>
                <NuqsAdapter>{children}</NuqsAdapter>
              </TRPCReactProvider>
            </TooltipProvider>
          </ThemeProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
