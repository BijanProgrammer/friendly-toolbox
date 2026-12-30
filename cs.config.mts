import { defineConfig } from "@codective/standards";

export default defineConfig({
  preset: "base",
  hooks: true,
  imports: {
    libraries: ["wxt", "@ffmpeg", "@jridgewell", "m3u8-parser"],
    groups: ["assets", "tools", "utils"],
  },
});
