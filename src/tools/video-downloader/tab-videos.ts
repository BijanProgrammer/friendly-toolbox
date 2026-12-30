import type { FrameVideos } from "./discovery";

type VideoFrame = FrameVideos & { frameId: number; parentFrameId: number };

export function orderedPlayers(frames: VideoFrame[]) {
  const children = new Map<number, VideoFrame[]>();
  for (const frame of frames) {
    const siblings = children.get(frame.parentFrameId) ?? [];
    siblings.push(frame);
    children.set(frame.parentFrameId, siblings);
  }
  const visited = new Set<number>();
  function walk(
    frame: VideoFrame,
  ): { frame: VideoFrame; video: FrameVideos["videos"][number] }[] {
    if (visited.has(frame.frameId)) {
      return [];
    }
    visited.add(frame.frameId);
    const slots = new Map(frame.frameSlots);
    const entries = [
      ...frame.videos.map((video) => ({
        order: video.order ?? Infinity,
        players: [{ frame, video }],
      })),
      ...(children.get(frame.frameId) ?? []).map((child) => ({
        order: slots.get(child.indexInParent ?? -1) ?? Infinity,
        players: walk(child),
      })),
    ];
    return entries
      .sort((a, b) => a.order - b.order)
      .flatMap(({ players }) => players);
  }
  return [...(children.get(-1) ?? []), ...frames].flatMap(walk);
}

export async function scanVideoTab(tabId: number): Promise<VideoFrame[]> {
  const frames = await browser.webNavigation.getAllFrames({ tabId });
  const results = await Promise.allSettled(
    (frames ?? []).map(async ({ frameId, parentFrameId }) => {
      const videos = (await browser.tabs.sendMessage(
        tabId,
        { type: "find-videos" },
        { frameId },
      )) as FrameVideos | undefined;
      if (videos) {
        return { frameId, parentFrameId, ...videos };
      }
    }),
  );
  return results.flatMap((result) =>
    result.status === "fulfilled" && result.value ? [result.value] : [],
  );
}

export async function captureVideoTab(tabId: number) {
  const frames = await scanVideoTab(tabId);
  if (frames.length) {
    await browser.storage.session.set({ [snapshotKey(tabId)]: frames });
  }
}

export async function readVideoSnapshot(
  tabId: number,
): Promise<VideoFrame[] | undefined> {
  const key = snapshotKey(tabId);
  const { [key]: frames } = await browser.storage.session.get(key);
  if (frames) {
    await browser.storage.session.remove(key);
  }
  return frames as VideoFrame[] | undefined;
}

function snapshotKey(tabId: number) {
  return `video-snapshot-${tabId}`;
}
