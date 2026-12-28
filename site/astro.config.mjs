// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import starlightLlmsTxt from "starlight-llms-txt";

// Page views: GoatCounter, cookieless, so no consent banner (hq policies/project_standards.md). Only in the
// GitHub Actions build that publishes the site, so local builds and previews aren't counted.
const goatcounterHead =
  process.env.GITHUB_ACTIONS === "true"
    ? [
        {
          tag: /** @type {const} */ ("script"),
          attrs: {
            "data-goatcounter": "https://signalk-delta-squelch.goatcounter.com/count",
            async: true,
            src: "//gc.zgo.at/count.js",
          },
        },
      ]
    : [];

// https://astro.build/config
export default defineConfig({
  site: "https://signalk-delta-squelch.rhizomatics.org.uk",
  integrations: [
    starlight({
      title: "Delta Squelch for SignalK",
      description:
        "Clean up noisy SignalK path deltas by rounding to sensor's real precision and throttling insignificant or unchanging deltas.",
      favicon: "/favicon.png",
      head: goatcounterHead,
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/rhizomatics/signalk-delta-squelch-plugin",
        },
      ],
      // The single page is generated from ../README.md by scripts/sync-docs.mjs; its sections appear in the
      // right-hand "On this page" table of contents.
      sidebar: [{ label: "Overview", link: "/" }],
      // llms.txt and llms-full.txt for agents helping users (hq policies/branding.md)
      plugins: [starlightLlmsTxt({ minify: { whitespace: false } })],
    }),
  ],
});
