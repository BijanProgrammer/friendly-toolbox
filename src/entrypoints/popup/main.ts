import { captureVideoTab } from "@/tools/video-downloader/tab-videos";
import { WEBSITES } from "@/tools/websites";

import { requireElement } from "@/utils/dom";

import "@/assets/base.css";
import "./style.css";

const runTool = async (methodName: string) => {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  if (tab?.id === undefined) {
    return;
  }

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
    requireElement<HTMLTemplateElement>("#website-template");
  const toolTemplate = requireElement<HTMLTemplateElement>("#tool-template");
  const mainElement = requireElement("main");

  for (const website of WEBSITES) {
    const websiteElement = websiteTemplate.content.cloneNode(
      true,
    ) as DocumentFragment;

    requireElement("h2", websiteElement).textContent = website.title;

    const toolsListElement = requireElement("ul", websiteElement);

    for (const tool of website.tools) {
      if (tool.matchesUrl && (!activeUrl || !tool.matchesUrl(activeUrl))) {
        continue;
      }

      const toolElement = toolTemplate.content.cloneNode(
        true,
      ) as DocumentFragment;

      const item = requireElement("li", toolElement);
      if ("methodName" in tool && tool.methodName === "reactInspector") {
        const settings = document.createElement("div");
        settings.className = "inspector-settings";
        settings.addEventListener("click", (event) => event.stopPropagation());
        const editor = document.createElement("select");
        editor.setAttribute("aria-label", "Open React source in");
        editor.add(new Option("VS Code", "vscode"));
        editor.add(new Option("WebStorm", "webstorm"));
        const folder = document.createElement("input");
        folder.placeholder = "Project folder (optional)";
        folder.setAttribute("aria-label", "Local project folder for this site");
        const key = `reactFolder:${activeUrl?.origin}`;
        const saved = await browser.storage.local.get(["reactEditor", key]);
        if (saved.reactEditor === "webstorm") {
          editor.value = "webstorm";
        }
        folder.value = String(saved[key] ?? "");
        editor.onchange = () =>
          void browser.storage.local.set({ reactEditor: editor.value });
        folder.oninput = () =>
          void browser.storage.local.set({ [key]: folder.value.trim() });
        settings.append(editor, folder);
        item.append(settings);
      }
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

      requireElement("h3", toolElement).textContent = tool.title;
      requireElement("p", toolElement).textContent = tool.description;

      toolsListElement.appendChild(toolElement);
    }

    if (toolsListElement.childElementCount > 0) {
      mainElement.appendChild(websiteElement);
    }
  }
};

createWebsites();
