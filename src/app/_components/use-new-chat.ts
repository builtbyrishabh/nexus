import { usePathname, useRouter } from "next/navigation";
import { useQueryState } from "nuqs";
import { useSidebar } from "~/components/ui/sidebar";

/** Clear the active thread in place when the chat page is already mounted. */
export function useNewChat() {
  const onChats = usePathname() === "/chats";
  const router = useRouter();
  const [activeId, setActiveId] = useQueryState("id");
  const { setOpenMobile } = useSidebar();

  function newChat() {
    setOpenMobile(false);
    if (onChats) void setActiveId(null);
    else router.push("/chats");
  }

  return { newChat, threadOpen: onChats && !!activeId };
}
