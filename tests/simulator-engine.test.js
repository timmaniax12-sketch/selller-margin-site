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
    eq(inp.principal, 120, 'default principal 120');
    eq(inp.interest, 280, 'default interest 280');
    eq(inp.paydown, 400, 'total monthly debt payment = principal + interest');
    eq(E.normalizeInputs({ revenue: 999999999999 }).revenue, E.LIMITS.revenue[1], 'clamp revenue max');
    eq(E.normalizeInputs({ cash: -500 }).cash, 0, 'clamp cash min');
    eq(E.normalizeInputs({ apr: 22.94 }).apr, 22.9, 'apr 1 decimal');
    /* principal / interest split */
    var sp = E.normalizeInputs({ principal: 100, interest: 50 });
    eq(sp.paydown, 150, 'split paydown = principal + interest');
    eq(E.normalizeInputs({ principal: 300, interest: 0 }).paydown, 300, 'interest 0 allowed');
    /* legacy single paydown link (py=) */
    eq(E.normalizeInputs({ paydown: 500 }).paydown, 500, 'legacy paydown preserved');
    eq(E.normalizeInputs({ paydown: 500 }).principal, 500, 'legacy paydown -> principal');
    eq(E.normalizeInputs({ paydown: 500 }).interest, 0, 'legacy paydown -> interest 0');
    /* answers: arrays, multi-select, Do nothing exclusive */
    var a = E.normalizeAnswers({ q1: 'a', q2: 'zzz' });
    eq(a.q1.join(','), 'a', 'answer single string -> array');
    eq(a.q2.length, 0, 'answer invalid -> empty');
    eq(a.q6.length, 0, 'answer missing -> empty');
    var m = E.normalizeAnswers({ q1: ['a', 'c', 'zzz', 'a'] });
    eq(m.q1.join(','), 'a,c', 'multi-select keeps valid unique ids');
    eq(E.normalizeAnswers({ q1: ['a', 'x'] }).q1.join(','), 'x', 'Do nothing is mutually exclusive');
    eq(E.normalizeAnswers({ q1: 'x' }).q1.join(','), 'x', 'Do nothing string -> x');
    eq(E.normalizeAnswers({ q1: 'ab' }).q1.join(','), 'a,b', 'compact multi code accepted');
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
      ok(qv.purpose && qv.purpose.length > 20, q.id + ' has a purpose line');
      noToken(qv.purpose, q.id + ' purpose tokens');
      var hasSkip = q.options.some(function (o) { return o.id === 'x' && o.doNothing; });
      ok(hasSkip, q.id + ' has Do nothing option x');
      q.options.forEach(function (opt) {
        var v = E.optionView(q.id, opt.id, {}, D);
        noToken(v.label, q.id + opt.id + ' label'); noToken(v.sub, q.id + opt.id + ' sub'); noToken(v.speech, q.id + opt.id + ' speech');
        ok(v.chips.length >= 2, q.id + opt.id + ' chips >=2');
        v.chips.forEach(function (c) { noToken(c, q.id + opt.id + ' chip'); });
        if (opt.doNothing) return;
        ok(opt.fields && opt.fields.length >= 1, q.id + opt.id + ' has editable fields');
      });
    });
    /* shock-step explanation on Q4 and Q6 */
    has(E.questionView('q4', {}, D).shockNote, 'surprise', 'q4 shock note explains surprise bill');
    has(E.questionView('q4', {}, D).shockNote, 'Do nothing', 'q4 shock note mentions Do nothing');
    has(E.questionView('q6', {}, D).shockNote, 'surprise cost', 'q6 shock note explains surprise cost');
    has(E.questionView('q6', {}, D).shockNote, '0', 'q6 shock note mentions 0');
    var skipView = E.optionView('q1', 'x', {}, D);
    eq(skipView.doNothing, true, 'do-nothing view flag');
    has(skipView.label, 'Do nothing', 'do-nothing label');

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
    /* credit line option: editable amount + APR */
    var v6d = E.optionView('q6', 'd', {}, D);
    has(v6d.label, 'credit line', 'q6d credit line label');
    has(v6d.sub, '$3,000', 'q6d default amount borrowed $3,000');
    has(v6d.sub, '19.9%', 'q6d default APR 19.9%');
    has(v6d.chips[1], '$50', 'q6d default interest $50/mo (3000*19.9%/12)');
    var v6d2 = E.optionView('q6', 'd', { 'q6.clBorrow': 5000, 'q6.clApr': 10 }, D);
    has(v6d2.sub, '$5,000', 'q6d edited amount');
    has(v6d2.sub, '10%', 'q6d edited APR');
    has(v6d2.chips[1], '$42', 'q6d edited interest $42/mo');
    eq(E.findField('q6', 'd', 'clBorrow').kind, 'money', 'q6d clBorrow field');
    eq(E.findField('q6', 'd', 'clApr').kind, 'rate', 'q6d clApr field');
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

    var inp = E.normalizeInputs({ revenue: 14400, feePct: 12.5, debt: 9000, principal: 250, interest: 150 });
    var ans = { q1: ['a', 'b'], q2: ['a'], q3: ['b'], q4: ['a'], q5: ['a'], q6: ['b', 'd'] };
    var am = { 'q1.pricePct': 11, 'q2.adCutPct': 45, 'q6.transferFeePct': 4, 'q6.clBorrow': 2500, 'q6.clApr': 15.5 };
    var qs = E.encodeShare(inp, ans, am);
    has(qs, 'c=ab.a.b.a.a.bd', 'share multi answers encoded');
    has(qs, 'pr=250', 'share principal param');
    has(qs, 'it=150', 'share interest param');
    var d = E.decodeShare(qs);
    ok(!!d, 'decode returns object');
    eq(d.inputs.revenue, 14400, 'roundtrip revenue');
    eq(d.inputs.feePct, 12.5, 'roundtrip feePct');
    eq(d.inputs.principal, 250, 'roundtrip principal');
    eq(d.inputs.interest, 150, 'roundtrip interest');
    eq(d.inputs.paydown, 400, 'roundtrip total paydown');
    eq(d.answers.q1.join(','), 'a,b', 'roundtrip multi answer q1');
    eq(d.answers.q6.join(','), 'b,d', 'roundtrip multi answer q6');
    eq(d.answers.q3.join(','), 'b', 'roundtrip answer q3');
    eq(d.amounts['q1.pricePct'], 11, 'roundtrip amount q1.pricePct');
    eq(d.amounts['q2.adCutPct'], 45, 'roundtrip amount q2.adCutPct');
    eq(d.amounts['q6.transferFeePct'], 4, 'roundtrip amount q6.transferFeePct');
    eq(d.amounts['q6.clBorrow'], 2500, 'roundtrip amount q6.clBorrow');
    eq(d.amounts['q6.clApr'], 15.5, 'roundtrip amount q6.clApr');
    /* Do nothing / unanswered roundtrip */
    var qsX = E.encodeShare(inp, { q1: ['x'], q2: ['x'], q3: [], q4: ['a', 'c'], q5: ['x'], q6: [] }, {});
    has(qsX, 'c=x.x.n.ac.x.n', 'share do-nothing + unanswered code');
    var dx = E.decodeShare(qsX);
    eq(dx.answers.q1.join(','), 'x', 'roundtrip do-nothing q1');
    eq(dx.answers.q3.length, 0, 'roundtrip unanswered q3');
    eq(dx.answers.q4.join(','), 'a,c', 'roundtrip multi q4');
    /* legacy single-choice link */
    var legacy = E.decodeShare('?c=aabaab&rv=12500&py=500');
    ok(!!legacy, 'legacy link decodes');
    eq(legacy.answers.q1.join(','), 'a', 'legacy q1');
    eq(legacy.answers.q6.join(','), 'b', 'legacy q6');
    eq(legacy.inputs.paydown, 500, 'legacy py total kept');
    eq(E.decodeShare(''), null, 'decode empty');
    eq(E.decodeShare('?c=zzzzzz'), null, 'decode invalid answers');
    eq(E.decodeShare('?c=ab.a'), null, 'decode wrong segment count');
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

  /* 9. v3 upgrades: multi-select, Do nothing, 0 disables, credit line, principal/interest split */
  (function () {
    /* 9a. multi-select stacks effects in every part of the model */
    var s = E.simulate(D, { q1: ['a', 'b'] }, {});
    near(s.monthly.revenue, 12500 * 1.08 * 0.97, 'multi q1 a+b revenue stacks');
    near(s.plan.feePct, 11.5, 'multi q1 a+b fee cut stacks');
    near(s.monthly.fees, 12500 * 1.08 * 0.97 * 0.115, 'multi q1 a+b fees on new revenue', 0.05);
    eq(s.stress, 68, 'multi q1 a+b stress 62+4+2');
    eq(s.time, 66, 'multi q1 a+b time 58+8');
    var s123 = E.simulate(D, { q1: ['a', 'b', 'c'] }, {});
    near(s123.monthly.revenue, 12500 * (1.08 * 0.97) * (0.85 * 1.10), 'multi q1 a+b+c revenue', 0.01);
    eq(s123.stress, 73, 'multi q1 a+b+c stress');
    eq(s123.time, 72, 'multi q1 a+b+c time');
    s = E.simulate(D, { q2: ['a', 'c'] }, {});
    near(s.monthly.ads, 900 * 0.6 * 1.3, 'multi q2 a+c ads');
    near(s.monthly.revenue, 12500 * 0.98 + 594, 'multi q2 a+c revenue');
    eq(s.stress, 66, 'multi q2 a+c stress');
    eq(s.time, 62, 'multi q2 a+c time');
    s = E.simulate(D, { q3: ['a', 'b'] }, {});
    near(s.monthly.fixed, 6200 - 180 - 320, 'multi q3 a+b fixed');
    eq(s.time, 58 + 4 + 6, 'multi q3 a+b time');
    eq(s.stress, 60, 'multi q3 a+b stress');
    s = E.simulate(D, { q4: ['a', 'c'] }, {});
    near(s.plan.taxPct, 28 - 4.5, 'multi q4 a+c new set-aside minus S-corp cut');
    s = E.simulate(D, { q6: ['a', 'b'] }, {});
    near(s.plan.paydown, 650, 'multi q6 a+b paydown');
    near(s.plan.apr, 11.9, 'multi q6 a+b apr');
    near(s.plan.startDebtDelta, 450, 'multi q6 a+b transfer fee');
    ok(s.payoffMonth < 49, 'multi q6 a+b payoff faster than refinance alone (' + s.payoffMonth + ')');
    var s6 = E.simulate(D, { q6: ['a', 'b', 'd'] }, {});
    near(s6.plan.startDebtDelta, 450 + 3000, 'multi q6 a+b+d debt delta');
    var mixed = E.buildReport(D, { q1: ['a', 'b'], q2: ['a', 'c'], q3: ['b'], q4: ['a', 'c'], q5: ['a'], q6: ['b', 'd'] }, {});
    eq(mixed.story.length, 4, 'multi report still builds 4 story cards');
    near(mixed.sim.monthly.revenue, 12500 * 1.08 * 0.97 * 0.98 + 594, 'multi report revenue combines q1+q2', 0.05);
    ok(mixed.actions.some(function (a) { return a.tag === 'CREDIT LINE'; }), 'multi report credit-line action');
    ok(mixed.risks.some(function (r) { return r.title === 'Credit-line interest'; }), 'multi report credit-line risk');
    ok(mixed.risks.some(function (r) { return r.title === 'Paid-growth bet'; }), 'multi report paid-growth risk');
    /* per-card amount keys keep each multi-selected card's own numbers (q2 a and b both use adCutPct) */
    s = E.simulate(D, { q2: ['a', 'b'] }, { 'q2.a.adCutPct': 50, 'q2.a.salesDropPct': 0, 'q2.b.adCutPct': 90, 'q2.b.salesDropPct': 0, 'q2.b.contentHours': 0 });
    near(s.monthly.ads, 900 * 0.5 * 0.1, 'per-card keys: q2 a+b own adCutPct', 0.01);
    near(s.monthly.revenue, 12500, 'per-card keys: q2 a+b own salesDropPct 0');
    var qsP = E.encodeShare(D, { q1: ['a', 'b'] }, { 'q1.a.pricePct': 9, 'q1.b.feeCutPts': 1.5 });
    var dP = E.decodeShare(qsP);
    eq(dP.amounts['q1.a.pricePct'], 9, 'share per-card amount q1.a.pricePct');
    eq(dP.amounts['q1.b.feeCutPts'], 1.5, 'share per-card amount q1.b.feeCutPts');

    /* 9b. Do nothing on every step = zero effect */
    var base = E.simulate(D, {}, {});
    var allSkip = { q1: ['x'], q2: ['x'], q3: ['x'], q4: ['x'], q5: ['x'], q6: ['x'] };
    var skipped = E.simulate(D, allSkip, {});
    near(skipped.finalNetWorth, base.finalNetWorth, 'do nothing all: final net worth = baseline');
    near(skipped.monthly.netProfit, base.monthly.netProfit, 'do nothing all: net profit = baseline');
    near(skipped.monthly.cashflow, base.monthly.cashflow, 'do nothing all: cashflow = baseline');
    eq(skipped.stress, 62, 'do nothing: stress unchanged');
    eq(skipped.time, 58, 'do nothing: time unchanged');
    eq(skipped.ending.key, 'survivor', 'do nothing: ending same as no choices');
    ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].forEach(function (qid) {
      var one = {}; one[qid] = ['x'];
      near(E.simulate(D, one, {}).finalNetWorth, base.finalNetWorth, 'do nothing ' + qid + ' zero effect');
    });
    /* Do nothing overrides a previously picked card in the same step */
    var xWins = E.simulate(D, { q1: ['a', 'x'] }, {});
    near(xWins.monthly.revenue, 12500, 'do nothing beats card a in same step');
    eq(xWins.stress, 62, 'do nothing beats card a stress');

    /* 9c. Enter 0 in any amount or % field = that item is not applied */
    s = E.simulate(D, { q1: ['a'] }, { 'q1.pricePct': 0 });
    near(s.monthly.revenue, 12500, '0 pricePct disables q1a');
    eq(s.stress, 62, '0 pricePct no stress');
    s = E.simulate(D, { q1: ['a'] }, { 'q1.pricePct': 8, 'q1.volumeLossPct': 0 });
    near(s.monthly.revenue, 12500 * 1.08, '0 volumeLossPct no unit loss');
    s = E.simulate(D, { q1: ['b'] }, { 'q1.feeCutPts': 0 });
    near(s.plan.feePct, 13.5, '0 feeCutPts disables q1b');
    eq(s.time, 58, '0 feeCutPts no time');
    s = E.simulate(D, { q1: ['c'] }, { 'q1.discountPct': 0 });
    near(s.monthly.revenue, 12500, '0 discountPct disables q1c');
    eq(s.stress, 62, '0 discountPct no stress');
    s = E.simulate(D, { q2: ['a'] }, { 'q2.adCutPct': 0 });
    near(s.monthly.ads, 900, '0 adCutPct disables q2a');
    near(s.monthly.revenue, 12500, '0 adCutPct no sales drop');
    s = E.simulate(D, { q2: ['b'] }, { 'q2.adCutPct': 0, 'q2.contentHours': 0 });
    near(s.monthly.ads, 900, '0 adCutPct disables q2b ad cut');
    eq(s.time, 58, '0 contentHours no time');
    s = E.simulate(D, { q2: ['c'] }, { 'q2.boostPct': 0 });
    near(s.monthly.ads, 900, '0 boostPct disables q2c ads change');
    near(s.monthly.revenue, 12500, '0 boostPct no revenue add');
    eq(s.stress, 62, '0 boostPct no stress');
    s = E.simulate(D, { q2: ['c'] }, { 'q2.boostPct': 30, 'q2.roas': 0 });
    near(s.monthly.ads, 900, '0 roas disables q2c');
    near(s.monthly.revenue, 12500, '0 roas no revenue add');
    s = E.simulate(D, { q3: ['a'] }, { 'q3.monthlyCut': 0 });
    near(s.monthly.fixed, 6200, '0 monthlyCut disables q3a');
    eq(s.time, 58, '0 monthlyCut no time');
    s = E.simulate(D, { q3: ['c'] }, { 'q3.monthlySaved': 0 });
    near(s.monthly.fixed, 6200, '0 monthlySaved disables q3c');
    near(s.series[0].netWorth, D.cash - D.debt, '0 monthlySaved no upfront cash hit');
    s = E.simulate(D, { q4: ['a'] }, { 'q4.newTaxPct': 0 });
    near(s.plan.taxPct, 25, '0 newTaxPct disables q4a');
    s = E.simulate(D, { q4: ['b'] }, { 'q4.skipMonths': 0 });
    eq(s.plan.skipMonths, 0, '0 skipMonths disables q4b');
    eq(s.stress, 62, '0 skipMonths no stress');
    s = E.simulate(D, { q4: ['c'] }, { 'q4.taxSavingPts': 0 });
    near(s.plan.taxPct, 25, '0 taxSavingPts disables q4c');
    near(s.monthly.fixed, 6200, '0 taxSavingPts no payroll');
    near(s.series[0].netWorth, D.cash - D.debt, '0 taxSavingPts no setup cost');
    s = E.simulate(D, { q5: ['a'] }, { 'q5.hoursBack': 0 });
    near(s.monthly.fixed, 6200, '0 hoursBack disables q5a');
    eq(s.time, 58, '0 hoursBack no time relief');
    s = E.simulate(D, { q5: ['b'] }, { 'q5.marginPct': 0 });
    near(s.orderNet, 0, '0 marginPct disables q5b order');
    s = E.simulate(D, { q5: ['c'] }, { 'q5.revenueGainPct': 0 });
    near(s.monthly.revenue, 12500, '0 revenueGainPct disables q5c');
    eq(s.time, 58, '0 revenueGainPct no time');
    s = E.simulate(D, { q6: ['a'] }, { 'q6.extraPay': 0 });
    near(s.plan.paydown, 400, '0 extraPay disables q6a');
    eq(s.payoffMonth, 67, '0 extraPay payoff back to 67');
    s = E.simulate(D, { q6: ['b'] }, { 'q6.newApr': 0 });
    near(s.plan.apr, 22.9, '0 newApr disables q6b');
    near(s.plan.startDebtDelta, 0, '0 newApr no transfer fee');
    s = E.simulate(D, { q6: ['c'] }, { 'q6.holdMonths': 0 });
    eq(s.plan.holdMonths, 0, '0 holdMonths disables q6c');
    eq(s.payoffMonth, 67, '0 holdMonths payoff 67');
    s = E.simulate(D, { q6: ['d'] }, { 'q6.clBorrow': 0 });
    near(s.plan.startDebtDelta, 0, '0 clBorrow disables credit line');
    near(s.plan.apr, 22.9, '0 clBorrow no APR change');
    eq(s.stress, 62, '0 clBorrow no stress');
    eq(s.payoffMonth, 67, '0 clBorrow payoff 67');
    /* the on-card preview matches the disabled math when a field is 0 */
    has(E.optionView('q1', 'a', { 'q1.pricePct': 0 }, D).sub, 'revenue 0%', '0 pricePct preview revenue 0%');
    has(E.optionView('q2', 'c', { 'q2.roas': 0 }, D).chips[0], '$0', '0 roas preview no ad add');
    has(E.optionView('q4', 'b', { 'q4.skipMonths': 0 }, D).chips[0], '+$0', '0 skipMonths preview no freed cash');
    has(E.optionView('q6', 'b', { 'q6.newApr': 0 }, D).sub, '22.9%', '0 newApr preview keeps old APR');
    has(E.optionView('q1', 'b', { 'q1.feeCutPts': 0 }, D).chips[1], '$0', '0 feeCutPts preview save $0');

    /* 9d. Credit line: amount borrowed + APR both drive the debt math */
    s = E.simulate(D, { q6: ['d'] }, {});
    near(s.plan.startDebtDelta, 3000, 'credit line default adds $3,000 to debt');
    near(s.plan.apr, (15000 * 22.9 + 3000 * 19.9) / 18000, 'credit line blended APR 22.4', 0.02);
    eq(s.stress, 68, 'credit line stress +6');
    ok(s.payoffMonth > 67, 'credit line payoff longer than 67 (' + s.payoffMonth + ')');
    ok(s.finalNetWorth < base.finalNetWorth, 'credit line lowers 4-year net worth');
    s = E.simulate(D, { q6: ['d'] }, { 'q6.clBorrow': 5000, 'q6.clApr': 10 });
    near(s.plan.startDebtDelta, 5000, 'credit line edited amount $5,000');
    near(s.plan.apr, (15000 * 22.9 + 5000 * 10) / 20000, 'credit line edited APR 19.68', 0.02);
    ok(s.payoffMonth > 100, 'credit line edited payoff > 100 months (' + s.payoffMonth + ')');
    s = E.simulate(D, { q6: ['d'] }, { 'q6.clBorrow': 3000, 'q6.clApr': 0 });
    near(s.plan.apr, 15000 * 22.9 / 18000, 'credit line 0% APR blends down', 0.02);
    s = E.simulate(D, { q6: ['b', 'd'] }, {});
    near(s.plan.startDebtDelta, 450 + 3000, 'refinance + credit line debt delta');
    near(s.plan.apr, (15450 * 11.9 + 3000 * 19.9) / 18450, 'refinance + credit line blended APR', 0.02);
    eq(E.payoffMonths(D, { q6: ['b', 'd'] }, {}), s.payoffMonth, 'payoffMonths matches simulate for multi q6');

    /* 9e. Principal / interest split: total = principal + interest, no double counting */
    s = E.simulate({ principal: 100, interest: 50 }, {}, {});
    near(s.plan.paydown, 150, 'split: plan paydown = 100 + 50');
    near(s.monthly.cashflow, 2784.375 - 2500 - 150, 'split: cashflow deducts total once', 0.02);
    var h = E.hud({ principal: 100, interest: 50 }, {}, {});
    near(h.cashflow, 134.38, 'split: hud cashflow same', 0.02);
    s = E.simulate({ principal: 120, interest: 0 }, {}, {});
    near(s.plan.paydown, 120, 'split: interest 0 -> paydown principal only');
    near(s.monthly.cashflow, 2784.375 - 2500 - 120, 'split: cashflow with no interest', 0.02);
    s = E.simulate(D, {}, {});
    near(s.plan.paydown, 400, 'split: default total 400');
    near(s.monthly.cashflow, -115.62, 'split: default cashflow unchanged', 0.02);
    var spInp = E.normalizeInputs({ principal: 100, interest: 50, paydown: 999 });
    near(spInp.paydown, 150, 'split: principal+interest wins over legacy paydown');
  })();

  /* 10. 5-stage readiness grade — transparent rubric & boundaries */
  (function () {
    /* 10a. stage catalog */
    eq(E.STAGES.length, 5, '5 stages defined');
    eq(E.STAGES.map(function (s) { return s.n; }).join(','), '1,2,3,4,5', 'stage numbers 1..5');
    eq(E.STAGES[0].label, 'Thriving', 'stage 1 label Thriving');
    eq(E.STAGES[1].label, 'Stable', 'stage 2 label Stable');
    eq(E.STAGES[2].label, 'Caution', 'stage 3 label Caution');
    eq(E.STAGES[3].label, 'Fragile', 'stage 4 label Fragile');
    eq(E.STAGES[4].label, 'Critical', 'stage 5 label Critical');
    E.STAGES.forEach(function (s, i) {
      eq(s.image, '/assets/simulator/stage-' + (i + 1) + '.png', 'stage ' + (i + 1) + ' image path');
      eq(s.imageFile, 'stage-' + (i + 1) + '.png', 'stage ' + (i + 1) + ' image file');
    });
    eq(E.STAGE_DEFAULT_MONTHLY, 2500, 'default stage monthly target $2,500');

    /* 10b. exact boundaries at $2,500/mo → $30,000/yr */
    var g;
    g = E.stageFromNetWorth(75000, 2500); eq(g.stage, 1, 'boundary 2.5 yrs -> stage 1'); eq(g.name, 'Stage 1 · Thriving', 'boundary 2.5 name');
    g = E.stageFromNetWorth(74999.99, 2500); eq(g.stage, 2, 'just below 2.5 yrs -> stage 2');
    g = E.stageFromNetWorth(36000, 2500); eq(g.stage, 2, 'boundary 1.2 yrs -> stage 2'); eq(g.name, 'Stage 2 · Stable', 'boundary 1.2 name');
    g = E.stageFromNetWorth(35999.99, 2500); eq(g.stage, 3, 'just below 1.2 yrs -> stage 3');
    g = E.stageFromNetWorth(15000, 2500); eq(g.stage, 3, 'boundary 0.5 yrs -> stage 3'); eq(g.name, 'Stage 3 · Caution', 'boundary 0.5 name');
    g = E.stageFromNetWorth(14999.99, 2500); eq(g.stage, 4, 'just below 0.5 yrs -> stage 4');
    g = E.stageFromNetWorth(0, 2500); eq(g.stage, 4, 'zero net worth -> stage 4'); eq(g.name, 'Stage 4 · Fragile', 'zero net worth name');
    g = E.stageFromNetWorth(0.01, 2500); eq(g.stage, 4, 'one cent positive -> stage 4');
    g = E.stageFromNetWorth(-0.01, 2500); eq(g.stage, 5, 'negative net worth -> stage 5'); eq(g.name, 'Stage 5 · Critical', 'negative net worth name');
    g = E.stageFromNetWorth(-5000, 2500); eq(g.stage, 5, '-$5,000 -> stage 5'); eq(g.runwayYears, null, 'negative runway is null');

    /* 10c. runway years + display fields */
    g = E.stageFromNetWorth(45000, 2500); eq(g.runwayYears, 1.5, 'runway 1.5 yrs'); eq(g.annualTarget, 30000, 'annual target 30000');
    g = E.stageFromNetWorth(60000, 5000); eq(g.stage, 3, '60000 at 5000/mo = 1.0 yr -> stage 3'); eq(g.runwayYears, 1, '60000 at 5000/mo runway 1.0');

    /* 10d. next better stage amount */
    g = E.stageFromNetWorth(36000, 2500);
    eq(g.nextStage, 1, 'stage 2 next is 1'); eq(g.nextStageName, 'Stage 1 · Thriving', 'stage 2 next name');
    near(g.amountToNext, 39000, 'stage 2 at 1.2 yrs needs $39,000 for stage 1'); eq(g.monthsToNext, 16, 'stage 2 months to next');
    g = E.stageFromNetWorth(15000, 2500);
    eq(g.nextStage, 2, 'stage 3 next is 2'); near(g.amountToNext, 21000, 'stage 3 at 0.5 yrs needs $21,000 for stage 2');
    g = E.stageFromNetWorth(3000, 2500);
    eq(g.nextStage, 3, 'stage 4 next is 3'); near(g.amountToNext, 12000, 'stage 4 at $3,000 needs $12,000 for stage 3');
    g = E.stageFromNetWorth(-4000, 2500);
    eq(g.nextStage, 4, 'stage 5 next is 4'); eq(g.nextStageName, 'Stage 4 · Fragile', 'stage 5 next name');
    near(g.amountToNext, 4000, 'stage 5 -$4,000 needs $4,000 to reach $0'); eq(g.monthsToNext, 2, 'stage 5 months to next');
    g = E.stageFromNetWorth(75000, 2500);
    eq(g.topStage, true, 'stage 1 topStage'); eq(g.nextStage, null, 'stage 1 has no next stage'); eq(g.amountToNext, 0, 'stage 1 amountToNext 0');

    /* 10e. stageGrade uses the monthly take-home target, or $2,500 when 0 */
    g = E.stageGrade(150000, { takeHome: 5000 });
    eq(g.stage, 1, 'takeHome 5000: 150000 = 2.5 yrs -> stage 1'); eq(g.monthlyTarget, 5000, 'uses takeHome 5000'); eq(g.usedDefault, false, 'not default');
    eq(E.stageGrade(149999, { takeHome: 5000 }).stage, 2, 'takeHome 5000: just below 2.5 yrs -> stage 2');
    eq(E.stageGrade(36000, { takeHome: 5000 }).stage, 3, 'takeHome 5000: 36000 = 0.6 yr -> stage 3');
    eq(E.stageGrade(60000, { takeHome: 5000 }).stage, 3, 'takeHome 5000: 60000 = 1.0 yr -> stage 3');
    eq(E.stageGrade(60000, { takeHome: 5000 }).runwayYears, 1, 'takeHome 5000 runway 1.0');
    eq(E.stageGrade(72000, { takeHome: 5000 }).stage, 2, 'takeHome 5000: 72000 = 1.2 yrs -> stage 2');
    g = E.stageGrade(75000, { takeHome: 0 });
    eq(g.usedDefault, true, 'takeHome 0 -> default flag'); eq(g.monthlyTarget, 2500, 'takeHome 0 -> $2,500 default'); eq(g.stage, 1, 'takeHome 0: 75000 -> stage 1');
    g = E.stageGrade(30000, { takeHome: 0 });
    eq(g.stage, 3, 'takeHome 0: 30000 = 1.0 yr -> stage 3'); eq(g.runwayYears, 1, 'takeHome 0 runway 1.0');
    g = E.stageGrade(15000, { takeHome: -100 });
    eq(g.usedDefault, true, 'negative takeHome -> default'); eq(g.monthlyTarget, 2500, 'negative takeHome -> $2,500 default');

    /* 10f. report carries the stage; stageOf matches the simulated 4-year net worth */
    var sim = E.simulate(D, {}, {});
    var rep = E.buildReport(D, {}, {});
    ok(!!rep.stage, 'buildReport includes stage');
    eq(rep.stage.stage, E.stageGrade(sim.finalNetWorth, D).stage, 'report stage = grade of 4-yr net worth');
    eq(rep.stage.image, '/assets/simulator/stage-' + rep.stage.stage + '.png', 'report stage image');
    var so = E.stageOf(D, {}, {});
    eq(so.stage, rep.stage.stage, 'stageOf matches report stage');
    near(so.netWorth, sim.finalNetWorth, 'stageOf uses finalNetWorth');
  })();

  var summary = { pass: pass, fail: fail, failures: failures };
  if (typeof module !== 'undefined' && module.exports) module.exports = summary;
  global.__SIM_TEST_RESULT = summary;
  if (typeof print === 'function') print(JSON.stringify(summary));
  else if (typeof console !== 'undefined') console.log('PASS ' + pass + ' · FAIL ' + fail);
})(typeof window !== 'undefined' ? window : globalThis);
