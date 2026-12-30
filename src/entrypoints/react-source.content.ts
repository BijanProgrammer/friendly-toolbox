type ComponentType = {
  displayName?: string;
  name?: string;
  render?: ComponentType;
  type?: ComponentType;
};
type Fiber = {
  child?: Fiber;
  sibling?: Fiber;
  alternate?: Fiber;
  stateNode?: unknown;
  _debugInfo?: { name?: string }[];
  return?: Fiber;
  type?: ComponentType;
  _debugOwner?: Fiber;
  _debugSource?: {
    fileName: string;
    lineNumber: number;
    columnNumber?: number;
  };
  _debugStack?: Error;
};

// React attaches Fiber to DOM nodes in the page's JS world.
export default defineContentScript({
  matches: ["<all_urls>"],
  world: "MAIN",
  main() {
    window.addEventListener(
      "friendly-react-inspect",
      (event) => {
        const element = event.composedPath()[0];
        if (!(element instanceof Element)) {
          return;
        }
        const [mode, index] = String((event as CustomEvent).detail).split(":");
        const source = componentStack(element, Number(index), mode);
        if (source) {
          element.dispatchEvent(
            new CustomEvent("friendly-react-source", {
              detail: JSON.stringify(source),
            }),
          );
        }
      },
      true,
    );
  },
});

function componentName(type?: ComponentType): string | undefined {
  return (
    type?.displayName ||
    type?.name ||
    type?.render?.displayName ||
    type?.render?.name ||
    type?.type?.displayName ||
    type?.type?.name
  );
}

function componentStack(element: Element, ownerIndex: number, mode: string) {
  const stack = [];
  const ancestors: Element[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    ancestors.push(node);
  }
  for (const node of ancestors) {
    const key = Object.keys(node).find(
      (key) =>
        key.startsWith("__reactFiber$") ||
        key.startsWith("__reactInternalInstance$"),
    );
    if (!key) {
      continue;
    }
    const start: Fiber = Reflect.get(node, key);
    let anchor = node;
    let child = start;
    // Multiple components can render through the same host element.
    for (let fiber: Fiber | undefined = start; fiber; fiber = fiber.return) {
      if (
        fiber.stateNode instanceof Element &&
        fiber.stateNode.contains(element)
      ) {
        anchor = fiber.stateNode;
      }
      const name = componentName(fiber.type);
      if (name) {
        if (stack.length === ownerIndex) {
          return mode === "children"
            ? renderedChildren(fiber, element)
            : ownerLocations(fiber);
        }
        stack.push({
          name,
          offset: ancestors.indexOf(anchor),
          ...locationOf(child),
        });
      }
      // React 19 can attach server components to their client's debug info.
      for (const info of (fiber._debugInfo ?? []).slice().reverse()) {
        if (info.name) {
          if (stack.length === ownerIndex) {
            return [];
          }
          stack.push({ name: info.name, offset: ancestors.indexOf(anchor) });
        }
      }
      child = fiber;
    }
    if (Number.isInteger(ownerIndex)) {
      return [];
    }
    const fallback = componentName(start._debugOwner?.type);
    if (!stack.length && (fallback || !start.return)) {
      stack.push({
        name: fallback,
        offset: ancestors.indexOf(node),
        ...locationOf(start),
      });
    }
    return stack;
  }
}

// A wrapper may render a style helper before its DOM content or return
// several sibling roots. Stay inside the selected fiber's subtree.
function renderedBounds(root: Fiber, hovered: Element) {
  const pending = root.child ? [root.child] : [];
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  let containsPointer = false;
  while (pending.length) {
    const fiber = pending.pop();
    if (!fiber) {
      break;
    }
    if (fiber.sibling) {
      pending.push(fiber.sibling);
    }
    const node = fiber.stateNode;
    if (node instanceof Element && node.isConnected) {
      const rect = node.getBoundingClientRect();
      if (rect.width && rect.height) {
        containsPointer ||= node.contains(hovered);
        left = Math.min(left, rect.left);
        top = Math.min(top, rect.top);
        right = Math.max(right, rect.right);
        bottom = Math.max(bottom, rect.bottom);
        continue;
      }
    }
    if (fiber.child) {
      pending.push(fiber.child);
    }
  }
  if (left === Infinity) {
    return;
  }
  return {
    hovered: containsPointer,
    rect: { left, top, width: right - left, height: bottom - top },
  };
}

// JSX owned by this component can be nested under wrappers or passed as children.
function renderedChildren(owner: Fiber, hovered: Element) {
  const rows = [];
  const pending = owner.child ? [owner.child] : [];
  while (pending.length) {
    const fiber = pending.pop();
    if (!fiber) {
      break;
    }
    if (fiber.sibling) {
      pending.push(fiber.sibling);
    }
    if (fiber.child) {
      pending.push(fiber.child);
    }
    const name = componentName(fiber.type);
    if (
      !name ||
      !(
        fiber._debugOwner === owner ||
        fiber._debugOwner?.alternate === owner ||
        (!fiber._debugOwner && fiber.return === owner)
      )
    ) {
      continue;
    }
    rows.push({
      name,
      ...locationOf(fiber),
      ...renderedBounds(fiber, hovered),
    });
  }
  return rows;
}

// The fiber itself records where its JSX was created. Its render parent
// may simply have received that JSX as children.
function ownerLocations(fiber: Fiber) {
  const locations = [];
  const seen = new Set<Fiber>();
  for (
    let current: Fiber | undefined = fiber;
    current && !seen.has(current);
    current = current._debugOwner
  ) {
    seen.add(current);
    const source = locationOf(current);
    if (source) {
      locations.push(source);
    }
  }
  return locations;
}

function locationOf(fiber: Fiber) {
  const source = fiber._debugSource;
  if (source?.fileName) {
    return {
      file: source.fileName,
      line: source.lineNumber,
      column: source.columnNumber,
    };
  }
  // React 19 records the JSX creation stack instead of _debugSource.
  for (const frame of fiber._debugStack?.stack?.split("\n") ?? []) {
    const match = frame
      .trim()
      .match(
        /(?:^|@|\(|at )((?:https?:\/\/|file:\/\/\/|webpack:\/+|[a-z]:[\\/]|\/).+?):(\d+):(\d+)\)?$/i,
      );
    if (
      !match ||
      /\b(?:jsxDEV|jsx|jsxs|createElement)\s*(?:@|\()/.test(frame)
    ) {
      continue;
    }
    return {
      file: match[1],
      line: Number(match[2]),
      column: Number(match[3]),
    };
  }
}
