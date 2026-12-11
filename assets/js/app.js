/* SellerMargin — calculator engine
   All math is client-side; nothing is sent anywhere. */
(function () {
  "use strict";

  /* ---------------- helpers ---------------- */

  var $ = function (id) { return document.getElementById(id); };

  function val(id, fallback) {
    var el = $(id);
    if (!el) return fallback || 0;
    var n = parseFloat(el.value);
    if (!isFinite(n)) return fallback || 0;
    return n;
  }

  function clamp0(n) { return n < 0 ? 0 : n; }

  function usd(n, dec) {
    dec = dec === undefined ? 2 : dec;
    var neg = n < 0;
    var s = Math.abs(n).toFixed(dec);
    var parts = s.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (neg ? "\u2212$" : "$") + parts.join(".");
  }

  function pct(n, dec) {
    dec = dec === undefined ? 1 : dec;
    return n.toFixed(dec) + "%";
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  /* ---------------- SVG bar chart ---------------- */

  var charts = [];

  function registerChart(svgId, getItems) {
    var svg = $(svgId);
    if (!svg) return;
    charts.push({ svg: svg, getItems: getItems });
  }

  function drawChart(svg, items) {
    var W = Math.max(280, Math.round(svg.parentNode.clientWidth || 640));
    var rowH = 38;
    var H = items.length * rowH + 6;
    var labelW = Math.min(210, Math.round(W * 0.40));
    var valueW = W < 420 ? 72 : 84;
    var barX = labelW + 10;
    var trackW = Math.max(40, W - barX - valueW - 4);
    var max = 0;
    items.forEach(function (it) { max = Math.max(max, Math.abs(it.value)); });
    if (max <= 0) max = 1;

    var out = "";
    items.forEach(function (it, i) {
      var y = i * rowH + 4;
      var w = Math.max(2, Math.round(Math.abs(it.value) / max * trackW));
      var fill = it.value < 0 ? "#dc2626" : (it.color || "#059669");
      out += '<text x="' + (labelW - 8) + '" y="' + (y + 19) + '" text-anchor="end" class="c-label">' + esc(it.label) + "</text>";
      out += '<rect x="' + barX + '" y="' + (y + 5) + '" width="' + trackW + '" height="22" rx="6" class="c-track"/>';
      out += '<rect x="' + barX + '" y="' + (y + 5) + '" width="' + w + '" height="22" rx="6" fill="' + fill + '"/>';
      out += '<text x="' + (barX + trackW + 8) + '" y="' + (y + 21) + '" class="c-value">' + esc(it.display || usd(it.value)) + "</text>";
    });

    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", items.map(function (it) { return it.label + ": " + (it.display || usd(it.value)); }).join(", "));
    svg.innerHTML = out;
  }

  function redrawCharts() {
    charts.forEach(function (c) {
      var items = c.getItems();
      if (items && items.length) drawChart(c.svg, items);
    });
  }

  /* ---------------- Etsy ---------------- */

  var ETSY = { tx: 0.065, listing: 0.20, payPct: 0.03, payFix: 0.25 };

  function etsyCalc() {
    var price = clamp0(val("e-price", 25));
    var shipCharged = clamp0(val("e-ship", 5));
    var cogs = clamp0(val("e-cogs", 8));
    var shipCost = clamp0(val("e-shipcost", 4.5));
    var offsiteSel = $("e-offsite");
    var offsiteRate = offsiteSel ? parseFloat(offsiteSel.value) || 0 : 0;

    var orderTotal = price + shipCharged;
    var txFee = orderTotal * ETSY.tx;
    var listingFee = ETSY.listing;
    var payFee = orderTotal * ETSY.payPct + ETSY.payFix;
    var offsiteFee = orderTotal * offsiteRate;
    var totalFees = txFee + listingFee + payFee + offsiteFee;
    var totalCosts = cogs + shipCost;
    var profit = orderTotal - totalFees - totalCosts;
    var margin = orderTotal > 0 ? (profit / orderTotal) * 100 : 0;

    // Break-even sale price, holding shipping charged and costs constant.
    var feeRate = ETSY.tx + ETSY.payPct + offsiteRate;
    var keepRate = 1 - feeRate;
    var beTotal = keepRate > 0 ? (cogs + shipCost + ETSY.listing + ETSY.payFix) / keepRate : 0;
    var breakEven = Math.max(0, beTotal - shipCharged);

    return {
      price: price, shipCharged: shipCharged, cogs: cogs, shipCost: shipCost,
      offsiteRate: offsiteRate, orderTotal: orderTotal,
      txFee: txFee, listingFee: listingFee, payFee: payFee, offsiteFee: offsiteFee,
      totalFees: totalFees, totalCosts: totalCosts, profit: profit, margin: margin,
      breakEven: breakEven, feeRate: feeRate
    };
  }

  function etsyRender() {
    if (!$("e-profit")) return;
    var r = etsyCalc();

    var pv = $("e-profit");
    pv.textContent = usd(r.profit);
    pv.classList.toggle("is-negative", r.profit < 0);

    var m = $("e-margin");
    m.textContent = pct(r.margin) + " margin";
    m.className = "pill " + (r.margin >= 20 ? "good" : r.margin >= 8 ? "warn" : "bad");

    var eTot = $("e-total-pill");
    if (eTot) eTot.textContent = "Total fees " + usd(r.totalFees) + " (" + pct(r.totalFees / (r.orderTotal || 1) * 100) + ")";

    var tb = $("e-breakdown");
    if (tb) {
      tb.innerHTML =
        '<tr><th>Item price</th><td>' + usd(r.price) + "</td></tr>" +
        '<tr><th>Shipping charged to buyer</th><td>' + usd(r.shipCharged) + "</td></tr>" +
        '<tr class="total"><th>Order total</th><td>' + usd(r.orderTotal) + "</td></tr>" +
        '<tr><th>Etsy transaction fee (6.5%)</th><td class="neg">\u2212' + usd(r.txFee) + "</td></tr>" +
        '<tr><th>Listing fee</th><td class="neg">\u2212' + usd(r.listingFee) + "</td></tr>" +
        '<tr><th>Payment processing (3% + $0.25)</th><td class="neg">\u2212' + usd(r.payFee) + "</td></tr>" +
        (r.offsiteRate > 0 ? '<tr><th>Offsite Ads fee (' + pct(r.offsiteRate * 100, 0) + ')</th><td class="neg">\u2212' + usd(r.offsiteFee) + "</td></tr>" : "") +
        '<tr><th>Cost of goods (COGS)</th><td class="neg">\u2212' + usd(r.cogs) + "</td></tr>" +
        '<tr><th>Actual shipping label</th><td class="neg">\u2212' + usd(r.shipCost) + "</td></tr>" +
        '<tr class="total"><th>Net profit</th><td class="' + (r.profit < 0 ? "neg" : "") + '">' + usd(r.profit) + "</td></tr>";
    }

    var be = $("e-breakeven");
    if (be) {
      be.innerHTML = "<strong>Break-even sale price: " + usd(r.breakEven) + "</strong> — at that item price, with " +
        usd(r.shipCharged) + " shipping charged and " + usd(r.cogs) + " COGS, you would cover every fee and make exactly $0.";
    }
  }

  /* ---------------- FBA vs Shopify ---------------- */

  function fbaCalc() {
    var price = clamp0(val("f-price", 29.99));
    var cogs = clamp0(val("f-cogs", 8));
    var referral = clamp0(val("f-referral", 15)) / 100;
    var fbaFee = clamp0(val("f-fba", 5.20));
    var selfShip = clamp0(val("f-selfship", 5.00));
    var plan = clamp0(val("f-plan", 39));
    var orders = Math.max(1, Math.floor(val("f-orders", 100)));
    var shopPct = 0.029, shopFix = 0.30;

    var amzFees = price * referral + fbaFee;
    var amzProfit = price - amzFees - cogs;
    var shopFee = price * shopPct + shopFix;
    var planPerOrder = plan / orders;
    var shopProfit = price - shopFee - selfShip - cogs - planPerOrder;
    var diff = amzProfit - shopProfit;

    return {
      price: price, cogs: cogs, referral: referral, fbaFee: fbaFee, selfShip: selfShip,
      plan: plan, orders: orders, amzFees: amzFees, amzProfit: amzProfit,
      shopFee: shopFee, planPerOrder: planPerOrder, shopProfit: shopProfit, diff: diff,
      amzMargin: price > 0 ? amzProfit / price * 100 : 0,
      shopMargin: price > 0 ? shopProfit / price * 100 : 0,
      amzMonth: amzProfit * orders,
      shopMonth: shopProfit * orders
    };
  }

  function fbaRender() {
    if (!$("f-amz-profit")) return;
    var r = fbaCalc();

    $("f-amz-profit").textContent = usd(r.amzProfit);
    $("f-amz-profit").classList.toggle("is-negative", r.amzProfit < 0);
    $("f-shop-profit").textContent = usd(r.shopProfit);
    $("f-shop-profit").classList.toggle("is-negative", r.shopProfit < 0);

    $("f-amz-margin").textContent = pct(r.amzMargin) + " margin";
    $("f-amz-margin").className = "pill " + (r.amzMargin >= 20 ? "good" : r.amzMargin >= 8 ? "warn" : "bad");
    $("f-shop-margin").textContent = pct(r.shopMargin) + " margin";
    $("f-shop-margin").className = "pill " + (r.shopMargin >= 20 ? "good" : r.shopMargin >= 8 ? "warn" : "bad");

    $("f-amz-bd").innerHTML =
      '<tr><th>Sale price</th><td>' + usd(r.price) + "</td></tr>" +
      '<tr><th>Amazon referral fee (' + pct(r.referral * 100, 0) + ')</th><td class="neg">\u2212' + usd(r.price * r.referral) + "</td></tr>" +
      '<tr><th>FBA fulfillment fee</th><td class="neg">\u2212' + usd(r.fbaFee) + "</td></tr>" +
      '<tr><th>Cost of goods</th><td class="neg">\u2212' + usd(r.cogs) + "</td></tr>" +
      '<tr class="total"><th>Net profit per order</th><td class="' + (r.amzProfit < 0 ? "neg" : "") + '">' + usd(r.amzProfit) + "</td></tr>";

    $("f-shop-bd").innerHTML =
      '<tr><th>Sale price</th><td>' + usd(r.price) + "</td></tr>" +
      '<tr><th>Shopify Payments (2.9% + $0.30)</th><td class="neg">\u2212' + usd(r.shopFee) + "</td></tr>" +
      '<tr><th>Your shipping cost</th><td class="neg">\u2212' + usd(r.selfShip) + "</td></tr>" +
      '<tr><th>Cost of goods</th><td class="neg">\u2212' + usd(r.cogs) + "</td></tr>" +
      '<tr><th>Plan share (' + usd(r.plan, 0) + '/mo \u00f7 ' + r.orders + ')</th><td class="neg">\u2212' + usd(r.planPerOrder) + "</td></tr>" +
      '<tr class="total"><th>Net profit per order</th><td class="' + (r.shopProfit < 0 ? "neg" : "") + '">' + usd(r.shopProfit) + "</td></tr>";

    var v = $("f-verdict");
    if (v) {
      var winner = r.diff > 0 ? "Amazon FBA" : "Shopify";
      var lead = Math.abs(r.diff);
      v.innerHTML = "<strong>" + winner + " keeps " + usd(lead) + " more per order</strong> at a " + usd(r.price) +
        " price. Over " + r.orders + " orders a month that is " + usd(lead * r.orders, 0) +
        " in difference (" + usd(r.amzMonth, 0) + "/mo vs " + usd(r.shopMonth, 0) + "/mo).";
    }
  }

  /* ---------------- Reverse fee ---------------- */

  var PROCESSORS = {
    stripe: { label: "Stripe", pct: 2.9, fix: 0.30 },
    paypal: { label: "PayPal", pct: 3.49, fix: 0.49 }
  };

  function reverseCalc() {
    var target = clamp0(val("r-target", 1000));
    var sel = $("r-processor") ? $("r-processor").value : "stripe";
    var ratePct, fixed, label;
    if (sel === "custom") {
      ratePct = clamp0(val("r-pct", 2.9));
      fixed = clamp0(val("r-fixed", 0.30));
      label = "Custom rate";
    } else {
      ratePct = PROCESSORS[sel].pct;
      fixed = PROCESSORS[sel].fix;
      label = PROCESSORS[sel].label;
    }
    var rate = ratePct / 100;
    var gross = rate < 1 ? (target + fixed) / (1 - rate) : 0;
    var fee = gross - target;
    var effective = gross > 0 ? (fee / gross) * 100 : 0;

    return { target: target, label: label, ratePct: ratePct, fixed: fixed, gross: gross, fee: fee, effective: effective, sel: sel };
  }

  function reverseRow(name, net, pctRate, fix) {
    var gross = pctRate < 100 ? (net + fix) / (1 - pctRate / 100) : 0;
    var fee = gross - net;
    return '<tr><th>' + esc(name) + "</th><td>" + usd(gross) + "</td><td>" + usd(fee) + "</td><td>" +
      (gross > 0 ? pct(fee / gross * 100) : "—") + "</td></tr>";
  }

  function reverseRender() {
    if (!$("r-gross")) return;
    var r = reverseCalc();
    $("r-gross").textContent = usd(r.gross);
    $("r-fee").textContent = usd(r.fee);
    $("r-rate").textContent = pct(r.effective) + " effective";
    $("r-label").textContent = r.label;
    if ($("r-net-cell")) $("r-net-cell").textContent = usd(r.target);
    if ($("r-rate-cell")) $("r-rate-cell").textContent = pct(r.effective);

    var customShow = $("r-custom-fields");
    if (customShow) customShow.style.display = (r.sel === "custom") ? "grid" : "none";

    $("r-table").innerHTML =
      "<thead><tr><th>Processor</th><th>Invoice</th><th>Fees</th><th>Effective</th></tr></thead><tbody>" +
      reverseRow("Stripe (2.9% + $0.30)", r.target, 2.9, 0.30) +
      reverseRow("PayPal (3.49% + $0.49)", r.target, 3.49, 0.49) +
      reverseRow("Your custom rate", r.target, clamp0(val("r-pct", 2.9)), clamp0(val("r-fixed", 0.30))) +
      "</tbody>";

    if ($("r-note")) {
      $("r-note").innerHTML = "To land <strong>" + usd(r.target) + "</strong> in your account with " + esc(r.label) +
        ", invoice <strong>" + usd(r.gross) + "</strong>. The processor keeps " + usd(r.fee) +
        ", which is " + pct(r.effective) + " of the invoice.";
    }
  }

  /* ---------------- TikTok Shop ---------------- */

  function tiktokCalc() {
    var price = clamp0(val("t-price", 29.99));
    var cogs = clamp0(val("t-cogs", 9));
    var ship = clamp0(val("t-ship", 4.5));
    var platform = clamp0(val("t-platform", 6)) / 100;
    var affiliate = clamp0(val("t-affiliate", 10)) / 100;
    var fixed = clamp0(val("t-fixed", 0));

    var platformFee = price * platform;
    var affiliateFee = price * affiliate;
    var profit = price - platformFee - affiliateFee - cogs - ship - fixed;
    var investment = cogs + ship + fixed;
    var roi = investment > 0 ? (profit / investment) * 100 : 0;
    var margin = price > 0 ? (profit / price) * 100 : 0;
    var keepRate = 1 - platform - affiliate;
    var breakEven = keepRate > 0 ? (cogs + ship + fixed) / keepRate : 0;

    return {
      price: price, cogs: cogs, ship: ship, platform: platform, affiliate: affiliate, fixed: fixed,
      platformFee: platformFee, affiliateFee: affiliateFee, profit: profit, roi: roi, margin: margin,
      breakEven: breakEven, investment: investment
    };
  }

  function tiktokRender() {
    if (!$("t-profit")) return;
    var r = tiktokCalc();
    $("t-profit").textContent = usd(r.profit);
    $("t-profit").classList.toggle("is-negative", r.profit < 0);

    var roiEl = $("t-roi");
    roiEl.textContent = pct(r.roi) + " ROI";
    roiEl.className = "pill " + (r.roi >= 50 ? "good" : r.roi >= 15 ? "warn" : "bad");

    var mEl = $("t-margin");
    mEl.textContent = pct(r.margin) + " margin";
    mEl.className = "pill " + (r.margin >= 20 ? "good" : r.margin >= 8 ? "warn" : "bad");

    $("t-breakeven").innerHTML = "<strong>Break-even sale price: " + usd(r.breakEven) +
      "</strong> — below this price the platform and affiliate cuts plus your costs wipe out the order.";

    $("t-breakdown").innerHTML =
      '<tr><th>Sale price</th><td>' + usd(r.price) + "</td></tr>" +
      '<tr><th>Platform commission (' + pct(r.platform * 100, 0) + ')</th><td class="neg">\u2212' + usd(r.platformFee) + "</td></tr>" +
      '<tr><th>Affiliate commission (' + pct(r.affiliate * 100, 0) + ')</th><td class="neg">\u2212' + usd(r.affiliateFee) + "</td></tr>" +
      '<tr><th>Cost of goods</th><td class="neg">\u2212' + usd(r.cogs) + "</td></tr>" +
      '<tr><th>Shipping &amp; handling</th><td class="neg">\u2212' + usd(r.ship) + "</td></tr>" +
      (r.fixed > 0 ? '<tr><th>Other per-order fees</th><td class="neg">\u2212' + usd(r.fixed) + "</td></tr>" : "") +
      '<tr class="total"><th>Net profit</th><td class="' + (r.profit < 0 ? "neg" : "") + '">' + usd(r.profit) + "</td></tr>";
  }

  /* ---------------- 1099 tax ---------------- */

  var BRACKETS = {
    single: [[12400, 0.10], [50400, 0.12], [105700, 0.22], [201775, 0.24], [256225, 0.32], [640600, 0.35], [Infinity, 0.37]],
    mfj: [[24800, 0.10], [100800, 0.12], [211400, 0.22], [403550, 0.24], [512450, 0.32], [768700, 0.35], [Infinity, 0.37]],
    hoh: [[17700, 0.10], [67450, 0.12], [105700, 0.22], [201750, 0.24], [256200, 0.32], [640600, 0.35], [Infinity, 0.37]]
  };
  var STD = { single: 16100, mfj: 32200, hoh: 24150 };
  var SS_WAGE_BASE = 184500;

  function bracketTax(taxable, status) {
    var rows = BRACKETS[status] || BRACKETS.single;
    var tax = 0, lower = 0;
    for (var i = 0; i < rows.length; i++) {
      var upper = rows[i][0], rate = rows[i][1];
      if (taxable > lower) {
        var slice = Math.min(taxable, upper) - lower;
        if (slice > 0) tax += slice * rate;
      }
      lower = upper;
      if (taxable <= upper) break;
    }
    return tax;
  }

  function taxCalc() {
    var net = clamp0(val("x-net", 40000));
    var status = $("x-status") ? $("x-status").value : "single";
    var wages = clamp0(val("x-other", 0));
    var stateRate = clamp0(val("x-state", 0)) / 100;
    var useQbi = $("x-qbi") ? $("x-qbi").checked : true;

    var seBase = net * 0.9235;
    var ssRoom = Math.max(0, SS_WAGE_BASE - wages);
    var seTax = Math.min(seBase, ssRoom) * 0.124 + seBase * 0.029;
    var seDeduction = seTax / 2;

    var grossIncome = net + wages;
    var taxableBeforeQbi = Math.max(0, grossIncome - seDeduction - (STD[status] || STD.single));
    var qbi = 0;
    if (useQbi) {
      var qbiBase = Math.max(0, net - seDeduction);
      qbi = Math.min(qbiBase * 0.20, taxableBeforeQbi * 0.20);
    }
    var taxable = Math.max(0, taxableBeforeQbi - qbi);
    var fedTax = bracketTax(taxable, status);
    var stateTax = net * stateRate;
    var total = seTax + fedTax + stateTax;
    var quarterly = total / 4;
    var takeHome = net - total;

    return {
      net: net, status: status, wages: wages, seTax: seTax, seDeduction: seDeduction,
      taxable: taxable, qbi: qbi, fedTax: fedTax, stateTax: stateTax, total: total,
      quarterly: quarterly, takeHome: takeHome,
      rate: net > 0 ? total / net * 100 : 0
    };
  }

  function taxRender() {
    if (!$("x-se")) return;
    var r = taxCalc();

    $("x-se").textContent = usd(r.seTax, 0);
    $("x-fed").textContent = usd(r.fedTax, 0);
    $("x-total").textContent = usd(r.total, 0);
    $("x-quarter").textContent = usd(r.quarterly, 0);
    $("x-rate").textContent = pct(r.rate) + " effective";
    $("x-rate").className = "pill " + (r.rate < 20 ? "good" : r.rate < 32 ? "warn" : "bad");

    $("x-breakdown").innerHTML =
      '<tr><th>Net self-employment profit</th><td>' + usd(r.net, 0) + "</td></tr>" +
      '<tr><th>Net earnings subject to SE tax (92.35%)</th><td>' + usd(r.net * 0.9235, 0) + "</td></tr>" +
      '<tr><th>Self-employment tax (12.4% + 2.9%)</th><td class="neg">\u2212' + usd(r.seTax, 0) + "</td></tr>" +
      '<tr><th>Half of SE tax (above-the-line deduction)</th><td class="neg">\u2212' + usd(r.seDeduction, 0) + "</td></tr>" +
      (r.wages > 0 ? '<tr><th>W-2 wages</th><td>' + usd(r.wages, 0) + "</td></tr>" : "") +
      (r.qbi > 0 ? '<tr><th>QBI deduction (20%, estimated)</th><td class="neg">\u2212' + usd(r.qbi, 0) + "</td></tr>" : "") +
      '<tr><th>Standard deduction</th><td class="neg">\u2212' + usd(STD[r.status] || STD.single, 0) + "</td></tr>" +
      '<tr><th>Taxable income</th><td>' + usd(r.taxable, 0) + "</td></tr>" +
      '<tr><th>Estimated federal income tax</th><td class="neg">\u2212' + usd(r.fedTax, 0) + "</td></tr>" +
      (r.stateTax > 0 ? '<tr><th>State income tax (estimate)</th><td class="neg">\u2212' + usd(r.stateTax, 0) + "</td></tr>" : "") +
      '<tr class="total"><th>Total tax to plan for</th><td>' + usd(r.total, 0) + "</td></tr>" +
      '<tr class="total"><th>Set aside each quarter (4 payments)</th><td>' + usd(r.quarterly, 0) + "</td></tr>";

    if ($("x-note")) {
      $("x-note").innerHTML = "Plan for about <strong>" + usd(r.total, 0) + "</strong> in federal tax on " +
        usd(r.net, 0) + " of self-employment profit — roughly <strong>" + usd(r.quarterly, 0) +
        "</strong> per quarter. After tax you keep about " + usd(r.takeHome, 0) + ".";
    }
  }

  /* ---------------- presets ---------------- */

  var PRESETS = {
    etsy: {
      mug: { "e-price": 25, "e-ship": 5, "e-cogs": 8, "e-shipcost": 4.5, "e-offsite": "0" },
      candle: { "e-price": 18, "e-ship": 4, "e-cogs": 5.5, "e-shipcost": 4.2, "e-offsite": "0.15" },
      digital: { "e-price": 12, "e-ship": 0, "e-cogs": 0, "e-shipcost": 0, "e-offsite": "0.12" },
      jewelry: { "e-price": 45, "e-ship": 6, "e-cogs": 14, "e-shipcost": 5.5, "e-offsite": "0" }
    },
    fba: {
      small: { "f-price": 19.99, "f-cogs": 5, "f-referral": 15, "f-fba": 3.5, "f-selfship": 4.5, "f-plan": 39, "f-orders": 150 },
      large: { "f-price": 34.99, "f-cogs": 11, "f-referral": 15, "f-fba": 5.2, "f-selfship": 6, "f-plan": 39, "f-orders": 100 },
      apparel: { "f-price": 49.99, "f-cogs": 18, "f-referral": 17, "f-fba": 6.1, "f-selfship": 7, "f-plan": 105, "f-orders": 60 }
    },
    reverse: {
      small: { "r-target": 500, "r-processor": "stripe" },
      mid: { "r-target": 1000, "r-processor": "stripe" },
      big: { "r-target": 5000, "r-processor": "stripe" }
    },
    tiktok: {
      beauty: { "t-price": 29.99, "t-cogs": 9, "t-ship": 4.5, "t-platform": 6, "t-affiliate": 10, "t-fixed": 0 },
      accessory: { "t-price": 14.99, "t-cogs": 3.2, "t-ship": 3.5, "t-platform": 6, "t-affiliate": 15, "t-fixed": 0 },
      apparel: { "t-price": 59.99, "t-cogs": 22, "t-ship": 7, "t-platform": 6, "t-affiliate": 8, "t-fixed": 0 }
    },
    tax: {
      side: { "x-net": 30000, "x-status": "single", "x-other": 0, "x-state": 0 },
      freelance: { "x-net": 60000, "x-status": "single", "x-other": 0, "x-state": 5 },
      agency: { "x-net": 100000, "x-status": "mfj", "x-other": 0, "x-state": 5 }
    }
  };

  function applyPreset(kind, key) {
    var set = PRESETS[kind] && PRESETS[kind][key];
    if (!set) return;
    Object.keys(set).forEach(function (id) {
      var el = $(id);
      if (el) el.value = set[id];
    });
    var group = document.querySelectorAll('[data-preset-group="' + kind + '"] .preset');
    Array.prototype.forEach.call(group, function (b) {
      b.classList.toggle("is-on", b.getAttribute("data-preset") === key);
    });
    renderAll();
  }

  /* ---------------- render all ---------------- */

  function renderAll() {
    etsyRender();
    fbaRender();
    reverseRender();
    tiktokRender();
    taxRender();
    redrawCharts();
  }

  /* ---------------- tabs ---------------- */

  function activateTab(name, scroll) {
    var tabs = document.querySelectorAll(".tab");
    var panels = document.querySelectorAll(".panel");
    var found = false;
    Array.prototype.forEach.call(tabs, function (t) {
      var on = t.getAttribute("data-tab") === name;
      t.classList.toggle("is-active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
      if (on) found = true;
    });
    Array.prototype.forEach.call(panels, function (p) {
      p.classList.toggle("is-active", p.id === "panel-" + name);
    });
    if (!found) return false;
    if (scroll) {
      var el = document.getElementById("calculators");
      if (el) {
        var y = el.getBoundingClientRect().top + window.pageYOffset - 76;
        window.scrollTo({ top: y, behavior: "smooth" });
      }
    }
    redrawCharts();
    return true;
  }

  function initTabs() {
    document.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest(".tab") : null;
      if (t) {
        var name = t.getAttribute("data-tab");
        activateTab(name, false);
        if (history.replaceState) history.replaceState(null, "", "#calc-" + name);
      }
      var jump = e.target.closest ? e.target.closest("[data-goto-tab]") : null;
      if (jump) {
        e.preventDefault();
        var target = jump.getAttribute("data-goto-tab");
        if (activateTab(target, true)) {
          if (history.replaceState) history.replaceState(null, "", "#calc-" + target);
        }
      }
    });

    var hash = (location.hash || "").replace("#", "");
    if (hash.indexOf("calc-") === 0) activateTab(hash.slice(5), true);
    else if (PRESETS[hash]) activateTab(hash, false);
  }

  /* ---------------- nav ---------------- */

  function initNav() {
    var btn = document.querySelector(".menu-btn");
    var header = document.querySelector(".site-header");
    if (btn && header) {
      btn.addEventListener("click", function () {
        var open = header.classList.toggle("is-open");
        btn.setAttribute("aria-expanded", open ? "true" : "false");
      });
      header.addEventListener("click", function (e) {
        var link = e.target.closest ? e.target.closest(".nav a") : null;
        if (link) {
          header.classList.remove("is-open");
          btn.setAttribute("aria-expanded", "false");
        }
      });
    }
  }

  /* ---------------- boot ---------------- */

  document.addEventListener("DOMContentLoaded", function () {
    initNav();
    initTabs();

    document.querySelectorAll(".panel input, .panel select").forEach(function (el) {
      el.addEventListener("input", renderAll);
      el.addEventListener("change", renderAll);
    });

    document.querySelectorAll(".preset").forEach(function (b) {
      b.addEventListener("click", function () {
        applyPreset(b.getAttribute("data-preset-group"), b.getAttribute("data-preset"));
      });
    });

    registerChart("e-chart", function () {
      var r = etsyCalc();
      return [
        { label: "Order total", value: r.orderTotal, color: "#0f172a" },
        { label: "Fees", value: r.totalFees, color: "#f59e0b" },
        { label: "Product + ship", value: r.totalCosts, color: "#94a3b8" },
        { label: "Net profit", value: r.profit, color: "#059669" }
      ];
    });

    registerChart("f-chart", function () {
      var r = fbaCalc();
      return [
        { label: "Amazon FBA", value: r.amzProfit, color: "#0f172a" },
        { label: "Shopify", value: r.shopProfit, color: "#059669" }
      ];
    });

    registerChart("r-chart", function () {
      var t = clamp0(val("r-target", 1000));
      var stripe = (t + 0.30) / (1 - 0.029);
      var paypal = (t + 0.49) / (1 - 0.0349);
      var c = reverseCalc();
      return [
        { label: "Stripe invoice", value: stripe, color: "#0f172a" },
        { label: "PayPal invoice", value: paypal, color: "#334155" },
        { label: c.label + " invoice", value: c.gross, color: "#059669" }
      ];
    });

    registerChart("t-chart", function () {
      var r = tiktokCalc();
      return [
        { label: "Order total", value: r.price, color: "#0f172a" },
        { label: "Platform fee", value: r.platformFee, color: "#f59e0b" },
        { label: "Affiliate fee", value: r.affiliateFee, color: "#d97706" },
        { label: "Costs", value: r.cogs + r.ship + r.fixed, color: "#94a3b8" },
        { label: "Net profit", value: r.profit, color: "#059669" }
      ];
    });

    registerChart("x-chart", function () {
      var r = taxCalc();
      var items = [
        { label: "SE tax", value: r.seTax, color: "#f59e0b" },
        { label: "Federal income tax", value: r.fedTax, color: "#0f172a" }
      ];
      if (r.stateTax > 0) items.push({ label: "State tax", value: r.stateTax, color: "#64748b" });
      items.push({ label: "You keep", value: r.takeHome, color: "#059669" });
      return items;
    });

    renderAll();

    var rAF = null;
    window.addEventListener("resize", function () {
      if (rAF) cancelAnimationFrame(rAF);
      rAF = requestAnimationFrame(redrawCharts);
    });
  });
})();
