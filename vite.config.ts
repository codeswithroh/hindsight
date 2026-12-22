import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type ViteDevServer, type PreviewServer } from "vite";

/** Serves /api from server/api.ts, in Node, next to the app. */
function api(): Plugin {
  const mount = (server: ViteDevServer | PreviewServer, load: () => Promise<{ handle: typeof import("./server/api.ts").handle }>) =>
    server.middlewares.use("/api", (req, res) => {
      req.url = "/api" + (req.url ?? "");
      load().then((m) => m.handle(req, res));
    });
  return {
    name: "hindsight-api",
    configureServer(server) {
      mount(server, () => server.ssrLoadModule("/server/api.ts") as never);
    },
    configurePreviewServer(server) {
      mount(server, () => import("./server/api.ts"));
    },
  };
}

export default defineConfig({
  plugins: [react(), api()],
  server: { port: 5173 },
});
