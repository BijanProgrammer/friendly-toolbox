import { stylelintConfig } from "@codective/standards/stylelint";

import config from "./cs.config.mts";

const shared = stylelintConfig(config);

export default {
  ...shared,
  overrides: [
    ...(shared.overrides ?? []),
    {
      files: [
        "src/assets/base.css",
        "src/entrypoints/saved-videos/style.css",
        "src/assets/visited-already.css",
      ],
      rules: {
        "function-disallowed-list": shared.rules[
          "function-disallowed-list"
        ].filter((name) => name !== "hsl"),
      },
    },
    {
      files: ["src/assets/visited-already.css"],
      // These selectors belong to the sites receiving the content script.
      rules: { "selector-id-pattern": null, "selector-class-pattern": null },
    },
  ],
};
