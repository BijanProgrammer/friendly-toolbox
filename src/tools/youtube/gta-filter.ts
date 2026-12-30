const GTA_TITLE = /gta|grand\s+theft\s+auto/i;
const BLUR_ATTRIBUTE = "data-friendly-toolbox-gta";

const CARD_SELECTOR = [
  "ytd-rich-item-renderer",
  "ytd-video-renderer",
  "ytd-compact-video-renderer",
  "ytd-watch-card-compact-video-renderer",
  "ytd-grid-video-renderer",
  "ytd-playlist-video-renderer",
  "ytd-playlist-panel-video-renderer",
  "ytd-reel-item-renderer",
  "yt-lockup-view-model",
  "ytm-shorts-lockup-view-model",
  "ytm-shorts-lockup-view-model-v2",
  "ytd-video-preview",
  ".ytp-videowall-still",
  ".ytp-ce-video",
  ".ytp-autonav-endscreen-upnext-container",
].join(", ");

const CARD_TITLE_SELECTOR = [
  "#video-title",
  "#video-title-link",
  "ytd-watch-card-compact-video-renderer .title",
  ".yt-lockup-metadata-view-model__title",
  ".ytLockupMetadataViewModelTitle",
  "h3 a[href^='/watch?']",
  "h3 a[href^='/shorts/']",
  ".ytp-videowall-still-info-title",
  ".ytp-ce-video-title",
  ".ytp-autonav-endscreen-upnext-title",
].join(", ");

const getTitle = (element: Element | null) =>
  element?.getAttribute("title")?.trim() ||
  element?.textContent?.trim() ||
  element?.getAttribute("aria-label")?.trim() ||
  "";

const getOutermostCard = (element: Element) => {
  const card = element.closest(CARD_SELECTOR);
  if (!card) {
    return null;
  }

  // Rich-grid items and newer Shorts lockups can wrap another card renderer.
  return (
    card.closest("ytd-rich-item-renderer, ytm-shorts-lockup-view-model-v2") ??
    card
  );
};

const updateCards = (cards: Set<Element>) => {
  for (const card of cards) {
    // YouTube renders the hover player outside its source card. Its media
    // link carries the video's title in both preview layouts.
    const title = card.matches("ytd-video-preview")
      ? (card
          .querySelector(
            "a:is(#media-container-link, .ytdVideoPreviewMediaContainerLink)",
          )
          ?.getAttribute("aria-label") ?? "")
      : getTitle(card.querySelector(CARD_TITLE_SELECTOR));
    card.toggleAttribute(BLUR_ATTRIBUTE, GTA_TITLE.test(title));
  }
};

const collectCards = (root: Element, cards: Set<Element>) => {
  root.querySelectorAll(CARD_SELECTOR).forEach((element) => {
    const card = getOutermostCard(element);
    if (card) {
      cards.add(card);
    }
  });
};

// YouTube moves the player between reels in one layout and marks the active
// reel explicitly in another.
const getActiveReel = () =>
  document
    .querySelector("ytd-shorts #shorts-player")
    ?.closest("ytd-reel-video-renderer") ??
  document.querySelector("ytd-shorts ytd-reel-video-renderer[is-active]");

const getReelTitle = (reel: Element | null) =>
  getTitle(
    reel?.querySelector("yt-shorts-video-title-view-model h1") ??
      reel?.querySelector("h1") ??
      null,
  );

const getNextButton = (reel: Element) => {
  const button = reel
    .closest("ytd-shorts")
    ?.querySelector<HTMLButtonElement>(
      "#navigation-button-down button:not(:disabled):not([aria-disabled='true'])",
    );
  return button?.closest("[hidden]") ? null : button;
};

const createShortsCheck = () => {
  let frame: number | null = null;
  let skipped: { path: string; reel: Element; title: string } | null = null;

  return () => {
    if (!location.pathname.startsWith("/shorts/")) {
      skipped = null;
      return;
    }

    if (frame !== null) {
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = null;
      const path = location.pathname;
      if (!path.startsWith("/shorts/")) {
        return;
      }

      const reel = getActiveReel();
      const title = getReelTitle(reel);
      if (!reel || !title) {
        return;
      }
      if (!GTA_TITLE.test(title)) {
        skipped = null;
        return;
      }

      // The same player can show the outgoing title after the URL changes.
      if (
        skipped?.path === path ||
        (skipped?.reel === reel && skipped.title === title)
      ) {
        return;
      }

      const next = getNextButton(reel);
      if (!next) {
        return;
      }

      const attempt = { path, reel, title };
      const parent = reel.parentElement;
      skipped = attempt;
      next.click();

      // Retry once if YouTube ignored Next and the same Short is still active.
      setTimeout(() => {
        if (
          skipped === attempt &&
          location.pathname === path &&
          getActiveReel() === reel &&
          reel.parentElement === parent &&
          getReelTitle(reel) === title
        ) {
          getNextButton(reel)?.click();
        }
      }, 2_000);
    });
  };
};

export const youtubeGtaFilter = () => {
  const checkShorts = createShortsCheck();
  const cards = new Set<Element>();
  collectCards(document.body, cards);
  updateCards(cards);
  checkShorts();

  new MutationObserver((records) => {
    // Only revisit cards touched by this batch, including recycled cards whose
    // titles changed and cards added by infinite scroll or navigation.
    const changedCards = new Set<Element>();
    for (const { target, addedNodes } of records) {
      const element = target instanceof Element ? target : target.parentElement;
      const card = element && getOutermostCard(element);
      if (card) {
        changedCards.add(card);
      }

      for (const node of addedNodes) {
        if (!(node instanceof Element)) {
          continue;
        }
        const addedCard = getOutermostCard(node);
        if (addedCard) {
          changedCards.add(addedCard);
        }
        collectCards(node, changedCards);
      }
    }

    updateCards(changedCards);
    checkShorts();
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "title",
      "aria-label",
      "href",
      "is-active",
      "disabled",
      "aria-disabled",
      "hidden",
    ],
  });

  document.addEventListener("yt-navigate-finish", checkShorts);
};
