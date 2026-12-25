import { Button } from "@base-ui/react/button";
import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Kipivo MyGo Docs" },
      {
        name: "description",
        content: "Documentation for the Kipivo MyGo workspace and services.",
      },
    ],
  }),
  component: Home,
});

function Home() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col justify-center gap-8 px-6 py-20">
      <p className="text-sm font-semibold uppercase tracking-[0.22em] text-fd-muted-foreground">
        Kipivo MyGo
      </p>
      <h1 className="max-w-3xl text-5xl font-semibold tracking-tight text-fd-foreground">
        Build locally. Ship with clear runtime boundaries.
      </h1>
      <p className="max-w-2xl text-lg leading-8 text-fd-muted-foreground">
        Read the architecture, development workflow and Bun service deployment guide.
      </p>
      <Button
        render={<Link to="/docs" />}
        className="inline-flex w-fit items-center rounded-full bg-fd-primary px-5 py-3 text-sm font-medium text-fd-primary-foreground shadow-sm transition-opacity hover:opacity-90"
      >
        Open documentation
      </Button>
    </main>
  );
}
