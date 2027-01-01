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
  const home = getPublicPageSeo("/");
  const about = getPublicPageSeo("/about-us");
  assert.notEqual(home.title, about.title);
  assert.notEqual(home.description, about.description);
  for (const page of [home, about]) {
    assert.match(page.title, /Nikola/);
    assert.match(page.title, /Nigeria/);
    assert.match(page.description, /Nigeria/);
  }
  assert.equal(getPublicPageSeo("/about-us/").canonical, "https://nikola.name.ng/about-us");
});

test("initial HTML title and description match homepage metadata without a shared canonical", () => {
  const home = getPublicPageSeo("/");
  const shell = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(shell.includes(`<title>${home.title.replaceAll("&", "&amp;")}</title>`));
  assert.ok(shell.includes(`<meta name="description" content="${home.description}"`));
  assert.doesNotMatch(shell, /rel="canonical"/);
});

test("WebSite site-name metadata is only defined for the canonical home page", () => {
  assert.deepEqual(getPublicPageSeo("/").website, {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Nikola",
    url: "https://nikola.name.ng/",
  });
  assert.equal(getPublicPageSeo("/about-us").website, undefined);
  const shell = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(shell, /application\/ld\+json/);
});

test("unrelated app, protected and unknown routes never receive homepage canonical or site-name metadata", () => {
  for (const path of ["/login", "/profile", "/platform-owner", "/admin-dashboard", "/super-admin-dashboard", "/delete-account", "/history", "/r/code", "/nonexistent", "/constructor"]) {
    assert.equal(getPublicPageSeo(path), null);
  }
});
