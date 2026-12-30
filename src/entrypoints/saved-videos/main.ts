import { requireElement } from "@/utils/dom";
import { type SavedVideo, savedVideos } from "@/utils/saved-videos";

import "@/assets/base.css";
import "./style.css";

const listElement = requireElement("ul");
const emptyElement = requireElement<HTMLElement>(".empty");
const exportButton = requireElement<HTMLButtonElement>(".export");
const clearButton = requireElement<HTMLButtonElement>(".clear");
const videoTemplate = requireElement<HTMLTemplateElement>("#video-template");

let videos: SavedVideo[] = [];

const render = (value: SavedVideo[]) => {
  videos = value;
  emptyElement.hidden = videos.length > 0;
  exportButton.disabled = clearButton.disabled = videos.length === 0;

  listElement.replaceChildren(
    ...videos.map((video) => {
      const element = videoTemplate.content.cloneNode(true) as DocumentFragment;
      requireElement("a", element).href = video.href;
      requireElement("img", element).src = video.image;
      requireElement("h2", element).textContent = video.title;
      requireElement("p", element).textContent = video.channel;
      return element;
    }),
  );
};

exportButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(videos.map((x) => x.href).join("\n"));
  exportButton.textContent = "Copied!";
  setTimeout(() => {
    exportButton.textContent = "Export";
  }, 1500);
});

clearButton.addEventListener("click", async () => {
  if (!confirm(`Remove all ${videos.length} saved videos?`)) {
    return;
  }
  await savedVideos.removeValue();
});

savedVideos.watch(render);
render(await savedVideos.getValue());
