import { createFileRoute, Outlet } from "@tanstack/react-router";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { baseOptions } from "../../lib/layout.shared.js";
import { source } from "../../lib/source.js";

export const Route = createFileRoute("/docs")({
  component: DocsRoot,
});

function DocsRoot() {
  return (
    <DocsLayout {...baseOptions()} tree={source.getPageTree()}>
      <Outlet />
    </DocsLayout>
  );
}
