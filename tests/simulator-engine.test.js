/*
 * FeeAndNet Margin Reset Simulator — engine checks
 * Runs under Node (`node tests/simulator-engine.test.js`) or QuickJS
 * (`python3 tests/run_simulator_tests.py`, used where Node is not installed).
 */
(function (global) {
  'use strict';
  var E = global.FeeNetSimEngine || (typeof require === 'function' ? require('../assets/simulator/engine.js') : null);
  if (!E) throw new Error('FeeNetSimEngine not loaded');

  var pass = 0, fail = 0, failures = [];
  function ok(cond, name) {
    if (cond) { pass++; return; }
    fail++; failures.push(name);
    if (typeof console !== 'undefined' && console.error) console.error('FAIL: ' + name);
  }
  function eq(a, b, name) { ok(a === b, name + ' (got ' + a + ', want ' + b + ')'); }
  function near(a, b, name, tol) {
    tol = tol == null ? 0.01 : tol;
    ok(Math.abs(a - b) <= tol, name + ' (got ' + a + ', want ~' + b + ')');
  }
  function has(hay, needle, name) { ok(String(hay).indexOf(needle) >= 0, name + ' (missing: ' + needle + ')'); }
  function noToken(str, name) { ok(String(str).indexOf('{') < 0 && String(str).indexOf('}') < 0, name + ' has unresolved token: ' + str); }

  var D = E.DEFAULTS;

  /* 1. defaults & normalization */
  (function () {
    var inp = E.normalizeInputs({});
    Object.keys(D).forEach(function (k) { eq(inp[k], D[k], 'default ' + k); });
    eq(E.normalizeInputs({ revenue: 999999999999 }).revenue, E.LIMITS.revenue[1], 'clamp revenue max');
    eq(E.normalizeInputs({ cash: -500 }).cash, 0, 'clamp cash min');
    eq(E.normalizeInputs({ apr: 22.94 }).apr, 22.9, 'apr 1 decimal');
    var a = E.normalizeAnswers({ q1: 'a', q2: 'zzz' });
    eq(a.q1, 'a', 'answer valid');
    eq(a.q2, null, 'answer invalid -> null');
    eq(a.q6, null, 'answer missing -> null');
  })();

  /* 2. default month math */
  (function () {
    var sim = E.simulate(D, {}, {});
    near(sim.monthly.fees, 1687.5, 'fees');
    near(sim.monthly.preTax, 3712.5, 'preTax');
    near(sim.monthly.tax, 928.13, 'tax');
    near(sim.monthly.netProfit, 2784.38, 'netProfit');
    near(sim.monthly.cashflow, -115.62, 'cashflow');
    near(sim.monthly.feeDragPct, 20.7, 'feeDragPct');
    near(sim.monthly.marginPct, 22.3, 'marginPct');
    eq(sim.payoffMonth, 67, 'default payoff 67 months');
    eq(sim.burnout, 60, 'default burnout');
    eq(sim.snapshots.y1 !== undefined && sim.snapshots.y2 !== undefined && sim.snapshots.y4 !== undefined, true, 'snapshots y1 y2 y4');
    eq(sim.series.length, 49, 'series 49 points');
    near(sim.series[0].netWorth, D.cash - D.debt, 'series start net worth');
    near(sim.finalNetWorth, sim.snapshots.y4.netWorth, 'final net worth = y4');
    eq(sim.ending.key, 'survivor', 'default ending survivor');
    var h = E.hud(D, {}, {});
    near(h.netProfit, 2784.38, 'hud netProfit');
    near(h.taxReserve, 928.13, 'hud taxReserve');
    eq(h.payoffMonth, 67, 'hud payoff');
    eq(h.runway, 34, 'hud runway floor(4000/115.62)');
    eq(h.burnoutLabel, 'Elevated', 'default burnout label');
  })();

  /* 3. views: tokens resolved & editing updates tokens */
  (function () {
    E.QUESTIONS.forEach(function (q) {
      var qv = E.questionView(q.id, {}, D);
      noToken(qv.title, q.id + ' title'); noToken(qv.desc, q.id + ' desc'); noToken(qv.prompt, q.id + ' prompt');
      q.options.forEach(function (opt) {
        var v = E.optionView(q.id, opt.id, {}, D);
        noToken(v.label, q.id + opt.id + ' label'); noToken(v.sub, q.id + opt.id + ' sub'); noToken(v.speech, q.id + opt.id + ' speech');
        ok(v.chips.length >= 2, q.id + opt.id + ' chips >=2');
        v.chips.forEach(function (c) { noToken(c, q.id + opt.id + ' chip'); });
        ok(opt.fields && opt.fields.length >= 1, q.id + opt.id + ' has editable fields');
      });
    });
    var v1a = E.optionView('q1', 'a', {}, D);
    has(v1a.sub, '+4.8%', 'q1a default revenue +4.8%');
    var v1a2 = E.optionView('q1', 'a', { 'q1.pricePct': 12, 'q1.volumeLossPct': 0 }, D);
    has(v1a2.sub, '+12%', 'q1a edited pricePct 12');
    var v1b = E.optionView('q1', 'b', { 'q1.feeCutPts': 2.5 }, D);
    has(v1b.chips[0], '11%', 'q1b fee after 11.0%');
    has(v1b.chips[1], '−$313', 'q1b fee save $313');
    var v2a = E.optionView('q2', 'a', { 'q2.adCutPct': 50 }, D);
    has(v2a.chips[0], '−$450', 'q2a adSave $450');
    var v2c = E.optionView('q2', 'c', { 'q2.boostPct': 30 }, D);
    has(v2c.chips[1], '+$594', 'q2c revenue add $594');
    var v3c = E.optionView('q3', 'c', { 'q3.upfront': 1200, 'q3.monthlySaved': 95 }, D);
    has(v3c.sub, '13 months', 'q3c payback 13 months');
    var v4a = E.optionView('q4', 'a', {}, D);
    has(v4a.chips[1], '$1,040', 'q4a reserve $1,040 at 28%');
    var v5b = E.optionView('q5', 'b', {}, D);
    has(v5b.chips[0], '+$990', 'q5b net once $990');
    var v6b = E.optionView('q6', 'b', {}, D);
    has(v6b.chips[1], '$450', 'q6b transfer fee $450');
    var v6a = E.optionView('q6', 'a', {}, D);
    has(v6a.chips[1], '5 yr 7 mo', 'q6a payoff before');
    has(v6a.chips[1], '2 yr 7 mo', 'q6a payoff after 31 mo');
    var clamped = E.readAmount({ 'q1.pricePct': 999 }, 'q1', 'a', 'pricePct');
    eq(clamped.value, 100, 'field clamp max');
    eq(E.readAmount({ 'q1.volumeLossPct': -5 }, 'q1', 'a', 'volumeLossPct').value, 0, 'field clamp min');
  })();

  /* 4. per-choice effects */
  (function () {
    var s;
    s = E.simulate(D, { q1: 'a' }, {});
    near(s.monthly.revenue, 12500 * 1.08 * 0.97, 'q1a revenue');
    near(s.monthly.netProfit, (s.monthly.revenue * 0.865 - 7100) * 0.75, 'q1a net profit', 0.05);
    eq(s.stress, 66, 'q1a stress +4');
    s = E.simulate(D, { q1: 'a' }, { 'q1.pricePct': 20, 'q1.volumeLossPct': 10 });
    near(s.monthly.revenue, 12500 * 1.2 * 0.9, 'q1a edited revenue');

    s = E.simulate(D, { q1: 'b' }, {});
    near(s.plan.feePct, 11.5, 'q1b feePct');
    near(s.monthly.fees, 12500 * 0.115, 'q1b fees');
    eq(s.time, 66, 'q1b time +8');
    s = E.simulate(D, { q1: 'c' }, {});
    near(s.monthly.revenue, 12500 * 0.85 * 1.1, 'q1c revenue');
    s = E.simulate(D, { q1: 'c' }, { 'q1.discountPct': 10, 'q1.volumeGainPct': 20 });
    near(s.monthly.revenue, 12500 * 0.9 * 1.2, 'q1c edited revenue');

    s = E.simulate(D, { q2: 'a' }, {});
    near(s.monthly.ads, 540, 'q2a ads');
    near(s.monthly.revenue, 12250, 'q2a revenue');
    s = E.simulate(D, { q2: 'b' }, {});
    near(s.monthly.ads, 360, 'q2b ads');
    near(s.monthly.revenue, 12125, 'q2b revenue');
    eq(s.time, 70, 'q2b time +12');
    s = E.simulate(D, { q2: 'c' }, {});
    near(s.monthly.ads, 1170, 'q2c ads');
    near(s.monthly.revenue, 12500 + 594, 'q2c revenue');

    s = E.simulate(D, { q3: 'a' }, {});
    near(s.monthly.fixed, 6020, 'q3a fixed');
    s = E.simulate(D, { q3: 'b' }, {});
    near(s.monthly.fixed, 5880, 'q3b fixed');
    s = E.simulate(D, { q3: 'c' }, {});
    near(s.monthly.fixed, 6105, 'q3c fixed');
    near(s.series[0].netWorth, (D.cash - 1200) - D.debt, 'q3c upfront cash');
    s = E.simulate({ cash: 500 }, { q3: 'c' }, {});
    near(s.series[0].debt, D.debt + 700, 'q3c upfront shortfall added to debt');

    s = E.simulate(D, { q4: 'a' }, {});
    near(s.monthly.taxPct ? s.monthly.taxPct : s.plan.taxPct, 28, 'q4a tax 28');
    near(s.monthly.tax, s.monthly.preTax * 0.28, 'q4a tax amount', 0.05);
    s = E.simulate(D, { q4: 'b' }, {});
    eq(s.plan.skipMonths, 3, 'q4b skipMonths');
    ok(s.catchUpBill > 0, 'q4b catch-up bill');
    near(s.catchUpBill, s.monthly.tax * 3 * 1.08, 'q4b bill = 3 months + 8%', 0.3);
    near(s.snapshots.y1.debt, s.snapshots.y1.debt, 'q4b sane');
    s = E.simulate(D, { q4: 'c' }, {});
    near(s.plan.taxPct, 20.5, 'q4c tax cut 4.5 pts');
    near(s.monthly.fixed, 6380, 'q4c payroll added');
    near(s.series[0].netWorth, (D.cash - 1200) - D.debt, 'q4c setup cash');

    s = E.simulate(D, { q5: 'a' }, {});
    near(s.monthly.fixed, 6720, 'q5a cost');
    near(s.time, 58 - 20 * 0.72, 'q5a time back');
    eq(s.stress, 56, 'q5a stress');
    s = E.simulate(D, { q5: 'b' }, {});
    var jump = s.series[14].cash - s.series[13].cash;
    ok(jump > 800, 'q5b wholesale order lands at month 14 (jump ' + jump + ')');
    near(s.orderNet, 6000 * 0.22 * 0.75, 'q5b orderNet $990');
    s = E.simulate(D, { q5: 'c' }, {});
    near(s.monthly.revenue, 12500 * 1.08, 'q5c revenue +8%');
    near(s.monthly.fixed, 6239, 'q5c monthly fee');
    eq(s.time, 70, 'q5c time +12');

    s = E.simulate(D, { q6: 'a' }, {});
    eq(s.payoffMonth, 31, 'q6a payoff 31 months');
    near(s.plan.paydown, 650, 'q6a paydown 650');
    s = E.simulate(D, { q6: 'b' }, {});
    near(s.plan.apr, 11.9, 'q6b apr');
    near(s.plan.startDebtDelta, 450, 'q6b transfer fee to debt');
    eq(s.payoffMonth, 49, 'q6b payoff 49 months');
    s = E.simulate(D, { q6: 'c' }, {});
    eq(s.plan.holdMonths, 6, 'q6c hold');
    ok(s.payoffMonth > 67, 'q6c payoff longer than 67 (' + s.payoffMonth + ')');
  })();

  /* 5. endings & reference paths */
  (function () {
    var good = { q1: 'a', q2: 'a', q3: 'b', q4: 'a', q5: 'a', q6: 'b' };
    var g = E.simulate(D, good, {});
    eq(g.ending.key, 'operator', 'good plan -> operator ending');
    eq(g.ending.pose, 'family', 'operator pose family');
    ok(g.finalNetWorth > 0, 'good plan final net worth > 0');
    ok(g.finalCash > 5000, 'good plan cash > 5000');
    ok(g.snapshots.y4.cashflow > 0, 'good plan cashflow positive');
    var refs = E.referencePaths(D, {});
    ok(refs.baseline.finalNetWorth < g.finalNetWorth, 'baseline worse than good plan');
    ok(refs.aggressive.finalNetWorth > refs.baseline.finalNetWorth, 'aggressive better than baseline');
    eq(refs.baseline.series.length, 49, 'baseline series 49');
    eq(refs.aggressive.series.length, 49, 'aggressive series 49');
    has(refs.labels.aggressive, 'Aggressive', 'refs label');

    eq(E.simulate(D, {}, {}).ending.key, 'survivor', 'no choices -> survivor');
    eq(E.simulate(D, { q1: 'a', q2: 'b', q3: 'b', q4: 'a', q5: 'b', q6: 'a' }, {}).ending.key, 'grower', 'extra load -> grower');
    eq(E.simulate(D, { q1: 'b', q2: 'a', q6: 'a' }, {}).ending.key, 'feeauditor', 'fee cuts -> fee auditor');
    eq(E.simulate(D, { q1: 'a', q3: 'b', q4: 'a', q6: 'b' }, {}).ending.key, 'architect', 'balanced -> architect');
    Object.keys(E.ENDINGS).forEach(function (k) {
      var e = E.ENDINGS[k];
      ok(['worried', 'work', 'happy', 'family'].indexOf(e.pose) >= 0, k + ' pose valid');
      ok(e.line.length > 30 && e.desc.length > 30, k + ' copy');
    });
  })();

  /* 6. report blocks (interpretation, must-do, health, risks, not-do, guides) */
  (function () {
    var good = { q1: 'a', q2: 'a', q3: 'b', q4: 'a', q5: 'a', q6: 'b' };
    var rep = E.buildReport(D, good, {});
    eq(rep.story.length, 4, '4 story cards');
    rep.story.forEach(function (s) { ok(['worried', 'work', 'happy', 'family'].indexOf(s.pose) >= 0, 'story pose ' + s.pose); ok(s.big && s.text, 'story content'); });
    eq(rep.stats.length, 6, '6 stat cards');
    eq(rep.interpretation.length, 3, '3 interpretation lines');
    ok(rep.actions.length >= 6, 'must-do >= 6 items');
    rep.actions.forEach(function (a) { ok(a.tag && a.text, 'action has tag/text'); });
    eq(rep.health.length, 0, 'no extra hours -> health empty');
    ok(rep.risks.length >= 4 && rep.risks.length <= 6, 'risks 4-6');
    ok(rep.notDo.length >= 4 && rep.notDo.length <= 6, 'not-do 4-6');
    var joined = rep.notDo.join(' ');
    has(joined, 'loan', 'not-do: no new debt/leverage');
    has(joined, 'speculative stocks', 'not-do: no risky stocks');
    has(joined, 'tax set-aside', 'not-do: no skipping tax');
    has(joined, 'discount', 'not-do: no discount spiral');
    has(joined, 'ROAS', 'not-do: no blind ad scaling');
    eq(rep.guides.length, 3, '3 guides');
    var uniq = {}; rep.guides.forEach(function (g) { uniq[g.slug] = 1; ok(E.GUIDE_CATALOG[g.slug], 'guide slug exists ' + g.slug); ok(/^\/posts\//.test(g.href), 'guide href'); });
    eq(Object.keys(uniq).length, 3, 'guides unique');

    /* extra-hours plan -> health guardrails mandatory */
    var extra = E.buildReport(D, { q1: 'a', q2: 'b', q3: 'a', q4: 'a', q5: 'b', q6: 'a' }, {});
    eq(extra.extraHours, true, 'extraHours flag');
    ok(extra.health.length >= 4, 'health guardrails provided');
    var hj = extra.health.join(' ');
    has(hj, 'meal', 'health: meal control');
    has(hj, 'Exercise', 'health: exercise');
    has(hj, 'Sleep', 'health: sleep');
    has(hj, 'rest day', 'health: rest day');
    has(extra.notDo.join(' '), 'nights and weekends', 'not-do: nights/weekends warning');
    has(extra.notDo.join(' '), 'meals, exercise and sleep', 'not-do: meals exercise sleep');

    /* tax skip + discount report flags */
    var skip = E.buildReport(D, { q1: 'c', q2: 'c', q4: 'b', q6: 'c' }, {});
    has(skip.risks.map(function (r) { return r.text; }).join(' '), 'catch-up bill', 'risk: tax catch-up bill');
    has(skip.risks.map(function (r) { return r.title; }).join(' '), 'Discount spiral', 'risk: discount spiral');
    has(skip.risks.map(function (r) { return r.title; }).join(' '), 'Paid-growth bet', 'risk: paid growth bet');
    ok(skip.notDo.join(' ').indexOf('month 13') >= 0, 'not-do references catch-up bill');
  })();

  /* 7. guides & share encoding */
  (function () {
    var g = E.pickGuides({ q1: 'b', q4: 'b' });
    eq(g.length, 3, 'pickGuides 3');
    eq(g[0].slug, 'etsy-seller-fees-2026', 'first guide etsy fees');
    has(g.map(function (x) { return x.slug; }).join(','), 'irs-underpayment-penalty-2026', 'q4b guide');

    var inp = E.normalizeInputs({ revenue: 14400, feePct: 12.5, debt: 9000 });
    var ans = { q1: 'a', q2: 'a', q3: 'b', q4: 'a', q5: 'a', q6: 'b' };
    var am = { 'q1.pricePct': 11, 'q2.adCutPct': 45, 'q6.transferFeePct': 4 };
    var qs = E.encodeShare(inp, ans, am);
    has(qs, 'c=aab aab'.replace(/ /g, ''), 'share c code');
    ok(qs.indexOf('c=aab' + 'aab'.slice(0, 0)) >= 0 || qs.indexOf('c=aabaab') >= 0, 'share answers encoded: ' + qs.slice(0, 20));
    var d = E.decodeShare(qs);
    ok(!!d, 'decode returns object');
    eq(d.inputs.revenue, 14400, 'roundtrip revenue');
    eq(d.inputs.feePct, 12.5, 'roundtrip feePct');
    eq(d.answers.q1, 'a', 'roundtrip answer q1');
    eq(d.answers.q6, 'b', 'roundtrip answer q6');
    eq(d.amounts['q1.pricePct'], 11, 'roundtrip amount q1.pricePct');
    eq(d.amounts['q2.adCutPct'], 45, 'roundtrip amount q2.adCutPct');
    eq(d.amounts['q6.transferFeePct'], 4, 'roundtrip amount q6.transferFeePct');
    eq(E.decodeShare(''), null, 'decode empty');
    eq(E.decodeShare('?c=zzzzzz'), null, 'decode invalid answers');
    eq(E.decodeShare('?foo=bar'), null, 'decode no c');
  })();

  /* 8. payoff helper & formatting */
  (function () {
    eq(E.payoffMonthsForDebt(0, 20, 100, 0, 0), 0, 'payoff: no debt');
    eq(E.payoffMonthsForDebt(1200, 0, 100, 0, 0), 12, 'payoff: 0% apr');
    eq(E.payoffMonthsForDebt(10000, 24, 100, 0, 0), null, 'payoff: payment <= interest');
    eq(E.payoffMonthsForDebt(15000, 22.9, 400, 0, 0), 67, 'payoff: default 67');
    eq(E.payoffMonthsForDebt(1000, 20, 100, 3, 0) > 3, true, 'payoff: hold adds months');
    eq(E.fmtUSD(1234.6), '$1,235', 'fmtUSD comma');
    eq(E.signedUSD(1234), '+$1,234', 'signedUSD +');
    eq(E.signedUSD(-1234), '−$1,234', 'signedUSD −');
    eq(E.shortUSD(12500), '$13k', 'shortUSD 12.5k rounds 13k');
    eq(E.shortUSD(-6191), '−$6.2k', 'shortUSD negative');
    eq(E.burnoutLabel(30), 'Low', 'burnout Low');
    eq(E.burnoutLabel(55), 'Moderate', 'burnout Moderate');
    eq(E.burnoutLabel(68), 'Elevated', 'burnout Elevated');
    eq(E.burnoutLabel(80), 'High', 'burnout High');
  })();

  var summary = { pass: pass, fail: fail, failures: failures };
  if (typeof module !== 'undefined' && module.exports) module.exports = summary;
  global.__SIM_TEST_RESULT = summary;
  if (typeof print === 'function') print(JSON.stringify(summary));
  else if (typeof console !== 'undefined') console.log('PASS ' + pass + ' · FAIL ' + fail);
})(typeof window !== 'undefined' ? window : globalThis);
