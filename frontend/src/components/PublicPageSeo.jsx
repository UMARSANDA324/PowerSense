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

    return () => {
      canonical.remove();
      document.title = initialTitle;
      if (description && initialDescription !== undefined) {
        description.content = initialDescription;
      }
    };
  }, [pathname]);

  return null;
}
