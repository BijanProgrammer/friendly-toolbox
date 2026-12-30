export const waitForElementToExist = <T extends Element = HTMLElement>(
  selector: string,
): Promise<T> =>
  new Promise((resolve) => {
    const existing = document.querySelector<T>(selector);
    if (existing) {
      return resolve(existing);
    }

    const observer = new MutationObserver(() => {
      const element = document.querySelector<T>(selector);
      if (!element) {
        return;
      }

      observer.disconnect();
      resolve(element);
    });

    observer.observe(document.body, { subtree: true, childList: true });
  });

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function requireElement<K extends keyof HTMLElementTagNameMap>(
  selector: K,
  root?: ParentNode,
): HTMLElementTagNameMap[K];
export function requireElement<T extends Element = Element>(
  selector: string,
  root?: ParentNode,
): T;
export function requireElement(selector: string, root: ParentNode = document) {
  const element = root.querySelector(selector);
  if (!element) {
    throw new Error(`Missing required element: ${selector}`);
  }

  return element;
}

export function renderedText(element: HTMLElement) {
  // biome-ignore lint/performance/useDomNodeTextContent: Preserve visible line breaks and exclude hidden descendants.
  return element.innerText;
}
