# Nikola public landing-page SEO

Canonical public origin: `https://nikola.name.ng`.

- HTTP and www variants are expected to redirect permanently to the HTTPS apex.
  Do not disable these valid redirects in order to clear Search Console's
  "Page with redirect" category.
- Vite copies `frontend/public/robots.txt` and `frontend/public/sitemap.xml`
  into the production output. The sitemap contains the home and About Nikola
  landing pages; application, sign-in, referral, and protected URLs are not
  submitted. This is not an authorization mechanism or a change to their routing.
- The application adds one self-referencing canonical and page-specific
  metadata on the two landing routes. It removes that canonical when navigating
  to other routes instead of canonicalizing the entire SPA to the home page.

## Verification and rollout

1. Run `npm ci`, `npm run test:seo` and `npm run build` in `frontend`.
2. Verify `dist/robots.txt` and `dist/sitemap.xml` are present.
3. After the existing Render frontend service is deployed, verify both files
   return HTTP 200 with text and XML content respectively, not the SPA HTML
   fallback; verify the final HTTPS URLs return 200.
4. Inspect the rendered home and About pages in Google Search Console's URL
   Inspection tool. Their declared canonicals should match their HTTPS URLs.
5. Submit `https://nikola.name.ng/sitemap.xml` through Search Console and inspect
   example URLs from the redirect report. Intentional redirects do not need
   fixing; unexpected redirects or unindexed destination URLs need separate
   investigation. Indexing and its timing are not guaranteed.
