#!/usr/bin/env python3
"""Generate llms.txt and rss.xml for FeeAndNet from the post HTML files.

Sources (read-only)
  posts/*.html      title, meta description, canonical URL and the JSON-LD
                    BlogPosting block (headline, datePublished, dateModified,
                    articleSection)
  posts/index.html  guide card order (newest first), used to break ties when
                    several posts share the same datePublished

Outputs (written to the repository root)
  llms.txt          llms.txt format: overview, the five free calculators, the
                    simulator, every guide grouped by category (newest first),
                    trust pages, sitemap and RSS
  rss.xml           RSS 2.0 with atom:link rel="self", every guide newest first

The output is deterministic: if no post changed, a re-run produces identical
bytes. Run it after adding or editing a post, from the repository root:

    python3 scripts/generate-feeds.py

Stdlib only; no dependencies. Exits non-zero if validation fails.
"""

from __future__ import annotations

import html
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from pathlib import Path
from xml.etree import ElementTree as ET

SITE_URL = "https://feeandnet.com"
ROOT = Path(__file__).resolve().parent.parent
POSTS_DIR = ROOT / "posts"
POSTS_INDEX = POSTS_DIR / "index.html"
SITEMAP = ROOT / "sitemap.xml"
LLMS_PATH = ROOT / "llms.txt"
RSS_PATH = ROOT / "rss.xml"

# Section order on the site's guide hub (posts/index.html filter chips).
CATEGORY_ORDER = [
    "Etsy",
    "Amazon FBA",
    "TikTok Shop",
    "Shopify",
    "Marketplaces",
    "Payments",
    "Taxes",
    "Pricing",
    "Operations",
]

# (link text, anchor on the home page, one-line description)
# The anchors are the hash tabs handled by assets/js/app.js (activateTab).
CALCULATORS = [
    (
        "All five calculators",
        "/#calculators",
        "Calculator hub on the home page: five tabs, each with the full fee formula, a worked example, a plain-English diagnosis and the price where profit hits zero.",
    ),
    (
        "Etsy Fee & Profit Calculator",
        "/#calc-etsy",
        "Etsy 6.5% transaction fee, $0.20 listing fee, 3% + $0.25 payment processing and optional 12%/15% Offsite Ads, with profit per order and the break-even price.",
    ),
    (
        "Amazon FBA vs Shopify Profit Calculator",
        "/#calc-fba",
        "Put the same product through Amazon FBA (15% referral fee plus FBA fulfillment) and Shopify (2.9% + $0.30, own shipping and the monthly plan) and compare profit per order side by side.",
    ),
    (
        "PayPal & Stripe Reverse Fee Calculator",
        "/#calc-reverse",
        "Start from the amount that must land in your account and work backwards to the invoice, so processing fees never come out of your own pocket.",
    ),
    (
        "TikTok Shop Seller Profit Calculator",
        "/#calc-tiktok",
        "TikTok Shop platform commission, affiliate payout, product cost and shipping, plus the ROI on the money tied up in each unit.",
    ),
    (
        "US 1099 Self-Employment & Quarterly Tax Estimator",
        "/#calc-tax",
        "Self-employment tax (profit x 92.35% x 15.3%, Social Security cap $184,500), 2026 federal brackets, standard deduction and QBI estimate, divided into four quarterly payments.",
    ),
]

SIMULATOR_LINE = (
    "- [Margin Reset Simulator](https://feeandnet.com/simulator): Free interactive simulator. "
    "Enter sales, platform fees, ad spend, tax set-aside and debt, make 6 story choices, and get a "
    "4-year net worth chart, cashflow, debt-free date, illustrated diagnosis, must-do checklist and "
    "what NOT to do. Every amount is editable, no sign-up, runs in your browser."
)

QUIZ_LINE = (
    "- [Hidden Fee Quiz](https://feeandnet.com/quiz): Free 7-question interactive quiz on hidden online seller fees "
    "(Etsy Offsite Ads 15%/12% and the $100 cap, Amazon FBA placement, referral and Q4 storage, TikTok Shop referral "
    "and affiliate commission, PayPal vs Stripe dispute fees, Shopify's 2% third-party gateway fee). Each answer shows "
    "the explanation, what the mistake costs, and the matching guide and calculator; the result gives a seller grade."
)

BATTLE_LINE = (
    "- [Platform Fee Battle](https://feeandnet.com/battle): Free 1-click profit showdown. Enter sale price, COGS, "
    "shipping, ad % and monthly orders once and compare Etsy, Amazon FBA, TikTok Shop and Shopify Basic on net profit, "
    "fees and margin in live animated bars, with a Winner badge and the per-order and monthly profit difference."
)

TRUST_PAGES = [
    (
        "About & Editorial Policy",
        "/about",
        "Who runs FeeAndNet, how fee and tax figures are sourced and checked (platform fee schedules, IRS publications), the quarterly review cycle, corrections policy and advertising.",
    ),
    (
        "Contact",
        "/contact",
        "Report a fee correction or a calculator bug, or ask a question. Email timmaniax12@gmail.com.",
    ),
    (
        "Privacy Policy & Cookie Notice",
        "/privacy",
        "Calculator inputs never leave your browser; what hosting logs and Google AdSense cookies collect, and how to opt out of personalised advertising.",
    ),
    (
        "Terms of Use & Financial Disclaimer",
        "/terms",
        "Terms of use for the free calculators and guides, including the financial, tax and accuracy disclaimers.",
    ),
]

# ─────────────────────────── parsing helpers ───────────────────────────

TAG_RE = re.compile(r"<(meta|link|a)\b[^>]*>", re.I | re.S)
ATTR_RE = re.compile(r'([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(["\'])(.*?)\2', re.S)
LD_JSON_RE = re.compile(
    r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', re.I | re.S
)
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)
H1_RE = re.compile(r"<h1[^>]*>(.*?)</h1>", re.I | re.S)
LEAD_RE = re.compile(r'<p[^>]+class=["\'][^"\']*\blead\b[^"\']*["\'][^>]*>(.*?)</p>', re.I | re.S)
BODY_CAT_RE = re.compile(r'<body[^>]*data-analytics-category=["\']([^"\']*)["\']', re.I)
DATE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})")


def clean_text(value: str) -> str:
    """Strip tags, decode entities, collapse whitespace to one line."""
    text = re.sub(r"<[^>]+>", " ", value or "")
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def one_line(text: str, limit: int = 300) -> str:
    text = clean_text(text)
    if len(text) <= limit:
        return text
    cut = text[: limit - 1].rsplit(" ", 1)[0].rstrip(",;: ")
    return cut + "…"


def md_text(text: str) -> str:
    """Escape the two characters that would break a Markdown link label."""
    return text.replace("[", "\\[").replace("]", "\\]")


def parse_attrs(tag: str) -> dict[str, str]:
    return {k.lower(): html.unescape(v) for k, _, v in ATTR_RE.findall(tag)}


def find_tag(raw: str, tag: str, match: dict[str, str]) -> dict[str, str] | None:
    for m in TAG_RE.finditer(raw):
        if m.group(1).lower() != tag:
            continue
        attrs = parse_attrs(m.group(0))
        if all(attrs.get(k.lower()) == v for k, v in match.items()):
            return attrs
    return None


def find_blogposting(raw: str) -> dict:
    for block in LD_JSON_RE.findall(raw):
        try:
            data = json.loads(block.strip())
        except json.JSONDecodeError:
            continue
        entries = data if isinstance(data, list) else [data]
        expanded: list = []
        for entry in entries:
            if isinstance(entry, dict) and isinstance(entry.get("@graph"), list):
                expanded.extend(entry["@graph"])
            else:
                expanded.append(entry)
        for entry in expanded:
            if not isinstance(entry, dict):
                continue
            types = entry.get("@type", "")
            types = [types] if isinstance(types, str) else list(types)
            if any(t in ("BlogPosting", "Article", "NewsArticle") for t in types):
                return entry
    return {}


def norm_date(value) -> str:
    m = DATE_RE.match(str(value or "").strip())
    return m.group(1) if m else ""


def read_index_order(raw_index: str) -> dict[str, int]:
    """Map slug -> position of its post-card in posts/index.html (0 = top)."""
    order: dict[str, int] = {}
    for m in re.finditer(r"<a\b[^>]*>", raw_index, re.I):
        attrs = parse_attrs(m.group(0))
        if "post-card" not in attrs.get("class", "").split():
            continue
        href = attrs.get("href", "").split("#")[0].split("?")[0].rstrip("/")
        slug = re.sub(r"\.html$", "", href.split("/")[-1])
        if slug and slug not in order:
            order[slug] = len(order)
    return order


def parse_post(path: Path, index_pos: int | None) -> dict:
    raw = path.read_text(encoding="utf-8")
    slug = path.stem
    ld = find_blogposting(raw)

    title = clean_text(ld.get("headline", "")) if isinstance(ld.get("headline"), str) else ""
    if not title:
        m = H1_RE.search(raw)
        if m:
            title = clean_text(m.group(1))
    if not title:
        m = TITLE_RE.search(raw)
        if m:
            title = re.sub(r"\s*[|—–-]\s*FeeAndNet\s*$", "", clean_text(m.group(1)))
    if not title:
        title = slug

    desc = ""
    meta = find_tag(raw, "meta", {"name": "description"})
    if meta and meta.get("content"):
        desc = clean_text(meta["content"])
    if not desc:
        m = LEAD_RE.search(raw)
        if m:
            desc = clean_text(m.group(1))

    canonical = find_tag(raw, "link", {"rel": "canonical"})
    url = (canonical or {}).get("href", "").strip()
    if not url.startswith(SITE_URL + "/"):
        url = f"{SITE_URL}/posts/{slug}"
    # Extensionless URL (Cloudflare Pages redirects /x.html -> /x)
    url = re.sub(r"\.html$", "", url)
    if url.endswith("/index"):
        url = url[: -len("index")]

    category = clean_text(str(ld.get("articleSection", "")))
    if not category:
        m = BODY_CAT_RE.search(raw)
        if m:
            category = clean_text(html.unescape(m.group(1)))
    if not category:
        category = "Uncategorized"

    date_pub = norm_date(ld.get("datePublished"))
    if not date_pub:
        kst = timezone(timedelta(hours=9))
        date_pub = datetime.fromtimestamp(path.stat().st_mtime, tz=kst).strftime("%Y-%m-%d")
        print(f"warning: {path.name} has no JSON-LD datePublished; using file date {date_pub}", file=sys.stderr)
    date_mod = norm_date(ld.get("dateModified")) or date_pub

    return {
        "slug": slug,
        "title": title,
        "desc": desc,
        "url": url,
        "category": category,
        "date_pub": date_pub,
        "date_mod": date_mod,
        "index_pos": index_pos if index_pos is not None else 10_000,
    }


def load_posts() -> list[dict]:
    index_raw = POSTS_INDEX.read_text(encoding="utf-8") if POSTS_INDEX.exists() else ""
    order = read_index_order(index_raw)

    files = sorted(p for p in POSTS_DIR.glob("*.html") if p.name != "index.html")
    posts = [parse_post(p, order.get(p.stem)) for p in files]

    # datePublished descending; same-day ties keep posts/index.html order.
    posts.sort(key=lambda p: p["slug"])
    posts.sort(key=lambda p: p["index_pos"])
    posts.sort(key=lambda p: p["date_pub"], reverse=True)

    missing_cards = sorted(set(p["slug"] for p in posts) - set(order))
    if missing_cards:
        print(
            "warning: posts missing from posts/index.html (sorted by date only): "
            + ", ".join(missing_cards),
            file=sys.stderr,
        )
    return posts


# ─────────────────────────── llms.txt ───────────────────────────


def build_llms(posts: list[dict]) -> str:
    n = len(posts)
    latest = posts[0] if posts else None
    latest_mod = max((p["date_mod"] for p in posts), default="")

    sitemap_count = 0
    if SITEMAP.exists():
        sitemap_count = len(re.findall(r"<loc>", SITEMAP.read_text(encoding="utf-8")))

    out: list[str] = []
    out.append("# FeeAndNet")
    out.append("")
    out.append(
        "> FeeAndNet — Free Seller Fee & Profit Calculators: five free, browser-based calculators "
        "(Etsy fees, Amazon FBA vs Shopify, PayPal & Stripe reverse fees, TikTok Shop, US 1099 "
        f"quarterly tax) plus {n} in-depth guides on seller fees, payments, shipping and taxes for "
        "online sellers and freelancers."
    )
    out.append("")
    out.append(
        "FeeAndNet is an independent, ad-supported reference site for people who sell online or work "
        "for themselves. Every calculator shows its formula, runs entirely in your browser with no "
        "sign-up (nothing you type is sent anywhere), and ends with a plain-English diagnosis, a "
        "next step and matching guides. Rates come from platform fee schedules and IRS publications "
        "and are re-checked quarterly. Not affiliated with Etsy, Amazon, Shopify, TikTok, PayPal, "
        "Stripe or the IRS. Figures are estimates for planning only and are not financial, tax or "
        "legal advice."
    )
    out.append("")
    out.append("- Language: English (en-US)")
    out.append(f"- Guides: {n}" + (f" (newest: {latest['date_pub']})" if latest else ""))
    out.append(f"- Last updated: {latest_mod}")
    out.append(f"- This file: {SITE_URL}/llms.txt")
    out.append(f"- Contact: {SITE_URL}/contact")
    out.append("")
    out.append("## Free calculators")
    out.append("")
    out.append(
        "All five calculators live on the home page, one tab each; the anchors below open the "
        "matching tab directly."
    )
    out.append("")
    for name, anchor, desc in CALCULATORS:
        out.append(f"- [{md_text(name)}]({SITE_URL}{anchor}): {desc}")
    out.append("")
    out.append("## Simulator")
    out.append("")
    out.append(SIMULATOR_LINE)
    out.append("")
    out.append("## Interactive tools")
    out.append("")
    out.append(QUIZ_LINE)
    out.append(BATTLE_LINE)
    out.append("")

    groups: dict[str, list[dict]] = {}
    for p in posts:
        groups.setdefault(p["category"], []).append(p)
    categories = [c for c in CATEGORY_ORDER if c in groups]
    categories += sorted(c for c in groups if c not in categories)

    for cat in categories:
        items = groups[cat]
        out.append(f"## {cat} guides ({len(items)})")
        out.append("")
        for p in items:
            desc = one_line(p["desc"], 300)
            suffix = f": {desc}" if desc else ""
            out.append(f"- [{md_text(p['title'])}]({p['url']}){suffix}")
        out.append("")

    out.append("## Trust pages")
    out.append("")
    for name, path, desc in TRUST_PAGES:
        out.append(f"- [{md_text(name)}]({SITE_URL}{path}): {desc}")
    out.append("")
    out.append("## Feeds and sitemap")
    out.append("")
    if sitemap_count:
        out.append(
            f"- [Sitemap]({SITE_URL}/sitemap.xml): XML sitemap of every page on FeeAndNet ({sitemap_count} URLs)."
        )
    else:
        out.append(f"- [Sitemap]({SITE_URL}/sitemap.xml): XML sitemap of every page on FeeAndNet.")
    out.append(f"- [RSS feed]({SITE_URL}/rss.xml): RSS 2.0 feed of all {n} guides, newest first.")
    out.append(f"- [Guide index]({SITE_URL}/posts/): Searchable, filterable index of all {n} guides.")
    out.append(f"- [llms.txt]({SITE_URL}/llms.txt): This file.")
    out.append("")
    return "\n".join(out)


# ─────────────────────────── rss.xml ───────────────────────────

ATOM_NS = "http://www.w3.org/2005/Atom"


def rfc822(date_str: str) -> str:
    """YYYY-MM-DD -> RFC 822 pubDate at noon UTC (same calendar date in US zones)."""
    dt = datetime.strptime(date_str, "%Y-%m-%d").replace(hour=12, tzinfo=timezone.utc)
    return format_datetime(dt)


def build_rss(posts: list[dict]) -> ET.Element:
    ET.register_namespace("atom", ATOM_NS)

    rss = ET.Element("rss", {"version": "2.0"})
    channel = ET.SubElement(rss, "channel")

    ET.SubElement(channel, "title").text = "FeeAndNet — Free Seller Fee & Profit Calculators"
    ET.SubElement(channel, "link").text = f"{SITE_URL}/"
    ET.SubElement(channel, "description").text = (
        f"Free fee and profit calculators and {len(posts)} in-depth guides for online sellers and "
        "freelancers: Etsy, Amazon FBA, Shopify, TikTok Shop, eBay, Poshmark, PayPal, Stripe, "
        "shipping rates and US 1099 taxes."
    )
    ET.SubElement(channel, "language").text = "en-us"
    ET.SubElement(channel, "copyright").text = "© 2026 FeeAndNet"
    ET.SubElement(channel, "generator").text = "FeeAndNet scripts/generate-feeds.py"
    ET.SubElement(channel, "lastBuildDate").text = rfc822(
        max((p["date_mod"] for p in posts), default="2026-01-01")
    )
    ET.SubElement(
        channel,
        f"{{{ATOM_NS}}}link",
        {"href": f"{SITE_URL}/rss.xml", "rel": "self", "type": "application/rss+xml"},
    )

    for p in posts:
        item = ET.SubElement(channel, "item")
        ET.SubElement(item, "title").text = p["title"]
        ET.SubElement(item, "link").text = p["url"]
        guid = ET.SubElement(item, "guid", {"isPermaLink": "true"})
        guid.text = p["url"]
        ET.SubElement(item, "pubDate").text = rfc822(p["date_pub"])
        ET.SubElement(item, "category").text = p["category"]
        ET.SubElement(item, "description").text = p["desc"]

    return rss


def serialize_rss(rss: ET.Element) -> str:
    ET.indent(rss, space="  ")
    body = ET.tostring(rss, encoding="unicode")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + body + "\n"


# ─────────────────────────── validation ───────────────────────────


def validate(posts: list[dict], llms_text: str, rss_text: str) -> list[str]:
    errors: list[str] = []
    n = len(posts)

    guide_links = re.findall(
        r"^- \[.+?\]\((https://feeandnet\.com/posts/[^)\s]+)\)", llms_text, re.M
    )
    if len(guide_links) != n:
        errors.append(f"llms.txt has {len(guide_links)} guide links, expected {n}")
    if len(set(guide_links)) != len(guide_links):
        errors.append("llms.txt contains duplicate guide links")
    for p in posts:
        if p["url"].endswith(".html"):
            errors.append(f"extension URL in llms.txt: {p['url']}")
        if f"]({p['url']})" not in llms_text:
            errors.append(f"llms.txt missing guide link: {p['url']}")
        local = POSTS_DIR / f"{p['slug']}.html"
        if not local.exists():
            errors.append(f"guide file missing on disk: {local}")
        if not p["title"] or not p["desc"]:
            errors.append(f"empty title or description: {p['slug']}")

    try:
        root = ET.fromstring(rss_text)
    except ET.ParseError as exc:
        errors.append(f"rss.xml is not well-formed XML: {exc}")
        return errors

    if root.tag != "rss" or root.get("version") != "2.0":
        errors.append("rss.xml root is not <rss version=\"2.0\">")

    channel = root.find("channel")
    if channel is None:
        errors.append("rss.xml has no <channel>")
        return errors

    self_link = channel.find(f"{{{ATOM_NS}}}link")
    if self_link is None or self_link.get("rel") != "self" or self_link.get("href") != f"{SITE_URL}/rss.xml":
        errors.append("rss.xml missing atom:link rel=\"self\" pointing at https://feeandnet.com/rss.xml")

    items = channel.findall("item")
    if len(items) != n:
        errors.append(f"rss.xml has {len(items)} items, expected {n}")

    seen: set[str] = set()
    prev_pub = ""
    for item in items:
        link = (item.findtext("link") or "").strip()
        guid = (item.findtext("guid") or "").strip()
        title = (item.findtext("title") or "").strip()
        desc = (item.findtext("description") or "").strip()
        pub = (item.findtext("pubDate") or "").strip()
        if not (link and guid and title and desc and pub):
            errors.append(f"rss.xml item has an empty field: {link or title or '(no link)'}")
        if link.endswith(".html"):
            errors.append(f"extension URL in rss.xml: {link}")
        if link != guid:
            errors.append(f"rss.xml guid differs from link: {link}")
        if link in seen:
            errors.append(f"rss.xml duplicate item: {link}")
        seen.add(link)
        # PubDate must parse and be non-increasing (newest first).
        try:
            dt = datetime.strptime(pub, "%a, %d %b %Y %H:%M:%S %z")
        except ValueError:
            errors.append(f"rss.xml bad pubDate {pub!r} for {link}")
            continue
        key = dt.strftime("%Y-%m-%d")
        if prev_pub and key > prev_pub:
            errors.append(f"rss.xml items out of order at {link} ({key} after {prev_pub})")
        prev_pub = key

    for bad in ("&amp;amp;", "&amp;lt;", "&amp;gt;", "&amp;#"):
        if bad in rss_text:
            errors.append(f"rss.xml contains double-escaped text: {bad}")

    if llms_text.count("\n\n\n") > 0:
        errors.append("llms.txt has a triple newline")
    return errors


# ─────────────────────────── main ───────────────────────────


def main() -> int:
    if not POSTS_DIR.is_dir():
        print(f"error: posts directory not found: {POSTS_DIR}", file=sys.stderr)
        return 1

    posts = load_posts()
    if not posts:
        print("error: no posts found", file=sys.stderr)
        return 1

    llms_text = build_llms(posts)
    rss_text = serialize_rss(build_rss(posts))

    errors = validate(posts, llms_text, rss_text)
    if errors:
        print("validation failed:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    LLMS_PATH.write_text(llms_text, encoding="utf-8")
    RSS_PATH.write_text(rss_text, encoding="utf-8")

    by_cat: dict[str, int] = {}
    for p in posts:
        by_cat[p["category"]] = by_cat.get(p["category"], 0) + 1

    print(f"llms.txt: {len(posts)} guides in {len(by_cat)} categories -> {LLMS_PATH}")
    print(f"  latest: {posts[0]['title']} ({posts[0]['date_pub']}) {posts[0]['url']}")
    print(f"  categories: " + ", ".join(f"{c} {n}" for c, n in by_cat.items()))
    print(f"rss.xml: {len(posts)} items -> {RSS_PATH}")
    print(f"  llms.txt {len(llms_text.encode('utf-8'))} bytes, rss.xml {len(rss_text.encode('utf-8'))} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
