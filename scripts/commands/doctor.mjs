import { defineCommand } from "citty";

export const doctorCommand = defineCommand({
  meta: {
    name: "doctor",
    description:
      "Check local Node, pnpm, Go, Rust, Docker, Playwright, and desktop helper readiness",
  },
  args: {
    json: {
      type: "boolean",
      description: "Print machine-readable JSON diagnostics",
      default: false,
    },
  },
  async run({ args }) {
    const { collectDiagnostics, formatDiagnostics } = await import("../workspace/doctor.mjs");
    const report = collectDiagnostics();
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDiagnostics(report));
    }
    if (!report.ok) process.exitCode = 1;
  },
});
