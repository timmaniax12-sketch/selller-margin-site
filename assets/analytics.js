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

  const excluded = (() => {
    try { return localStorage.getItem(EXCLUDE_KEY) === 'yes'; } catch { return false; }
  })();
  if (excluded) return;

  if (navigator.globalPrivacyControl === true) return;
  const dnt = navigator.doNotTrack || window.doNotTrack || navigator.msDoNotTrack;
  if (dnt === '1' || dnt === 'yes') return;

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
      try { navigator.sendBeacon('/api/track', new Blob([body], { type: 'application/json' })); return; } catch {}
    }
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true
    }).catch(() => {});
  };

  send({ type: 'pageview' });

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

  document.addEventListener('click', (e) => {
    const el = e.target.closest ? e.target.closest('a,button') : null;
    if (!el) return;
    const target = el.getAttribute('href') || (el.textContent || '').trim().slice(0, 120);
    if (target) send({ type: 'click', target: String(target).slice(0, 300) });
    const calc = calcName(el);
    if (calc) send({ type: 'calculator', target: String(calc).slice(0, 100) });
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
})();
