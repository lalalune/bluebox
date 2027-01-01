import { createServer } from "vite";

export async function openPages() {
  const server = await createServer({
    root: import.meta.dirname,
    mode: "production",
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  const { draw } = await server.ssrLoadModule("/src/render.tsx");
  return { draw, close: () => server.close() };
}
