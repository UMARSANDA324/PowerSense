const SITE_ORIGIN = "https://nikola.name.ng";

const pages = {
  "/": {
    title: "Nikola | Electricity Supply & Feeder Status in Nigeria",
    description: "Nikola helps people in Nigeria check recorded electricity supply, feeder status, outage information and submit fault reports in supported areas.",
    website: {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Nikola",
      url: SITE_ORIGIN + "/",
    },
  },
  "/about-us": {
    title: "About Nikola | Electricity Monitoring Platform in Nigeria",
    description: "Learn how Nikola connects communities and electricity providers in Nigeria with feeder information, fault reporting and outage alerts where coverage is available.",
  },
};

export function getPublicPageSeo(pathname) {
  const path = pathname.replace(/\/+$/, "") || "/";
  const page = Object.hasOwn(pages, path) ? pages[path] : null;
  return page ? { ...page, canonical: SITE_ORIGIN + path } : null;
}
