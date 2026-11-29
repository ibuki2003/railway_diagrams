import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { departures } from "./plugins/departures";

export default defineConfig({
  plugins: [react(), departures()],
  server: { host: true },
  preview: { host: true },
});
