import "@/assets/base.css";
import "./style.css";
import { WEBSITES } from "@/tools/websites";
import { captureVideoTab } from "@/tools/video-downloader/tab-videos";

const runTool = async (methodName: string) => {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  if (tab?.id === undefined) return;

  try {
    const response = await browser.tabs.sendMessage(tab.id, { methodName });
    console.log("response", response);
  } catch (error) {
    console.info("Could not reach the page:", error);
  }
};

const createWebsites = async () => {
  const [activeTab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  const activeUrl = activeTab?.url ? new URL(activeTab.url) : undefined;
  const websiteTemplate =
    document.querySelector<HTMLTemplateElement>("#website-template")!;
  const toolTemplate =
    document.querySelector<HTMLTemplateElement>("#tool-template")!;
  const mainElement = document.querySelector("main")!;

  for (const website of WEBSITES) {
    const websiteElement = websiteTemplate.content.cloneNode(
      true,
    ) as DocumentFragment;

    websiteElement.querySelector("h2")!.textContent = website.title;

    const toolsListElement = websiteElement.querySelector("ul")!;

    for (const tool of website.tools) {
      if (tool.matchesUrl && (!activeUrl || !tool.matchesUrl(activeUrl))) {
        continue;
      }

      const toolElement = toolTemplate.content.cloneNode(
        true,
      ) as DocumentFragment;

      const item = toolElement.querySelector("li")!;
      item.addEventListener("click", async () => {
        if ("page" in tool) {
          const url = new URL(browser.runtime.getURL(tool.page));
          if (tool.includeActiveTab) {
            const [tab] = await browser.tabs.query({
              active: true,
              currentWindow: true,
            });
            if (tab?.id !== undefined) {
              url.searchParams.set("tab", String(tab.id));
              if (tool.page === "/video-downloader.html") {
                // Sample playback before Chrome backgrounds the source tab.
                await captureVideoTab(tab.id).catch(() => undefined);
              }
            }
          }
          await browser.tabs.create({ url: url.href });
        } else {
          await runTool(tool.methodName);
        }
        window.close();
      });

      toolElement.querySelector("h3")!.textContent = tool.title;
      toolElement.querySelector("p")!.textContent = tool.description;

      toolsListElement.appendChild(toolElement);
    }

    if (toolsListElement.childElementCount > 0) {
      mainElement.appendChild(websiteElement);
    }
  }
};

createWebsites();
