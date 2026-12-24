const SITE_ORIGIN = "https://nikola.name.ng";

const pages = {
  "/": {
    title: "Nikola | Electricity Monitoring & Grid Intelligence",
    description: "Monitor electricity supply, feeder status and outage information with Nikola, a grid intelligence platform.",
  },
  "/about-us": {
    title: "About Nikola | Electricity Monitoring & Grid Intelligence",
    description: "Learn how Nikola helps communities monitor electricity supply, report grid issues and receive outage alerts.",
  },
};

export function getPublicPageSeo(pathname) {
  const path = pathname.replace(/\/+$/, "") || "/";
  const page = Object.hasOwn(pages, path) ? pages[path] : null;
  return page ? { ...page, canonical: SITE_ORIGIN + path } : null;
}
