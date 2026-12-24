import { fileURLToPath } from "node:url";
import { runCargo } from "./cargo.mjs";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const [task = "all", ...args] = process.argv.slice(2);
if (!["all", "fmt", "test"].includes(task)) throw new Error("Unknown Rust check: " + task);

if (task !== "test") runCargo(["fmt", "--check"], { cwd });
if (task === "all") {
  runCargo(["clippy", "--workspace", "--all-targets", "--locked", "--", "-D", "warnings"], { cwd });
}
if (task !== "fmt") runCargo(["test", "--workspace", "--locked", ...args], { cwd });
