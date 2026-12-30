const chunkSize = 4 * 1024 * 1024;

function request(
  url: URL,
  range: string,
  signal: AbortSignal,
  validator?: string,
) {
  const headers = new Headers({ Range: range });
  if (validator) {
    headers.set("If-Range", validator);
  }
  return fetch(url.href, { headers, credentials: "include", signal });
}

export async function inspectDirect(url: URL, signal: AbortSignal) {
  const limit = 2 * 1024 * 1024;
  const response = await request(url, `bytes=0-${limit - 1}`, signal);
  const mime = response.headers.get("Content-Type") ?? undefined;
  const reader = response.body?.getReader();
  if (!reader) {
    return { mime, bytes: new Uint8Array() };
  }
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    if (!response.ok) {
      throw new Error(`The media server returned HTTP ${response.status}.`);
    }
    while (length < limit) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      const chunk = value.subarray(0, limit - length);
      bytes.set(chunk, length);
      length += chunk.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return { mime, bytes: bytes.subarray(0, length) };
}

export async function downloadInRanges(
  url: URL,
  onProgress: (message: string) => void,
  signal: AbortSignal,
): Promise<{ mime?: string; file?: File; cleanup?: () => Promise<void> }> {
  let mime: string | undefined;
  let cleanup: (() => Promise<void>) | undefined;
  try {
    const response = await request(url, "bytes=0-0", signal);
    mime = response.headers.get("Content-Type") ?? undefined;
    const match = response.headers
      .get("Content-Range")
      ?.match(/^bytes 0-0\/(\d+)$/i);
    const total = Number(match?.[1]);
    const etag = response.headers.get("ETag");
    const validator = etag?.startsWith('"')
      ? etag
      : response.headers.get("Last-Modified");
    await response.body?.cancel();
    if (
      response.status !== 206 ||
      !Number.isSafeInteger(total) ||
      total < 4 * chunkSize ||
      !validator
    ) {
      return { mime };
    }

    const folder = await navigator.storage.getDirectory();
    const temporaryName = `video-downloader-${crypto.randomUUID()}.part`;
    const handle = await folder.getFileHandle(temporaryName, { create: true });
    cleanup = () => folder.removeEntry(temporaryName);
    const writer = await handle.createWritable();
    const controller = new AbortController();
    const transferSignal = AbortSignal.any([signal, controller.signal]);
    let offset = 0;
    let received = 0;
    const started = performance.now();
    const workers = Array.from(
      { length: Math.min(12, Math.ceil(total / chunkSize)) },
      async () => {
        while (offset < total) {
          const first = offset;
          const last = Math.min(first + chunkSize, total) - 1;
          offset = last + 1;
          transferSignal.throwIfAborted();
          const part = await request(
            url,
            `bytes=${first}-${last}`,
            transferSignal,
            validator,
          );
          if (
            part.status !== 206 ||
            part.headers.get("Content-Range")?.toLowerCase() !==
              `bytes ${first}-${last}/${total}`
          ) {
            await part.body?.cancel();
            throw new Error(
              "The server did not return the requested byte range.",
            );
          }
          const data = await part.arrayBuffer();
          if (data.byteLength !== last - first + 1) {
            throw new Error("Incomplete byte range.");
          }
          await writer.write({ type: "write", position: first, data });
          received += data.byteLength;
          const rate =
            received / Math.max(100, performance.now() - started) / 1000;
          onProgress(
            `Downloading ${(received / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB · ${rate.toFixed(1)} MB/s`,
          );
        }
      },
    );
    try {
      await Promise.all(workers);
      signal.throwIfAborted();
      await writer.close();
    } catch (error) {
      controller.abort();
      await Promise.allSettled(workers);
      await writer.abort().catch(() => undefined);
      throw error;
    }
    const file = await handle.getFile();
    if (signal.aborted || file.size !== total) {
      await cleanup();
      signal.throwIfAborted();
      return { mime };
    }
    return { file, mime, cleanup };
  } catch {
    await cleanup?.().catch(() => undefined);
    signal.throwIfAborted();
    return { mime };
  }
}
