import { createVideoScanner } from "@/tools/video-downloader/discovery";

export default defineContentScript({
  matches: ["<all_urls>"],
  allFrames: true,
  matchAboutBlank: true,
  runAt: "document_start",
  main(ctx) {
    const scan = createVideoScanner((cleanup) => ctx.onInvalidated(cleanup));
    browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === "find-videos") {
        sendResponse(scan());
      }
    });
  },
});
