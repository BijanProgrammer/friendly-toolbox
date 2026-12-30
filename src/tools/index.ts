import { freelancingWordpless } from "./freelancing/wordpless";
import { generalCopyThat } from "./general/copy-that";
import { generalLinkGrabber } from "./general/link-grabber";
import { reactInspector } from "./general/react-inspector";
import { generalSmoothScroll } from "./general/smooth-scroll";
import { gitlabResetViewedFiles } from "./gitlab/reset-viewed-files";
import { govWorkHard } from "./gov/work-hard";
import { gptFlip } from "./gpt/flip";
import { linkedinConnector } from "./linkedin/connector";
import { snappfoodImageVisibler } from "./snappfood/image-visibler";
import { telewebionAsFastAsNeeded } from "./telewebion/as-fast-as-needed";
import { wikipediaGiveMeTheNames } from "./wikipedia/give-me-the-names";
import { youtubeAsFastAsNeeded } from "./youtube/as-fast-as-needed";
import { youtubeNotInterestor } from "./youtube/not-interestor";
import { youtubeNotificationCollector } from "./youtube/notification-collector";
import { youtubeSaver } from "./youtube/saver";
import { youtubeSorryButNotSorry } from "./youtube/sorry-but-not-sorry";

type Tool = () => void | Promise<void>;

/** Tools triggered by the popup or a keyboard shortcut. */
export const tools: Record<string, Tool> = {
  reactInspector,
  generalCopyThat,
  generalSmoothScroll,
  govWorkHard,
  gitlabResetViewedFiles,
  gptFlip,
  linkedinConnector,
  snappfoodImageVisibler,
  wikipediaGiveMeTheNames,
  youtubeNotInterestor,
  youtubeSorryButNotSorry,
  youtubeNotificationCollector,
  youtubeSaver,
};

/** Tools that start on their own when a page loads. */
export const autoActivatedTools: Tool[] = [
  generalLinkGrabber,
  freelancingWordpless,
  youtubeAsFastAsNeeded,
  telewebionAsFastAsNeeded,
];
