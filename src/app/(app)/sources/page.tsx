import { SourcesPage } from "~/app/_components/sources-page";

export default function SourcesRoute() {
  return (
    <SourcesPage>
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">Sources</h1>
        <p className="mt-2 max-w-2xl text-muted-foreground">
          Add YouTube creators to your library, follow import progress, and manage
          what Nexus can use in answers.
        </p>
      </div>
    </SourcesPage>
  );
}
