// Two pages in one bundle: the landing page at / and the app under /app.

import { useEffect, useState, type AnchorHTMLAttributes } from "react";
import { flushSync } from "react-dom";

/** Changes page in place; where the browser can, the old page dissolves into the new. */
export function navigate(to: string) {
  const swap = () =>
    flushSync(() => {
      history.pushState(null, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
      scrollTo(0, 0);
    });
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  // Inside the app the view animates itself; between the site and the app the whole page dissolves.
  const inApp = location.pathname.startsWith("/app") && to.startsWith("/app");
  if (!inApp && doc.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) doc.startViewTransition(swap);
  else swap();
}

export function usePath(): string {
  return useLocation().path;
}

/** The path and query, kept current as the page changes. */
export function useLocation(): { path: string; search: string } {
  const read = () => ({ path: location.pathname, search: location.search });
  const [loc, setLoc] = useState(read);
  useEffect(() => {
    const on = () => setLoc(read());
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  return loc;
}

/** A link inside the site that changes page without a reload. */
export function A(props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      {...props}
      onClick={(e) => {
        props.onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(props.href);
      }}
    />
  );
}
