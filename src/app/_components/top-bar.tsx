"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { Plus } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import { useNewChat } from "~/app/_components/use-new-chat";
import { Button } from "~/components/ui/button";
import { SidebarTrigger } from "~/components/ui/sidebar";

/** Keep account actions and mobile navigation available across pages. */
export function TopBar() {
  const { newChat, threadOpen } = useNewChat();
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-4 md:h-15 md:px-8">
      <SidebarTrigger aria-label="Toggle navigation" className="-ml-2 size-9 md:hidden" />
      <Link
        href="/chats"
        className="mr-auto flex items-center gap-2 rounded-md text-lg font-bold tracking-tight hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Image src="/nexus-logo.svg" alt="" width={30} height={30} priority />
        Nexus
      </Link>
      {threadOpen && (
        <Button variant="outline" size="lg" onClick={newChat}>
          <Plus aria-hidden="true" /> New chat
        </Button>
      )}
      <Show when="signed-in">
        <UserButton appearance={{ elements: { avatarBox: "size-8" } }} />
      </Show>
      <Show when="signed-out">
        <SignInButton forceRedirectUrl="/chats" signUpForceRedirectUrl="/chats">
          <Button size="lg" className="bg-foreground px-4 text-background hover:bg-foreground/85">
            Sign in
          </Button>
        </SignInButton>
      </Show>
    </header>
  );
}
