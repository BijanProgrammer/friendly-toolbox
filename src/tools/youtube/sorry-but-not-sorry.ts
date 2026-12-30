import { renderedText } from "@/utils/dom";
export const youtubeSorryButNotSorry = () => {
  const message = document.querySelector<HTMLElement>(
    "body > div:nth-child(1) > div",
  );
  if (!message) {
    return;
  }
  const lastLine = renderedText(message).trim().split("\n").at(-1);
  const url = lastLine?.match(/URL: (.+)/)?.[1];
  if (url) {
    location.replace(url);
  }
};
