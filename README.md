# FeeAndNet — Online Seller & Freelancer Profit Calculators

A static, dependency-free site: five profit and fee calculators for online sellers and freelancers, five long-form fee guides, and the trust pages required for AdSense review.

**Live:** https://feeandnet.com/

## Structure

```
index.html                     All five calculators (tabbed) + per-calculator guides + guide index
posts/index.html               Guide listing
posts/etsy-seller-fees-2026.html
posts/paypal-vs-stripe-fees-freelancers.html
posts/amazon-fba-vs-shopify-2026.html
posts/tiktok-shop-fees-break-even.html
posts/1099-quarterly-taxes-2026.html
about.html                     Editorial policy and methodology
privacy.html                   Privacy policy + Google AdSense cookie notice
terms.html                     Terms and financial disclaimer
contact.html                   timmaniax12@gmail.com
assets/css/style.css           Design system (white / #0f172a / #059669), responsive
assets/js/app.js               Calculator engine, SVG charts, tabs, presets
assets/favicon.svg             Favicon
sitemap.xml · robots.txt · 404.html
```

## Calculators

| # | Calculator | Key maths |
|---|------------|-----------|
| 1 | Etsy fee & profit | 6.5% transaction + $0.20 listing + 3% + $0.25 processing + optional 12%/15% Offsite Ads; break-even price solved for profit = 0 |
| 2 | Amazon FBA vs Shopify | 15% referral + FBA fee vs 2.9% + $0.30 + own shipping + plan ÷ monthly orders |
| 3 | PayPal / Stripe reverse fee | invoice = (target + fixed) ÷ (1 − percent) |
| 4 | TikTok Shop profit | price − 6% platform − affiliate % − COGS − shipping; ROI on invested cost |
| 5 | 1099 quarterly tax | SE tax = profit × 92.35% × 15.3% (SS cap $184,500); 2026 brackets + standard deduction + QBI estimate; ÷ 4 |

All maths runs client-side; no input is transmitted. Charts are drawn as inline SVG.

## Local preview

```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Hosting

- Custom domain: `feeandnet.com` (apex, per `CNAME`), served by GitHub Pages from branch `main`, folder `/` (root).
- No build step, no Jekyll (`.nojekyll` present).
- GitHub Pages URL `https://timmaniax12-sketch.github.io/selller-margin-site/` still resolves but redirects to the custom domain.
- Every internal link is relative; `404.html` uses root-absolute paths (`/posts/...`) because GitHub Pages serves it from the domain root.
- DNS at the registrar: four `A` records on `@` (185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153) and `www` CNAME to `timmaniax12-sketch.github.io`.

## Content and rate sources

- Etsy US fee schedule (6.5% transaction, $0.20 listing, 3% + $0.25 processing, Offsite Ads 12%/15%)
- Amazon referral (15% typical) and FBA fulfillment fees (examples: $3.50, $5.20, $6.10)
- Shopify Payments 2.9% + $0.30; plans from $39/month
- TikTok Shop referral 6%, affiliate commission seller-set
- Stripe 2.9% + $0.30, ACH 0.8% capped $5; PayPal 3.49% + $0.49
- IRS Rev. Proc. 2025-32 (2026 brackets and standard deduction), 2026 Schedule SE, SSA 2026 wage base $184,500

Rates are reviewed quarterly. Update the "last updated" dates on the affected pages when a rate changes.
