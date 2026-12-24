import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getPublicPageSeo } from "../src/utils/publicPageSeo.js";

test("sitemap contains only known public landing URLs with self-canonicals", () => {
  const sitemap = readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(urls, ["https://nikola.name.ng/", "https://nikola.name.ng/about-us"]);
  for (const url of urls) {
    assert.equal(getPublicPageSeo(new URL(url).pathname).canonical, url);
  }
});

test("robots points to the canonical XML sitemap", () => {
  const robots = readFileSync(new URL("../public/robots.txt", import.meta.url), "utf8");
  assert.match(robots, /^Sitemap: https:\/\/nikola\.name\.ng\/sitemap\.xml$/m);
});

test("about metadata is unique and trailing slash uses the same canonical", () => {
  assert.notEqual(getPublicPageSeo("/").title, getPublicPageSeo("/about-us").title);
  assert.equal(getPublicPageSeo("/about-us/").canonical, "https://nikola.name.ng/about-us");
});

test("unrelated app, protected and unknown routes never receive homepage canonical", () => {
  for (const path of ["/login", "/profile", "/platform-owner", "/history", "/r/code", "/nonexistent", "/constructor"]) {
    assert.equal(getPublicPageSeo(path), null);
  }
});
