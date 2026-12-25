/*
 * FeeAndNet — Margin Reset Simulator engine (client-side only, zero external requests)
 * https://feeandnet.com/simulator
 *
 * - Runs a 48-month monthly loop: platform fees, fixed costs, ad spend, tax reserve,
 *   debt interest/payments, owner take-home, cash buffer.
 * - Works as window.FeeNetSimEngine in the browser and module.exports in Node tests
 *   (also loadable in QuickJS via globalThis).
 */
(function (global) {
  'use strict';

  var DEFAULTS = {
    cash: 4000,        // starting cash / business reserves
    debt: 15000,       // current debt / credit balance
    apr: 22.9,         // debt APR %
    revenue: 12500,    // monthly gross sales
    fixed: 6200,       // monthly fixed + product costs (COGS, shipping, software, rent)
    ads: 900,          // monthly ad spend (promoted listings)
    feePct: 13.5,      // average platform fee % of revenue
    taxPct: 25,        // effective tax set-aside % of pre-tax profit
    takeHome: 2500,    // target monthly owner take-home
    principal: 120,    // planned monthly debt PRINCIPAL payment
    interest: 280      // planned monthly debt INTEREST payment
    // total monthly debt payment = principal + interest ($400 by default)
  };

  var LIMITS = {
    cash: [0, 10000000],
    debt: [0, 5000000],
    apr: [0, 60],
    revenue: [0, 5000000],
    fixed: [0, 5000000],
    ads: [0, 1000000],
    feePct: [0, 60],
    taxPct: [0, 60],
    takeHome: [0, 1000000],
    principal: [0, 1000000],
    interest: [0, 1000000]
  };

  var MONTHS = 48;
  var CASH_APR = 3.0;          // assumed HYSA yield on positive cash
  var START_STRESS = 62;
  var START_TIME = 58;

  /* ── Helpers ──────────────────────────────────────────────────── */
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function round2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
  function num(v, def) { var n = Number(v); return isFinite(n) ? n : def; }
  function fmtInt(v) {
    var n = Math.round(num(v, 0));
    var sign = n < 0 ? '-' : '';
    return sign + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fmtUSD(v) { return '$' + fmtInt(v); }
  function fmtUSD2(v) { var n = Math.round((Number(v) || 0) * 100) / 100; var parts = n.toFixed(2).split('.'); return '$' + fmtInt(Number(parts[0])) + '.' + parts[1]; }
  function signedUSD(v) {
    var r = Math.round((Number(v) || 0) * 100) / 100;
    if (Math.abs(r) < 0.5) return '$0';
    return (r > 0 ? '+' : '−') + '$' + fmtInt(Math.abs(r));
  }
  function shortUSD(v) {
    var n = Math.round(Number(v) || 0);
    var abs = Math.abs(n);
    var sign = n < 0 ? '−' : '';
    if (abs >= 1000000) return sign + '$' + (Math.round(abs / 100000) / 10) + 'M';
    if (abs >= 10000) return sign + '$' + Math.round(abs / 1000) + 'k';
    if (abs >= 1000) return sign + '$' + (Math.round(abs / 100) / 10) + 'k';
    return sign + '$' + abs.toLocaleString('en-US');
  }
  function signedShortUSD(v) {
    var n = Math.round(Number(v) || 0);
    if (Math.abs(n) < 1) return '$0';
    return (n > 0 ? '+' : '−') + shortUSD(Math.abs(n)).replace('−', '');
  }
  function fmtPct1(v) { return (Math.round((Number(v) || 0) * 10) / 10).toFixed(1); }
  function fmtNumTrim(v) {
    var r = Math.round((Number(v) || 0) * 10) / 10;
    return String(r);
  }
  function fmtValue(v, field) {
    if (field.kind === 'money') return fmtInt(v);
    if (field.kind === 'rate' || field.kind === 'percent') return fmtNumTrim(v);
    return String(Math.round(v));
  }
  function fmtSignedPct(v) {
    var r = Math.round((Number(v) || 0) * 10) / 10;
    if (r > 0) return '+' + r + '%';
    if (r < 0) return '−' + Math.abs(r) + '%';
    return '0%';
  }

  /* ── Questions: 6 story crossroads, every amount editable inline ── */
  var QUESTIONS = [
    {
      id: 'q1',
      short: 'Q1',
      eyebrow: 'Q1 · Month 1 — Pricing & fees',
      title: 'Your payout grew 18%. Your bank account did not.',
      purpose: 'Set this month\'s pricing and fee plan: tap any moves that fit — you can pick more than one — or choose “Do nothing” to skip this step with no change.',
      desc: 'You open this month\'s payout statement: sales are up, but the platform took its cut before the money reached you. After {mFixed} in fixed costs and {mAds} in ads, you are still short of the {mTakeHome} you want to pay yourself.',
      prompt: 'Look at the numbers, then tap one or more moves below. Every dollar and percent is editable — enter 0 in a field to disable that item.',
      pose: 'worried',
      options: [
        {
          id: 'a', emoji: '📈', pose: 'work',
          label: 'Raise prices on your best sellers',
          sub: 'Top 10 SKUs: {pricePct}% higher price, expect {volumeLossPct}% fewer units → revenue {netRevPct}',
          fields: [
            { key: 'pricePct', label: 'Price raise (%)', def: 8, min: 0, max: 100, kind: 'percent' },
            { key: 'volumeLossPct', label: 'Units lost (%)', def: 3, min: 0, max: 100, kind: 'percent' }
          ],
          chips: ['Revenue {netRevPct}', '{revDelta}/mo sales', 'Stress +4'],
          speech: 'A {pricePct}% price move on the items people already buy. If {volumeLossPct}% of buyers walk away, revenue still moves {netRevPct} — and I keep more of every order.',
          computed: function (v, inp) {
            if (v.pricePct <= 0) return { netRevPct: '0%', revDelta: '$0', volumeLossPct: '0' };
            var net = ((1 + v.pricePct / 100) * (1 - v.volumeLossPct / 100) - 1) * 100;
            return { netRevPct: fmtSignedPct(net), revDelta: signedUSD(inp.revenue * net / 100) };
          }
        },
        {
          id: 'b', emoji: '🔎', pose: 'work',
          label: 'Audit fees — move sales to a cheaper channel',
          sub: 'Trim {feeCutPts} pts off the blended fee rate with a channel mix · {auditHours} h/mo of work',
          fields: [
            { key: 'feeCutPts', label: 'Fee cut (pts)', def: 2, min: 0, max: 20, kind: 'rate' },
            { key: 'auditHours', label: 'Audit hours (h/mo)', def: 4, min: 0, max: 40, kind: 'count' }
          ],
          chips: ['Fee {feePct}% → {feeAfter}%', 'Fees −{feeSave}/mo', 'Time +{auditHours} h/mo'],
          speech: 'Every point of fee drag is real money. Moving part of the catalog and checking the fee stack should take about {auditHours} hours a month.',
          computed: function (v, inp) {
            if (v.feeCutPts <= 0) return { auditHours: '0', feeAfter: fmtNumTrim(inp.feePct), feeSave: '$0' };
            var after = Math.max(0, inp.feePct - v.feeCutPts);
            return { feeAfter: fmtNumTrim(after), feeSave: fmtUSD(inp.revenue * (inp.feePct - after) / 100) };
          }
        },
        {
          id: 'c', emoji: '🏷️', pose: 'worried',
          label: 'Run a {discountPct}% sale to chase volume',
          sub: 'Discount {discountPct}% and expect {volumeGainPct}% more units → revenue {netRevPct}',
          fields: [
            { key: 'discountPct', label: 'Discount (%)', def: 15, min: 0, max: 80, kind: 'percent' },
            { key: 'volumeGainPct', label: 'Extra units (%)', def: 10, min: 0, max: 200, kind: 'percent' }
          ],
          chips: ['Revenue {netRevPct}', '{revDelta}/mo sales', 'Needs {needPct} more units to break even'],
          speech: 'A {discountPct}% sale feels like growth — but it also discounts the fee and tax base. I need about {needPct} more units just to stand still.',
          computed: function (v, inp) {
            if (v.discountPct <= 0) return { netRevPct: '0%', revDelta: '$0', needPct: '0%' };
            var net = ((1 - v.discountPct / 100) * (1 + v.volumeGainPct / 100) - 1) * 100;
            var need = (1 / (1 - v.discountPct / 100) - 1) * 100;
            return { netRevPct: fmtSignedPct(net), revDelta: signedUSD(inp.revenue * net / 100), needPct: fmtNumTrim(need) + '%' };
          }
        }
      ]
    },
    {
      id: 'q2',
      short: 'Q2',
      eyebrow: 'Q2 · Month 2 — Ad spend',
      title: 'The {mAds} ads bill arrived. A third of the clicks converted.',
      purpose: 'Decide what to do with your monthly ad budget at month 2: cut weak ads, move budget to organic, add budget — in any combination — or do nothing.',
      desc: 'Platform fees plus ads now take {feeDragPct}% of every sales dollar. Before you pay next month\'s bill, you pull up the campaign report and see which clicks actually paid for themselves.',
      prompt: 'Pick one or more ad moves — or choose “Do nothing” to leave the ad budget exactly as it is.',
      pose: 'worried',
      options: [
        {
          id: 'a', emoji: '✂️', pose: 'work',
          label: 'Cut the weakest {adCutPct}% of ad spend',
          sub: 'Ads drop by {adCutPct}% — expect about {salesDropPct}% less sales',
          fields: [
            { key: 'adCutPct', label: 'Ad spend cut (%)', def: 40, min: 0, max: 100, kind: 'percent' },
            { key: 'salesDropPct', label: 'Sales lost (%)', def: 2, min: 0, max: 100, kind: 'percent' }
          ],
          chips: ['Ads −{adSave}/mo', 'Revenue −{salesDropPct}%', 'Net {netDelta}/mo'],
          speech: 'I am paying for clicks that never made an order. Cutting the bottom {adCutPct}% saves {adSave} a month and costs me about {salesDropPct}% of sales.',
          computed: function (v, inp) {
            if (v.adCutPct <= 0) return { adSave: '$0', netDelta: '$0' };
            var adSave = inp.ads * v.adCutPct / 100;
            var revLoss = inp.revenue * v.salesDropPct / 100;
            var netDelta = adSave - revLoss * (1 - inp.feePct / 100) * (1 - inp.taxPct / 100);
            return { adSave: fmtUSD(adSave), netDelta: signedUSD(netDelta) };
          }
        },
        {
          id: 'b', emoji: '📬', pose: 'work',
          label: 'Move that budget to organic content & email',
          sub: 'Cut {adCutPct}% of ads and put {contentHours} h/mo into owned channels',
          fields: [
            { key: 'adCutPct', label: 'Ad spend cut (%)', def: 60, min: 0, max: 100, kind: 'percent' },
            { key: 'salesDropPct', label: 'Sales lost (%)', def: 3, min: 0, max: 100, kind: 'percent' },
            { key: 'contentHours', label: 'Content hours (h/mo)', def: 6, min: 0, max: 60, kind: 'count' }
          ],
          chips: ['Ads −{adSave}/mo', 'Time +{contentHours} h/mo', 'Slow, but nobody can switch it off'],
          speech: 'Instead of renting every click, I will spend {contentHours} hours a month on content and email. It is slower — and it is mine.',
          computed: function (v, inp) {
            return { adSave: fmtUSD(inp.ads * v.adCutPct / 100) };
          }
        },
        {
          id: 'c', emoji: '🚀', pose: 'work',
          label: 'Double down: raise the ad budget {boostPct}%',
          sub: 'At {roas}x return per $1 of ads, extra spend should bring {revAdd}/mo in sales',
          fields: [
            { key: 'boostPct', label: 'Budget boost (%)', def: 30, min: 0, max: 300, kind: 'percent' },
            { key: 'roas', label: 'Return per $1 (x)', def: 2.2, min: 0, max: 20, kind: 'rate' }
          ],
          chips: ['Ads +{adAdd}/mo', 'Revenue +{revAdd}/mo', 'Stress +7'],
          speech: 'If every ad dollar returns {roas} in sales, more budget means more growth. But the reported ROAS rarely matches the bank account.',
          computed: function (v, inp) {
            if (v.boostPct <= 0 || v.roas <= 0) return { adAdd: '$0', revAdd: '$0' };
            var adAdd = inp.ads * v.boostPct / 100;
            return { adAdd: fmtUSD(adAdd), revAdd: fmtUSD(adAdd * v.roas) };
          }
        }
      ]
    },
    {
      id: 'q3',
      short: 'Q3',
      eyebrow: 'Q3 · Month 4 — Cost stack',
      title: 'You list every subscription and supplier invoice. Three lines do not earn their keep.',
      purpose: 'Choose which fixed costs to trim at month 4: cancel dead tools, renegotiate supplier rates, switch annual plans — any combination — or do nothing.',
      desc: 'Fixed costs are {mFixed} a month. Some of it buys real capacity; some of it just renews quietly on a card you stopped checking.',
      prompt: 'Pick one or more cost cuts — or choose “Do nothing” to keep your costs as they are.',
      pose: 'work',
      options: [
        {
          id: 'a', emoji: '🧹', pose: 'happy',
          label: 'Cancel dead tools, downgrade the rest',
          sub: 'Software, subscriptions and packaging → costs −${monthlyCut}/mo',
          fields: [
            { key: 'monthlyCut', label: 'Monthly cut ($)', def: 180, min: 0, max: 100000, kind: 'money' }
          ],
          chips: ['Costs −${monthlyCut}/mo', 'Net +${netGain}/mo after tax', 'Time +2 h/mo'],
          speech: 'Two tools I never open, a plan I do not need. That is ${monthlyCut} back every month for an afternoon of clicking cancel.',
          computed: function (v, inp) {
            return { netGain: fmtInt(v.monthlyCut * (1 - inp.taxPct / 100)) };
          }
        },
        {
          id: 'b', emoji: '🤝', pose: 'work',
          label: 'Renegotiate supplier & packaging rates',
          sub: 'Call the supplier and the shipping rep → costs −${monthlyCut}/mo · {negotiationHours} h/mo',
          fields: [
            { key: 'monthlyCut', label: 'Monthly cut ($)', def: 320, min: 0, max: 100000, kind: 'money' },
            { key: 'negotiationHours', label: 'Hours per month', def: 3, min: 0, max: 60, kind: 'count' }
          ],
          chips: ['Costs −${monthlyCut}/mo', 'Net +${netGain}/mo after tax', 'Time +{negotiationHours} h/mo'],
          speech: 'A supplier call and a packaging quote took {negotiationHours} hours — and cut ${monthlyCut} a month off my costs.',
          computed: function (v, inp) {
            return { netGain: fmtInt(v.monthlyCut * (1 - inp.taxPct / 100)) };
          }
        },
        {
          id: 'c', emoji: '🗓️', pose: 'worried',
          label: 'Switch tools to annual plans (pay upfront)',
          sub: 'Pay ${upfront} today to save ${monthlySaved}/mo · payback in {payback} months',
          fields: [
            { key: 'upfront', label: 'Upfront cost ($)', def: 1200, min: 0, max: 100000, kind: 'money' },
            { key: 'monthlySaved', label: 'Monthly saving ($)', def: 95, min: 0, max: 100000, kind: 'money' }
          ],
          chips: ['Upfront −${upfront} today', 'Costs −${monthlySaved}/mo', 'Payback {payback} mo'],
          speech: 'Annual pricing saves ${monthlySaved} a month, but it takes ${upfront} out of my cash today and pays back in {payback} months. That is cash I might need for inventory.',
          computed: function (v) {
            var pb = v.monthlySaved > 0 ? Math.ceil(v.upfront / v.monthlySaved) : 0;
            return { payback: String(pb) };
          }
        }
      ]
    },
    {
      id: 'q4',
      short: 'Q4',
      eyebrow: 'Q4 · Month 6 — Taxes',
      title: 'Quarterly taxes are due. The set-aside account does not add up.',
      purpose: 'Fix the quarterly tax shortfall at month 6: automate a new set-aside, delay it, elect an S-corp — in any combination — or do nothing.',
      shockNote: '💡 What is this? A quarterly tax bill is the classic “surprise” expense for a seller — the money you meant to set aside is not all there, and the due date is already on the calendar. You do not have to pick a fix: choose “Do nothing (skip this step)”, or enter 0 in an amount or % field, and that item is simply not applied.',
      desc: 'You are supposed to set aside {taxPct}% of profit from every payout. A slow quarter drained the tax account, and the next due date is already on the calendar.',
      prompt: 'Pick one or more tax fixes — or choose “Do nothing” if this tax gap does not apply to you.',
      pose: 'worried',
      options: [
        {
          id: 'a', emoji: '🏦', pose: 'happy',
          label: 'Automate a {newTaxPct}% set-aside on every payout',
          sub: 'Move the reserve the day money lands → reserve rises to {newTaxPct}%',
          fields: [
            { key: 'newTaxPct', label: 'New set-aside (%)', def: 28, min: 0, max: 60, kind: 'rate' }
          ],
          chips: ['Set-aside {newTaxPct}%', 'Reserve {reserve}/mo', 'Penalty risk gone'],
          speech: 'Every payout gets split the day it lands: {newTaxPct}% goes to the tax account first. It hurts for an hour and then I stop worrying about it.',
          computed: function (v, inp) {
            var fees = inp.revenue * inp.feePct / 100;
            var preTax = Math.max(0, inp.revenue - fees - inp.fixed - inp.ads);
            return { reserve: fmtUSD(preTax * v.newTaxPct / 100) };
          }
        },
        {
          id: 'b', emoji: '⏳', pose: 'worried',
          label: 'Skip {skipMonths} months of set-aside to free up cash',
          sub: 'Spend the reserve now, catch up at month 13 with a {penaltyPct}% penalty',
          fields: [
            { key: 'skipMonths', label: 'Months skipped', def: 3, min: 0, max: 12, kind: 'count' },
            { key: 'penaltyPct', label: 'Penalty rate (%)', def: 8, min: 0, max: 50, kind: 'rate' }
          ],
          chips: ['Cash now +{skipped}/mo', 'Catch-up bill at month 13: {bill}', 'Underpayment penalty risk +{penaltyPct}%'],
          speech: 'Skipping the set-aside for {skipMonths} months frees {skipped} a month right now — but month 13 brings a {bill} catch-up bill and the IRS underpayment penalty.',
          computed: function (v, inp) {
            var fees = inp.revenue * inp.feePct / 100;
            var preTax = Math.max(0, inp.revenue - fees - inp.fixed - inp.ads);
            var monthlyTax = preTax * inp.taxPct / 100;
            var skipped = v.skipMonths > 0 ? monthlyTax : 0;
            var bill = monthlyTax * v.skipMonths * (1 + v.penaltyPct / 100);
            return { skipped: fmtUSD(skipped), bill: fmtUSD(bill) };
          }
        },
        {
          id: 'c', emoji: '🏛️', pose: 'work',
          label: 'Elect S-corp: payroll + distributions',
          sub: 'Setup −${setupCost} · payroll +${payrollMonthly}/mo · set-aside drops {taxSavingPts} pts',
          fields: [
            { key: 'setupCost', label: 'Setup cost ($)', def: 1200, min: 0, max: 100000, kind: 'money' },
            { key: 'payrollMonthly', label: 'Payroll cost ($/mo)', def: 180, min: 0, max: 100000, kind: 'money' },
            { key: 'taxSavingPts', label: 'Tax saving (pts)', def: 4.5, min: 0, max: 30, kind: 'rate' }
          ],
          chips: ['Setup −${setupCost} today', 'Payroll +${payrollMonthly}/mo', 'Set-aside −{taxSavingPts} pts'],
          speech: 'An S-corp could cut about {taxSavingPts} points off my tax rate on the same profit — after ${setupCost} to set up and ${payrollMonthly} a month in payroll.',
          computed: function (v, inp) {
            return { newTax: fmtNumTrim(Math.max(0, inp.taxPct - v.taxSavingPts)) };
          }
        }
      ]
    },
    {
      id: 'q5',
      short: 'Q5',
      eyebrow: 'Q5 · Month 12 — Capacity',
      title: 'You are packing orders until 11 pm. Something has to give.',
      purpose: 'Handle the capacity crunch at month 12: hire help, take the wholesale order, launch a second channel — any combination — or do nothing.',
      desc: 'Revenue is steady and reviews are good, but {timeLoad} hours a week is your ceiling. A wholesale buyer and a freelancer both left proposals on your desk.',
      prompt: 'Pick one or more capacity moves — or choose “Do nothing” to keep running the business the same way.',
      pose: 'worried',
      options: [
        {
          id: 'a', emoji: '🤸', pose: 'family',
          label: 'Hire a freelance packer / VA',
          sub: 'Pay ${monthlyCost}/mo to get {hoursBack} h/mo back',
          fields: [
            { key: 'monthlyCost', label: 'Monthly cost ($)', def: 520, min: 0, max: 100000, kind: 'money' },
            { key: 'hoursBack', label: 'Hours back (h/mo)', def: 20, min: 0, max: 200, kind: 'count' }
          ],
          chips: ['Costs +${monthlyCost}/mo', 'Time −{hoursBack} h/mo', 'Stress −6'],
          speech: 'Packing until 11 pm is not a growth strategy. Handing it off costs ${monthlyCost} a month and gives me {hoursBack} hours back — time for rest, exercise and actually running the business.',
          computed: function (v) { return {}; }
        },
        {
          id: 'b', emoji: '📦', pose: 'work',
          label: 'Take the wholesale bulk order',
          sub: '${orderRevenue} order at {marginPct}% margin → {netOnce} once at month {orderMonth}',
          fields: [
            { key: 'orderRevenue', label: 'Order revenue ($)', def: 6000, min: 0, max: 1000000, kind: 'money' },
            { key: 'marginPct', label: 'Margin (%)', def: 22, min: 0, max: 100, kind: 'percent' },
            { key: 'orderMonth', label: 'Month it lands', def: 14, min: 1, max: 48, kind: 'count' }
          ],
          chips: ['+{netOnce} once at month {orderMonth}', 'Stress +7', 'One buyer = concentration risk'],
          speech: 'A ${orderRevenue} wholesale order at {marginPct}% margin puts about {netOnce} after tax in the bank. One buyer that size is also a risk — if they leave, so does the revenue.',
          computed: function (v, inp) {
            var profit = v.orderRevenue * v.marginPct / 100;
            var net = profit * (1 - inp.taxPct / 100);
            return { netOnce: fmtUSD(net) };
          }
        },
        {
          id: 'c', emoji: '🌐', pose: 'work',
          label: 'Launch a second sales channel',
          sub: 'Setup ${setupCost} · ${monthlyFee}/mo · revenue +{revenueGainPct}% · time +12 h/mo',
          fields: [
            { key: 'setupCost', label: 'Setup cost ($)', def: 300, min: 0, max: 100000, kind: 'money' },
            { key: 'monthlyFee', label: 'Monthly fee ($)', def: 39, min: 0, max: 100000, kind: 'money' },
            { key: 'revenueGainPct', label: 'Revenue gain (%)', def: 8, min: 0, max: 200, kind: 'percent' }
          ],
          chips: ['Revenue +{revenueGainPct}%', 'Cost +${monthlyFee}/mo', 'Time +12 h/mo'],
          speech: 'A second channel spreads platform risk and adds {revenueGainPct}% in sales for ${monthlyFee} a month — but it is 12 more hours a month of work I do not have yet.',
          computed: function (v, inp) {
            return { revGain: fmtUSD(inp.revenue * v.revenueGainPct / 100) };
          }
        }
      ]
    },
    {
      id: 'q6',
      short: 'Q6',
      eyebrow: 'Q6 · Month 18 — Debt & buffer',
      title: 'The statement shows how much of your payment goes to interest.',
      purpose: 'Decide how to handle debt and a surprise cost at month 18: pay extra, refinance, pause payments, draw a credit line — in any combination — or do nothing.',
      shockNote: '💡 What is a surprise cost? An unexpected bill — a repair, a chargeback, a slow month — that lands on the card. It is only a scenario you can test: if it does not apply to you, choose “Do nothing (skip this step)”, or enter 0 as the amount borrowed, and nothing is added.',
      desc: 'You owe {mDebt} at {apr}% APR. Every month a big slice of the payment is interest, and one surprise expense puts the balance right back on the card.',
      prompt: 'Pick one or more debt moves — or choose “Do nothing” to keep paying the balance exactly as planned.',
      pose: 'worried',
      options: [
        {
          id: 'a', emoji: '🔥', pose: 'work',
          label: 'Add ${extraPay}/mo to crush the balance',
          sub: 'Payment {paydownBefore} → {paydownAfter}/mo · payoff {payoffBefore} → {payoffAfter}',
          fields: [
            { key: 'extraPay', label: 'Extra payment ($/mo)', def: 250, min: 0, max: 100000, kind: 'money' }
          ],
          chips: ['Debt payment +${extraPay}/mo', 'Payoff {payoffBefore} → {payoffAfter}', 'Cashflow −${extraPay}/mo'],
          speech: 'At {apr}% APR, an extra ${extraPay} a month goes straight at the principal. It tightens cashflow now — but it stops the interest from eating my profit.',
          computed: function (v, inp) {
            var before = payoffMonthsForDebt(inp.debt, inp.apr, inp.paydown, 0, 0);
            var after = payoffMonthsForDebt(inp.debt, inp.apr, inp.paydown + v.extraPay, 0, 0);
            return { paydownBefore: fmtUSD(inp.paydown), paydownAfter: fmtUSD(inp.paydown + v.extraPay), payoffBefore: payoffLabelShort(before), payoffAfter: payoffLabelShort(after) };
          }
        },
        {
          id: 'b', emoji: '🔄', pose: 'happy',
          label: 'Refinance at {newApr}% APR',
          sub: 'APR {apr}% → {newApr}% · {transferFeePct}% transfer fee adds {transferFee} to the balance',
          fields: [
            { key: 'newApr', label: 'New APR (%)', def: 11.9, min: 0, max: 60, kind: 'rate' },
            { key: 'transferFeePct', label: 'Transfer fee (%)', def: 3, min: 0, max: 10, kind: 'rate' }
          ],
          chips: ['APR {apr}% → {newApr}%', 'Fee +{transferFee} added to debt', 'Time +2 h/mo'],
          speech: 'Refinancing from {apr}% to {newApr}% costs a {transferFeePct}% transfer fee ({transferFee}). I only win if I keep the same payment and do not run the card back up.',
          computed: function (v, inp) {
            if (v.newApr <= 0) return { newApr: fmtNumTrim(inp.apr), transferFee: '$0' };
            return { transferFee: fmtUSD(inp.debt * v.transferFeePct / 100) };
          }
        },
        {
          id: 'c', emoji: '🛟', pose: 'family',
          label: 'Pause debt payments for {holdMonths} months to build a cash buffer',
          sub: 'Keep {freedTotal} in cash instead of paying the card · interest keeps growing',
          fields: [
            { key: 'holdMonths', label: 'Months paused', def: 6, min: 0, max: 24, kind: 'count' }
          ],
          chips: ['Payment paused {holdMonths} mo', 'Cash +{freedTotal}', 'Interest still compounds'],
          speech: 'No payment for {holdMonths} months keeps about {freedTotal} in cash for a buffer. The card keeps charging interest the whole time, so this only works if I restart on schedule.',
          computed: function (v, inp) {
            return { freedTotal: fmtUSD(inp.paydown * v.holdMonths) };
          }
        },
        {
          id: 'd', emoji: '💳', pose: 'worried',
          label: 'Cover a surprise cost with a credit line',
          sub: 'Borrow ${clBorrow} at {clApr}% APR · about {clInterest}/mo interest · debt {mDebt} → {debtAfter}',
          fields: [
            { key: 'clBorrow', label: 'Amount borrowed ($)', def: 3000, min: 0, max: 1000000, kind: 'money' },
            { key: 'clApr', label: 'APR / Interest rate (%)', def: 19.9, min: 0, max: 60, kind: 'rate' }
          ],
          chips: ['Debt +${clBorrow}', 'Interest +{clInterest}/mo', 'Stress +6'],
          speech: 'A surprise bill goes on the credit line: ${clBorrow} at {clApr}% APR adds about {clInterest} a month in interest on top of my current debt. The amount borrowed and the interest rate are both editable — enter 0 in either field and this item is not applied.',
          computed: function (v, inp) {
            var int = v.clBorrow * v.clApr / 100 / 12;
            return { clInterest: fmtUSD(int), debtAfter: fmtUSD(inp.debt + v.clBorrow) };
          }
        }
      ]
    }
  ];

  /* ── "Do nothing (skip this step)" option on EVERY question ───── */
  QUESTIONS.forEach(function (q) {
    q.options.push({
      id: 'x', emoji: '⏭️', doNothing: true, pose: null,
      label: 'Do nothing (skip this step)',
      sub: 'No change from this step — nothing is applied',
      chips: ['No change', '$0 effect'],
      speech: 'Nothing changes on this step — I skip it and keep my current numbers.'
    });
  });

  /* ── Index lookups ────────────────────────────────────────────── */
  var Q_MAP = {}, OPT_MAP = {};
  QUESTIONS.forEach(function (q) {
    Q_MAP[q.id] = q;
    OPT_MAP[q.id] = {};
    q.options.forEach(function (o) { OPT_MAP[q.id][o.id] = o; });
  });
  function getQuestion(qid) { return Q_MAP[qid] || null; }
  function getOption(qid, oid) { return (OPT_MAP[qid] && OPT_MAP[qid][oid]) || null; }

  function findField(qid, oid, key) {
    var opt = oid ? getOption(qid, oid) : null;
    if (opt && opt.fields) {
      for (var i = 0; i < opt.fields.length; i++) if (opt.fields[i].key === key) return opt.fields[i];
    }
    var q = getQuestion(qid);
    if (q && q.fields) {
      for (var j = 0; j < q.fields.length; j++) if (q.fields[j].key === key) return q.fields[j];
    }
    return null;
  }

  function readAmount(rawAmounts, qid, oid, key) {
    var f = findField(qid, oid, key);
    if (!f) return null;
    var raw;
    if (rawAmounts) {
      /* Per-option key first (q2.a.adCutPct) so multi-select cards keep their own numbers; legacy q2.adCutPct still works. */
      if (oid) raw = rawAmounts[qid + '.' + oid + '.' + key];
      if (raw === undefined) raw = rawAmounts[qid + '.' + key];
    }
    var v = (raw === undefined || raw === null || raw === '') ? f.def : Number(raw);
    if (!isFinite(v)) v = f.def;
    v = clamp(v, f.min, f.max);
    if (f.kind === 'rate' || f.kind === 'percent') v = Math.round(v * 10) / 10;
    else v = Math.round(v);
    return { key: key, value: v, field: f };
  }

  function tokenize(str, tokens) {
    return String(str == null ? '' : str).replace(/\{(\w+)\}/g, function (m, k) {
      return tokens[k] !== undefined ? tokens[k] : m;
    });
  }

  function inputTokens(rawInputs) {
    var inp = normalizeInputs(rawInputs);
    var fees = inp.revenue * inp.feePct / 100;
    var preTax = Math.max(0, inp.revenue - fees - inp.fixed - inp.ads);
    var netProfit = preTax - preTax * inp.taxPct / 100;
    var cashflow = netProfit - inp.takeHome - inp.paydown;
    var feeDrag = inp.revenue > 0 ? (fees + inp.ads) / inp.revenue * 100 : 0;
    return {
      mRevenue: fmtUSD(inp.revenue), mFixed: fmtUSD(inp.fixed), mAds: fmtUSD(inp.ads),
      mDebt: fmtUSD(inp.debt), mCash: fmtUSD(inp.cash), mTakeHome: fmtUSD(inp.takeHome),
      mPaydown: fmtUSD(inp.paydown), mPrincipal: fmtUSD(inp.principal), mInterest: fmtUSD(inp.interest),
      feePct: fmtNumTrim(inp.feePct), taxPct: fmtNumTrim(inp.taxPct), apr: fmtNumTrim(inp.apr),
      feeDragPct: fmtPct1(feeDrag), timeLoad: String(START_TIME),
      netProfit: fmtUSD(netProfit), cashflow: signedUSD(cashflow)
    };
  }

  function collectTokens(qid, oid, rawAmounts, rawInputs) {
    var q = getQuestion(qid), opt = oid ? getOption(qid, oid) : null;
    var tokens = inputTokens(rawInputs), vals = {};
    (q && q.fields ? q.fields : []).forEach(function (f) {
      var r = readAmount(rawAmounts, qid, null, f.key);
      tokens[f.key] = fmtValue(r.value, r.field); vals[f.key] = r.value;
    });
    if (opt) {
      (opt.fields || []).forEach(function (f) {
        var r = readAmount(rawAmounts, qid, oid, f.key);
        tokens[f.key] = fmtValue(r.value, r.field); vals[f.key] = r.value;
      });
      if (opt.computed) {
        var c = opt.computed(vals, normalizeInputs(rawInputs)) || {};
        Object.keys(c).forEach(function (k) { tokens[k] = c[k]; });
      }
    }
    return { tokens: tokens, vals: vals, q: q, opt: opt };
  }

  function questionView(qid, rawAmounts, rawInputs) {
    var q = getQuestion(qid);
    if (!q) return null;
    var c = collectTokens(qid, null, rawAmounts, rawInputs);
    return {
      eyebrow: q.eyebrow,
      title: tokenize(q.title, c.tokens),
      purpose: tokenize(q.purpose || '', c.tokens),
      shockNote: q.shockNote ? tokenize(q.shockNote, c.tokens) : '',
      desc: tokenize(q.desc, c.tokens),
      prompt: tokenize(q.prompt, c.tokens)
    };
  }

  function optionView(qid, oid, rawAmounts, rawInputs) {
    var c = collectTokens(qid, oid, rawAmounts, rawInputs);
    if (!c.q || !c.opt) return null;
    return {
      label: tokenize(c.opt.label, c.tokens),
      sub: tokenize(c.opt.sub, c.tokens),
      chips: (c.opt.chips || []).map(function (s) { return tokenize(s, c.tokens); }),
      speech: tokenize(c.opt.speech, c.tokens),
      doNothing: !!c.opt.doNothing
    };
  }

  /* ── Inputs / answers normalization ───────────────────────────── */
  function normalizeInputs(raw) {
    var src = raw || {}, out = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      var v = Number(src[k]);
      if (!isFinite(v)) v = DEFAULTS[k];
      var lim = LIMITS[k];
      out[k] = clamp(v, lim[0], lim[1]);
    });
    /* Backward compatibility: an older link with a single paydown total (py=) is read as principal. */
    var hasSplit = (src.principal !== undefined && src.principal !== null && src.principal !== '') ||
      (src.interest !== undefined && src.interest !== null && src.interest !== '');
    if (!hasSplit && src.paydown !== undefined && src.paydown !== null && src.paydown !== '') {
      var py = Number(src.paydown);
      out.principal = clamp(isFinite(py) ? py : DEFAULTS.principal, LIMITS.principal[0], LIMITS.principal[1]);
      out.interest = 0;
    }
    ['cash', 'debt', 'revenue', 'fixed', 'ads', 'takeHome', 'principal', 'interest'].forEach(function (k) { out[k] = Math.round(out[k]); });
    out.apr = Math.round(out.apr * 10) / 10;
    out.feePct = Math.round(out.feePct * 10) / 10;
    out.taxPct = Math.round(out.taxPct * 10) / 10;
    /* Single source of truth: total monthly debt payment = principal + interest (never double counted). */
    out.paydown = out.principal + out.interest;
    return out;
  }

  /* Answers are stored as arrays per question: multi-select + the mutual-exclusive 'x' (Do nothing). */
  function normalizeAnswers(raw) {
    var src = raw || {}, out = {};
    QUESTIONS.forEach(function (q) {
      var v = src[q.id];
      var list = [];
      if (Array.isArray(v)) list = v.slice();
      else if (typeof v === 'string' && v.length > 1 && /^[abcdx]+$/.test(v)) list = v.split('');
      else if (typeof v === 'string' && v) list = [v];
      var clean = [];
      list.forEach(function (id) {
        if (OPT_MAP[q.id][id] && clean.indexOf(id) < 0) clean.push(id);
      });
      if (clean.indexOf('x') >= 0) clean = ['x']; // Do nothing is mutually exclusive with every other card
      out[q.id] = clean;
    });
    return out;
  }

  function hasAns(answers, qid, oid) {
    return !!(answers && answers[qid] && answers[qid].indexOf(oid) >= 0);
  }

  /* ── Debt payoff helpers ──────────────────────────────────────── */
  function payoffMonthsForDebt(principal, aprPct, payment, holdMonths, extraFeePct) {
    var p = Math.max(0, Number(principal) || 0);
    if (p <= 0.005) return 0;
    var apr = Math.max(0, Number(aprPct) || 0);
    var r = apr / 100 / 12;
    var pay = Math.max(0, Number(payment) || 0);
    var hold = Math.max(0, Math.round(Number(holdMonths) || 0));
    var months = 0;
    if (extraFeePct) p = p * (1 + extraFeePct / 100);
    if (hold > 0) {
      p = p * Math.pow(1 + r, hold);
      months += hold;
    }
    if (p <= 0.005) return months;
    if (pay <= 0) return null;
    if (pay <= p * r) return null;         // payment does not even cover monthly interest
    if (r <= 0) return months + Math.ceil(p / pay);
    var n = -Math.log(1 - (p * r) / pay) / Math.log(1 + r);
    return months + Math.ceil(n - 1e-9);
  }

  function payoffLabelShort(months) {
    if (months === 0) return 'now';
    if (months == null) return 'never at this payment';
    var y = Math.floor(months / 12), m = months % 12;
    if (y === 0) return m + ' mo';
    if (m === 0) return y + ' yr';
    return y + ' yr ' + m + ' mo';
  }

  function debtPlan(inputs, answers, rawAmounts) {
    var amount = function (qid, oid, key) {
      var r = readAmount(rawAmounts, qid, oid, key);
      return r ? r.value : 0;
    };
    var principal = inputs.debt, apr = inputs.apr, pay = inputs.paydown, hold = 0;
    if (hasAns(answers, 'q6', 'a')) {
      var extra = amount('q6', 'a', 'extraPay');
      if (extra > 0) pay += extra;
    }
    if (hasAns(answers, 'q6', 'b')) {
      var newApr = amount('q6', 'b', 'newApr');
      if (newApr > 0) {
        apr = newApr;
        var tf = amount('q6', 'b', 'transferFeePct');
        if (tf > 0) principal = principal * (1 + tf / 100);
      }
    }
    if (hasAns(answers, 'q6', 'c')) {
      var holdM = Math.round(amount('q6', 'c', 'holdMonths'));
      if (holdM > 0) hold = holdM;
    }
    if (hasAns(answers, 'q6', 'd')) {
      var borrow = amount('q6', 'd', 'clBorrow'), clApr = amount('q6', 'd', 'clApr');
      if (borrow > 0) {
        var total = principal + borrow;
        apr = (principal * apr + borrow * clApr) / total;
        principal = total;
      }
    }
    return { principal: principal, apr: apr, payment: pay, holdMonths: hold, feePct: 0 };
  }

  function payoffMonths(rawInputs, rawAnswers, rawAmounts) {
    var inputs = normalizeInputs(rawInputs), answers = normalizeAnswers(rawAnswers);
    var dp = debtPlan(inputs, answers, rawAmounts);
    return payoffMonthsForDebt(dp.principal, dp.apr, dp.payment, dp.holdMonths, dp.feePct);
  }

  /* ── Build monthly plan from the six choices (multi-select aware) ─ */
  function buildPlan(inputs, answers, rawAmounts) {
    var amount = function (qid, oid, key) {
      var r = readAmount(rawAmounts, qid, oid, key);
      return r ? r.value : 0;
    };
    var sel = function (qid, oid) { return hasAns(answers, qid, oid); };
    var p = {
      revenueMult: 1, revenueAdd: 0,
      feeCut: 0, fixedDelta: 0, adsMult: 1,
      taxOverride: null, taxCut: 0,
      paydown: inputs.paydown, apr: inputs.apr,
      startCashDelta: 0, startDebtDelta: 0,
      stress: START_STRESS, time: START_TIME,
      skipMonths: 0, skipPenaltyPct: 0, holdMonths: 0,
      order: null, extraPay: 0, notes: {}
    };

    /* Q1 — every selected move stacks; an amount or % of 0 disables that item. */
    if (sel('q1', 'a')) {
      var pricePct = amount('q1', 'a', 'pricePct'), lossPct = amount('q1', 'a', 'volumeLossPct');
      if (pricePct > 0) {
        p.revenueMult *= (1 + pricePct / 100) * (1 - lossPct / 100);
        p.stress += 4;
      }
    }
    if (sel('q1', 'b')) {
      var feeCutPts = amount('q1', 'b', 'feeCutPts'), auditHours = amount('q1', 'b', 'auditHours');
      if (feeCutPts > 0) {
        p.feeCut += feeCutPts;
        p.time += auditHours * 2;
        p.stress += 2;
      }
    }
    if (sel('q1', 'c')) {
      var disc = amount('q1', 'c', 'discountPct'), gain = amount('q1', 'c', 'volumeGainPct');
      if (disc > 0) {
        p.revenueMult *= (1 - disc / 100) * (1 + gain / 100);
        p.stress += 5; p.time += 6;
      }
    }

    if (sel('q2', 'a')) {
      var adCutA = amount('q2', 'a', 'adCutPct');
      if (adCutA > 0) {
        p.adsMult *= (1 - adCutA / 100);
        p.revenueMult *= (1 - amount('q2', 'a', 'salesDropPct') / 100);
        p.stress -= 3;
      }
    }
    if (sel('q2', 'b')) {
      var adCutB = amount('q2', 'b', 'adCutPct');
      if (adCutB > 0) {
        p.adsMult *= (1 - adCutB / 100);
        p.revenueMult *= (1 - amount('q2', 'b', 'salesDropPct') / 100);
        p.stress -= 2;
      }
      p.time += amount('q2', 'b', 'contentHours') * 2;
    }
    if (sel('q2', 'c')) {
      var boost = amount('q2', 'c', 'boostPct'), roas = amount('q2', 'c', 'roas');
      if (boost > 0 && roas > 0) {
        p.adsMult *= (1 + boost / 100);
        p.revenueAdd += inputs.ads * (boost / 100) * roas;
        p.stress += 7; p.time += 4;
      }
    }

    if (sel('q3', 'a')) {
      var cutA = amount('q3', 'a', 'monthlyCut');
      if (cutA > 0) { p.fixedDelta -= cutA; p.time += 4; p.stress -= 2; }
    }
    if (sel('q3', 'b')) {
      var cutB = amount('q3', 'b', 'monthlyCut');
      if (cutB > 0) { p.fixedDelta -= cutB; p.time += amount('q3', 'b', 'negotiationHours') * 2; }
    }
    if (sel('q3', 'c')) {
      var savedC = amount('q3', 'c', 'monthlySaved');
      if (savedC > 0) {
        p.startCashDelta -= amount('q3', 'c', 'upfront');
        p.fixedDelta -= savedC;
        p.stress -= 1;
      }
    }

    if (sel('q4', 'a')) {
      var newTaxPct = amount('q4', 'a', 'newTaxPct');
      if (newTaxPct > 0) { p.taxOverride = newTaxPct; p.stress -= 6; }
    }
    if (sel('q4', 'b')) {
      var skipM = Math.round(amount('q4', 'b', 'skipMonths'));
      if (skipM > 0) {
        p.skipMonths = skipM;
        p.skipPenaltyPct = amount('q4', 'b', 'penaltyPct');
        p.stress += 10;
      }
    }
    if (sel('q4', 'c')) {
      var taxSavePts = amount('q4', 'c', 'taxSavingPts');
      if (taxSavePts > 0) {
        p.startCashDelta -= amount('q4', 'c', 'setupCost');
        p.fixedDelta += amount('q4', 'c', 'payrollMonthly');
        p.taxCut += taxSavePts;
        p.stress += 5; p.time += 6;
      }
    }

    if (sel('q5', 'a')) {
      var hoursBack = amount('q5', 'a', 'hoursBack');
      if (hoursBack > 0) {
        p.fixedDelta += amount('q5', 'a', 'monthlyCost');
        p.time -= hoursBack * 0.72;
        p.stress -= 6;
      }
    }
    if (sel('q5', 'b')) {
      var oRev = amount('q5', 'b', 'orderRevenue'), oMargin = amount('q5', 'b', 'marginPct');
      if (oRev > 0 && oMargin > 0) {
        p.order = {
          revenue: oRev,
          marginPct: oMargin,
          month: clamp(Math.round(amount('q5', 'b', 'orderMonth')), 1, MONTHS)
        };
        p.stress += 7; p.time += 8;
      }
    }
    if (sel('q5', 'c')) {
      var gainC = amount('q5', 'c', 'revenueGainPct');
      if (gainC > 0) {
        p.startCashDelta -= amount('q5', 'c', 'setupCost');
        p.fixedDelta += amount('q5', 'c', 'monthlyFee');
        p.revenueMult *= (1 + gainC / 100);
        p.stress += 4; p.time += 12;
      }
    }

    if (sel('q6', 'a')) {
      var extraPay = amount('q6', 'a', 'extraPay');
      if (extraPay > 0) { p.extraPay = extraPay; p.paydown += extraPay; p.stress += 3; }
    }
    if (sel('q6', 'b')) {
      var newApr2 = amount('q6', 'b', 'newApr');
      if (newApr2 > 0) {
        p.apr = newApr2;
        p.startDebtDelta += inputs.debt * amount('q6', 'b', 'transferFeePct') / 100;
        p.stress -= 3; p.time += 2;
      }
    }
    if (sel('q6', 'c')) {
      var holdM2 = Math.round(amount('q6', 'c', 'holdMonths'));
      if (holdM2 > 0) { p.holdMonths = holdM2; p.stress -= 5; }
    }
    if (sel('q6', 'd')) {
      var clBorrow = amount('q6', 'd', 'clBorrow'), clApr = amount('q6', 'd', 'clApr');
      if (clBorrow > 0) {
        var baseDebt = inputs.debt + p.startDebtDelta;
        var totalDebt = baseDebt + clBorrow;
        /* Blend the credit-line APR into the debt balance interest (weighted average). */
        p.apr = (baseDebt * p.apr + clBorrow * clApr) / totalDebt;
        p.startDebtDelta += clBorrow;
        p.stress += 6;
      }
    }

    p.taxPct = p.taxOverride != null ? Math.max(0, p.taxOverride - p.taxCut) : Math.max(0, inputs.taxPct - p.taxCut);
    p.taxPct = clamp(p.taxPct, 0, 60);
    p.stress = clamp(p.stress, 0, 100);
    p.time = clamp(p.time, 0, 100);

    p.revenue = Math.max(0, inputs.revenue * p.revenueMult + p.revenueAdd);
    p.fixed = Math.max(0, inputs.fixed + p.fixedDelta);
    p.ads = Math.max(0, inputs.ads * p.adsMult);
    p.feePct = clamp(inputs.feePct - p.feeCut, 0, 60);
    return p;
  }

  function burnoutOf(stress, time) { return Math.round((stress + time) / 2); }
  function burnoutLabel(v) {
    if (v < 40) return 'Low';
    if (v < 60) return 'Moderate';
    if (v < 75) return 'Elevated';
    return 'High';
  }

  /* ── Main simulation ──────────────────────────────────────────── */
  function simulate(rawInputs, rawAnswers, rawAmounts) {
    var inputs = normalizeInputs(rawInputs);
    var answers = normalizeAnswers(rawAnswers);
    var plan = buildPlan(inputs, answers, rawAmounts);

    var cash = inputs.cash + plan.startCashDelta;
    var debt = Math.max(0, inputs.debt + plan.startDebtDelta);
    if (cash < 0) { debt += -cash; cash = 0; }

    var fees = plan.revenue * plan.feePct / 100;
    var preTax = plan.revenue - fees - plan.fixed - plan.ads;
    var tax = Math.max(0, preTax) * plan.taxPct / 100;
    var netProfit = preTax - tax;
    var cashflow = netProfit - inputs.takeHome - plan.paydown;
    var feeDragPct = plan.revenue > 0 ? (fees + plan.ads) / plan.revenue * 100 : 0;

    var orderNet = 0;
    if (plan.order) {
      var orderProfit = plan.order.revenue * plan.order.marginPct / 100;
      orderNet = Math.max(0, orderProfit) * (1 - plan.taxPct / 100);
    }

    var series = [{ month: 0, netWorth: round2(cash - debt), cash: round2(cash), debt: round2(debt) }];
    var snapshots = {};
    var skippedTax = 0;
    var cumNet = 0, cumOwner = 0, cumShortfall = 0;
    var orderEventNet = 0, catchUpBill = 0;
    var lastMonth = null;

    for (var m = 1; m <= MONTHS; m++) {
      if (cash > 0) cash += cash * CASH_APR / 100 / 12;

      var deferred = plan.skipMonths > 0 && m <= plan.skipMonths;
      var taxEff = deferred ? 0 : plan.taxPct;
      var mTax = preTax > 0 ? preTax * taxEff / 100 : 0;
      if (deferred && preTax > 0) skippedTax += preTax * plan.taxPct / 100;
      var mNet = preTax - mTax;
      cash += mNet;

      if (plan.order && m === plan.order.month && orderNet > 0) {
        cash += orderNet;
        orderEventNet += orderNet;
      }
      if (plan.skipMonths > 0 && m === 13 && skippedTax > 0) {
        catchUpBill = skippedTax * (1 + plan.skipPenaltyPct / 100);
        cash -= catchUpBill;
        if (cash < 0) { debt += -cash; cash = 0; }
      }

      var payment = m <= plan.holdMonths ? 0 : plan.paydown;
      if (payment > 0) {
        var interest = debt * plan.apr / 100 / 12;
        if (payment >= debt + interest) { payment = debt + interest; debt = 0; }
        else { debt = debt + interest - payment; }
        cash -= payment;
        if (cash < 0) { debt += -cash; cash = 0; }
      } else {
        debt += debt * plan.apr / 100 / 12;
      }

      var ownerPaid;
      if (cash >= inputs.takeHome) { ownerPaid = inputs.takeHome; cash -= inputs.takeHome; }
      else { ownerPaid = Math.max(0, cash); cash = 0; }
      var shortfall = inputs.takeHome - ownerPaid;

      cumNet += mNet;
      cumOwner += ownerPaid;
      cumShortfall += shortfall;

      var runCashflow = mNet - inputs.takeHome - (m <= plan.holdMonths ? 0 : plan.paydown);
      var bo = burnoutOf(plan.stress, plan.time);

      lastMonth = {
        month: m, netProfit: round2(mNet), preTax: round2(preTax), tax: round2(mTax),
        cashflow: round2(runCashflow), payment: round2(payment), ownerPaid: round2(ownerPaid),
        shortfall: round2(shortfall), cash: round2(cash), debt: round2(debt),
        netWorth: round2(cash - debt)
      };

      if (m === 12 || m === 24 || m === 48) {
        snapshots['y' + (m / 12)] = {
          cash: round2(cash), debt: round2(debt), netWorth: round2(cash - debt),
          netProfit: round2(mNet), cashflow: round2(runCashflow), ownerPaid: round2(ownerPaid),
          shortfall: round2(shortfall), cumNetProfit: round2(cumNet), cumOwner: round2(cumOwner),
          cumShortfall: round2(cumShortfall), stress: plan.stress, time: plan.time, burnout: bo
        };
      }
      series.push({ month: m, netWorth: round2(cash - debt), cash: round2(cash), debt: round2(debt) });
    }

    var sim = {
      inputs: inputs,
      answers: answers,
      plan: {
        revenue: round2(plan.revenue), fixed: round2(plan.fixed), ads: round2(plan.ads),
        feePct: round2(plan.feePct), taxPct: round2(plan.taxPct), apr: round2(plan.apr),
        paydown: round2(plan.paydown), takeHome: inputs.takeHome,
        skipMonths: plan.skipMonths, holdMonths: plan.holdMonths,
        stress: plan.stress, time: plan.time, feeCut: plan.feeCut,
        startCashDelta: plan.startCashDelta, startDebtDelta: round2(plan.startDebtDelta)
      },
      monthly: {
        revenue: round2(plan.revenue), fees: round2(fees), fixed: round2(plan.fixed), ads: round2(plan.ads),
        preTax: round2(preTax), tax: round2(tax), netProfit: round2(netProfit),
        takeHome: inputs.takeHome, paydown: round2(plan.paydown), cashflow: round2(cashflow),
        feeDragPct: Math.round(feeDragPct * 10) / 10, marginPct: plan.revenue > 0 ? Math.round(netProfit / plan.revenue * 1000) / 10 : 0
      },
      payoffMonth: payoffMonths(inputs, answers, rawAmounts),
      payoffLabel: payoffLabelShort(payoffMonths(inputs, answers, rawAmounts)),
      stress: plan.stress,
      time: plan.time,
      burnout: burnoutOf(plan.stress, plan.time),
      burnoutLabel: burnoutLabel(burnoutOf(plan.stress, plan.time)),
      finalCash: round2(cash),
      finalDebt: round2(debt),
      finalNetWorth: round2(cash - debt),
      finalCashflow: lastMonth ? lastMonth.cashflow : round2(cashflow),
      finalNetProfit: lastMonth ? lastMonth.netProfit : round2(netProfit),
      orderNet: round2(orderNet),
      catchUpBill: round2(catchUpBill),
      series: series,
      snapshots: snapshots,
      lastMonth: lastMonth
    };
    sim.ending = classifyEnding(inputs, answers, sim, null);
    return sim;
  }

  /* ── Endings ──────────────────────────────────────────────────── */
  var ENDINGS = {
    architect: {
      key: 'architect', badge: '🏗️', pose: 'happy', title: 'Margin Architect',
      line: 'You fixed the margin, paid yourself, and kept money in the bank. Nothing heroic — just the right levers in the right order.',
      desc: 'Fees, prices, costs and cash all moved together. This is a business that can keep paying you without a surprise every quarter.'
    },
    feeauditor: {
      key: 'feeauditor', badge: '🔎', pose: 'work', title: 'Fee Auditor',
      line: 'You went after the fee stack and ad waste first. Every point you took back shows up in the bank.',
      desc: 'You stopped treating platform fees and ad spend as weather. That discipline compounds every single month.'
    },
    grower: {
      key: 'grower', badge: '🚀', pose: 'work', title: 'Growth Operator',
      line: 'The money moved — but so did your week. You are the bottleneck now, and the schedule is the first thing to break.',
      desc: 'Revenue and profit went up, and so did stress and hours. Protect sleep, food and one rest day before this pace costs you more than it earns.'
    },
    operator: {
      key: 'operator', badge: '🛡️', pose: 'family', title: 'Steady Operator',
      line: 'You bought back time and built a buffer. Slower growth, but a business that does not need you at 11 pm.',
      desc: 'You chose capacity and a cash cushion over chasing every sale. That is what makes the next year survivable.'
    },
    survivor: {
      key: 'survivor', badge: '⚠️', pose: 'worried', title: 'Cash-Tight Survivor',
      line: 'The plan still runs negative. That is not a failure — it is a diagnosis. Start with the fee drag and your pay-yourself-first number.',
      desc: 'Cash and net worth are not fixed yet. Go back to the largest lever: fee drag, price, or the debt payment that is eating the month.'
    }
  };
  function endingCopy(e) {
    return { key: e.key, badge: e.badge, pose: e.pose, title: e.title, line: e.line, desc: e.desc,
      // aliases kept for older template code
      titleText: e.title, badgeText: e.badge, descText: e.desc };
  }
  function classifyEnding(inputs, answers, sim) {
    var y4 = sim.snapshots.y4;
    var key;
    if (sim.finalNetWorth < 0 || (y4 && y4.cash <= 0.01 && y4.cashflow < 0)) key = 'survivor';
    else if (sim.burnout >= 68) key = 'grower';
    else if (hasAns(answers, 'q5', 'a') || sim.time <= 42) key = 'operator';
    else if (hasAns(answers, 'q1', 'b') || hasAns(answers, 'q2', 'a') || hasAns(answers, 'q2', 'b')) key = 'feeauditor';
    else key = 'architect';
    return endingCopy(ENDINGS[key]);
  }

  /* ── 5-stage readiness grade (transparent rubric) ───────────────
   * Runway Years = 4-Year Net Worth ÷ (Monthly Target Take-Home × 12)
   * If the monthly target take-home is 0 or less, $2,500/mo is used.
   *   Stage 1 · Thriving : >= 2.5 years (30+ months cushion) — debt-free or ultra-low debt
   *   Stage 2 · Stable   : 1.2 – 2.5 years (14–30 months cushion)
   *   Stage 3 · Caution  : 0.5 – 1.2 years (6–14 months cushion)
   *   Stage 4 · Fragile  : 0 – 0.5 years (0–6 months cushion)
   *   Stage 5 · Critical : negative net worth or debt trap
   */
  var STAGE_DEFAULT_MONTHLY = 2500;
  var STAGES = [
    {
      n: 1, key: 'thriving', label: 'Thriving', image: '/assets/simulator/stage-1.png', imageFile: 'stage-1.png',
      minRunway: 2.5, rule: '2.5+ years runway', cushion: '30+ months cushion · debt-free or ultra-low debt',
      summary: 'Best readiness — work by choice',
      desc: 'A 30+ month cushion means one slow quarter is an inconvenience, not a crisis. You work because you choose to.'
    },
    {
      n: 2, key: 'stable', label: 'Stable', image: '/assets/simulator/stage-2.png', imageFile: 'stage-2.png',
      minRunway: 1.2, rule: '1.2 – 2.5 years runway', cushion: '14–30 months cushion',
      summary: 'Strong buffer, sustainable pace',
      desc: 'Your buffer covers more than a year of take-home. Keep the fee drag and debt interest down and the pace holds.'
    },
    {
      n: 3, key: 'caution', label: 'Caution', image: '/assets/simulator/stage-3.png', imageFile: 'stage-3.png',
      minRunway: 0.5, rule: '0.5 – 1.2 years runway', cushion: '6–14 months cushion',
      summary: 'Halfway there — tight margin for shocks',
      desc: 'You have half a year to a year of take-home in net worth. A slow quarter, a fee hike or a tax bill can wipe out most of it.'
    },
    {
      n: 4, key: 'fragile', label: 'Fragile', image: '/assets/simulator/stage-4.png', imageFile: 'stage-4.png',
      minRunway: 0, rule: '0 – 0.5 years runway', cushion: '0–6 months cushion',
      summary: 'Underprepared — one slow month hurts',
      desc: 'Less than six months of take-home in net worth. One slow month, a payout hold or a surprise bill goes straight onto the card.'
    },
    {
      n: 5, key: 'critical', label: 'Critical', image: '/assets/simulator/stage-5.png', imageFile: 'stage-5.png',
      minRunway: null, rule: 'Negative net worth or debt trap', cushion: 'No runway · debt > cash',
      summary: 'Unprepared — must keep grinding to survive',
      desc: 'Debt is larger than cash, so there is no runway at all. The priority is stopping the bleed: fees, ad waste and debt interest.'
    }
  ];

  function stageBasis(rawInputs) {
    var inputs = normalizeInputs(rawInputs);
    var take = Number(inputs.takeHome) || 0;
    var usedDefault = !(take > 0);
    var monthlyTarget = usedDefault ? STAGE_DEFAULT_MONTHLY : take;
    return { takeHome: take, monthlyTarget: monthlyTarget, annualTarget: monthlyTarget * 12, usedDefault: usedDefault };
  }

  function stageFromNetWorth(netWorth, monthlyTarget, usedDefault) {
    var nw = round2(netWorth);
    var mt = Number(monthlyTarget) > 0 ? Number(monthlyTarget) : STAGE_DEFAULT_MONTHLY;
    var annual = mt * 12;
    var rawRunway = nw < 0 ? null : nw / annual;
    var n = nw < 0 ? 5 : (rawRunway >= 2.5 ? 1 : rawRunway >= 1.2 ? 2 : rawRunway >= 0.5 ? 3 : 4);
    var def = STAGES[n - 1];
    var next = n > 1 ? STAGES[n - 2] : null;
    var nextMin = next ? (next.minRunway || 0) : null;
    var nextThreshold = next ? Math.round(nextMin * annual * 100) / 100 : null;
    var amountToNext = next ? Math.max(0, round2(nextThreshold - nw)) : 0;
    return {
      stage: n,
      key: def.key,
      label: def.label,
      name: 'Stage ' + n + ' · ' + def.label,
      badge: 'Stage ' + n + ' · ' + def.label,
      image: def.image,
      imageFile: def.imageFile,
      summary: def.summary,
      desc: def.desc,
      rule: def.rule,
      cushion: def.cushion,
      netWorth: nw,
      monthlyTarget: mt,
      annualTarget: Math.round(annual * 100) / 100,
      usedDefault: !!usedDefault,
      runwayYears: rawRunway == null ? null : Math.round(rawRunway * 100) / 100,
      runwayExact: rawRunway,
      topStage: n === 1,
      nextStage: next ? next.n : null,
      nextStageLabel: next ? next.label : null,
      nextStageName: next ? ('Stage ' + next.n + ' · ' + next.label) : null,
      nextStageMinRunway: nextMin,
      nextStageNetWorth: nextThreshold,
      amountToNext: amountToNext,
      monthsToNext: next && amountToNext > 0 ? Math.ceil(amountToNext / mt) : 0,
      stages: STAGES
    };
  }

  /* Grade a 4-year net worth against the monthly take-home target. */
  function stageGrade(netWorth, rawInputs) {
    var basis = stageBasis(rawInputs);
    return stageFromNetWorth(netWorth, basis.monthlyTarget, basis.usedDefault);
  }

  /* Grade the simulator result for a full set of inputs/answers/amounts. */
  function stageOf(rawInputs, rawAnswers, rawAmounts) {
    var inputs = normalizeInputs(rawInputs);
    var sim = simulate(inputs, rawAnswers || {}, rawAmounts || {});
    return stageGrade(sim.finalNetWorth, inputs);
  }

  /* ── Reference paths: Baseline vs Aggressive fee-cut plan ─────── */
  var AGGRESSIVE_ANSWERS = { q1: ['b'], q2: ['a'], q3: ['b'], q4: ['a'], q5: ['a'], q6: ['a'] };
  var AGGRESSIVE_AMOUNTS = {
    'q1.feeCutPts': 3.0, 'q1.auditHours': 4,
    'q2.adCutPct': 50, 'q2.salesDropPct': 1,
    'q3.monthlyCut': 450, 'q3.negotiationHours': 3,
    'q4.newTaxPct': 28,
    'q5.monthlyCost': 520, 'q5.hoursBack': 20,
    'q6.extraPay': 300
  };

  function referencePaths(rawInputs, rawAmounts) {
    var inputs = normalizeInputs(rawInputs);
    var baseline = simulate(inputs, {}, {});
    var aggAmounts = Object.assign({}, rawAmounts || {}, AGGRESSIVE_AMOUNTS);
    var aggressive = simulate(inputs, AGGRESSIVE_ANSWERS, aggAmounts);
    return {
      baseline: baseline,
      aggressive: aggressive,
      labels: {
        baseline: 'Baseline — no changes',
        mine: 'Your reset plan',
        aggressive: 'Aggressive fee-cut plan'
      }
    };
  }

  /* ── HUD summary (reacts to partial answers) ──────────────────── */
  function hud(rawInputs, rawAnswers, rawAmounts) {
    var sim = simulate(rawInputs, rawAnswers, rawAmounts);
    var mo = sim.monthly;
    var runway = null;
    if (mo.cashflow < -0.5) {
      var burn = -mo.cashflow;
      runway = Math.floor(sim.inputs.cash / burn);
    }
    return {
      netProfit: mo.netProfit,
      feeDragPct: mo.feeDragPct,
      taxReserve: mo.tax,
      cashflow: mo.cashflow,
      cashflowSigned: signedUSD(mo.cashflow),
      cash: sim.inputs.cash,
      debt: sim.inputs.debt,
      netWorth: round2(sim.inputs.cash - sim.inputs.debt),
      payoffMonth: sim.payoffMonth,
      payoffLabel: sim.payoffLabel,
      burnout: sim.burnout,
      burnoutLabel: sim.burnoutLabel,
      stress: sim.stress,
      time: sim.time,
      runway: runway,
      sim: sim
    };
  }

  /* ── Related guide picker (all slugs exist under /posts/) ─────── */
  var GUIDE_CATALOG = {
    'etsy-seller-fees-2026': { tag: 'Etsy', title: 'Etsy Fees 2026: 6.5% Advertised, 24% With Offsite Ads' },
    'etsy-offsite-ads-fee-guide-2026': { tag: 'Fees', title: 'Etsy Offsite Ads: 15% Under $10,000, 12% Above' },
    'etsy-ads-roas-break-even-2026': { tag: 'Ads', title: 'Etsy Ads 2026: When 4x ROAS Still Loses Money' },
    'break-even-roas-formula-ecommerce': { tag: 'Ads', title: 'Break-Even ROAS: 4x Ad Return at a 25% Margin' },
    'bundle-pricing-strategy-increase-aov': { tag: 'Pricing', title: 'Bundle Pricing: Why One $36 Order Beats Three $12' },
    'gross-margin-vs-markup-formula': { tag: 'Pricing', title: 'Gross Margin vs Markup: 50% Markup Is 33.3% Margin' },
    'etsy-free-shipping-pricing-math': { tag: 'Pricing', title: 'Etsy Free Shipping at $35: The Real Margin Cost' },
    '1099-quarterly-taxes-2026': { tag: 'Taxes', title: '1099 Quarterly Taxes 2026: 4 Dates and 15.3% Rate' },
    'irs-underpayment-penalty-2026': { tag: 'Taxes', title: 'IRS Underpayment Penalty 2026: 8% Rate & Safe Harbor' },
    'llc-vs-sole-proprietor-tax-math': { tag: 'Taxes', title: 'LLC vs S-Corp: The 15.3% Tax Break, Explained' },
    'bookkeeping-monthly-close-1099-sellers': { tag: 'Books', title: 'Bookkeeping for Sellers: A 30-Minute Monthly Close' },
    'schedule-c-deductions-online-sellers': { tag: 'Taxes', title: 'Schedule C Deductions: What Etsy Sellers Forget' },
    'etsy-payout-schedule-reserve-2026': { tag: 'Payouts', title: 'Etsy Payout Schedule 2026: 14 Days, Mondays & Reserves' },
    'shopify-vs-etsy-fees-2026': { tag: 'Channels', title: 'Shopify vs Etsy Fees 2026: Where $30 Sells Better' },
    'product-return-rate-hidden-margin-killer': { tag: 'Margin', title: 'Returns Kill 30% Margins at a 10% Return Rate' }
  };
  function pickGuides(rawAnswers) {
    var a = normalizeAnswers(rawAnswers);
    var keys = [];
    function add(k) { if (GUIDE_CATALOG[k] && keys.indexOf(k) < 0) keys.push(k); }
    add('etsy-seller-fees-2026');
    if (hasAns(a, 'q1', 'a')) { add('bundle-pricing-strategy-increase-aov'); add('gross-margin-vs-markup-formula'); }
    if (hasAns(a, 'q1', 'b')) add('etsy-offsite-ads-fee-guide-2026');
    if (hasAns(a, 'q1', 'c')) add('etsy-free-shipping-pricing-math');
    if (hasAns(a, 'q2', 'a') || hasAns(a, 'q2', 'b')) add('etsy-ads-roas-break-even-2026');
    if (hasAns(a, 'q2', 'c')) add('break-even-roas-formula-ecommerce');
    if (a.q3 && a.q3.length && a.q3[0] !== 'x') add('schedule-c-deductions-online-sellers');
    if (hasAns(a, 'q4', 'a')) add('1099-quarterly-taxes-2026');
    if (hasAns(a, 'q4', 'b')) add('irs-underpayment-penalty-2026');
    if (hasAns(a, 'q4', 'c')) add('llc-vs-sole-proprietor-tax-math');
    if (hasAns(a, 'q5', 'a')) add('bookkeeping-monthly-close-1099-sellers');
    if (hasAns(a, 'q5', 'b')) add('etsy-payout-schedule-reserve-2026');
    if (hasAns(a, 'q5', 'c')) add('shopify-vs-etsy-fees-2026');
    if (hasAns(a, 'q6', 'a')) add('etsy-payout-schedule-reserve-2026');
    if (hasAns(a, 'q6', 'c') || hasAns(a, 'q6', 'd')) add('bookkeeping-monthly-close-1099-sellers');
    ['1099-quarterly-taxes-2026', 'etsy-ads-roas-break-even-2026', 'schedule-c-deductions-online-sellers', 'etsy-offsite-ads-fee-guide-2026', 'product-return-rate-hidden-margin-killer'].forEach(add);
    return keys.slice(0, 3).map(function (k) {
      return { slug: k, href: '/posts/' + k, tag: GUIDE_CATALOG[k].tag, title: GUIDE_CATALOG[k].title };
    });
  }

  /* ── Share link encode / decode ───────────────────────────────── */
  var Q_KEYS = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'];
  var INPUT_KEYS = [['cs', 'cash'], ['dt', 'debt'], ['ap', 'apr'], ['rv', 'revenue'], ['fx', 'fixed'], ['ad', 'ads'], ['fe', 'feePct'], ['tx', 'taxPct'], ['th', 'takeHome'], ['pr', 'principal'], ['it', 'interest']];

  function encodeAnswersCode(ans) {
    return Q_KEYS.map(function (k) {
      var arr = ans[k] || [];
      if (!arr.length) return 'n';
      if (arr.indexOf('x') >= 0) return 'x';
      return arr.slice().sort().join('');
    }).join('.');
  }

  function encodeShare(rawInputs, rawAnswers, rawAmounts) {
    var inp = normalizeInputs(rawInputs), ans = normalizeAnswers(rawAnswers);
    var params = [];
    params.push('c=' + encodeAnswersCode(ans));
    INPUT_KEYS.forEach(function (pair) { params.push(pair[0] + '=' + encodeURIComponent(String(inp[pair[1]]))); });
    var am = Object.keys(rawAmounts || {}).filter(function (k) { return /^q[1-6](\.[a-d])?\.[A-Za-z]+$/.test(k) && isFinite(Number(rawAmounts[k])); })
      .map(function (k) { return k + ':' + rawAmounts[k]; }).join('_');
    if (am) params.push('am=' + encodeURIComponent(am));
    return '?' + params.join('&');
  }

  function decodeShare(search) {
    var s = String(search || '').replace(/^\?/, '');
    if (!s) return null;
    var sp = {};
    s.split('&').forEach(function (pair) {
      var i = pair.indexOf('=');
      if (i < 0) return;
      try { sp[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1)); }
      catch (e) { sp[pair.slice(0, i)] = pair.slice(i + 1); }
    });
    var c = sp.c;
    if (!c) return null;
    var answers = {};
    if (c.indexOf('.') >= 0) {
      /* New multi-select code: q1.q2.q3.q4.q5.q6, each 'n' (unanswered), 'x' (Do nothing), or letters like 'ab'. */
      var segs = c.split('.');
      if (segs.length !== 6) return null;
      for (var i = 0; i < 6; i++) {
        if (!/^(n|x|[abcd]{1,4})$/.test(segs[i])) return null;
        var seg = segs[i];
        if (seg === 'n') answers[Q_KEYS[i]] = [];
        else if (seg === 'x') answers[Q_KEYS[i]] = ['x'];
        else answers[Q_KEYS[i]] = seg.split('').sort();
      }
    } else if (/^[abcdx]{6}$/.test(c)) {
      /* Legacy single-choice link: one letter per question, 'x' = unanswered. */
      Q_KEYS.forEach(function (k, idx) {
        var ch = c[idx];
        answers[k] = ch === 'x' ? [] : [ch];
      });
    } else return null;
    var raw = {};
    INPUT_KEYS.forEach(function (pair) {
      if (sp[pair[0]] != null && sp[pair[0]] !== '') {
        var n = Number(String(sp[pair[0]]).replace(',', '.'));
        if (isFinite(n)) raw[pair[1]] = n;
      }
    });
    /* Legacy single paydown total (py=) from links shared before the principal/interest split. */
    if (sp.py != null && sp.py !== '') {
      var pyv = Number(String(sp.py).replace(',', '.'));
      if (isFinite(pyv)) raw.paydown = pyv;
    }
    var amounts = {};
    if (sp.am) {
      sp.am.split('_').forEach(function (kv) {
        var p = kv.split(':');
        if (p.length === 2 && /^q[1-6](\.[a-d])?\.[A-Za-z]+$/.test(p[0]) && isFinite(Number(p[1]))) amounts[p[0]] = Number(p[1]);
      });
    }
    return { inputs: normalizeInputs(raw), answers: normalizeAnswers(answers), amounts: amounts };
  }

  /* ── Report builder: illustrated interpretation + must-do + risks + not-to-do ── */
  function interestMonthly(debt, apr) { return Math.max(0, (Number(debt) || 0) * (Number(apr) || 0) / 100 / 12); }

  function buildStoryCards(sim, refs) {
    var mo = sim.monthly, y4 = sim.snapshots.y4;
    var base4 = refs.baseline.snapshots.y4;
    var diff = sim.finalNetWorth - refs.baseline.finalNetWorth;
    var feesAds = mo.fees + mo.ads;
    var feeDrag = mo.feeDragPct;
    var runway = mo.cashflow < -0.5 ? Math.floor(sim.inputs.cash / (-mo.cashflow)) : null;
    var cards = [];
    cards.push({
      pose: feeDrag > 19 ? 'worried' : (feeDrag < 15 ? 'happy' : 'work'),
      kicker: 'FEE + AD DRAG',
      big: fmtPct1(feeDrag) + '%',
      text: 'Platform fees (' + fmtUSD(mo.fees) + ') + ads (' + fmtUSD(mo.ads) + ') take <b>' + fmtUSD(feesAds) + ' a month</b> before you keep a dollar of profit.'
    });
    cards.push({
      pose: mo.netProfit > 0 ? 'work' : 'worried',
      kicker: 'NET PROFIT / MO',
      big: fmtUSD(mo.netProfit),
      text: 'After ' + fmtUSD(mo.fixed) + ' fixed costs and a ' + fmtNumTrim(sim.plan.taxPct) + '% tax reserve, that is a <b>' + fmtPct1(mo.marginPct) + '% margin</b> on ' + fmtUSD(mo.revenue) + ' in sales.'
    });
    cards.push({
      pose: mo.cashflow < 0 ? 'worried' : 'happy',
      kicker: 'MONTHLY CASHFLOW',
      big: signedUSD(mo.cashflow),
      text: 'You pay yourself ' + fmtUSD(sim.inputs.takeHome) + ' and send ' + fmtUSD(mo.paydown) + ' to debt (' + fmtUSD(sim.inputs.principal) + ' principal + ' + fmtUSD(sim.inputs.interest) + ' interest). ' +
        (mo.cashflow < 0
          ? 'Your ' + fmtUSD(sim.inputs.cash) + ' cash covers about <b>' + (runway == null ? '0' : runway) + ' months</b> before the take-home target gets cut.'
          : 'The surplus <b>rebuilds your cash buffer</b> every month.')
    });
    cards.push({
      pose: sim.ending.pose,
      kicker: '4-YEAR NET WORTH',
      big: signedShortUSD(sim.finalNetWorth),
      text: 'vs <b>' + signedShortUSD(base4.netWorth) + '</b> if nothing changes — a ' + signedShortUSD(diff) + ' swing. Debt-free in <b>' + sim.payoffLabel + '</b>.'
    });
    return cards;
  }

  function buildReport(rawInputs, rawAnswers, rawAmounts) {
    var inputs = normalizeInputs(rawInputs);
    var sim = simulate(inputs, rawAnswers, rawAmounts);
    var refs = referencePaths(inputs, rawAmounts);
    var ans = sim.answers;
    var mo = sim.monthly;
    var y4 = sim.snapshots.y4;
    var base4 = refs.baseline.snapshots.y4;
    var ending = sim.ending;
    var stage = stageGrade(sim.finalNetWorth, inputs);
    var diff = sim.finalNetWorth - refs.baseline.finalNetWorth;
    var runway = mo.cashflow < -0.5 ? Math.floor(inputs.cash / (-mo.cashflow)) : null;
    var feesAds = mo.fees + mo.ads;
    var sixMonthsFixed = inputs.fixed * 3;
    var rev1pt = inputs.revenue * 0.01;
    var interest = interestMonthly(inputs.debt, inputs.apr);
    var beRoas = mo.marginPct > 0 ? Math.round((100 / mo.marginPct) * 10) / 10 : null;
    var extraHours = sim.time > START_TIME + 2 || sim.stress >= 66 || hasAns(ans, 'q2', 'b') || hasAns(ans, 'q5', 'b') || hasAns(ans, 'q5', 'c') || hasAns(ans, 'q1', 'c') || hasAns(ans, 'q2', 'c') || hasAns(ans, 'q4', 'c');
    var basePay = refs.baseline.payoffLabel;
    var f = fmtUSD;

    /* 1. Illustration story cards + detailed interpretation lines */
    var story = buildStoryCards(sim, refs);

    var interpretation = [];
    interpretation.push('On <b>' + f(mo.revenue) + '</b> in monthly sales, platform fees take <b>' + f(mo.fees) + '</b> and ads take <b>' + f(mo.ads) + '</b> — a <b>' + fmtPct1(mo.feeDragPct) + '% effective fee drag</b>. After ' + f(mo.fixed) + ' in fixed costs and a ' + fmtNumTrim(sim.plan.taxPct) + '% tax reserve, monthly net profit is <b>' + f(mo.netProfit) + '</b> (' + fmtPct1(mo.marginPct) + '% of revenue).');
    interpretation.push('You want to pay yourself <b>' + f(inputs.takeHome) + '</b> and send <b>' + f(mo.paydown) + '</b> to debt every month (' + f(inputs.principal) + ' principal + ' + f(inputs.interest) + ' interest). That leaves a monthly cashflow of <b>' + signedUSD(mo.cashflow) + '</b>. ' +
      (mo.cashflow < 0
        ? 'At that rate your ' + f(inputs.cash) + ' cash cushion lasts about <b>' + (runway == null ? 0 : runway) + ' months</b> before the take-home target has to be cut.'
        : 'That surplus rebuilds your cash buffer — month 48 ends with <b>' + f(sim.finalCash) + '</b> in cash.'));
    interpretation.push('With nothing changed, 4 years ends at <b>' + signedUSD(base4.netWorth) + '</b> net worth (cash − debt). Your reset plan ends at <b>' + signedUSD(sim.finalNetWorth) + '</b> — <b>' + signedShortUSD(diff) + '</b> better. Debt-free in <b>' + sim.payoffLabel + '</b> instead of ' + basePay + '.');

    /* 2. Must-do action guide (dynamic) */
    var actions = [];
    actions.push({ tag: 'FEES', text: 'Check the fee stack before your next payout. Every <b>1 point</b> of fee drag is <b>' + fmtUSD(rev1pt) + '/mo</b> (' + fmtUSD(rev1pt * 12) + '/yr) on ' + f(inputs.revenue) + ' in sales — read the payout breakdown line by line.' });
    if (hasAns(ans, 'q1', 'a')) actions.push({ tag: 'PRICING', text: 'Keep the price move: your top 10 SKUs added <b>' + signedUSD(mo.revenue - inputs.revenue) + '/mo</b> in sales. Re-check units after 2 weeks before touching the rest.' });
    else actions.push({ tag: 'PRICING', text: 'Raise the 10 SKUs that sell fastest — even +5% on your best sellers adds <b>' + fmtUSD(inputs.revenue * 0.04) + '/mo</b> after fees. Watch units for 2 weeks.' });
    actions.push({ tag: 'ADS', text: 'Set a break-even ROAS floor at about <b>' + (beRoas == null ? '4.5' : beRoas) + 'x</b> at your ' + fmtPct1(mo.marginPct) + '% net margin. Pause any campaign below it every Friday — ads this month: <b>' + f(mo.ads) + '</b>.' });
    actions.push({ tag: 'TAX', text: 'Move <b>' + fmtNumTrim(sim.plan.taxPct) + '%</b> of every payout to a separate tax account the day it lands — about <b>' + f(mo.tax) + '/mo</b>. Do not touch it for inventory.' });
    var q6Any = false;
    if (hasAns(ans, 'q6', 'a')) { q6Any = true; actions.push({ tag: 'DEBT', text: 'Automate the extra <b>' + fmtUSD(sim.plan.paydown - inputs.paydown) + '/mo</b> payment the same day every month. At ' + fmtNumTrim(sim.plan.apr) + '% APR you clear the balance about ' + sim.payoffLabel + '.' }); }
    if (hasAns(ans, 'q6', 'b')) { q6Any = true; actions.push({ tag: 'DEBT', text: 'After refinancing to <b>' + fmtNumTrim(sim.plan.apr) + '% APR</b>, keep the payment where it was and stop using the card — the saving only exists if the payment stays the same.' }); }
    if (hasAns(ans, 'q6', 'c')) { q6Any = true; actions.push({ tag: 'DEBT', text: 'Put the paused payment back on month <b>' + (sim.plan.holdMonths + 1) + '</b> and keep the buffer untouched. Interest kept compounding while you paused.' }); }
    if (hasAns(ans, 'q6', 'd')) { q6Any = true; actions.push({ tag: 'CREDIT LINE', text: 'Pay the credit-line draw of <b>' + fmtUSD(amountOf(rawAmounts, 'q6', 'd', 'clBorrow')) + '</b> at ' + fmtNumTrim(amountOf(rawAmounts, 'q6', 'd', 'clApr')) + '% APR first — it is your most expensive balance. The interest alone is about <b>' + fmtUSD(interestMonthly(amountOf(rawAmounts, 'q6', 'd', 'clBorrow'), amountOf(rawAmounts, 'q6', 'd', 'clApr'))) + '/mo</b>.' }); }
    if (!q6Any) actions.push({ tag: 'DEBT', text: 'Set a payment above the monthly interest (<b>' + fmtUSD(interest) + '/mo</b>) so the principal actually falls. Right now ' + fmtNumTrim(inputs.apr) + '% APR is working against you.' });
    actions.push({ tag: 'PAY YOURSELF', text: 'Pay yourself <b>' + f(inputs.takeHome) + '</b> on the same date every month. Owner pay is a bill, not what is left over at the end.' });

    /* 3. Health guardrails — shown prominently, mandatory when extra hours are chosen */
    var health = [];
    if (extraHours) {
      health.push('Workday meal control: eat three real meals on workdays — do not skip lunch or dinner to squeeze in one more order.');
      health.push('Exercise 3–4 times a week for 20–30 minutes — a brisk walk after dinner counts.');
      health.push('Sleep 7 hours: stop packing, replying and checking ads by 10 pm.');
      health.push('Take one full rest day a week with your family — put it on the calendar now, not when you burn out.');
      health.push('Watch the warning signs: if you cannot sleep for several days, or feel dizzy or chest pain, stop and see a doctor.');
    }

    /* 4. Risks */
    var risks = [];
    risks.push({ title: 'Cashflow trap', text: mo.cashflow < 0
      ? 'Monthly cashflow is <b>' + signedUSD(mo.cashflow) + '</b>. At that rate your ' + f(inputs.cash) + ' cash cushion covers about <b>' + (runway == null ? 0 : runway) + ' months</b> before the take-home target gets cut.'
      : 'Your ' + f(inputs.cash) + ' cash cushion is thin — one slow month, a payout reserve or a chargeback can wipe out a quarter of profit.' });
    risks.push({ title: 'Fee creep', text: 'Fees + ads take <b>' + fmtPct1(mo.feeDragPct) + '%</b> of revenue. Offsite Ads (12–15%), payment processing, currency conversion (~2.5%) and promoted listings creep up quietly — every 1 point is ' + fmtUSD(rev1pt) + '/mo.' });
    risks.push({ title: 'Tax penalties', text: hasAns(ans, 'q4', 'b')
      ? 'Skipping the set-aside creates a <b>' + fmtUSD(sim.catchUpBill) + '</b> catch-up bill at month 13 plus an underpayment penalty (~' + fmtNumTrim(amountOf(rawAmounts, 'q4', 'b', 'penaltyPct')) + '%).'
      : 'Setting aside less than ' + fmtNumTrim(sim.plan.taxPct) + '% leaves a bill at filing time; IRS underpayment penalties run about 8%/yr and compound quarterly.' });
    risks.push({ title: 'Ad spend bleed', text: 'Ads are <b>' + f(mo.ads) + '/mo</b>' + (mo.revenue > 0 ? ' (' + fmtPct1(mo.ads / mo.revenue * 100) + '% of revenue)' : '') + '. If ad spend grows faster than gross profit, ROAS can look fine while your bank account shrinks.' });
    risks.push({ title: 'Debt interest', text: 'At <b>' + fmtNumTrim(sim.plan.apr) + '% APR</b>, the interest on your ' + f(inputs.debt) + ' balance starts at about <b>' + fmtUSD(interestMonthly(inputs.debt, sim.plan.apr)) + '/mo</b> before a dollar reduces the principal. Balance after 48 months: ' + f(sim.finalDebt) + '.' });
    risks.push({ title: 'Platform dependency', text: 'One policy change — a fee hike, a payout reserve or a suspension — can remove a fifth of your margin overnight. Etsy holds payouts for 14 days and reserves can run longer.' });
    var specificRisks = [];
    if (hasAns(ans, 'q1', 'c')) specificRisks.push({ title: 'Discount spiral', text: 'A ' + fmtNumTrim(amountOf(rawAmounts, 'q1', 'c', 'discountPct')) + '% discount needs <b>' + fmtNumTrim((1 / (1 - amountOf(rawAmounts, 'q1', 'c', 'discountPct') / 100) - 1) * 100) + '% more units</b> just to stand still — you assumed ' + fmtNumTrim(amountOf(rawAmounts, 'q1', 'c', 'volumeGainPct')) + '%.' });
    if (hasAns(ans, 'q2', 'c')) specificRisks.push({ title: 'Paid-growth bet', text: 'Doubling down assumes ' + fmtNumTrim(amountOf(rawAmounts, 'q2', 'c', 'roas')) + 'x return on every ad dollar. Reported ROAS is not profit: fees, returns and tax still come out of the sales it brings.' });
    if (hasAns(ans, 'q6', 'd') && amountOf(rawAmounts, 'q6', 'd', 'clBorrow') > 0) specificRisks.push({ title: 'Credit-line interest', text: 'The <b>' + fmtUSD(amountOf(rawAmounts, 'q6', 'd', 'clBorrow')) + '</b> credit-line draw at ' + fmtNumTrim(amountOf(rawAmounts, 'q6', 'd', 'clApr')) + '% APR adds about <b>' + fmtUSD(interestMonthly(amountOf(rawAmounts, 'q6', 'd', 'clBorrow'), amountOf(rawAmounts, 'q6', 'd', 'clApr'))) + '/mo</b> in interest and pushes the blended APR on your whole balance to <b>' + fmtNumTrim(sim.plan.apr) + '%</b>. Pay it back first.' });
    if (extraHours) specificRisks.push({ title: 'Burnout / health', text: 'Extra hours push your stress/time score to <b>' + sim.burnout + '/100 (' + sim.burnoutLabel + ')</b>. Skipped meals, no exercise and short sleep are how a profitable year ends in a sick month.' });
    risks = specificRisks.concat(risks).slice(0, 6);

    /* 5. What NOT to do */
    var notDo = [];
    notDo.push('Do not take a new loan, a bigger credit line or a "buy now, pay later" business loan while you still owe <b>' + f(inputs.debt) + ' at ' + fmtNumTrim(inputs.apr) + '% APR</b>. More leverage does not fix a margin problem — it makes the minimum payment the boss.');
    notDo.push('Do not put tax money or your cash buffer into speculative stocks, crypto or a big bulk-inventory bet. If it can drop 50% in a month, it is not a cash buffer.');
    if (extraHours) notDo.push('Do not work nights and weekends without meals, exercise and sleep. Skipping lunch to pack orders and grinding 7 days a week is how sellers get sick and quit — a 20-minute walk and 7 hours of sleep are cheaper than a hospital bill.');
    notDo.push(hasAns(ans, 'q4', 'b')
      ? 'Do not skip the tax set-aside again — you took that deal here, and it adds a <b>' + fmtUSD(sim.catchUpBill) + '</b> bill plus penalty at month 13.'
      : 'Do not skip the tax set-aside because a quarter is slow. The bill does not shrink — it arrives with an 8%+ penalty at the worst possible moment.');
    notDo.push('Do not discount to chase volume. A 15% cut needs <b>17.6% more units</b> just to stand still, and it discounts every fee you pay on the way.');
    notDo.push('Do not scale ads without a break-even ROAS. At your ' + fmtPct1(mo.marginPct) + '% net margin the floor is about <b>' + (beRoas == null ? 4.5 : beRoas) + 'x</b> — below that, every extra $1 of ads loses money.');
    notDo.push('Do not prepay annual plans or bulk inventory before a 3-month cash buffer is funded (<b>' + f(sixMonthsFixed) + '</b> = 3 × ' + f(inputs.fixed) + ').');
    notDo.push('Do not pay yourself last. If the ' + f(inputs.takeHome) + ' take-home does not fit, fix price or costs — do not quietly pay yourself less for a year.');
    if (hasAns(ans, 'q6', 'b')) notDo.push('Do not refinance the card and keep spending on it. The only reason the refinance works is keeping the payment the same.');
    if (hasAns(ans, 'q6', 'd')) notDo.push('Do not treat the credit line as income. A draw at ' + fmtNumTrim(amountOf(rawAmounts, 'q6', 'd', 'clApr')) + '% APR is borrowed money with interest — pay it down before taking on any new expense.');
    notDo = notDo.slice(0, 6);

    return {
      sim: sim, refs: refs, ending: ending, stage: stage,
      story: story,
      stats: [
        { k: 'Net profit / mo', v: f(mo.netProfit), s: fmtPct1(mo.marginPct) + '% margin' },
        { k: 'Fee + ad drag', v: fmtPct1(mo.feeDragPct) + '%', s: f(feesAds) + '/mo' },
        { k: 'Tax reserve / mo', v: f(mo.tax), s: fmtNumTrim(sim.plan.taxPct) + '% of profit' },
        { k: 'Monthly cashflow', v: signedUSD(mo.cashflow), s: (mo.cashflow < 0 ? 'short of target' : 'surplus') },
        { k: 'Debt-free in', v: sim.payoffLabel, s: fmtNumTrim(sim.plan.apr) + '% APR · ' + fmtUSD(sim.inputs.principal) + ' + ' + fmtUSD(sim.inputs.interest) + '/mo' },
        { k: 'Burnout risk', v: sim.burnout + '/100', s: 'Stress ' + sim.stress + ' · Time ' + Math.round(sim.time) + ' · 70+ danger' }
      ],
      interpretation: interpretation,
      actions: actions,
      health: health,
      extraHours: extraHours,
      risks: risks,
      notDo: notDo,
      guides: pickGuides(ans)
    };
  }

  function amountOf(rawAmounts, qid, oid, key) {
    var r = readAmount(rawAmounts, qid, oid, key);
    return r ? r.value : 0;
  }

  /* ── Exports ──────────────────────────────────────────────────── */
  global.FeeNetSimEngine = {
    DEFAULTS: DEFAULTS,
    LIMITS: LIMITS,
    MONTHS: MONTHS,
    CASH_APR: CASH_APR,
    START_STRESS: START_STRESS,
    START_TIME: START_TIME,
    QUESTIONS: QUESTIONS,
    ENDINGS: ENDINGS,
    STAGES: STAGES,
    STAGE_DEFAULT_MONTHLY: STAGE_DEFAULT_MONTHLY,
    stageBasis: stageBasis,
    stageFromNetWorth: stageFromNetWorth,
    stageGrade: stageGrade,
    stageOf: stageOf,
    AGGRESSIVE_ANSWERS: AGGRESSIVE_ANSWERS,
    AGGRESSIVE_AMOUNTS: AGGRESSIVE_AMOUNTS,
    GUIDE_CATALOG: GUIDE_CATALOG,
    getQuestion: getQuestion,
    getOption: getOption,
    findField: findField,
    readAmount: readAmount,
    questionView: questionView,
    optionView: optionView,
    normalizeInputs: normalizeInputs,
    normalizeAnswers: normalizeAnswers,
    hasAns: hasAns,
    simulate: simulate,
    referencePaths: referencePaths,
    hud: hud,
    classifyEnding: classifyEnding,
    payoffMonths: payoffMonths,
    payoffMonthsForDebt: payoffMonthsForDebt,
    payoffLabelShort: payoffLabelShort,
    burnoutOf: burnoutOf,
    burnoutLabel: burnoutLabel,
    pickGuides: pickGuides,
    buildReport: buildReport,
    encodeShare: encodeShare,
    decodeShare: decodeShare,
    fmtUSD: fmtUSD,
    signedUSD: signedUSD,
    shortUSD: shortUSD,
    signedShortUSD: signedShortUSD,
    fmtPct1: fmtPct1
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = global.FeeNetSimEngine;
})(typeof window !== 'undefined' ? window : globalThis);
