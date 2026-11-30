import "@/assets/youtube-gta-filter.css";
import { youtubeGtaFilter } from "@/tools/youtube/gta-filter";

export default defineContentScript({
  matches: ["*://*.youtube.com/*"],
  main: youtubeGtaFilter,
});
