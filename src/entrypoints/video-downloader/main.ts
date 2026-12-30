import type { VideoCandidate } from "@/tools/video-downloader/discovery";
import {
  describeMedia,
  fileExtension,
  type MediaDetails,
  mediaFilename,
  mediaLabels,
  outputExtension,
} from "@/tools/video-downloader/media-details";
import {
  manifestFormat,
  mediaName,
  mediaUrl,
} from "@/tools/video-downloader/media-url";
import {
  orderedPlayers,
  readVideoSnapshot,
  scanVideoTab,
} from "@/tools/video-downloader/tab-videos";

import "@/assets/base.css";
import "./style.css";

const form = document.querySelector("form")!;
const urlInput = document.querySelector<HTMLInputElement>("#url")!;
const filenameInput = document.querySelector<HTMLInputElement>("#filename")!;
const formatInput = document.querySelector<HTMLSelectElement>("#format")!;
const detected = document.querySelector<HTMLElement>("#detected")!;
const scan = document.querySelector<HTMLButtonElement>("#scan")!;
const inspect = document.querySelector<HTMLButtonElement>("#inspect")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const status = document.querySelector("#status")!;
const scanStatus = document.querySelector("#scan-status")!;
const sourceDetails = document.querySelector("#source-details")!;
const tabParam = new URLSearchParams(location.search).get("tab");
const tabId = tabParam && /^\d+$/.test(tabParam) ? Number(tabParam) : undefined;

const manual = document.querySelector<HTMLDetailsElement>("#manual")!;
const rowsBody =
  document.querySelector<HTMLTableSectionElement>("#media-rows")!;
const rowTemplate = document.querySelector<HTMLTemplateElement>("#media-row")!;
let download: AbortController | undefined;
let inspection: AbortController | undefined;
let backgroundInspection: AbortController | undefined;
type Choice = VideoCandidate & { number: number; context: string };
type Media = NonNullable<ReturnType<typeof source>>;
const inspected = new Map<string, MediaDetails>();
const checked = new Set<string>();
let rows: ReturnType<typeof createRow>[] = [];

function show(message: string) {
  status.textContent = message;
}

function source(value: string, forceHls = false, choice?: Choice) {
  const url = mediaUrl(value);
  if (!url || url.username || url.password) {
    return;
  }
  const format = choice?.format ?? manifestFormat(url);
  const hls = forceHls || format === "hls";
  return {
    url,
    hls,
    dash: format === "dash",
    key: `${hls}:${url.href}`,
    choice,
  };
}

function manualSource() {
  return source(urlInput.value, formatInput.value === "hls");
}

function detailsFor(media?: Media, choice = media?.choice) {
  return mergeDetails(
    mergeDetails(choice?.details, { duration: choice?.duration }),
    media && inspected.get(media.key),
  );
}

function durationLabel(duration?: number, filename = false) {
  if (!duration || !Number.isFinite(duration) || duration < 0) {
    return "";
  }
  const total = Math.floor(duration);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = String(total % 60).padStart(2, "0");
  if (!hours) {
    return filename ? `${minutes}m${seconds}s` : `${minutes}:${seconds}`;
  }
  const minuteLabel = String(minutes).padStart(2, "0");
  return filename
    ? `${hours}h${minuteLabel}m${seconds}s`
    : `${hours}:${minuteLabel}:${seconds}`;
}

function mergeDetails(base?: MediaDetails, update?: MediaDetails) {
  return {
    ...base,
    ...Object.fromEntries(
      Object.entries(update ?? {}).filter(([, value]) => value !== undefined),
    ),
  } as MediaDetails;
}

function suggestion(media: Media, details: MediaDetails, custom = "") {
  const basename = mediaName(media.url);
  const suffix = media.hls
    ? outputExtension(details)
    : fileExtension(basename, details.mime);
  if (custom) {
    return mediaFilename(custom, suffix);
  }
  if (!suffix) {
    return "";
  }
  const choice = media.choice;
  const number =
    choice &&
    `${choice.state === "Stream" ? "Stream " : ""}${String(choice.number).padStart(2, "0")}`;
  const length = durationLabel(details.duration, true);
  const defaultName = [number, length, choice?.label || basename]
    .filter(Boolean)
    .join(" - ");
  return mediaFilename(defaultName, suffix);
}

function suggestedName(media: Media, details: MediaDetails) {
  if (media.hls && details.video === undefined && details.audio === undefined) {
    return "";
  }
  return suggestion(media, details);
}

function createRow(key: string, choice: Choice, customName = "") {
  const element = rowTemplate.content.firstElementChild!.cloneNode(
    true,
  ) as HTMLTableRowElement;
  const title = element.querySelector(".media-title")!;
  const length = element.querySelector(".media-length")!;
  const tracks = element.querySelector(".media-tracks")!;
  const quality = element.querySelector(".media-quality")!;
  const input = element.querySelector<HTMLInputElement>(".media-filename")!;
  const downloadButton =
    element.querySelector<HTMLButtonElement>(".row-download")!;
  const inspectButton =
    element.querySelector<HTMLButtonElement>(".row-inspect")!;
  const note = element.querySelector(".media-note")!;
  const stream = choice.state === "Stream";
  const label = `${stream ? "Stream " : "#"}${choice.number} · ${choice.label}`;
  const media = source(choice.url ?? "", false, choice);
  const unavailable =
    choice.unavailable ??
    (media?.dash
      ? "DASH download unsupported"
      : !media
        ? "No downloadable URL"
        : "");
  let inspectionNote = "";
  title.textContent = label;
  element.querySelector(".media-context")!.textContent = [
    choice.context,
    stream ? undefined : choice.state,
    choice.format === "hls"
      ? "HLS"
      : choice.format === "dash"
        ? "DASH"
        : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  input.value = customName;
  input.setAttribute("aria-label", `Filename for ${label}`);
  downloadButton.setAttribute("aria-label", `Download ${label}`);
  inspectButton.setAttribute("aria-label", `Inspect ${label}`);
  input.disabled = Boolean(unavailable);

  function update() {
    const details = detailsFor(media, choice);
    const labels = mediaLabels(details);
    length.textContent = durationLabel(details.duration) || "Unknown";
    tracks.textContent = labels.tracks;
    quality.replaceChildren(
      ...labels.quality.map((label) => {
        const line = document.createElement("span");
        line.textContent = label;
        return line;
      }),
    );
    const defaultName =
      media && !unavailable ? suggestedName(media, details) : "";
    input.placeholder = unavailable
      ? "—"
      : defaultName ||
        (media?.hls
          ? "Determined after inspecting tracks"
          : "Provided by the server");
    input.title = defaultName;
    note.textContent = unavailable || inspectionNote;
    downloadButton.disabled = Boolean(download || unavailable);
    inspectButton.hidden = Boolean(
      unavailable || (media && checked.has(media.key)),
    );
    inspectButton.disabled = Boolean(download || inspection);
  }

  function setNote(message: string) {
    inspectionNote = message;
    update();
  }

  if (media && !unavailable) {
    downloadButton.addEventListener(
      "click",
      () => void runDownload(media, input.value.trim(), label),
    );
    inspectButton.addEventListener(
      "click",
      () => void inspectSource(media, setNote),
    );
  }
  update();
  return {
    key,
    element,
    media: unavailable ? undefined : media,
    input,
    update,
    setNote,
  };
}

async function findInTab(id: number, useSnapshot = false) {
  scan.disabled = true;
  scanStatus.textContent = "Looking for media…";
  try {
    const snapshot = useSnapshot
      ? await readVideoSnapshot(id).catch(() => undefined)
      : undefined;
    const frames = snapshot ?? (await scanVideoTab(id));
    const ordered = orderedPlayers(frames);
    const playerUrls = new Set(
      ordered
        .filter(({ video }) => video.state !== "Stream")
        .map(({ video }) => video.url),
    );
    let playerNumber = 0;
    let streamNumber = 0;
    const customNames = new Map(
      rows.map(({ key, input }) => [key, input.value]),
    );
    const nextRows: typeof rows = [];
    for (const {
      frame: { frameId, hostname, title },
      video,
    } of ordered) {
      const stream = video.state === "Stream";
      if (stream && playerUrls.has(video.url)) {
        continue;
      }
      if (stream) {
        playerUrls.add(video.url);
      }
      const key = `${frameId}:${video.id}:${video.url ?? ""}`;
      nextRows.push(
        createRow(
          key,
          {
            ...video,
            label: /^(Video|Audio|Quera video)$/.test(video.label)
              ? title || video.label
              : video.label,
            number: stream ? ++streamNumber : ++playerNumber,
            context:
              frameId === 0
                ? "Main page"
                : title || hostname || "Embedded frame",
          },
          customNames.get(key),
        ),
      );
    }

    rows = nextRows;
    rowsBody.replaceChildren(...rows.map((row) => row.element));
    detected.hidden = rows.length === 0;
    const hasDownloads = rows.some((row) => row.media);
    if (!hasDownloads) {
      manual.open = true;
    }
    scanStatus.textContent = !frames.length
      ? "Could not read the source tab. Reload it, then scan again."
      : hasDownloads
        ? ""
        : "Play media in the source tab, then scan again. You can also paste a media URL.";
    void inspectRows();
  } catch {
    scanStatus.textContent =
      "Could not read the source tab. Reload it, then scan again.";
  } finally {
    scan.disabled = false;
  }
}

function waitForDownload(id: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    function finish(error?: Error) {
      browser.downloads.onChanged.removeListener(onChange);
      browser.downloads.onErased.removeListener(onErased);
      signal.removeEventListener("abort", cancelNative);
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    }

    function checkState(state?: string, error?: string) {
      if (state === "complete") {
        finish();
      }
      if (state === "interrupted") {
        finish(
          new Error(
            error
              ? `Browser download interrupted (${error}).`
              : "Browser download interrupted.",
          ),
        );
      }
    }

    const onChange: Parameters<
      typeof browser.downloads.onChanged.addListener
    >[0] = (delta) => {
      if (delta.id === id) {
        checkState(delta.state?.current, delta.error?.current);
      }
    };

    function onErased(erasedId: number) {
      if (erasedId === id) {
        finish(new Error("The browser removed the download."));
      }
    }

    function cancelNative() {
      void browser.downloads
        .cancel(id)
        .catch(() => undefined)
        .then(checkCurrentState);
    }

    async function checkCurrentState() {
      try {
        const [item] = await browser.downloads.search({ id });
        if (item) {
          checkState(item.state, item.error);
        } else {
          onErased(id);
        }
      } catch (error) {
        finish(
          error instanceof Error
            ? error
            : new Error("Could not check the browser download."),
        );
      }
    }

    browser.downloads.onChanged.addListener(onChange);
    browser.downloads.onErased.addListener(onErased);
    signal.addEventListener("abort", cancelNative, { once: true });
    if (signal.aborted) {
      cancelNative();
    } else {
      void checkCurrentState();
    }
  });
}

async function saveToBrowser(
  options: Parameters<typeof browser.downloads.download>[0],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const id = await browser.downloads.download(options);
  await waitForDownload(id, signal);
}

async function saveBlob(
  blob: Blob,
  name: string | undefined,
  signal: AbortSignal,
  cleanup?: () => Promise<void>,
) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    await saveToBrowser(
      { url: objectUrl, filename: name, conflictAction: "uniquify" },
      signal,
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
    await cleanup?.().catch(() => undefined);
  }
}

function hostPermission(url: URL) {
  return { origins: [`${url.protocol}//${url.hostname}/*`] };
}

function updateManual(message?: string) {
  const media = manualSource();
  const details = detailsFor(media);
  filenameInput.placeholder =
    (media && suggestedName(media, details)) ||
    (media?.hls
      ? "File extension determined after checking tracks"
      : "Use the server’s file name");
  sourceDetails.textContent = message ?? (media ? describeMedia(details) : "");
  inspect.hidden = !media || media.dash;
  inspect.disabled = Boolean(download || inspection);
  submit.disabled = Boolean(download);
}

function updateControls() {
  updateManual();
  for (const row of rows) {
    row.update();
  }
  cancel.hidden = !download;
}

async function readMediaDetails(media: Media, signal: AbortSignal) {
  const converter = import("@/tools/video-downloader/hls");
  let details: MediaDetails;
  if (media.hls) {
    details = await (await converter).inspectHls(media.url.href, signal);
  } else {
    const { inspectDirect } = await import("@/tools/video-downloader/direct");
    const { mime, bytes } = await inspectDirect(media.url, signal);
    signal.throwIfAborted();
    inspected.set(media.key, mergeDetails(inspected.get(media.key), { mime }));
    const extension = fileExtension(mediaName(media.url), mime) ?? "";
    const result = bytes.length
      ? await (await converter).inspectDirectSample(bytes, extension, signal)
      : undefined;
    details = { ...result, mime };
  }
  signal.throwIfAborted();
  inspected.set(media.key, mergeDetails(inspected.get(media.key), details));
  checked.add(media.key);
}

async function inspectRows() {
  backgroundInspection?.abort();
  if (download || inspection) {
    return;
  }
  const controller = new AbortController();
  backgroundInspection = controller;
  const { signal } = controller;

  for (const row of rows) {
    if (signal.aborted) {
      return;
    }
    if (!row.media || checked.has(row.media.key)) {
      continue;
    }
    try {
      const allowed = await browser.permissions.contains(
        hostPermission(row.media.url),
      );
      if (signal.aborted) {
        return;
      }
      if (!allowed) {
        continue;
      }
      row.setNote("Checking source…");
      await readMediaDetails(row.media, signal);
      row.setNote("");
      updateControls();
    } catch {
      row.setNote(signal.aborted ? "" : "Source details unavailable.");
    }
  }
}

async function inspectSource(media: Media, setNote: (message: string) => void) {
  if (media.dash || download || inspection) {
    return;
  }
  backgroundInspection?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  inspection = controller;
  updateControls();
  let note = "";
  try {
    const allowed = await browser.permissions.request(
      hostPermission(media.url),
    );
    if (signal.aborted) {
      return;
    }
    if (!allowed) {
      note = "Allow access to check more details.";
      return;
    }
    setNote("Checking source…");
    await readMediaDetails(media, signal);
  } catch {
    if (!signal.aborted) {
      note = "Source details unavailable.";
    }
  } finally {
    inspection = undefined;
    updateControls();
    if (!signal.aborted) {
      setNote(note);
    }
    if (!note) {
      void inspectRows();
    }
  }
}

urlInput.addEventListener("input", () => {
  formatInput.value = "auto";
  updateManual();
});
formatInput.addEventListener("change", () => updateManual());
inspect.addEventListener("click", () => {
  const media = manualSource();
  if (media) {
    void inspectSource(media, (message) => {
      if (manualSource()?.key === media.key) {
        updateManual(
          [describeMedia(detailsFor(media)), message]
            .filter(Boolean)
            .join(" · "),
        );
      }
    });
  }
});
scan.addEventListener("click", () => {
  if (tabId !== undefined) {
    void findInTab(tabId);
  }
});
cancel.addEventListener("click", () => {
  download?.abort();
  cancel.disabled = true;
  show("Canceling download…");
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const media = manualSource();
  if (!media) {
    show("Enter an HTTP or HTTPS media URL.");
    return;
  }
  if (media.dash) {
    show(
      "Choose an HLS playlist or a direct media file. DASH downloads are unsupported.",
    );
    return;
  }
  void runDownload(media, filenameInput.value.trim(), mediaName(media.url));
});

async function runDownload(media: Media, customName: string, label: string) {
  if (download) {
    return;
  }
  backgroundInspection?.abort();
  inspection?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  download = controller;
  cancel.disabled = false;
  updateControls();
  show(`Connecting to the media server for ${label}…`);
  const progress = (message: string) => show(`${label} · ${message}`);
  try {
    const granted = await browser.permissions
      .request(hostPermission(media.url))
      .catch(() => false);
    signal.throwIfAborted();
    let name: string | undefined;
    if (media.hls) {
      if (!granted) {
        show("Allow access to the stream host when prompted, then try again.");
        return;
      }
      const { downloadHls } = await import("@/tools/video-downloader/hls");
      const { blob, details } = await downloadHls(
        media.url.href,
        progress,
        signal,
      );
      signal.throwIfAborted();
      inspected.set(media.key, mergeDetails(inspected.get(media.key), details));
      checked.add(media.key);
      name = `Web Videos/${suggestion(media, detailsFor(media), customName)}`;
      progress("Saving to browser downloads…");
      await saveBlob(blob, name, signal);
    } else {
      const transfer = granted
        ? await (
            await import("@/tools/video-downloader/direct")
          ).downloadInRanges(media.url, progress, signal)
        : {};
      if (signal.aborted) {
        await transfer.cleanup?.().catch(() => undefined);
        signal.throwIfAborted();
      }
      if (transfer.mime) {
        inspected.set(
          media.key,
          mergeDetails(inspected.get(media.key), { mime: transfer.mime }),
        );
      }
      const filename = suggestion(media, detailsFor(media), customName);
      if (filename) {
        name = `Web Videos/${filename}`;
      }
      progress("Saving to browser downloads…");
      if (transfer.file) {
        name ??= `Web Videos/${mediaFilename(mediaName(media.url))}`;
        await saveBlob(
          transfer.file.slice(
            0,
            transfer.file.size,
            transfer.mime ?? "application/octet-stream",
          ),
          name,
          signal,
          transfer.cleanup,
        );
      } else {
        await saveToBrowser(
          { url: media.url.href, filename: name, conflictAction: "uniquify" },
          signal,
        );
      }
    }
    show(
      name ? `Downloaded “${name.split("/").pop()}”.` : "Download complete.",
    );
  } catch (error) {
    show(
      signal.aborted
        ? "Download canceled."
        : error instanceof Error
          ? error.message
          : "The download failed.",
    );
  } finally {
    download = undefined;
    updateControls();
    void inspectRows();
  }
}

updateManual();
if (tabId !== undefined) {
  scan.hidden = false;
  void findInTab(tabId, true);
} else {
  manual.open = true;
}
