import { after } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// Node runs test files concurrently. Rendering tests need no listening socket.
const vite = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
export const load = path => vite.ssrLoadModule(path);
export const render = (component, props) => renderToStaticMarkup(createElement(component, props));
