import { youtubeGtaFilter } from "@/tools/youtube/gta-filter";

import "@/assets/youtube-gta-filter.css";

export default defineContentScript({
  matches: ["*://*.youtube.com/*"],
  main: youtubeGtaFilter,
});
