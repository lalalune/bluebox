const NEVER_OPENED = new Set(["javascript:", "data:", "blob:", "file:", "vbscript:", "about:"]);

export function leaveTo(address: string): string {
  const url = URL.canParse(address, window.location.href) ? new URL(address, window.location.href) : undefined;
  if (url === undefined || NEVER_OPENED.has(url.protocol)) {
    return "We could not open the next page.";
  }
  window.location.assign(url.href);
  return "";
}

const OUR_PAGES = /^\/(?:voice|create|calls|dashboard|plans|keys|account|billing|desk|prices|approve\/[A-Za-z0-9_-]{1,128}|mac\/[0-9a-f]{64})$/;

export function nextPage(raw: string | null): string {
  const url = raw !== null && URL.canParse(raw, window.location.origin) ? new URL(raw, window.location.origin) : undefined;
  return url?.origin === window.location.origin && OUR_PAGES.test(url.pathname) ? `${url.pathname}${url.search}` : "/dashboard";
}
