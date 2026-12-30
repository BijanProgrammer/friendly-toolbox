export type MediaFormat = "file" | "hls" | "dash";

export function mediaUrl(value: string, base?: string): URL | undefined {
  if (!value.trim()) {
    return;
  }
  try {
    const url = new URL(value, base);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url;
    }
  } catch {
    // A media element may have no source yet.
  }
}

export function manifestFormat(
  url: URL,
  contentType = "",
): MediaFormat | undefined {
  if (/\.m3u8$/i.test(url.pathname) || /mpegurl/i.test(contentType)) {
    return "hls";
  }
  if (/\.mpd$/i.test(url.pathname) || /dash\+xml/i.test(contentType)) {
    return "dash";
  }
}

export function mediaName(url: URL): string {
  const basename = url.pathname.split("/").pop() ?? "";
  try {
    return decodeURIComponent(basename);
  } catch {
    return basename;
  }
}
