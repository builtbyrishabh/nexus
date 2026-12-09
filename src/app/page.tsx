import { redirect } from "next/navigation";

// Signed-out visitors use the chat as guests (the public demo), so everyone starts there.
export default function RootPage() {
  redirect("/chats");
}
