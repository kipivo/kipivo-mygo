import { createFileRoute, notFound } from "@tanstack/react-router";
import { DocsBody, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import { use } from "react";
import { getMDXComponents } from "../../components/mdx.js";
import { docs, source } from "../../lib/source.js";

export const Route = createFileRoute("/docs/")({
  loader: async () => {
    const result = source.getPageByHref("/docs");
    if (!result) throw notFound();
    await result.page.data.preload();
    return { path: result.page.data.info.path };
  },
  component: DocsIndexRoute,
});

function DocsIndexRoute() {
  const { path } = Route.useLoaderData();
  const page = docs.getPage(path);
  if (!page) throw notFound();

  const { toc } = use(page.load());
  const MDX = page.body;

  return (
    <DocsPage toc={toc}>
      <DocsTitle>{page.title}</DocsTitle>
      {page.description ? (
        <p className="mb-8 text-lg text-fd-muted-foreground">{page.description}</p>
      ) : null}
      <DocsBody>
        <MDX components={getMDXComponents()} />
      </DocsBody>
    </DocsPage>
  );
}
