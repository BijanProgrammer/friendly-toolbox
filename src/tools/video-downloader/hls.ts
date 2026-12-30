import { FFmpeg } from "@ffmpeg/ffmpeg";

import { type ByteRange, type Manifest, Parser } from "m3u8-parser";

import { type MediaDetails, outputExtension } from "./media-details";
import { mediaUrl } from "./media-url";

type Playlist = {
  url: string;
  manifest: Manifest;
  definitions: Record<string, string>;
};

type MediaPart = {
  name: string;
  url: string;
  range?: ByteRange;
};

function resolveMedia(value: string, base: string): string {
  const url = mediaUrl(value, base);
  if (!url || url.username || url.password) {
    throw new Error("The playlist contains an invalid media URL.");
  }
  return url.href;
}

async function fetchMedia(url: string, signal: AbortSignal, range?: ByteRange) {
  const headers = range
    ? { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` }
    : undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {
        signal,
        headers,
        credentials: "include",
      });
      if (response.ok) {
        return response;
      }
      if (response.status < 500 || attempt === 2) {
        throw new Error(
          `${new URL(url).hostname} returned HTTP ${response.status}.`,
        );
      }
      await response.body?.cancel();
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
      if (attempt === 2) {
        throw new Error(
          `Could not reach ${new URL(url).hostname}. Check the link or the site's access.`,
        );
      }
    }
    signal.throwIfAborted();
  }
}

async function readPlaylist(
  url: string,
  signal: AbortSignal,
  parent?: Playlist,
): Promise<Playlist> {
  const response = await fetchMedia(url, signal);
  const text = await response.text();
  if (!text.trimStart().startsWith("#EXTM3U")) {
    throw new Error("The URL did not return an HLS playlist.");
  }
  if (/#EXT-X-(?:SESSION-)?KEY:(?!METHOD=NONE(?:,|\r?$))/m.test(text)) {
    throw new Error("Encrypted HLS streams are unsupported.");
  }
  const parser = new Parser({
    uri: response.url,
    mainDefinitions: parent?.definitions,
  });
  parser.push(text);
  parser.end();
  return {
    url: response.url,
    manifest: parser.manifest,
    definitions: parser.manifest.definitions as Record<string, string>,
  };
}

async function getTracks(url: string, signal: AbortSignal) {
  const master = await readPlaylist(url, signal);
  const variants = master.manifest.playlists;
  if (!variants?.length) {
    return { tracks: [master], peakBitrate: undefined };
  }

  const [best] = [...variants].sort(
    (a, b) =>
      (b.attributes.RESOLUTION?.height ?? 0) -
        (a.attributes.RESOLUTION?.height ?? 0) ||
      (b.attributes.BANDWIDTH ?? 0) - (a.attributes.BANDWIDTH ?? 0),
  );
  const group = best.attributes.AUDIO;
  const renditions = group
    ? Object.values(master.manifest.mediaGroups?.AUDIO?.[group] ?? {})
    : [];
  const audio = renditions.find((item) => item.default) ?? renditions[0];
  const urls = [best.uri];
  if (audio?.uri) {
    urls.push(audio.uri);
  }
  const tracks = await Promise.all(
    urls.map((uri) =>
      readPlaylist(resolveMedia(uri, master.url), signal, master),
    ),
  );
  return { tracks, peakBitrate: best.attributes.BANDWIDTH };
}

function localPlaylist(
  track: Playlist,
  index: number,
  parts: MediaPart[],
  sample = false,
) {
  const { manifest } = track;
  if (!manifest.endList) {
    throw new Error("Live HLS streams are unsupported.");
  }
  if (!manifest.segments.length) {
    throw new Error("The HLS playlist contains no media segments.");
  }
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-TARGETDURATION:${manifest.targetDuration ?? Math.ceil(Math.max(...manifest.segments.map((segment) => segment.duration)))}`,
    "#EXT-X-PLAYLIST-TYPE:VOD",
  ];
  const maps = new Map<string, string>();
  let currentMap: string | undefined;
  const addPart = (uri: string, range?: ByteRange, fallback = ".ts") => {
    const url = resolveMedia(uri, track.url);
    const extension = new URL(url).pathname.match(
      /\.(ts|m4s|mp4|aac|mp3|m4a|cmfv|cmfa)$/i,
    )?.[0];
    const name = `part-${parts.length}${extension ?? fallback}`;
    parts.push({ name, url, range });
    return name;
  };

  for (const segment of sample
    ? manifest.segments.slice(0, 2)
    : manifest.segments) {
    if (segment.key) {
      throw new Error("Encrypted HLS streams are unsupported.");
    }
    if (segment.discontinuity) {
      lines.push("#EXT-X-DISCONTINUITY");
    }
    if (segment.map) {
      const key = JSON.stringify(segment.map);
      let name = maps.get(key);
      if (!name) {
        name = addPart(segment.map.uri, segment.map.byterange, ".mp4");
        maps.set(key, name);
      }
      if (name !== currentMap) {
        lines.push(`#EXT-X-MAP:URI="${name}"`);
        currentMap = name;
      }
    }
    lines.push(
      `#EXTINF:${segment.duration},`,
      addPart(segment.uri, segment.byterange, currentMap ? ".m4s" : ".ts"),
    );
  }
  lines.push("#EXT-X-ENDLIST");
  return { name: `track-${index}.m3u8`, text: lines.join("\n") + "\n" };
}

async function readPart(
  part: MediaPart,
  signal: AbortSignal,
  fullFiles: Map<string, Promise<ArrayBuffer>>,
  received: (bytes: number) => void,
): Promise<Uint8Array> {
  let fullFile = part.range && fullFiles.get(part.url);
  let bytes: ArrayBuffer;
  if (!fullFile) {
    const response = await fetchMedia(part.url, signal, part.range);
    if (part.range && response.status === 200) {
      fullFile = fullFiles.get(part.url);
      if (fullFile) {
        await response.body?.cancel();
      } else {
        fullFile = response.arrayBuffer().then((bytes) => {
          received(bytes.byteLength);
          return bytes;
        });
        fullFiles.set(part.url, fullFile);
      }
      bytes = await fullFile;
    } else {
      bytes = await response.arrayBuffer();
      received(bytes.byteLength);
    }
  } else {
    bytes = await fullFile;
  }
  if (!part.range) {
    return new Uint8Array(bytes);
  }
  const { offset, length } = part.range;
  const start = fullFile ? offset : 0;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    bytes.byteLength < start + length
  ) {
    throw new Error("The server returned an incomplete HLS byte range.");
  }
  // The worker takes ownership of the buffer. Keep shared files available.
  return fullFile
    ? new Uint8Array(bytes.slice(start, start + length))
    : new Uint8Array(bytes, start, length);
}

function loadConverter(ffmpeg: FFmpeg, signal: AbortSignal) {
  const assets = new URL("video-downloader-assets/", location.href);
  return ffmpeg.load(
    {
      coreURL: new URL("ffmpeg-core.js", assets).href,
      wasmURL: new URL("ffmpeg-core.wasm", assets).href,
    },
    { signal },
  );
}

type ProbeStream = {
  index: number;
  codec_type: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  bit_rate?: string;
  sample_rate?: string;
  channels?: number;
};

type ProbeResult = {
  streams?: ProbeStream[];
  format?: { duration?: string };
};

async function probe(
  ffmpeg: FFmpeg,
  name: string,
  signal: AbortSignal,
): Promise<ProbeResult> {
  const inputs = name.endsWith(".m3u8") ? ["-allowed_extensions", "ALL"] : [];
  const lines: string[] = [];
  const onLog = ({ type, message }: { type: string; message: string }) => {
    if (type === "stdout") {
      lines.push(message);
    }
  };
  ffmpeg.on("log", onLog);
  try {
    await ffmpeg.ffprobe(
      [
        "-v",
        "error",
        ...inputs,
        "-probesize",
        "2000000",
        "-analyzeduration",
        "1500000",
        "-show_entries",
        "format=duration:stream=index,codec_type,width,height,avg_frame_rate,r_frame_rate,bit_rate,sample_rate,channels",
        "-of",
        "json",
        name,
      ],
      -1,
      { signal },
    );
    // The WebAssembly core can report -1 even when it emits complete JSON.
    return JSON.parse(lines.join("\n")) as ProbeResult;
  } catch {
    signal.throwIfAborted();
    return {};
  } finally {
    ffmpeg.off("log", onLog);
  }
}

export async function inspectDirectSample(
  bytes: Uint8Array,
  extension: string,
  signal: AbortSignal,
) {
  const ffmpeg = new FFmpeg();
  try {
    await loadConverter(ffmpeg, signal);
    const name = `sample${extension}`;
    await ffmpeg.writeFile(name, bytes, { signal });
    const { streams, format } = await probe(ffmpeg, name, signal);
    if (streams?.length) {
      return {
        ...describeTracks([streams]),
        duration: Number(format?.duration) || undefined,
      };
    }
  } finally {
    ffmpeg.terminate();
  }
}

function describeTracks(
  tracks: ProbeStream[][],
  peakBitrate?: number,
): MediaDetails {
  const streams = tracks.flat();
  const video = streams.find((track) => track.codec_type === "video");
  const audio = [...tracks]
    .reverse()
    .flat()
    .find((track) => track.codec_type === "audio");
  const allInspected =
    tracks.length > 0 && tracks.every((entries) => entries.length > 0);
  const rate = (value?: string) => {
    const [numerator, denominator] = value?.split("/").map(Number) ?? [];
    return denominator ? numerator / denominator : undefined;
  };
  return {
    video: video ? true : allInspected ? false : undefined,
    audio: audio ? true : allInspected ? false : undefined,
    width: video?.width,
    height: video?.height,
    fps: rate(video?.avg_frame_rate) || rate(video?.r_frame_rate),
    audioBitrate: Number(audio?.bit_rate) || undefined,
    sampleRate: Number(audio?.sample_rate) || undefined,
    channels: audio?.channels,
    peakBitrate,
  };
}

export function inspectHls(url: string, signal: AbortSignal) {
  return processHls(url, () => {}, signal, true).then(({ details }) => details);
}

export async function downloadHls(
  url: string,
  progress: (message: string) => void,
  signal: AbortSignal,
) {
  const result = await processHls(url, progress, signal, false);
  if (!result.blob) {
    throw new Error("The converter did not return media.");
  }
  return { blob: result.blob, details: result.details };
}

async function processHls(
  url: string,
  progress: (message: string) => void,
  signal: AbortSignal,
  sample: boolean,
): Promise<{ details: MediaDetails; blob?: Blob }> {
  const controller = new AbortController();
  const downloadSignal = AbortSignal.any([signal, controller.signal]);
  const ffmpeg = new FFmpeg();
  try {
    progress("Reading the HLS playlist…");
    const loading = loadConverter(ffmpeg, downloadSignal);
    void loading.catch(() => controller.abort());
    const { tracks, peakBitrate } = await getTracks(url, downloadSignal);
    const parts: MediaPart[] = [];
    const playlists = tracks.map((track, index) =>
      localPlaylist(track, index, parts, sample),
    );

    const fullFiles = new Map<string, Promise<ArrayBuffer>>();
    let next = 0;
    let completed = 0;
    let bytesReceived = 0;
    const started = performance.now();
    progress(`Downloading segments (0/${parts.length})…`);
    await Promise.all(
      Array.from({ length: Math.min(24, parts.length) }, async () => {
        while (next < parts.length) {
          const part = parts[next++];
          const bytes = await readPart(
            part,
            downloadSignal,
            fullFiles,
            (length) => (bytesReceived += length),
          );
          await loading;
          await ffmpeg.writeFile(part.name, bytes, { signal: downloadSignal });
          completed++;
          if (completed % 4 === 0 || completed === parts.length) {
            const rate =
              bytesReceived / Math.max(100, performance.now() - started) / 1000;
            progress(
              `Downloading segments (${completed}/${parts.length}) · ${rate.toFixed(1)} MB/s`,
            );
          }
        }
      }),
    );
    for (const playlist of playlists) {
      await ffmpeg.writeFile(playlist.name, playlist.text, {
        signal: downloadSignal,
      });
    }

    progress("Checking the downloaded tracks…");
    const streams = [];
    for (const { name } of playlists) {
      streams.push((await probe(ffmpeg, name, downloadSignal)).streams ?? []);
    }
    const duration = tracks[0].manifest.segments.reduce(
      (total, segment) => total + segment.duration,
      0,
    );
    const details = { ...describeTracks(streams, peakBitrate), duration };
    if (sample) {
      return { details };
    }

    progress("Saving the downloaded tracks…");
    const args = playlists.flatMap(({ name }) => [
      "-allowed_extensions",
      "ALL",
      "-i",
      name,
    ]);
    const audioTrack = streams.findLastIndex((entries) =>
      entries.some((stream) => stream.codec_type === "audio"),
    );
    const audio =
      audioTrack >= 0 ? `${audioTrack}:a:0` : `${playlists.length - 1}:a:0?`;
    const output = `media${outputExtension(details)}`;
    const result = await ffmpeg.exec(
      [...args, "-map", "0:v:0?", "-map", audio, "-c", "copy", output],
      -1,
      { signal: downloadSignal },
    );
    if (result !== 0) {
      throw new Error(
        "The stream could not be saved as MP4. Its format may be unsupported.",
      );
    }
    const data = await ffmpeg.readFile(output, "binary", {
      signal: downloadSignal,
    });
    if (!(data instanceof Uint8Array)) {
      throw new Error("The converter did not return a video.");
    }
    const blob = new Blob([data as Uint8Array<ArrayBuffer>], {
      type: output.endsWith(".m4a") ? "audio/mp4" : "video/mp4",
    });
    return { blob, details };
  } finally {
    controller.abort();
    ffmpeg.terminate();
  }
}
