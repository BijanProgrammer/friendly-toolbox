export type MediaDetails = {
  duration?: number;
  video?: boolean;
  audio?: boolean;
  width?: number;
  height?: number;
  fps?: number;
  audioBitrate?: number;
  sampleRate?: number;
  channels?: number;
  peakBitrate?: number;
  mime?: string;
};

const extensions =
  /\.(?:mp4|webm|mov|m4v|ogv|mkv|avi|mpg|mpeg|wmv|ts|m4a|mp3|aac|ogg|opus|flac|wav|weba|m3u8)$/i;

const containerExtensions: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/x-matroska": ".mkv",
  "video/x-msvideo": ".avi",
  "video/mpeg": ".mpeg",
  "video/mp2t": ".ts",
  "video/ogg": ".ogv",
  "audio/webm": ".webm",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/aac": ".aac",
  "audio/ogg": ".ogg",
  "audio/flac": ".flac",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
};

export function fileExtension(basename: string, mime?: string) {
  const suffix = basename.match(extensions)?.[0].toLowerCase();
  return suffix && suffix !== ".m3u8"
    ? suffix
    : containerExtensions[mime?.split(";")[0].trim().toLowerCase() ?? ""];
}

export function outputExtension(details?: MediaDetails) {
  return details?.audio && details.video === false ? ".m4a" : ".mp4";
}

export function mediaFilename(name: string, suffix?: string) {
  const stem = suffix ? name.replace(extensions, "") : name;
  const sanitized = stem
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Remove control characters from download filenames.
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .slice(0, 120)
    .trim()
    .replace(/^[.]+|[. ]+$/g, "");
  const safe = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(sanitized)
    ? `_${sanitized}`
    : sanitized;
  return (safe || "Media") + (suffix ?? "");
}

export function mediaLabels(details: MediaDetails = {}) {
  const {
    video,
    audio,
    width,
    height,
    fps,
    audioBitrate,
    sampleRate,
    channels,
    peakBitrate,
  } = details;
  const tracks =
    video && audio
      ? "Video + audio"
      : video && audio === false
        ? "Video only"
        : audio && video === false
          ? "Audio only"
          : video
            ? "Video · audio unknown"
            : audio
              ? "Audio · video unknown"
              : "Tracks unknown";
  const quality: string[] = [];
  if (height) {
    quality.push(
      `${width ? `${width}×${height}` : `${height}p`}${fps ? ` at ${Math.round(fps * 100) / 100} fps` : ""}`,
    );
  }
  const sound = [
    audioBitrate && `${Math.round(audioBitrate / 1000)} kbps`,
    sampleRate && `${sampleRate / 1000} kHz`,
    channels && `${channels} ch`,
  ].filter(Boolean);
  if (sound.length) {
    quality.push(`Audio ${sound.join(" / ")}`);
  }
  if (peakBitrate) {
    quality.push(`${Math.round(peakBitrate / 1000)} kbps peak`);
  }
  if (!height && !peakBitrate && !sound.length) {
    quality.push("Quality unknown");
  }
  return { tracks, quality };
}

export function describeMedia(details: MediaDetails = {}) {
  const { tracks, quality } = mediaLabels(details);
  return [tracks, ...quality].join(" · ");
}
