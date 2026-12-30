import { renderedText } from "@/utils/dom";
export const wikipediaGiveMeTheNames = async () => {
  document.body.focus();

  const elements = [...document.querySelectorAll<HTMLElement>(".summary")];
  const names = elements.map((x) => renderedText(x).replace(/"/g, ""));

  await navigator.clipboard.writeText(names.join("\n"));
};
