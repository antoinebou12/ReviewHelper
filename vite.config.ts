import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

/** zod ships its error messages in 50 languages. The viewer shows none of them: -280 KB. */
const withoutZodLocales: Plugin = {
  name: "without-zod-locales",
  enforce: "pre",
  resolveId: (source, importer) =>
    source === "../locales/index.js" && /[\\/]zod[\\/]/.test(importer ?? "")
      ? "\0zod-locales"
      : null,
  load: (id) => (id === "\0zod-locales" ? "export {}" : null),
};

export default defineConfig({
  plugins: [withoutZodLocales, viteSingleFile()],
  build: { outDir: "review_helper/static", emptyOutDir: true },
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
});
