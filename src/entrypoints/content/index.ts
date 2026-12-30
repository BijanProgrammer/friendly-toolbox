import { isRunToolMessage } from "@/utils/messages";

import { autoActivatedTools, tools } from "@/tools";

export default defineContentScript({
  matches: ["<all_urls>"],
  main(ctx) {
    ctx.addEventListener(
      window,
      "keydown",
      (event) => {
        if (
          !(event instanceof KeyboardEvent) ||
          !event.isTrusted ||
          event.code !== "KeyX" ||
          !event.shiftKey ||
          event.altKey ||
          event.ctrlKey === event.metaKey
        ) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) {
          void tools.reactInspector();
        }
      },
      true,
    );

    browser.runtime.onMessage.addListener((message) => {
      if (isRunToolMessage(message)) {
        return runTool(message.methodName);
      }
    });

    autoActivatedTools.forEach(async (method) => {
      await method();
    });
  },
});

async function runTool(methodName: string) {
  const method = tools[methodName];
  if (typeof method !== "function") {
    const error = `Method (${methodName}) not found!`;
    console.info(error);
    return { error };
  }

  await method();

  const info = `Method (${methodName}) called successfully!`;
  console.info(info);
  return { message: info };
}
