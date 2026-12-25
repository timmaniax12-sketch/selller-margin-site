#!/usr/bin/env python3
"""Run the FeeAndNet simulator engine checks with QuickJS (no Node required).

Usage: python3 tests/run_simulator_tests.py
Exit code 0 = all checks passed.
"""
import json
import os
import sys

try:
    import quickjs
except ImportError:
    print("quickjs is not installed. Use `node tests/simulator-engine.test.js` instead.")
    sys.exit(2)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
engine = os.path.join(ROOT, "assets", "simulator", "engine.js")
test = os.path.join(ROOT, "tests", "simulator-engine.test.js")

ctx = quickjs.Context()
ctx.eval(open(engine, encoding="utf-8").read())
ctx.eval(open(test, encoding="utf-8").read())
result = json.loads(ctx.eval("JSON.stringify(globalThis.__SIM_TEST_RESULT)"))

for f in result.get("failures", []):
    print("FAIL:", f)
print(f"FeeAndNet simulator engine checks: {result['pass']} passed, {result['fail']} failed")
sys.exit(0 if result["fail"] == 0 else 1)
