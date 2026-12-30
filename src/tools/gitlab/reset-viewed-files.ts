function getMergeRequestPath(url: URL): string | undefined {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return;
  }

  return url.pathname.match(
    /^(\/(?:[^/]+\/){2,}-\/merge_requests\/[0-9]+)\/diffs\/?$/,
  )?.[1];
}

export const isGitLabChangesPage = (url: URL) =>
  getMergeRequestPath(url) !== undefined;

export const gitlabResetViewedFiles = () => {
  const mrPath = getMergeRequestPath(new URL(window.location.href));
  if (!mrPath) {
    return;
  }

  window.localStorage.removeItem(`code-review-${mrPath}`);
  window.localStorage.removeItem(`${mrPath}-file-reviews`);
  window.location.reload();
};
