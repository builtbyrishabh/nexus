import { libraryCreator } from "~/app/_components/source-view";
import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { api } from "~/trpc/react";

export type LibraryCreator = NonNullable<ReturnType<typeof libraryCreator>>;

/** Read the same creator and video selection on the landing and in chat. */
export function useLibraryCreator() {
  return api.imports.sources.useQuery(undefined, { select: libraryCreator });
}

/** Show the creator’s portrait with initials as a fallback. */
export function CreatorAvatar({
  creator,
  className,
}: {
  creator: LibraryCreator;
  className: string;
}) {
  const initials = creator.name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return (
    <Avatar className={className} aria-hidden="true">
      {creator.portrait && <AvatarImage src={creator.portrait} alt="" width={192} height={192} />}
      <AvatarFallback className="text-[0.4em] font-semibold">{initials}</AvatarFallback>
    </Avatar>
  );
}

/** Clarify the project’s relationship to the featured creator. */
export function CreatorDisclaimer({ name }: { name: string }) {
  return (
    <footer className="py-3.5 text-center text-xs font-medium text-muted-foreground">
      Independent project. Not affiliated with {name}.
    </footer>
  );
}
