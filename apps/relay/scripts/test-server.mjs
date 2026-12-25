import { createRelayServer } from "../src/server.ts";

// Exercise Bun's HTTP upgrade and WebSocket implementation with an independent client.
process.once("message", (options) => {
  const server = createRelayServer(options);
  server.listen(0, "127.0.0.1", () => process.send(server.address().port));
});
process.on("disconnect", () => process.exit(0));
