import { planBindings, runGo } from "./lib/go.mjs";

runGo(planBindings({ output: "src/bindings.gen.ts" }));
