import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { routeMeta, defaultMeta, SITE_URL } from "@/lib/route-meta";

function setMetaTag(attr: "name" | "property", key: string, content: string) {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function setCanonical(href: string) {
  let el = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", "canonical");
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
}

/** Mounted once near the root. The landing page ("/") already ships correct
 * tags in the prerendered static HTML (see scripts/prerender.mjs) for
 * crawlers that don't execute JS; this component keeps the document head
 * correct for every route during normal client-side navigation, which
 * matters for browser tab titles, bookmarking, and any crawler that does
 * run JS. */
export function SeoManager() {
  const location = useLocation();

  useEffect(() => {
    const meta = routeMeta[location.pathname] ?? defaultMeta;
    const canonicalUrl = `${SITE_URL}${meta.path}`;

    document.title = meta.title;
    setMetaTag("name", "description", meta.description);
    setMetaTag("property", "og:title", meta.title);
    setMetaTag("property", "og:description", meta.description);
    setMetaTag("property", "og:url", canonicalUrl);
    setMetaTag("name", "twitter:title", meta.title);
    setMetaTag("name", "twitter:description", meta.description);
    setCanonical(canonicalUrl);
  }, [location.pathname]);

  return null;
}
