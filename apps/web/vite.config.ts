import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { structuredDataPhotos, vacationRental } from "./src/property.js";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "structured-data",
      transformIndexHtml: () => [{
        tag: "script",
        attrs: { type: "application/ld+json" },
        children: JSON.stringify(vacationRental).replace(/</g, "\\u003c"),
        injectTo: "head",
      }],
    },
  ],
  build: {
    rollupOptions: {
      output: {
        assetFileNames: ({ names }) => {
          if (names.some((name) => name.endsWith("frontimage.jpg"))) return "social-preview.jpg";
          if (names.some((name) => structuredDataPhotos.includes(name))) return "photos/[name][extname]";
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
      "/uploads": "http://localhost:3000",
      "/mcp": "http://localhost:3000",
    },
  },
});
