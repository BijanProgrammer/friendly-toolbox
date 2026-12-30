import type { MediaDetails } from "./media-details";
import {
  type MediaFormat,
  manifestFormat,
  mediaName,
  mediaUrl,
} from "./media-url";

export type PlaybackState = "Playing" | "Paused" | "Ready" | "Stream";

export type VideoCandidate = {
  id: string;
  label: string;
  state: PlaybackState;
  duration?: number;
  url?: string;
  format?: MediaFormat;
  unavailable?: string;
  order?: number;
  details?: MediaDetails;
};

export type FrameVideos = {
  title: string;
  hostname: string;
  videos: VideoCandidate[];
  frameSlots: [index: number, order: number][];
  indexInParent?: number;
};

type Stream = {
  url: string;
  format: MediaFormat;
  label: string;
};

function queraStream(value: string): Stream | undefined {
  const player = mediaUrl(value, document.baseURI);
  if (player?.origin !== "https://quera.org") {
    return;
  }
  const token = player.pathname.match(/^\/video\/player\/([^/]+)\/?$/)?.[1];
  if (!token) {
    return;
  }

  try {
    const payload = decodeURIComponent(token).split(".")[1];
    const bytes = Uint8Array.from(
      atob(payload.replace(/-/g, "+").replace(/_/g, "/")),
      (character) => character.charCodeAt(0),
    );
    const { video_url } = JSON.parse(new TextDecoder().decode(bytes));
    const url = typeof video_url === "string" ? mediaUrl(video_url) : undefined;
    if (url) {
      return { url: url.href, format: "hls", label: "Quera video" };
    }
  } catch {
    // Ignore player links without a readable source URL.
  }
}

function playerElements(
  root: Document | ShadowRoot,
): (HTMLMediaElement | HTMLIFrameElement | HTMLFrameElement)[] {
  const players: (HTMLMediaElement | HTMLIFrameElement | HTMLFrameElement)[] =
    [];
  for (const element of root.querySelectorAll("*")) {
    if (
      element instanceof HTMLMediaElement ||
      element instanceof HTMLIFrameElement ||
      element instanceof HTMLFrameElement
    ) {
      players.push(element);
      continue;
    }
    if (!(element instanceof HTMLElement)) {
      continue;
    }
    const shadow =
      element.shadowRoot ??
      (element as HTMLElement & { openOrClosedShadowRoot?: ShadowRoot })
        .openOrClosedShadowRoot ??
      browser.dom?.openOrClosedShadowRoot(element);
    if (shadow) {
      players.push(...playerElements(shadow as ShadowRoot));
    }
  }
  return players;
}

function frameIndex(parent: Window, child: Window | null): number | undefined {
  for (let index = 0; index < parent.length; index++) {
    if (parent.frames[index] === child) {
      return index;
    }
  }
}

function playbackState(video: HTMLMediaElement): PlaybackState {
  if (!video.paused && !video.ended) {
    return "Playing";
  }
  if (video.played.length || video.currentTime > 0) {
    return "Paused";
  }
  return "Ready";
}

function videoLabel(video: HTMLMediaElement, url: URL | undefined) {
  const root = video.getRootNode() as Document | ShadowRoot;
  const labelIds =
    video.getAttribute("aria-labelledby")?.trim().split(/\s+/) ?? [];
  const labelledBy = labelIds
    .map((id) => root.getElementById(id)?.textContent?.trim())
    .join(" ")
    .trim();
  const label =
    labelledBy ||
    video.getAttribute("aria-label")?.trim() ||
    video.title.trim();
  return (
    label ||
    (url && mediaName(url)) ||
    (video instanceof HTMLAudioElement ? "Audio" : "Video")
  );
}

function sourceFor(video: HTMLMediaElement): URL | undefined {
  if (video.srcObject) {
    return;
  }
  if (video.currentSrc) {
    return mediaUrl(video.currentSrc);
  }
  return mediaUrl(
    video.src ||
      video.querySelector<HTMLSourceElement>("source[src]")?.src ||
      "",
  );
}

function playerDetails(player: HTMLMediaElement, url?: URL): MediaDetails {
  const source = Array.from(
    player.querySelectorAll<HTMLSourceElement>("source[type]"),
  ).find((item) => item.src === url?.href);
  const mime = source?.type;
  if (player instanceof HTMLAudioElement) {
    return { audio: true, video: false, mime };
  }
  const video = player as HTMLVideoElement & {
    webkitAudioDecodedByteCount?: number;
    mozHasAudio?: boolean;
    audioTracks?: { length: number };
  };
  const width = video.videoWidth || undefined;
  const height = video.videoHeight || undefined;
  const audio = video.audioTracks
    ? video.audioTracks.length > 0
    : (video.mozHasAudio ??
      (video.webkitAudioDecodedByteCount ? true : undefined));
  return { video: height ? true : undefined, audio, width, height, mime };
}

export function createVideoScanner(
  onInvalidated: (cleanup: () => void) => void,
) {
  const streams = new Map<string, Stream>();
  const ids = new WeakMap<HTMLMediaElement, string>();
  let nextId = 0;

  function collect(entries: PerformanceEntry[]) {
    for (const entry of entries as PerformanceResourceTiming[]) {
      const url = mediaUrl(entry.name);
      if (!url) {
        continue;
      }
      const contentType = (
        entry as PerformanceResourceTiming & { contentType?: string }
      ).contentType;
      const format = manifestFormat(url, contentType);
      if (!format) {
        continue;
      }
      streams.set(url.href, {
        url: url.href,
        format,
        label: mediaName(url) || "Media playlist",
      });
      if (streams.size > 100) {
        const [oldest] = streams.keys();
        streams.delete(oldest);
      }
    }
  }

  const observer = new PerformanceObserver((list) =>
    collect(list.getEntries()),
  );
  observer.observe({ type: "resource", buffered: true });
  onInvalidated(() => observer.disconnect());

  return (): FrameVideos => {
    collect(observer.takeRecords());
    collect(performance.getEntriesByType("resource"));
    const candidates = new Map(streams);
    const quera = queraStream(location.href);
    if (quera) {
      candidates.set(quera.url, quera);
    }
    const players = playerElements(document);
    const frameSlots: FrameVideos["frameSlots"] = [];
    const videos = players.flatMap((video, order): VideoCandidate[] => {
      if (!(video instanceof HTMLMediaElement)) {
        const index = frameIndex(window, video.contentWindow);
        if (index !== undefined) {
          frameSlots.push([index, order]);
        }
        return [];
      }
      let id = ids.get(video);
      if (!id) {
        id = `video-${++nextId}`;
        ids.set(video, id);
      }
      const url = sourceFor(video);
      const format =
        url &&
        (candidates.get(url.href)?.format ?? manifestFormat(url) ?? "file");
      if (url) {
        candidates.delete(url.href);
      }
      const protectedMedia = Boolean(video.mediaKeys);

      return [
        {
          id,
          label: videoLabel(video, url),
          order,
          details: playerDetails(video, url),
          state: playbackState(video),
          duration: Number.isFinite(video.duration)
            ? video.duration
            : undefined,
          url: protectedMedia ? undefined : url?.href,
          format,
          unavailable: protectedMedia
            ? "Protected video"
            : video.srcObject
              ? "Live media source"
              : url
                ? undefined
                : "No downloadable URL found",
        },
      ];
    });

    // A single blob player can be matched to a single observed playlist.
    // Multiple players or playlists are shown separately to avoid guessing.
    const unresolved = videos.filter(
      (video) => video.unavailable === "No downloadable URL found",
    );
    if (unresolved.length === 1 && candidates.size === 1) {
      const [video] = unresolved;
      const [stream] = candidates.values();
      const player =
        video.order === undefined ? undefined : players[video.order];
      const usesBlob =
        player instanceof HTMLMediaElement &&
        player.currentSrc.startsWith("blob:");
      if (
        stream === quera ||
        (videos.length === 1 && usesBlob && video.state !== "Ready")
      ) {
        Object.assign(video, {
          url: stream.url,
          format: stream.format,
          unavailable: undefined,
        });
        candidates.delete(stream.url);
      }
    }
    if (videos.length === 1 && videos[0].unavailable === "Protected video") {
      candidates.clear();
    }
    for (const stream of candidates.values()) {
      videos.push({ ...stream, id: stream.url, state: "Stream" });
    }
    const indexInParent =
      parent !== window ? frameIndex(parent, window) : undefined;
    return {
      title: document.title,
      hostname: location.hostname,
      videos,
      frameSlots,
      indexInParent,
    };
  };
}
