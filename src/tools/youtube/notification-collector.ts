import { renderedText, sleep } from "@/utils/dom";

const collectEvent = "friendly-toolbox:collect-youtube-notifications";
const notificationSelector = "ytd-notification-renderer";

export const youtubeNotificationCollector = () => {
  document.dispatchEvent(new Event(collectEvent));
};

export const listenForNotificationCollection = () => {
  let collecting = false;
  document.addEventListener(collectEvent, async () => {
    if (collecting) {
      return;
    }
    collecting = true;
    try {
      await collectNotifications();
    } finally {
      collecting = false;
    }
  });
};

// YouTube exposes the notification ID and read state only in the page world.
type NotificationRow = HTMLElement & {
  data?: {
    notificationId?: string;
    shortMessage?: { runs?: { text: string }[] };
    sentTimeText?: { simpleText?: string };
    read?: boolean;
  };
};

type CollectedNotification = {
  id?: string;
  message: string;
  sentTime?: string;
  url?: string;
  read?: boolean;
};

const findScrollableAncestor = (
  row: HTMLElement | undefined,
  menu: HTMLElement,
) => {
  let ancestor = row?.parentElement;
  while (ancestor && ancestor !== menu) {
    if (
      ancestor.scrollHeight > ancestor.clientHeight &&
      /auto|scroll/.test(getComputedStyle(ancestor).overflowY)
    ) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
};

const collectNotifications = async () => {
  const findMenu = () =>
    [
      ...document.querySelectorAll<HTMLElement>("ytd-multi-page-menu-renderer"),
    ].find(
      (el) =>
        el.getClientRects().length && el.querySelector(notificationSelector),
    );
  let menu = findMenu();
  if (!menu) {
    document
      .querySelector<HTMLButtonElement>(
        "ytd-notification-topbar-button-renderer button",
      )
      ?.click();
  }
  console.log("Waiting for notifications. Open the bell if it stays closed.");
  menu ??= findMenu();
  for (let i = 0; i < 60 && !menu; i++) {
    await sleep(250);
    menu = findMenu();
  }
  if (!menu) {
    alert(
      "Open the YouTube bell menu and try again. No notifications were visible.",
    );
    return;
  }

  const results = new Map<string, CollectedNotification>();
  let menuRevision = 0;
  const observer = new MutationObserver(() => menuRevision++);
  observer.observe(menu, { childList: true, subtree: true });

  let status = "Reached scroll limit";
  let roundsWithoutNewNotifications = 0;
  try {
    for (let step = 0; step < 200; step++) {
      if (!menu.isConnected || !menu.getClientRects().length) {
        status = "Menu closed";
        break;
      }
      const previousCount = results.size;
      const rows = [
        ...menu.querySelectorAll<NotificationRow>(notificationSelector),
      ];
      for (const row of rows) {
        const data = row.data;
        const id = data?.notificationId;
        const messageElement = row.querySelector<HTMLElement>("#message");
        const timeElement = row.querySelector<HTMLElement>("#sent-time");
        const message =
          (messageElement && renderedText(messageElement).trim()) ||
          data?.shortMessage?.runs?.map((run) => run.text).join("") ||
          renderedText(row).trim();
        const sentTime =
          (timeElement && renderedText(timeElement).trim()) ||
          data?.sentTimeText?.simpleText;
        const url = row.querySelector<HTMLAnchorElement>("a[href]")?.href;
        if (!id && !message && !url) {
          continue;
        }
        const key = id || JSON.stringify([message, sentTime, url]);
        if (!results.has(key)) {
          results.set(key, { id, message, sentTime, url, read: data?.read });
        }
      }

      console.log(`Collected ${results.size} unique notifications`);
      roundsWithoutNewNotifications =
        results.size === previousCount ? roundsWithoutNewNotifications + 1 : 0;
      if (roundsWithoutNewNotifications >= 5) {
        status = "Five scrolls without new notifications";
        break;
      }

      const lastRow = rows.at(-1);
      const pane = findScrollableAncestor(lastRow, menu);
      const revisionBeforeScroll = menuRevision;
      if (pane) {
        pane.scrollTop = Math.max(
          0,
          pane.scrollHeight - pane.clientHeight - 250,
        );
        await sleep(150);
        pane.scrollTop = pane.scrollHeight;
      } else {
        lastRow?.scrollIntoView({ block: "end" });
      }

      await sleep(900);
      for (let i = 0; i < 15 && menuRevision === revisionBeforeScroll; i++) {
        await sleep(200);
      }
    }
  } finally {
    observer.disconnect();
    console.log(status, results.size);
    if (results.size) {
      const file = {
        status,
        count: results.size,
        notifications: [...results.values()],
      };
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }),
      );
      link.download = `notifications-${Date.now()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }
  }
};
