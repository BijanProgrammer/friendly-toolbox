import "@/assets/reddit.css";

export default defineContentScript({
  matches: ["*://*.reddit.com/*"],
  main() {},
});
