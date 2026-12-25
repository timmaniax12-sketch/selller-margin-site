/* FeeAndNet — first-party visitor analytics.
   Stores an anonymous visitor id in localStorage and a session id in sessionStorage.
   No cookies, no cross-site tracking, calculator inputs are never sent.
   Owner opt-out: open any page once with ?exclude_analytics=1 (restore with ?exclude_analytics=0). */
(() => {
  const EXCLUDE_KEY = 'fan_exclude_analytics';

  try {
    const mode = new URLSearchParams(location.search).get('exclude_analytics');
    if (mode === '1') localStorage.setItem(EXCLUDE_KEY, 'yes');
    if (mode === '0') localStorage.removeItem(EXCLUDE_KEY);
  } catch {}

  if (location.pathname.startsWith('/admin')) return;

  /* Automated / headless browsers never take part in the numbers. */
  const automatedBrowser = (() => {
    try {
      if (navigator.webdriver === true) return true;
      if (/HeadlessChrome|PhantomJS|SlimerJS|Playwright|Puppeteer|Selenium/i.test(navigator.userAgent || '')) return true;
      if (window.callPhantom || window._phantom || window.__nightmare) return true;
      if (document.documentElement && document.documentElement.getAttribute('webdriver')) return true;
    } catch {}
    return false;
  })();
  if (automatedBrowser) return;

  /* ---------- cumulative view counter (public, read-only) ----------
     Runs for every reader, including the owner preview and visitors with DNT/GPC on:
     it only reads a total. It never stores anything. */
  const normalizePath = (raw) => {
    let p = String(raw || '/').split('#')[0].split('?')[0];
    if (!p.startsWith('/')) p = '/' + p;
    p = p.replace(/\/index\.html?$/i, '/').replace(/\.html?$/i, '');
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return p || '/';
  };
  const pagePath = normalizePath(location.pathname);
  const isArticle = /^\/posts\/[^/]+$/.test(pagePath);
  const viewLabel = (n) => `${Number(n).toLocaleString('en-US')} ${Number(n) === 1 ? 'view' : 'views'}`;
  const EYE_ICON = '<svg class="view-count-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  let viewsSeen = -1;
  let applyViews = null;

  const mountArticleViews = () => {
    const meta = document.querySelector('.page-head .meta');
    if (!meta || meta.querySelector('.view-count')) return;
    const badge = document.createElement('span');
    badge.className = 'view-count';
    badge.innerHTML = `${EYE_ICON}<span class="view-count-num">–</span>`;
    meta.appendChild(document.createTextNode(' · '));
    meta.appendChild(badge);
    const num = badge.querySelector('.view-count-num');
    applyViews = (value) => {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0 || n < viewsSeen) return;
      viewsSeen = n;
      num.textContent = viewLabel(n);
      badge.title = `${viewLabel(n)} on this guide`;
    };
  };

  const mountCardViews = () => {
    const cards = document.querySelectorAll('a.post-card[href]');
    if (!cards.length) return;
    fetch('/api/views', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const map = data && data.views;
        if (!map) return;
        cards.forEach((card) => {
          let key;
          try { key = normalizePath(new URL(card.getAttribute('href'), location.origin).pathname); } catch { return; }
          const n = Number(map[key]);
          if (!Number.isFinite(n) || n <= 0) return;
          const meta = card.querySelector('.meta');
          if (!meta || meta.querySelector('.view-count')) return;
          const badge = document.createElement('span');
          badge.className = 'view-count';
          badge.innerHTML = `${EYE_ICON}<span class="view-count-num">${viewLabel(n)}</span>`;
          meta.appendChild(document.createTextNode(' · '));
          meta.appendChild(badge);
        });
      })
      .catch(() => {});
  };

  if (isArticle) {
    mountArticleViews();
    fetch(`/api/views?path=${encodeURIComponent(pagePath)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data && typeof data.views === 'number') applyViews?.(data.views); })
      .catch(() => {});
  } else {
    mountCardViews();
  }

  const excluded = (() => {
    try { return localStorage.getItem(EXCLUDE_KEY) === 'yes'; } catch { return false; }
  })();
  if (excluded) return;

  if (navigator.globalPrivacyControl === true) return;
  const dnt = navigator.doNotTrack || window.doNotTrack || navigator.msDoNotTrack;
  if (dnt === '1' || dnt === 'yes') return;

  /* Chrome 사전 렌더링(prefetch/prerender)은 사용자가 실제로 열지 않은 페이지다.
     prerendering 중에는 아무것도 보내지 않고, 실제로 열린 뒤에 시작한다. */
  const startTracking = () => {
  const makeId = () => (crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now()}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`);

  const getId = (key, storage) => {
    let v = null;
    try { v = storage.getItem(key); } catch { return null; }
    if (!v || !/^[a-zA-Z0-9_-]{12,80}$/.test(v)) {
      v = makeId();
      try { storage.setItem(key, v); } catch { return null; }
    }
    return v;
  };

  const visitorId = getId('fan_visitor', localStorage);
  const sessionId = getId('fan_session', sessionStorage);
  if (!visitorId || !sessionId) return;

  const title = document.title;
  const category = document.querySelector('[data-analytics-category]')?.getAttribute('data-analytics-category') || '';
  const device = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 'mobile' : 'desktop';
  const referrerHost = (() => {
    try { return document.referrer ? new URL(document.referrer).hostname : ''; } catch { return ''; }
  })();

  let activeSeconds = 0;
  let lastTick = Date.now();

  const send = (event, beacon = false) => {
    const body = JSON.stringify({
      ...event,
      path: location.pathname,
      title,
      category,
      visitorId,
      sessionId,
      device,
      referrerHost
    });
    if (beacon && navigator.sendBeacon) {
      try { navigator.sendBeacon('/api/track', new Blob([body], { type: 'application/json' })); return Promise.resolve(null); } catch {}
    }
    return fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  };

  /* The pageview response carries the cumulative count of this path, written after this
     visit was stored, so the badge shows the number including the reader's own view. */
  send({ type: 'pageview' }).then((res) => {
    if (res && typeof res.views === 'number') applyViews?.(res.views);
  }).catch(() => {});

  const tick = () => {
    const now = Date.now();
    if (!document.hidden && document.hasFocus()) activeSeconds += Math.min(15, Math.round((now - lastTick) / 1000));
    lastTick = now;
  };

  setInterval(() => {
    tick();
    if (activeSeconds > 0) {
      send({ type: 'heartbeat', durationSeconds: activeSeconds });
      activeSeconds = 0;
    }
  }, 15000);

  document.addEventListener('visibilitychange', () => {
    tick();
    if (document.hidden && activeSeconds > 0) {
      send({ type: 'heartbeat', durationSeconds: activeSeconds }, true);
      activeSeconds = 0;
    }
    lastTick = Date.now();
  });

  window.addEventListener('pagehide', () => {
    tick();
    if (activeSeconds > 0) send({ type: 'heartbeat', durationSeconds: activeSeconds }, true);
  });

  /* clicks and calculator use */
  const CALC_LABELS = {
    etsy: 'Etsy fees',
    fba: 'FBA vs Shopify',
    reverse: 'PayPal & Stripe',
    tiktok: 'TikTok Shop',
    tax: '1099 tax'
  };
  const calcName = (el) => {
    const tagged = el.closest ? el.closest('[data-calc-track]') : null;
    if (tagged) return tagged.getAttribute('data-calc-track');
    const tab = el.closest ? el.closest('.tab[data-tab], [data-goto-tab]') : null;
    if (tab) {
      const key = tab.getAttribute('data-tab') || tab.getAttribute('data-goto-tab');
      return CALC_LABELS[key] || key;
    }
    return null;
  };

  const calcSeen = new Set();
  const trackCalc = (name) => {
    const t = String(name || '').trim();
    if (!t || calcSeen.has(t)) return;
    calcSeen.add(t);
    send({ type: 'calculator', target: t.slice(0, 100) });
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest ? e.target.closest('a,button') : null;
    if (!el) return;
    const target = el.getAttribute('href') || (el.textContent || '').trim().slice(0, 120);
    if (target) send({ type: 'click', target: String(target).slice(0, 300) });
    const calc = calcName(el);
    if (calc) trackCalc(calc);
  });

  /* 탭을 누르지 않고 바로 입력만 해도 계산기 사용으로 한 번 기록 */
  document.addEventListener('input', (e) => {
    if (!e.target.closest || !e.target.closest('#calculators')) return;
    const tab = document.querySelector('#calculators .tab.is-active[data-tab]');
    trackCalc(calcName(tab) || 'Calculator');
  });

  /* internal search (live filter on /posts/) */
  document.querySelectorAll('input[type="search"], [data-site-search] input').forEach((input) => {
    let timer = null;
    let last = '';
    const report = () => {
      const query = (input.value || '').trim();
      if (query.length < 2 || query === last) return;
      last = query;
      send({ type: 'search', query });
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(report, 1200);
    });
    input.addEventListener('change', report);
    const form = input.form;
    if (form) form.addEventListener('submit', () => { clearTimeout(timer); report(); });
  });
  };

  if (document.prerendering) {
    document.addEventListener('prerenderingchange', () => { if (!document.prerendering) startTracking(); }, { once: true });
  } else {
    startTracking();
  }
})();
