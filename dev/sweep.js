"use strict";
/* dev-only: sweep boss parameters, report greedy/planner boss winrates */
var path = require("path");
var DATA = require(path.join(__dirname, "..", "game", "js", "data.js"));
var sim = null; // we re-implement the tiny loop here to mutate DATA in-process
var Engine = require(path.join(__dirname, "..", "game", "js", "engine.js"));
var RNG = require(path.join(__dirname, "..", "game", "js", "rng.js"));

function combatActions(st) { return Engine.legalActions(st).filter(function (a) { return a.type === "act"; }); }
function foesOf(st) { return st.enemies.filter(function (e) { return e.hp > 0; }); }
function findAct(acts, move, target) {
  for (var i = 0; i < acts.length; i++) if (acts[i].move === move && (target === undefined || acts[i].target === target)) return acts[i];
  return null;
}
var B = DATA.BALANCE;
function weakMult(st) {
  var m = 1;
  st.player.statuses.forEach(function (s) {
    if (s.k === "dirge") m *= B.statuses.dirge.dmgMult;
    if (s.k === "weaken") m *= B.statuses.weaken.dmgMult;
  });
  return m;
}
function minStrike(st) {
  var base = B.player.strike + st.player.strikeBonus + (st.tide.pattern[st.tide.idx] === 0 ? B.tide.oarEbbBonus : 0);
  return Math.floor(base * weakMult(st) * (1 - B.player.variance));
}
function minFlare(st) {
  var base = B.player.flare + st.player.flareBonus + (st.player.boons.indexOf("embers") >= 0 ? 5 : 0);
  return Math.floor(base * weakMult(st) * (1 - B.player.variance));
}
var POLICIES = {
  greedy: function (st) {
    var acts = combatActions(st), p = st.player;
    if (p.hp < 0.40 * p.maxHp) { var m = findAct(acts, "mend"); if (m) return m; }
    var foes = foesOf(st).slice().sort(function (a, b) { return a.hp - b.hp; });
    var t = foes[0].idx;
    return findAct(acts, "flare", t) || findAct(acts, "strike", t) || acts[0];
  },
  planner: function (st) {
    var acts = combatActions(st), p = st.player, foes = foesOf(st);
    var prio = foes.slice().sort(function (a, b) {
      function rank(e) { return e.kind === "echo" ? 0 : e.kind === "alto" ? 1 : 2; }
      var r = rank(a) - rank(b); return r !== 0 ? r : a.hp - b.hp;
    });
    var tgt = prio[0], i;
    for (i = 0; i < foes.length; i++) if (foes[i].hp <= minStrike(st)) { var s0 = findAct(acts, "strike", foes[i].idx); if (s0) return s0; }
    for (i = 0; i < foes.length; i++) if (foes[i].hp <= minFlare(st)) { var f0 = findAct(acts, "flare", foes[i].idx); if (f0) return f0; }
    var big = foes.some(function (e) { return e.intent && e.intent.key === "bighit"; });
    if (big) { var br = findAct(acts, "brace"); if (br) return br; }
    if (p.hp < 0.45 * p.maxHp) { var m2 = findAct(acts, "mend"); if (m2) return m2; }
    var boss = foes.filter(function (e) { return e.boss; })[0];
    if (boss && !boss.statuses.some(function (s) { return s.k === "sear"; })) { var fb = findAct(acts, "flare", boss.idx); if (fb) return fb; }
    if (p.oil >= p.maxOil - 1) { var fd = findAct(acts, "flare", tgt.idx); if (fd) return fd; }
    if (p.oil >= B.player.flareCost + B.player.mendCost) { var fc = findAct(acts, "flare", tgt.idx); if (fc) return fc; }
    if (st.tide.pattern[st.tide.idx] === 2 && p.hp < 0.35 * p.maxHp) { var b2 = findAct(acts, "brace"); if (b2) return b2; }
    return findAct(acts, "strike", tgt.idx) || acts[0];
  }
};
function runGame(seed, policyName, build) {
  var st = Engine.newGame(seed);
  var policy = POLICIES[policyName];
  var out = { bossFirstTryWin: null, bossRounds: null };
  var steps = 0, firstTryAtBoss = true;
  while (!st.over && steps++ < 4000) {
    var a;
    switch (st.phase) {
      case "title": case "story": a = { type: "continue" }; break;
      case "boon": a = { type: "choose", idx: build.boons[st.player.boons.length] || 0 }; break;
      case "shrine": {
        var legal = Engine.legalActions(st), pick = null;
        build.shrine.forEach(function (id) {
          if (pick) return;
          legal.forEach(function (x) { if (!pick && x.type === "buy" && DATA.SHRINE[x.idx].id === id) pick = x; });
        });
        a = pick || { type: "leaveShrine" }; break;
      }
      case "combat": a = policy(st); break;
      case "defeat":
        if (st.encounterIdx === 3 && firstTryAtBoss) { out.bossFirstTryWin = false; out.bossRounds = st.round; firstTryAtBoss = false; }
        a = { type: "retry" }; break;
      case "summary": st.over = true; continue;
      default: st.over = true; continue;
    }
    var encBefore = st.encounterIdx;
    var evs = Engine.step(st, a);
    for (var i = 0; i < evs.length; i++) {
      if (evs[i].t === "victory" && encBefore === 3 && firstTryAtBoss) {
        out.bossFirstTryWin = true; out.bossRounds = st.round; firstTryAtBoss = false;
      }
    }
    if (out.bossFirstTryWin !== null) { st.over = true; }
  }
  return out;
}
function bossRate(N, policyName, build) {
  var w = 0, rounds = [];
  for (var n = 0; n < N; n++) {
    var r = runGame(1000 + n * 7919, policyName, build);
    if (r.bossFirstTryWin) { w++; rounds.push(r.bossRounds); }
  }
  var mr = rounds.length ? rounds.reduce(function (a, b) { return a + b; }, 0) / rounds.length : 0;
  return { wr: w / N, r: mr };
}

var N = parseInt(process.argv[2] || "500", 10);
var gBuild = { boons: [1, 0, 0], shrine: ["hull", "whetstone", "vial"] };
var pBuild = { boons: [1, 0, 0], shrine: ["vial", "whetstone", "hull"] };

var grid = [];
[150, 152].forEach(function (hp) {
  [32, 34].forEach(function (ut) {
    [12].forEach(function (l2) {
      grid.push({ hp: hp, ut: ut, l2: l2 });
    });
  });
});
console.log("hp  undertow lash2 | greedy        | planner");
grid.forEach(function (g) {
  DATA.ENEMIES.vassago.hp = g.hp;
  DATA.MOVES.vassago.undertow = g.ut;
  DATA.MOVES.vassago.lash2 = g.l2;
  var gr = bossRate(N, "greedy", gBuild);
  var pr = bossRate(N, "planner", pBuild);
  console.log(
    String(g.hp).padEnd(4) + String(g.ut).padEnd(9) + String(g.l2).padEnd(6) + "| " +
    ((100 * gr.wr).toFixed(1) + "% r" + gr.r.toFixed(1)).padEnd(14) + "| " +
    (100 * pr.wr).toFixed(1) + "% r" + pr.r.toFixed(1)
  );
});
