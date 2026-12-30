import { listenForNotificationCollection } from "@/tools/youtube/notification-collector";

export default defineContentScript({
  matches: ["https://www.youtube.com/*"],
  world: "MAIN",
  main: listenForNotificationCollection,
});
