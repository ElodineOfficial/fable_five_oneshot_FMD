"use strict";
/* ============================================================
   THE FERRYMAN'S DUE — rng.js
   Deterministic seeded RNG (mulberry32).
   Every run of the game is reproducible from its River Seed,
   which is what lets the Node harness Monte-Carlo the balance.
   ============================================================ */
var RNG = (function () {
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function make(seed) {
    var f = mulberry32(seed);
    return {
      seed: seed,
      next: f,
      /* integer in [lo, hi] inclusive */
      int: function (lo, hi) { return lo + Math.floor(f() * (hi - lo + 1)); },
      pick: function (arr) { return arr[Math.floor(f() * arr.length)]; },
      chance: function (p) { return f() < p; },
      /* x varied by ±pct (uniform), e.g. vary(10, 0.12) -> 8.8..11.2 */
      vary: function (x, pct) { return x * (1 - pct + f() * 2 * pct); },
      /* weighted pick from [[item, weight], ...] */
      weighted: function (pairs) {
        var tot = 0, i;
        for (i = 0; i < pairs.length; i++) tot += pairs[i][1];
        var r = f() * tot;
        for (i = 0; i < pairs.length; i++) {
          r -= pairs[i][1];
          if (r <= 0) return pairs[i][0];
        }
        return pairs[pairs.length - 1][0];
      }
    };
  }

  return { make: make };
})();

if (typeof window !== "undefined") window.RNG = RNG;
if (typeof module !== "undefined" && module.exports) module.exports = RNG;
