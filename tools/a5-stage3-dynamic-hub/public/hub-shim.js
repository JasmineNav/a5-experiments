(() => {
  'use strict';
  const modeMeta = document.querySelector('meta[name="a5-hub-mode"]');
  const mode = modeMeta?.getAttribute('content') === 'ml' ? 'ml' : 'mh';
  const prefix = `/${mode}`;
  window.__A5_HUB_MODE__ = mode;
  window.__A5_HUB_SELECTED_SESSION_ID__ = null;

  function shouldPrefix(pathname) {
    if (!pathname || !pathname.startsWith('/')) return false;
    if (pathname.startsWith('/api/hub/') || pathname === '/api/hub') return false;
    if (pathname.startsWith('/hub/') || pathname.startsWith('/mh/') || pathname.startsWith('/ml/')) return false;
    return (
      pathname.startsWith('/api/') ||
      pathname.startsWith('/audio/') ||
      pathname.startsWith('/cards/') ||
      pathname.startsWith('/exhibits/') ||
      pathname.startsWith('/public/') ||
      pathname === '/style.css' ||
      pathname === '/admin.js' ||
      pathname === '/mobile.js' ||
      pathname === '/exhibit.js'
    );
  }

  function rewriteUrl(raw) {
    if (typeof raw !== 'string') return raw;
    if (raw.startsWith('/')) {
      return shouldPrefix(raw) ? `${prefix}${raw}` : raw;
    }
    try {
      const u = new URL(raw, window.location.origin);
      if (u.origin === window.location.origin && shouldPrefix(u.pathname)) {
        return `${prefix}${u.pathname}${u.search}${u.hash}`;
      }
    } catch {
      // ignore non-URL strings
    }
    return raw;
  }

  function trackSelectedSession(urlStr) {
    if (typeof urlStr !== 'string') return;
    const m = /\/(?:mh|ml)\/api\/sessions\/([^/?#]+)(?:\/(?:view|admin-detail))?(?:\?|$)/.exec(urlStr);
    if (m && m[1]) {
      try {
        window.__A5_HUB_SELECTED_SESSION_ID__ = decodeURIComponent(m[1]);
      } catch {
        window.__A5_HUB_SELECTED_SESSION_ID__ = m[1];
      }
    }
  }

  const origFetch = window.fetch.bind(window);
  window.fetch = function hubPatchedFetch(input, init) {
    if (typeof input === 'string') {
      const next = rewriteUrl(input);
      trackSelectedSession(next);
      return origFetch(next, init);
    }
    if (input instanceof URL) {
      const next = rewriteUrl(input.href);
      trackSelectedSession(next);
      return origFetch(next, init);
    }
    if (input && typeof input === 'object' && typeof input.url === 'string') {
      const next = rewriteUrl(input.url);
      trackSelectedSession(next);
      if (next !== input.url) {
        return origFetch(new Request(next, input), init);
      }
    }
    return origFetch(input, init);
  };

  if (typeof window.EventSource === 'function') {
    const OrigES = window.EventSource;
    window.EventSource = function hubPatchedEventSource(url, config) {
      const next = rewriteUrl(String(url));
      return config !== undefined ? new OrigES(next, config) : new OrigES(next);
    };
    window.EventSource.prototype = OrigES.prototype;
    window.EventSource.CONNECTING = OrigES.CONNECTING;
    window.EventSource.OPEN = OrigES.OPEN;
    window.EventSource.CLOSED = OrigES.CLOSED;
  }

  function fixAnchor(a) {
    if (!a || typeof a.getAttribute !== 'function') return;
    const href = a.getAttribute('href');
    if (href && shouldPrefix(href)) {
      a.setAttribute('href', `${prefix}${href}`);
    }
  }

  function fixImg(img) {
    if (!img || typeof img.getAttribute !== 'function') return;
    const src = img.getAttribute('src');
    if (src && shouldPrefix(src)) {
      img.setAttribute('src', `${prefix}${src}`);
    }
  }

  document.addEventListener(
    'click',
    (ev) => {
      const a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (a) fixAnchor(a);
    },
    true,
  );

  const observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      if (mut.type === 'attributes') {
        if (mut.target instanceof HTMLAnchorElement) fixAnchor(mut.target);
        else if (mut.target instanceof HTMLImageElement) fixImg(mut.target);
      } else if (mut.type === 'childList') {
        for (const node of mut.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node instanceof HTMLAnchorElement) fixAnchor(node);
          if (node instanceof HTMLImageElement) fixImg(node);
          node.querySelectorAll?.('a[href^="/api/"]').forEach(fixAnchor);
          node.querySelectorAll?.('img[src^="/cards/"], img[src^="/exhibits/"]').forEach(fixImg);
        }
      }
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('a[href^="/api/"]').forEach(fixAnchor);
    document.querySelectorAll('img[src^="/cards/"], img[src^="/exhibits/"]').forEach(fixImg);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['href', 'src'],
    });
  });
})();
