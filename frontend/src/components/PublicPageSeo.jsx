import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { getPublicPageSeo } from "../utils/publicPageSeo.js";

/**
 * Vite serves a shared HTML shell for SPA routes. Do not put a static
 * homepage canonical on every route: only canonicalize the known pages.
 */
export default function PublicPageSeo() {
  const { pathname } = useLocation();

  useEffect(() => {
    const seo = getPublicPageSeo(pathname);
    const description = document.head.querySelector('meta[name="description"]');
    const initialTitle = document.title;
    const initialDescription = description?.content;

    if (!seo) return;

    document.title = seo.title;
    if (description) description.content = seo.description;

    const canonical = document.createElement("link");
    canonical.rel = "canonical";
    canonical.href = seo.canonical;
    document.head.appendChild(canonical);

    // Google Search's site-name preference belongs only on the canonical home page.
    // Keep it out of the shared SPA HTML and clean it up on route changes.
    const website = seo.website ? document.createElement("script") : null;
    if (website) {
      website.type = "application/ld+json";
      website.textContent = JSON.stringify(seo.website);
      document.head.appendChild(website);
    }

    return () => {
      canonical.remove();
      website?.remove();
      document.title = initialTitle;
      if (description && initialDescription !== undefined) {
        description.content = initialDescription;
      }
    };
  }, [pathname]);

  return null;
}
