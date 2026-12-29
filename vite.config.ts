import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { fileURLToPath } from "url";
import { componentTagger } from "lovable-tagger";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Connect to the API while the scripts are still loading. */
const connectEarly = (api?: string): Plugin | false => !!api && {
  name: "connect-early",
  transformIndexHtml: () => [{ tag: "link", attrs: { rel: "preconnect", href: new URL(api).origin, crossorigin: true }, injectTo: "head-prepend" }],
};

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), connectEarly(loadEnv(mode, process.cwd(), "VITE_").VITE_API_ENDPOINT), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
