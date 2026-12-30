import { AnyMap, originalPositionFor } from "@jridgewell/trace-mapping";

type Source = {
  name?: string;
  file: string;
  line: number;
  column?: number;
};

type Inspection = (Source | { name: string }) & {
  offset: number;
  index: number;
  hovered?: boolean;
  rect?: DOMRectReadOnly;
};

// Skip Next.js infrastructure in both the preview and keyboard navigation.
const nextWrappers = new Set([
  "BailoutToCSR",
  "BailoutToCSRForNextDynamic",
  "LoadableComponent",
  "InnerLayoutRouter",
  "OuterLayoutRouter",
  "RenderFromTemplateContext",
  "RedirectBoundary",
  "RedirectErrorBoundary",
  "HTTPAccessFallbackBoundary",
  "HTTPAccessFallbackErrorBoundary",
]);

function readStack(
  element: Element,
  ownerIndex?: number,
  mode = "owners",
): Inspection[] {
  let result: Inspection[] = [];
  function receive(event: Event) {
    try {
      const data = JSON.parse((event as CustomEvent).detail);
      if (!Array.isArray(data)) {
        return;
      }
      result = data.flatMap<Inspection>((item, index) => {
        if (!item) {
          return [];
        }
        const offset = ownerIndex === undefined ? item.offset : 0;
        if (!Number.isSafeInteger(offset)) {
          return [];
        }
        const name = typeof item.name === "string" ? item.name : "Anonymous";
        if (nextWrappers.has(name)) {
          return [];
        }
        if (
          typeof item.file === "string" &&
          Number.isSafeInteger(item.line) &&
          item.line > 0
        ) {
          return [{ ...item, name, offset, index }];
        }
        return [
          { name, offset, index, hovered: item.hovered, rect: item.rect },
        ];
      });
    } catch {
      // Ignore malformed page events.
    }
  }
  element.addEventListener("friendly-react-source", receive);
  element.dispatchEvent(
    new CustomEvent("friendly-react-inspect", {
      composed: true,
      detail: mode + ":" + String(ownerIndex),
    }),
  );
  element.removeEventListener("friendly-react-source", receive);
  return result;
}

function isDependency(file: string) {
  return /(?:^|[\\/])(?:node_modules[\\/_]|@vite\/|vendor[.-]|[^/]*next_dist_compiled_react)/i.test(
    file,
  );
}

async function loadMap(script: URL, signal: AbortSignal) {
  const options = { signal, mode: "same-origin", redirect: "error" } as const;
  const response = await fetch(script, options);
  const bundled = script.pathname.startsWith("/_next/static/");
  function fallback(reason: string) {
    if (bundled) {
      throw new Error(reason);
    }
    return undefined;
  }
  if (!response.ok) {
    return fallback(
      "Script request failed (HTTP " + response.status + "). Refresh the page.",
    );
  }
  const reference =
    response.headers.get("SourceMap") ||
    (await response.text()).match(/\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/)?.[1];
  if (!reference) {
    return fallback(
      "The script has no source map. Enable development source maps.",
    );
  }

  const url = new URL(reference, script);
  if (url.origin !== location.origin || !url.pathname.endsWith(".map")) {
    return fallback("Expected a .map file on this site.");
  }
  const map = await fetch(url, options);
  if (!map.ok) {
    return fallback("Source map request failed (HTTP " + map.status + ").");
  }
  // Next.js emits indexed maps with one section per module.
  return new AnyMap(await map.json());
}

function createSourceResolver(signal: AbortSignal) {
  const maps = new Map<string, ReturnType<typeof loadMap>>();
  return async (source: Source): Promise<Source> => {
    if (!/^https?:\/\//.test(source.file)) {
      return source;
    }
    const script = new URL(source.file);
    if (
      script.origin !== location.origin ||
      !/\.[cm]?js$/i.test(script.pathname)
    ) {
      return source;
    }
    let pending = maps.get(script.href);
    if (!pending) {
      pending = loadMap(script, signal);
      maps.set(script.href, pending);
      pending.catch(() => maps.delete(script.href));
    }
    const map = await pending;
    if (!map) {
      return source;
    }
    const original = originalPositionFor(map, {
      line: source.line,
      column: Math.max(0, (source.column ?? 1) - 1),
    });
    if (!original.source || original.line === null) {
      throw new Error("No source mapping for this location.");
    }
    return {
      file: original.source,
      line: original.line,
      column: original.column + 1,
    };
  };
}

function localPath(file: string, folder: string) {
  let path = file.replaceAll("\\", "/");
  if (/^(https?|file):\/\//.test(path)) {
    try {
      const url = new URL(path);
      if (url.protocol !== "file:" && url.origin !== location.origin) {
        return;
      }
      path = decodeURIComponent(url.pathname);
      if (path.startsWith("/@fs/")) {
        path = path.slice(5);
      } else if (url.protocol !== "file:") {
        path = path.slice(1);
      }
    } catch {
      return;
    }
  }
  path = path
    .replace(/^webpack:\/\/[^/]*\/(?:\.\/)?/, "")
    .replace(/^\/([a-z]:\/)/i, "$1");
  if (path.split("/").includes("..") || !/\.[cm]?[jt]sx?$/i.test(path)) {
    return;
  }
  if (!/^(?:[a-z]:)?\//i.test(path)) {
    if (!folder) {
      return;
    }
    path =
      folder.replaceAll("\\", "/").replace(/\/$/, "") +
      "/" +
      path.replace(/^\.\//, "");
  }
  if (/^(?:[a-z]:)?\/[^/]/i.test(path)) {
    return path;
  }
}

function editorUrl(
  path: string,
  source: Source,
  webstorm: boolean,
  folder: string,
) {
  const { line, column } = source;
  const position =
    ":" +
    line +
    (column && Number.isSafeInteger(column) && column > 0 ? ":" + column : "");
  if (webstorm) {
    // WebStorm resolves navigation links relative to the open project.
    const configured = folder.replaceAll("\\", "/").replace(/\/+$/, "");
    const root =
      configured && path.startsWith(configured + "/")
        ? configured
        : (path.match(/^(.+?)\/src\//)?.[1] ??
          path.match(/^(.+?)\/(?:app|pages|components|lib|routes)\//)?.[1] ??
          path.slice(0, path.lastIndexOf("/")));
    const project = root.slice(root.lastIndexOf("/") + 1);
    const relative = path
      .slice(root.length + 1)
      .split("/")
      .map(encodeURIComponent)
      .join("/");
    return (
      "jetbrains://webstorm/navigate/reference?project=" +
      encodeURIComponent(project) +
      "&path=" +
      relative +
      position
    );
  }
  const encoded = path
    .split("/")
    .map(encodeURIComponent)
    .join("/")
    .replace(/^([a-z])%3A/i, "$1:");
  return "vscode://file/" + encoded + position;
}

let active: AbortController | undefined;

export async function reactInspector() {
  if (active) {
    active.abort();
    return;
  }
  active = new AbortController();
  const controller = active;
  const { signal } = controller;
  const key = "reactFolder:" + location.origin;
  const settings = await browser.storage.local.get(["reactEditor", key]);
  if (signal.aborted) {
    return;
  }
  const webstorm = settings.reactEditor === "webstorm";
  const folder = String(settings[key] ?? "");

  const host = document.createElement("div");
  host.style.cssText =
    "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  const shadow = host.attachShadow({ mode: "closed" });
  const box = document.createElement("div");
  box.style.cssText =
    "position:absolute;outline:2px solid #38bdf8;background:#38bdf829";
  const label = document.createElement("div");
  label.style.cssText =
    "position:absolute;left:8px;top:8px;width:max-content;direction:ltr;max-width:calc(100% - 32px);overflow-wrap:anywhere;padding:5px;border-radius:9px;background:#10273c;color:white;font:13px/1.5 monospace;text-align:center;box-shadow:0 4px 16px #00142740";
  label.textContent =
    "React Inspector | Hover and click to open in " +
    (webstorm ? "WebStorm" : "VS Code") +
    " | Esc to exit";
  shadow.append(box, label);
  document.documentElement.append(host);
  signal.addEventListener("abort", () => {
    host.remove();
    active = undefined;
  });

  let hovered: Element | undefined;
  let depth = 0;
  let pointerX = 0;
  let pointerY = 0;

  function positionLabel() {
    const { offsetWidth: width, offsetHeight: height } = label;
    const left =
      pointerX < innerWidth / 2 ? pointerX + 16 : pointerX - width - 16;
    const top =
      pointerY < innerHeight / 2 ? pointerY + 16 : pointerY - height - 16;
    label.style.left =
      Math.max(6, Math.min(left, innerWidth - width - 6)) + "px";
    label.style.top =
      Math.max(6, Math.min(top, innerHeight - height - 6)) + "px";
  }

  const originalSource = createSourceResolver(signal);
  let files: Inspection[] = [];
  let children: Inspection[] = [];
  let childIndex = 0;
  let childFocus = false;
  let generation = 0;

  function pane(
    title: string,
    rows: Inspection[],
    selected: number,
    focused: boolean,
    direction: number,
  ) {
    const panel = document.createElement("div");
    panel.style.cssText =
      "width:min(195px,42vw);padding:4px;border-radius:6px;background:#0a1e30";
    const header = document.createElement("div");
    header.textContent = title;
    header.style.cssText =
      "font:600 11px/24px system-ui;letter-spacing:1px;text-transform:uppercase;color:" +
      (focused ? "#7dd3fc" : "#94a9bb");
    panel.append(header);
    for (let distance = -2; distance <= 2; distance++) {
      const row = document.createElement("div");
      const index = selected + distance * direction;
      const item = rows[index];
      row.textContent = item?.name || (!distance && !rows.length ? "None" : "");
      if (
        item &&
        rows.some((other) => other !== item && other.name === item.name)
      ) {
        const ordinal = rows
          .slice(0, index + 1)
          .filter((other) => other.name === item.name).length;
        const suffix = document.createElement("span");
        suffix.style.opacity = "0.72";
        suffix.textContent = " #" + ordinal;
        row.append(suffix);
      }
      row.style.cssText =
        "height:26px;line-height:26px;padding:0 6px;border-radius:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      if (!distance) {
        row.style.background = focused ? "#7dd3fc" : "#274968";
        row.style.color = focused ? "#08243a" : "#e0f2fe";
        row.style.fontWeight = "bold";
      } else {
        row.style.opacity = Math.abs(distance) === 1 ? "0.8" : "0.55";
      }
      panel.append(row);
    }
    return panel;
  }

  function render() {
    if (!hovered) {
      return;
    }
    let anchor = hovered;
    for (
      let i = 0;
      i < (files[depth]?.offset ?? 0) && anchor.parentElement;
      i++
    ) {
      anchor = anchor.parentElement;
    }
    const rect = childFocus
      ? children[childIndex]?.rect
      : anchor.getBoundingClientRect();
    box.hidden = !rect;
    if (rect) {
      Object.assign(box.style, {
        left: rect.left + "px",
        top: rect.top + "px",
        width: rect.width + "px",
        height: rect.height + "px",
      });
    }
    label.style.display = "flex";
    label.style.gap = "5px";
    label.replaceChildren(
      pane("Files", files, depth, !childFocus, -1),
      pane("Components", children, childIndex, childFocus, 1),
    );
    if (!files.length) {
      label.textContent = "No React component";
    }
    positionLabel();
  }

  function selectFile(index: number) {
    depth = Math.max(0, Math.min(index, files.length - 1));
    childFocus = false;
    children =
      hovered && files[depth]
        ? readStack(hovered, files[depth].index, "children")
        : [];
    childIndex = Math.max(
      0,
      children.findLastIndex((item) => item.hovered),
    );
    render();
  }

  async function inspect(element: Element) {
    hovered = element;
    const current = ++generation;
    const stack = readStack(element);
    const project = stack.filter(
      (item) => "file" in item && !isDependency(item.file),
    );
    files = project.length ? project : stack.slice(0, 1);
    selectFile(0);
    // Keep navigation responsive while the first source maps are loading.
    const mapped = await Promise.all(
      project.map(async (item) => {
        if (!("file" in item)) {
          return item;
        }
        try {
          const original = await originalSource(item);
          if (isDependency(original.file)) {
            return;
          }
          const name = original.file.split(/[\\/]/).pop()?.split("?")[0];
          return { ...item, ...original, name: name || item.name };
        } catch {
          return item;
        }
      }),
    );
    if (signal.aborted || current !== generation || !project.length) {
      return;
    }
    const selected = files[depth]?.index;
    const seen = new Set<string>();
    const unique: Inspection[] = [];
    for (const item of mapped) {
      if (!item || !("file" in item) || seen.has(item.file)) {
        continue;
      }
      seen.add(item.file);
      unique.push(item);
    }
    if (!unique.length) {
      return;
    }
    files = unique;
    const next = files.findIndex((item) => item.index === selected);
    if (next < 0) {
      selectFile(0);
    } else {
      depth = next;
      render();
    }
  }

  const notice = document.createElement("div");
  notice.style.cssText =
    "position:absolute;bottom:16px;left:50%;transform:translateX(-50%);background:#10273c;color:white;border-radius:8px;padding:10px 14px;font:14px/1.5 system-ui;direction:ltr;max-width:90%;overflow-wrap:anywhere";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  shadow.append(notice);
  let hideNotice: number | undefined;
  function report(message: string) {
    clearTimeout(hideNotice);
    notice.textContent = message;
    notice.hidden = false;
    hideNotice = window.setTimeout(() => {
      notice.hidden = true;
    }, 5500);
  }
  signal.addEventListener("abort", () => clearTimeout(hideNotice));

  let resolving = false;
  async function openSelected(element: Element) {
    if (resolving) {
      return;
    }
    if (element !== hovered) {
      void inspect(element);
    }
    const file = files[depth];
    const source = childFocus ? children[childIndex] : file;
    if (!source) {
      return report("No React component under the pointer.");
    }
    const name = source.name || "Anonymous";
    resolving = true;
    try {
      const candidates = childFocus
        ? [source]
        : [source, ...readStack(element, file.index)];
      for (const candidate of candidates) {
        if (!("file" in candidate) || isDependency(candidate.file)) {
          continue;
        }
        const original = await originalSource(candidate);
        if (signal.aborted) {
          return;
        }
        if (isDependency(original.file)) {
          continue;
        }
        const path = localPath(original.file, folder);
        if (!path) {
          return report(
            name +
              (folder
                ? " has an unsupported source path."
                : " has no usable absolute path. Set the project folder for relative paths."),
          );
        }
        if (isDependency(path)) {
          continue;
        }
        location.href = editorUrl(path, original, webstorm, folder);
        controller.abort();
        return;
      }
      report(
        "No project source found for " +
          name +
          " or its callers. React may be missing development source information.",
      );
    } catch (error) {
      if (!signal.aborted) {
        report(
          "Could not open " +
            name +
            ". " +
            (error instanceof Error ? error.message : "Source lookup failed."),
        );
      }
    } finally {
      resolving = false;
    }
  }
  const options = { capture: true, signal };
  function reposition() {
    if (!hovered) {
      return;
    }
    if (files[depth]) {
      children = readStack(hovered, files[depth].index, "children");
    }
    render();
  }
  window.addEventListener("scroll", reposition, options);
  window.addEventListener("resize", reposition, options);
  window.addEventListener(
    "pointermove",
    (event) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      const element = event.composedPath()[0];
      if (element instanceof Element && element !== hovered) {
        void inspect(element);
      } else {
        positionLabel();
      }
    },
    options,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" || event.code === "NumpadEnter") {
        if (
          !event.isTrusted ||
          event.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        ) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat) {
          return;
        }
        if (hovered) {
          void openSelected(hovered);
        } else {
          report("Hover over a React component first.");
        }
        return;
      }
      if (
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
      ) {
        if (
          !hovered ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        ) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          childFocus = event.key === "ArrowRight" && children.length > 0;
          render();
        } else if (childFocus) {
          childIndex = Math.max(
            0,
            Math.min(
              children.length - 1,
              childIndex + (event.key === "ArrowUp" ? -1 : 1),
            ),
          );
          render();
        } else {
          selectFile(depth + (event.key === "ArrowUp" ? 1 : -1));
        }
        return;
      }
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      controller.abort();
    },
    options,
  );
  window.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const element = event.composedPath()[0];
      if (!(element instanceof Element)) {
        return;
      }
      void openSelected(element);
    },
    options,
  );
}
