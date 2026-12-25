/* Human-visitor filter (FeeAndNet)
   ─────────────────────────────────────────────────────────────────────────
   Keeps only real people in the first-party analytics that lead to AdSense
   revenue. functions/api/track.js calls botReason() before writing, and any
   request that looks automated is not stored in D1 at all.

   Signals
   - User-Agent: known crawler / script / headless-browser patterns
   - Accept-Language: every browser sends it; a request without it is a script
   - Cloudflare request.cf: asn, asOrganization, country/region/city of cloud
     data centers, verifiedBot

   Lines we do not cross
   - Consumer ISPs (SK Broadband, KT, LG U+, and every home/mobile carrier
     worldwide) are never blocked by any rule here.
   - Networks real people also use (Cloudflare WARP AS13335, Apple iCloud
     Private Relay AS20940, AS15169 which includes Google Fiber) stay out of the
     ASN list.
   - Naver's in-app browser sends "NAVER" in its UA, so only "naverbot" and
     "yeti" are blocked, never "naver" itself.
*/

/* Crawler / script / headless User-Agent patterns.
   A leading/trailing non-letter check is used instead of \b so that real phone
   models such as "CUBOT" are not mistaken for a bot. */
const BOT_UA = new RegExp(
  [
    '(?:^|[^a-z])(?:bot|crawler|spider|slurp|scraper|archiver|monitor)(?:[^a-z]|$)',
    'googlebot', 'bingbot', 'adsbot', 'mediapartners', 'bingpreview',
    'ahrefsbot', 'semrushbot', 'petalbot', 'yandexbot', 'yeti', 'naverbot',
    'duckduckbot', 'applebot', 'bytespider', 'gptbot', 'claudebot', 'oai-searchbot',
    'perplexitybot', 'amazonbot', 'facebookexternalhit', 'twitterbot',
    'kakaotalk-scrap', 'headlesschrome', 'phantomjs', 'slimerjs', 'playwright',
    'puppeteer', 'selenium', 'webdriver', 'curl/', 'wget/', 'python', 'aiohttp',
    'httpx', 'node-fetch', 'axios', 'go-http-client', 'java/', 'okhttp', 'jakarta',
    'postmanruntime', 'insomnia', 'lighthouse', 'pagespeed', 'googleweblight',
    'mj12bot', 'dotbot', 'baiduspider', 'uptimerobot', 'pingdom', 'statuscake',
    'site24x7', 'datadog', 'newrelic', 'zgrab', 'masscan', 'nmap', 'censys', 'expanse',
    /* 2026-12-25 보강: 이름이 'bot'으로 끝나지 않아 경계 검사에 걸리지 않던 크롤러·AI 수집기·도구 */
    'googleother', 'google-inspectiontool', 'google-extended', 'feedfetcher', 'storebot',
    'ccbot', 'duckassistbot', 'seznambot', 'exabot', 'blexbot', 'dataforseobot', 'sogou',
    'meta-externalagent', 'meta-externalfetcher', 'facebookexternalagent',
    'chatgpt-user', 'perplexity-user', 'claude-user', 'claude-searchbot', 'claude-web',
    'anthropic-ai', 'deepseekbot', 'mistralai', 'cohere-ai',
    'linkedinbot', 'redditbot', 'pinterestbot', 'slackbot', 'discordbot',
    'undici', 'scrapy', 'guzzlehttp', 'libwww-perl', 'prefetch proxy'
  ].join('|'),
  'i'
);

/* Cloud / hosting ASNs (server-originated traffic, not readers) */
const HOSTING_ASN = new Set([
  16509, 14618, 8987,            // Amazon / AWS
  396982, 19527,                 // Google Cloud (GCP)
  8075,                          // Microsoft Azure
  31898,                         // Oracle Cloud
  14061,                         // DigitalOcean
  24940, 213230,                 // Hetzner
  16276,                         // OVH
  20473,                         // Vultr
  45102, 37963,                  // Alibaba Cloud
  132203, 45090,                 // Tencent Cloud
  55990, 136907,                 // Huawei Cloud
  54113,                         // Fastly
  60068, 212238,                 // Datacamp / CDN77
  9009, 60781, 30633,            // M247 / Leaseweb
  36352, 40676,                  // ColoCrossing / Psychz
  47583, 26496,                  // Hostinger / GoDaddy
  51167, 197540, 8560, 210644,   // Contabo / netcup / IONOS / Aeza
  49505, 9123,                   // Selectel / TimeWeb
  53667, 29802, 25820, 46844, 62240, // BuyVM / Hivelocity / IT7 / Sharktech / Clouvider
  32244, 26347, 55293, 46606, 19871, 32475, // Liquid Web / DreamHost / A2 / Bluehost / Network Solutions / SingleHop
  63949, 12876, 27357, 25697,        // Linode(Akamai) / Scaleway / Rackspace / UpCloud
  64999                               // IBM Cloud
]);

/* Hosting words in the AS organization name (fallback when ASN is missing) */
const HOSTING_ORG = /(amazon|aws|google cloud|google llc|microsoft|azure|oracle|digitalocean|hetzner|ovh|linode|vultr|choopa|alibaba|aliyun|tencent|huawei|fastly|leaseweb|contabo|m247|colocrossing|psychz|hostinger|godaddy|ionos|netcup|scaleway|upcloud|hivelocity|zenlayer|datacamp|cdn77|selectel|timeweb|aeza|frantech|sharktech|liquid web|dreamhost|a2 hosting|unified layer|bluehost|hostgator|namecheap|cloudways|kamatera|hostwinds|interserver|racknerd|servermania|quadranet|multacom|tzulo|datacenter|data center|hosting|vps|virtual server)/i;

/* Cloud-region cities (country|region|city). Large cities where people live are excluded. */
const DC_CITIES = new Set([
  'us|virginia|ashburn',        // AWS us-east-1
  'us|virginia|boydton',        // Microsoft
  'us|iowa|council bluffs',     // Google
  'us|iowa|altoona',            // Microsoft / Google
  'us|oregon|boardman',         // AWS / Google
  'us|oregon|the dalles',       // Google
  'us|oregon|prineville',       // Facebook/Meta
  'us|oregon|umatilla',         // AWS
  'us|north carolina|forest city', // Google
  'us|north carolina|lenoir',   // Google
  'us|south carolina|moncks corner', // Google
  'us|washington|quincy',       // Microsoft
  'us|washington|moses lake',   // Microsoft
  'us|ohio|new albany',         // Google / AWS
  'us|nebraska|papillion',      // Google
  'us|utah|bluffdale',          // hosting cluster
  'us|texas|midlothian'         // Facebook/Meta
]);

const lower = (v) => String(v || '').toLowerCase().trim();

/**
 * Returns a reason code when the request looks automated, '' when it looks human.
 * The reason is never sent back (so bots get no hint); it is for our own judgement.
 * @param {Request} request
 */
export function botReason(request) {
  const headers = request.headers;
  return classify({
    ua: headers.get('User-Agent') || '',
    language: headers.get('Accept-Language'),
    cf: request.cf || {}
  });
}

/** 테스트에서 request 없이 같은 판정을 돌려볼 수 있는 순수 함수 */
export function classify({ ua = '', language = null, cf = {} }) {
  if (!ua.trim()) return 'no-ua';
  if (BOT_UA.test(ua)) return 'ua';

  /* Browsers always send Accept-Language; a request without it is a script. */
  if (!language || !String(language).trim()) return 'no-language';

  if (cf.verifiedBotCategory) return 'verified-bot';
  if (cf.botManagement && cf.botManagement.verifiedBot === true) return 'verified-bot';

  /* Cloudflare's view of the client connection: request.cf on a Pages Function
     describes the actual visitor, not an intermediate server. */
  const asn = Number(cf.asn);
  if (Number.isFinite(asn) && HOSTING_ASN.has(asn)) return 'hosting-asn';
  const org = String(cf.asOrganization || '');
  if (org && HOSTING_ORG.test(org)) return 'hosting-org';

  const geo = `${lower(cf.country)}|${lower(cf.region)}|${lower(cf.city)}`;
  if (DC_CITIES.has(geo)) return 'datacenter-city';

  return '';
}

export const isHumanRequest = (request) => botReason(request) === '';
