import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: "Kipivo MyGo",
      url: "/docs",
    },
    githubUrl: "https://github.com/kipivo/kipivo-mygo",
    links: [
      {
        text: "Web console",
        url: "https://mygo.kipivo.com",
        external: true,
      },
    ],
  };
}
