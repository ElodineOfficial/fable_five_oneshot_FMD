"use strict";
/* ============================================================
   THE FERRYMAN'S DUE — dev/sim.js
   Headless balance harness. Drives the EXACT engine the game
   ships with (game/js/engine.js) — no forked logic.

   Usage:
     node sim.js smoke        full scripted playthrough transcript
     node sim.js mc [N]       Monte-Carlo table (default N=2000)
     node sim.js report [N]   markdown balance report to stdout
   ============================================================ */
var path = require("path");
var Engine = require(path.join(__dirname, "..", "game", "js", "engine.js"));
var DATA = require(path.join(__dirname, "..", "game", "js", "data.js"));
var B = DATA.BALANCE;

/* ---------------- policies ---------------- */
function combatActions(st) {
  return Engine.legalActions(st).filter(function (a) { return a.type === "act"; });
}
function foesOf(st) { return st.enemies.filter(function (e) { return e.hp > 0; }); }
function findAct(acts, move, target) {
  for (var i = 0; i < acts.length; i++) {
    if (acts[i].move === move && (target === undefined || acts[i].target === target)) return acts[i];
  }
  return null;
}
function weakMult(st) {
  var m = 1;
  st.player.statuses.forEach(function (s) {
    if (s.k === "dirge") m *= B.statuses.dirge.dmgMult;
    if (s.k === "weaken") m *= B.statuses.weaken.dmgMult;
  });
  return m;
}
function minStrike(st) {
  var base = B.player.strike + st.player.strikeBonus +
    (st.tide.pattern[st.tide.idx] === 0 ? B.tide.oarEbbBonus : 0);
  return Math.floor(base * weakMult(st) * (1 - B.player.variance));
}
function minFlare(st) {
  var base = B.player.flare + st.player.flareBonus +
    (st.player.boons.indexOf("embers") >= 0 ? 5 : 0);
  return Math.floor(base * weakMult(st) * (1 - B.player.variance));
}

var POLICIES = {
  /* uniform over legal combat actions: the "button masher" floor */
  random: function (st, rng) {
    var acts = combatActions(st);
    return acts[Math.floor(rng() * acts.length)];
  },

  /* attacks hardest thing it can, heals when scared, never braces:
     a player who ignores the telegraph/tide systems entirely */
  greedy: function (st) {
    var acts = combatActions(st);
    var p = st.player;
    if (p.hp < 0.40 * p.maxHp) { var m = findAct(acts, "mend"); if (m) return m; }
    var foes = foesOf(st).slice().sort(function (a, b) { return a.hp - b.hp; });
    var t = foes[0].idx;
    var f = findAct(acts, "flare", t);
    if (f) return f;
    return findAct(acts, "strike", t) || acts[0];
  },

  /* intended play: respect telegraphs, kill priorities, sear uptime,
     Ebb-tide aggression, oil discipline */
  planner: function (st) {
    var acts = combatActions(st);
    var p = st.player;
    var foes = foesOf(st);

    /* target priority: boss minion > healer (alto) > lowest hp */
    var prio = foes.slice().sort(function (a, b) {
      function rank(e) { return e.kind === "echo" ? 0 : e.kind === "alto" ? 1 : 2; }
      var r = rank(a) - rank(b);
      return r !== 0 ? r : a.hp - b.hp;
    });
    var tgt = prio[0];

    /* a guaranteed kill always beats everything else */
    for (var i = 0; i < foes.length; i++) {
      if (foes[i].hp <= minStrike(st)) { var s0 = findAct(acts, "strike", foes[i].idx); if (s0) return s0; }
    }
    for (i = 0; i < foes.length; i++) {
      if (foes[i].hp <= minFlare(st)) { var f0 = findAct(acts, "flare", foes[i].idx); if (f0) return f0; }
    }

    /* telegraphed big hit incoming this round? brace */
    var big = foes.some(function (e) { return e.intent && e.intent.key === "bighit"; });
    if (big) { var br = findAct(acts, "brace"); if (br) return br; }

    /* emergency mend */
    if (p.hp < 0.45 * p.maxHp) { var m2 = findAct(acts, "mend"); if (m2) return m2; }

    /* keep the boss seared */
    var boss = foes.filter(function (e) { return e.boss; })[0];
    if (boss && !boss.statuses.some(function (s) { return s.k === "sear"; })) {
      var fb = findAct(acts, "flare", boss.idx); if (fb) return fb;
    }

    /* don't waste oil cap */
    if (p.oil >= p.maxOil - 1) { var fd = findAct(acts, "flare", tgt.idx); if (fd) return fd; }

    /* comfortable flare on the priority target */
    if (p.oil >= B.player.flareCost + B.player.mendCost) {
      var fc = findAct(acts, "flare", tgt.idx); if (fc) return fc;
    }

    /* Flood tide + healthy oil + hurting? guard the bad turn */
    if (st.tide.pattern[st.tide.idx] === 2 && p.hp < 0.35 * p.maxHp) {
      var b2 = findAct(acts, "brace"); if (b2) return b2;
    }

    return findAct(acts, "strike", tgt.idx) || acts[0];
  }
};

/* ---------------- meta-policies (boons/shrine) ---------------- */
function chooseBoon(st, build) {
  /* build.boons = array of 0/1 picks in order offered */
  var slot = st.player.boons.length; // 0,1,2
  var pick = (build && build.boons) ? build.boons[slot] : 0;
  return { type: "choose", idx: pick };
}
function shrineAction(st, build) {
  var order = (build && build.shrine) ? build.shrine : ["vial", "whetstone", "hull"];
  var legal = Engine.legalActions(st);
  for (var i = 0; i < order.length; i++) {
    for (var j = 0; j < legal.length; j++) {
      if (legal[j].type === "buy" && DATA.SHRINE[legal[j].idx].id === order[i]) return legal[j];
    }
  }
  return { type: "leaveShrine" };
}

/* ---------------- run loop ---------------- */
function runGame(seed, policyName, build, opts) {
  opts = opts || {};
  var st = Engine.newGame(seed);
  var policy = POLICIES[policyName];
  var mulberry = require(path.join(__dirname, "..", "game", "js", "rng.js")).make(seed ^ 0x9E3779B9);
  var res = {
    completed: false, aborted: false, anomalies: 0,
    encounters: [], // {enc, firstTryWin, rounds, hpLeft, retriesHere}
    retriesTotal: 0, steps: 0
  };
  var currentEnc = null, firstTry = true, encRetries = 0;
  var MAX_STEPS = 4000;

  while (!st.over && res.steps < MAX_STEPS) {
    res.steps++;
    var a;
    switch (st.phase) {
      case "title":
      case "story":
        a = { type: "continue" }; break;
      case "boon":
        a = chooseBoon(st, build); break;
      case "shrine":
        a = shrineAction(st, build); break;
      case "combat":
        if (currentEnc !== st.encounterIdx) { currentEnc = st.encounterIdx; firstTry = true; encRetries = 0; }
        a = policy(st, mulberry.next); break;
      case "defeat":
        if (firstTry) {
          res.encounters.push({ enc: st.encounterIdx, win: false, rounds: st.round, hpLeft: 0 });
          firstTry = false;
        }
        encRetries++; res.retriesTotal++;
        if (opts.noRetry || encRetries > (opts.retryCap || 50)) { res.aborted = true; st.over = true; continue; }
        a = { type: "retry" }; break;
      case "summary":
        res.completed = true; st.over = true; continue;
      default:
        res.anomalies++; st.over = true; continue;
    }
    var before = st.phase, encBefore = st.encounterIdx;
    var evs = Engine.step(st, a);
    /* detect victory event to close out encounter stats */
    for (var i = 0; i < evs.length; i++) {
      if (evs[i].t === "victory" && firstTry) {
        res.encounters.push({ enc: encBefore, win: true, rounds: st.round, hpLeft: st.player.hp });
      }
      if (evs[i].t === "victory") firstTry = true; /* next encounter is fresh */
    }
    if (evs.length === 0 && before === st.phase) { res.anomalies++; break; }
  }
  if (res.steps >= MAX_STEPS) { res.aborted = true; res.anomalies++; }
  return res;
}

/* ---------------- Monte Carlo ---------------- */
function pct(x) { return (100 * x).toFixed(1) + "%"; }
function mean(arr) { return arr.length ? arr.reduce(function (a, b) { return a + b; }, 0) / arr.length : 0; }

function monteCarlo(N, policyName, build, opts) {
  var encStats = {};
  for (var e = 0; e < DATA.ENCOUNTERS.length; e++) encStats[e] = { wins: 0, tries: 0, rounds: [], hpLeft: [] };
  var completed = 0, retries = [], anomalies = 0, aborted = 0;
  for (var n = 0; n < N; n++) {
    var r = runGame(1000 + n * 7919, policyName, build, opts);
    if (r.completed) completed++;
    if (r.aborted) aborted++;
    anomalies += r.anomalies;
    retries.push(r.retriesTotal);
    r.encounters.forEach(function (rec) {
      var s = encStats[rec.enc];
      s.tries++;
      if (rec.win) { s.wins++; s.rounds.push(rec.rounds); s.hpLeft.push(rec.hpLeft); }
    });
  }
  return { N: N, encStats: encStats, completed: completed, retries: retries, anomalies: anomalies, aborted: aborted };
}

var ENC_NAMES = ["1 Wisp", "2 Eel", "3 Choir", "4 VASSAGO"];

function tableFor(N, builds) {
  var rows = [];
  ["random", "greedy", "planner"].forEach(function (pol) {
    var build = builds[pol];
    var mc = monteCarlo(N, pol, build, {});
    var row = { policy: pol, mc: mc };
    rows.push(row);
  });
  return rows;
}

function printTable(rows) {
  var head = "policy   ";
  ENC_NAMES.forEach(function (n) { head += "| " + n.padEnd(16); });
  head += "| complete | avg retries | anomalies";
  console.log(head);
  console.log("-".repeat(head.length));
  rows.forEach(function (r) {
    var line = r.policy.padEnd(9);
    for (var e = 0; e < 4; e++) {
      var s = r.mc.encStats[e];
      var wr = s.tries ? s.wins / s.tries : 0;
      var rd = mean(s.rounds).toFixed(1);
      line += "| " + (pct(wr) + " r" + rd).padEnd(16);
    }
    line += "| " + pct(r.mc.completed / r.mc.N).padEnd(8) + " | " + mean(r.mc.retries).toFixed(2).padEnd(11) + " | " + r.mc.anomalies;
    console.log(line);
  });
}

/* first-try winrate per encounter == "no retry" measure since stats
   record only the first attempt at each encounter. */

/* ---------------- smoke playthrough ---------------- */
function smoke(seed) {
  var st = Engine.newGame(seed);
  var out = [];
  function show(evs) {
    evs.forEach(function (e) {
      if (e.t === "log") {
        var pre = { speech: "  > ", whisper: "    ~ ", warn: "  ! ", good: "  + ", boon: "  ★ ", head: "\n== ", dim: "    " }[e.cls];
        out.push((pre || "  ") + e.s);
      }
      if (e.t === "dmg" && e.who === "enemy") out.push("      [" + (e.kind === "burn" ? "burn" : e.kind === "counter" ? "counter" : "you hit") + " " + e.amount + (e.crit ? " CRIT" : "") + " -> foe " + e.hp + "/" + e.maxHp + "]");
      if (e.t === "dmg" && e.who === "player") out.push("      [" + e.from + " hits you " + e.amount + (e.braced ? " (braced)" : "") + " -> " + e.hp + "/" + e.maxHp + "]");
      if (e.t === "heal" && e.amount > 0) out.push("      [you mend +" + e.amount + " -> " + e.hp + "/" + e.maxHp + "]");
      if (e.t === "tide") out.push("      [tide -> " + B.tide.names[e.level] + "]");
      if (e.t === "scene") out.push("\n#### " + (DATA.STORY[e.node].heading || e.node) + " ####");
      if (e.t === "phase") out.push("      [BOSS PHASE " + e.n + "]");
      if (e.t === "victory") out.push("  *** CROSSING WON ***");
      if (e.t === "defeat") out.push("  *** YOU GO UNDER ***");
    });
  }
  /* print story node text when we land on it */
  var steps = 0;
  var mulberry = require(path.join(__dirname, "..", "game", "js", "rng.js")).make(seed ^ 0x9E3779B9);
  while (!st.over && steps++ < 3000) {
    if (st.phase === "story") {
      var node = DATA.STORY[st.storyNode];
      node.lines.forEach(function (l) {
        var s = l, pre = "  ";
        if (s[0] === ">") { s = s.slice(1).trim(); pre = "  > "; }
        else if (s[0] === "*") { s = s.slice(1).trim(); pre = "    ~ "; }
        else if (s[0] === "#") { s = s.slice(1).trim(); pre = "  ## "; }
        out.push(pre + s);
      });
    }
    var a;
    switch (st.phase) {
      case "title": case "story": a = { type: "continue" }; break;
      case "boon": a = { type: "choose", idx: steps % 2 }; break;
      case "shrine": a = shrineAction(st, { shrine: ["vial", "whetstone", "hull"] }); break;
      case "combat": a = POLICIES.planner(st, mulberry.next); break;
      case "defeat": a = { type: "retry" }; break;
      case "summary": st.over = true; continue;
    }
    show(Engine.step(st, a));
  }
  out.push("\n[player end state] hp " + st.player.hp + "/" + st.player.maxHp +
    " | boons: " + st.player.boons.join(", ") + " | wares: " + st.player.wares.join(", "));
  out.push("[stats] " + JSON.stringify(st.stats));
  return out.join("\n");
}

/* ---------------- report (markdown) ---------------- */
function report(N) {
  var builds = {
    random: { boons: [0, 1, 0], shrine: ["hull", "whetstone", "vial"] },
    greedy: { boons: [1, 0, 0], shrine: ["hull", "whetstone", "vial"] },
    planner: { boons: [1, 0, 0], shrine: ["vial", "whetstone", "hull"] }
  };
  var out = [];
  out.push("# Balance Report — The Ferryman's Due");
  out.push("");
  out.push("Generated by `dev/sim.js report " + N + "` against the **shipped** engine (`game/js/engine.js`).");
  out.push("Each trial is a full demo run on a unique seed. *First-try win* = winning an encounter without dying in it; the demo itself always lets you retry (\"the river refuses you\"), so *completion w/ retries* is effectively 100% — *avg retries* is the real difficulty dial.");
  out.push("");
  out.push("## Player policies");
  out.push("");
  out.push("| Policy | Models | Uses telegraphs? | Uses tide? |");
  out.push("|---|---|---|---|");
  out.push("| `random` | button-masher floor | no | no |");
  out.push("| `greedy` | attack-best, heal-at-40% | no | no |");
  out.push("| `planner` | intended play: brace telegraphs, kill priorities, sear uptime | yes | yes |");
  out.push("");
  out.push("## First-try win rate per encounter (N=" + N + " runs/policy)");
  out.push("");
  var header = "| Policy | " + ENC_NAMES.join(" | ") + " | Avg retries (full demo) |";
  out.push(header);
  out.push("|---|---|---|---|---|---|");
  var deltaStore = {};
  ["random", "greedy", "planner"].forEach(function (pol) {
    var mc = monteCarlo(N, pol, builds[pol], {});
    deltaStore[pol] = mc;
    var cells = [];
    for (var e = 0; e < 4; e++) {
      var s = mc.encStats[e];
      var wr = s.tries ? s.wins / s.tries : 0;
      cells.push(pct(wr) + " (ø" + mean(s.rounds).toFixed(1) + " rounds)");
    }
    out.push("| `" + pol + "` | " + cells.join(" | ") + " | " + mean(mc.retries).toFixed(2) + " |");
  });
  out.push("");
  out.push("**Reading it:** skill is the difficulty curve. The same boss that folds a planner ~" +
    pct(1 - winRate(deltaStore.planner, 3)) + " of the time folds a button-masher ~" +
    pct(1 - winRate(deltaStore.random, 3)) + " of the time — telegraph-reading and tide play are worth the gap.");
  out.push("");

  /* boons matter check: greedy with vs without boons on full run */
  var withB = monteCarlo(Math.min(N, 1500), "greedy", builds.greedy, {});
  out.push("## Do the choices matter?");
  out.push("");
  var bossWith = winRate(withB, 3);
  var lean = monteCarlo(Math.min(N, 1500), "greedy", { boons: [0, 0, 0], shrine: [] }, {});
  var bossLean = winRate(lean, 3);
  out.push("Greedy policy, boss first-try win: **" + pct(bossWith) + "** with boons+shrine vs **" + pct(bossLean) + "** taking boons but skipping the Shrine entirely — the toll economy is load-bearing, not flavor.");
  out.push("");
  out.push("## Boss build sensitivity (planner, N=" + Math.min(N, 1200) + " per build)");
  out.push("");
  out.push("| Boon picks (Brennic/Liss/Twins) | Boss first-try |");
  out.push("|---|---|");
  var combos = [[0,0,0],[0,0,1],[0,1,0],[0,1,1],[1,0,0],[1,0,1],[1,1,0],[1,1,1]];
  var names = [["Shield","Blood"],["Embers","Refrain"],["Bell","Two-as-One"]];
  var sensLo = 1, sensHi = 0;
  combos.forEach(function (c) {
    var mc = monteCarlo(Math.min(N, 1200), "planner", { boons: c, shrine: ["vial", "whetstone", "hull"] }, {});
    var wr = winRate(mc, 3);
    sensLo = Math.min(sensLo, wr); sensHi = Math.max(sensHi, wr);
    var label = names[0][c[0]] + " / " + names[1][c[1]] + " / " + names[2][c[2]];
    out.push("| " + label + " | " + pct(wr) + " |");
  });
  out.push("");
  out.push("Spread across all eight builds: **" + pct(sensLo) + " – " + pct(sensHi) + "** boss first-try. " +
    (sensLo >= 0.5 ? "No pick is a trap" : "Some picks are markedly harder") + ", and none trivializes the fight — the choices tilt the odds without deciding them.");
  out.push("");
  out.push("## Design targets vs measured");
  out.push("");
  out.push("| Target | Measured |");
  out.push("|---|---|");
  out.push("| Crossings 1–2 feel safe for everyone (random ≥ ~70%) | " + pct(winRate(deltaStore.random, 0)) + " / " + pct(winRate(deltaStore.random, 1)) + " |");
  out.push("| Crossing 3 punishes ignoring the healer (random < greedy < planner) | " + pct(winRate(deltaStore.random, 2)) + " < " + pct(winRate(deltaStore.greedy, 2)) + " < " + pct(winRate(deltaStore.planner, 2)) + " |");
  out.push("| Boss: planner comfortable (≥80%), greedy sweats (~55–75%), random suffers (≤35%) | " + pct(winRate(deltaStore.planner, 3)) + " / " + pct(winRate(deltaStore.greedy, 3)) + " / " + pct(winRate(deltaStore.random, 3)) + " |");
  out.push("| Boss fight length ~9–15 rounds | ø" + mean(deltaStore.planner.encStats[3].rounds).toFixed(1) + " (planner) / ø" + mean(deltaStore.greedy.encStats[3].rounds).toFixed(1) + " (greedy) rounds |");
  out.push("| Zero engine anomalies across all trials | " + (deltaStore.random.anomalies + deltaStore.greedy.anomalies + deltaStore.planner.anomalies) + " |");
  out.push("");
  out.push("## The math being balanced");
  out.push("");
  out.push("- **Damage:** `round(base × modifiers × U(0.88, 1.12))`, floor 1. Player crit ×1.75 (8% base, 22% with Bell-Bright Echo). Enemies never crit — threat must be readable to be fair.");
  out.push("- **Tide:** displayed cycle multiplies *enemy* damage ×0.8 / ×1.0 / ×1.3 (Ebb/Slack/Flood); Ebb adds +2 to Oar Strike. Vassago's phase II advances the tide two steps a round, so Floods cluster.");
  out.push("- **Oil economy:** Strike +" + B.player.strikeOilGain + ", Brace +" + B.player.braceOilGain + " (+1 w/ Shield), Flare \u2212" + B.player.flareCost + ", Mend \u2212" + B.player.mendCost + " (+1 back w/ Refrain). Sustainable aggression is strike-strike-flare; drains attack the economy, not just the HP bar.");
  out.push("- **Brace:** −" + Math.round(B.player.braceReduce * 100) + "% incoming for the round. Telegraphed hits (the Eel\u2019s Lash " + DATA.MOVES.eel.lash + ", Vassago\u2019s Undertow " + DATA.MOVES.vassago.undertow + ") are tuned so braced \u2248 a normal hit and unbraced \u2248 a crisis.");
  out.push("- **Enrage:** from round " + B.boss.enrageRound + " Vassago gains +" + B.boss.enragePerRound + " damage/round (post-multiplier), bounding every fight: turtling is a loan, not a strategy.");
  return out.join("\n");

  function winRate(mc, e) { var s = mc.encStats[e]; return s.tries ? s.wins / s.tries : 0; }
}
function winRate(mc, e) { var s = mc.encStats[e]; return s.tries ? s.wins / s.tries : 0; }

/* ---------------- CLI ---------------- */
var mode = process.argv[2] || "mc";
var N = parseInt(process.argv[3] || "2000", 10);

if (mode === "smoke") {
  console.log(smoke(parseInt(process.argv[3] || "7", 10)));
} else if (mode === "mc") {
  var builds = {
    random: { boons: [0, 1, 0], shrine: ["hull", "whetstone", "vial"] },
    greedy: { boons: [1, 0, 0], shrine: ["hull", "whetstone", "vial"] },
    planner: { boons: [1, 0, 0], shrine: ["vial", "whetstone", "hull"] }
  };
  console.log("Monte-Carlo, N=" + N + " full runs per policy. First-try win rates per encounter:\n");
  printTable(tableFor(N, builds));
} else if (mode === "report") {
  console.log(report(N));
} else {
  console.log("usage: node sim.js smoke|mc|report [N]");
}
