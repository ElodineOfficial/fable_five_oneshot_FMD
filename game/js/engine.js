"use strict";
/* ============================================================
   THE FERRYMAN'S DUE — engine.js
   Pure game logic. No DOM, no timers, no audio.
   The browser UI and the Node balance harness both drive THIS
   exact code via step(state, action) -> events[].

   Design notes
   ------------
   • Event-sourced: every mechanical fact is emitted as a typed
     event; the UI animates them, the simulator counts them.
   • Intents: every enemy telegraphs its next move before the
     player acts. Big hits (Eel Lash, Vassago's Undertow) are
     telegraphed a full round ahead — Brace is the answer.
   • Tide: a deterministic, displayed cycle that multiplies
     ENEMY damage (Ebb ×0.8 / Slack ×1.0 / Flood ×1.3) and adds
     +2 to your Oar at Ebb. The forecast makes planning real.
   • Damage: round(base × mults × variance ±12%), min 1.
     Player crits ×1.75; enemies never crit (threat must be
     readable to be fair).
   ============================================================ */
var Engine = (function () {
  var RNGmod = (typeof window !== "undefined" && window.RNG) ? window.RNG : require("./rng.js");
  var D = (typeof window !== "undefined" && window.DATA) ? window.DATA : require("./data.js");
  var B = D.BALANCE;

  /* ------------------ small helpers ------------------ */
  function ev(t, props) { var e = { t: t }; if (props) for (var k in props) e[k] = props[k]; return e; }
  function log(events, s, cls) { events.push(ev("log", { s: s, cls: cls || "" })); }
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function alive(en) { return en.hp > 0; }
  function livingEnemies(st) { return st.enemies.filter(alive); }
  function hasBoon(st, id) { return st.player.boons.indexOf(id) >= 0; }
  function hasWare(st, id) { return st.player.wares.indexOf(id) >= 0; }
  function getStatus(entity, k) {
    for (var i = 0; i < entity.statuses.length; i++) if (entity.statuses[i].k === k) return entity.statuses[i];
    return null;
  }
  function addStatus(entity, k, turns, events, label) {
    var s = getStatus(entity, k);
    if (s) { s.t = Math.max(s.t, turns); } else { entity.statuses.push({ k: k, t: turns }); }
    if (events && label) events.push(ev("status", { who: entity.isPlayer ? "player" : "enemy", idx: entity.idx, k: k, label: label }));
  }

  /* The full demo sequence. */
  var SEQ = [
    { kind: "story", node: "prologue" },
    { kind: "story", node: "p1_intro" },
    { kind: "fight", enc: 0 },
    { kind: "story", node: "p1_outro" },
    { kind: "boon", node: "p1_outro" },
    { kind: "story", node: "p2_intro" },
    { kind: "fight", enc: 1 },
    { kind: "story", node: "p2_outro" },
    { kind: "boon", node: "p2_outro" },
    { kind: "story", node: "p3_intro" },
    { kind: "fight", enc: 2 },
    { kind: "story", node: "p3_outro" },
    { kind: "boon", node: "p3_outro" },
    { kind: "story", node: "shrine_intro" },
    { kind: "shrine" },
    { kind: "story", node: "boss_intro" },
    { kind: "fight", enc: 3 },
    { kind: "story", node: "epilogue" },
    { kind: "summary" }
  ];

  /* ------------------ game creation ------------------ */
  function newGame(seed) {
    var st = {
      seed: seed >>> 0,
      rng: RNGmod.make(seed >>> 0),
      phase: "title",          // title|story|boon|shrine|combat|defeat|summary
      seqIdx: -1,
      storyNode: null,
      boonOffer: null,
      player: {
        isPlayer: true,
        hp: B.player.maxHp, maxHp: B.player.maxHp,
        oil: B.player.startOil, maxOil: B.player.maxOil,
        obols: 0,
        boons: [], wares: [],
        statuses: [], braced: false,
        twinUsed: false,
        strikeBonus: 0, flareBonus: 0
      },
      enemies: [],
      encounterIdx: -1,
      tide: { pattern: [1], idx: 0, step: 1 },
      round: 0,
      bossFlags: {},
      stats: {
        rounds: 0, dmgDealt: 0, dmgTaken: 0, crits: 0,
        mends: 0, braces: 0, oilSpent: 0, retries: 0,
        biggestHit: 0, countersDealt: 0, burns: 0
      },
      over: false
    };
    return st;
  }

  /* ------------------ legality ------------------ */
  function legalActions(st) {
    var out = [], i;
    if (st.over) return out;
    switch (st.phase) {
      case "title":
        out.push({ type: "continue", label: "Take the oar" });
        break;
      case "story":
        out.push({ type: "continue", label: "Continue" });
        break;
      case "boon":
        for (i = 0; i < st.boonOffer.length; i++) out.push({ type: "choose", idx: i, label: D.BOONS[st.boonOffer[i]].name });
        break;
      case "shrine":
        for (i = 0; i < D.SHRINE.length; i++) {
          var w = D.SHRINE[i];
          if (st.player.wares.indexOf(w.id) < 0 && st.player.obols >= w.cost) {
            out.push({ type: "buy", idx: i, label: w.name + " (" + w.cost + " obols)" });
          }
        }
        out.push({ type: "leaveShrine", label: "Push off from the Shrine" });
        break;
      case "combat":
        var p = st.player, foes = livingEnemies(st);
        for (i = 0; i < foes.length; i++) out.push({ type: "act", move: "strike", target: foes[i].idx, label: "Oar Strike" });
        if (p.oil >= B.player.flareCost) for (i = 0; i < foes.length; i++) out.push({ type: "act", move: "flare", target: foes[i].idx, label: "Lantern Flare" });
        out.push({ type: "act", move: "brace", label: "Brace" });
        if (p.oil >= B.player.mendCost && p.hp < p.maxHp) out.push({ type: "act", move: "mend", label: "Bail & Bind" });
        break;
      case "defeat":
        out.push({ type: "retry", label: "The crossing begins again" });
        break;
      case "summary":
        out.push({ type: "restart", label: "Row again (new river)" });
        break;
    }
    return out;
  }

  /* ------------------ damage previews (UI honesty) ------------------ */
  function preview(st, move) {
    var p = st.player, v = B.player.variance;
    var weakMult = playerDmgMult(st);
    function rng2(base) {
      var lo = Math.max(1, Math.round(base * weakMult * (1 - v)));
      var hi = Math.round(base * weakMult * (1 + v) * B.player.critMult);
      var hiNo = Math.round(base * weakMult * (1 + v));
      return lo + "–" + hiNo + (critChance(st) > 0 ? " (crit " + Math.round(critChance(st) * 100) + "%: up to " + hi + ")" : "");
    }
    if (move === "strike") {
      var base = B.player.strike + p.strikeBonus + (st.tide.pattern[st.tide.idx] === 0 ? B.tide.oarEbbBonus : 0);
      return "Deals " + rng2(base) + ". Gathers +" + B.player.strikeOilGain + " oil." + (st.tide.pattern[st.tide.idx] === 0 ? " Ebb: +2 (poling off the riverbed)." : "");
    }
    if (move === "flare") {
      var fb = B.player.flare + p.flareBonus + (hasBoon(st, "embers") ? 5 : 0);
      var searT = hasBoon(st, "embers") ? 3 : B.statuses.sear.baseTurns;
      return "Costs " + B.player.flareCost + " oil. Deals " + rng2(fb) + ". SEARS the target: −25% damage for " + searT + " turns" + (hasBoon(st, "embers") ? ", burning 4/turn" : "") + ".";
    }
    if (move === "brace") {
      return "Blocks " + Math.round(B.player.braceReduce * 100) + "% of damage this round. Gathers +" + (B.player.braceOilGain + (hasBoon(st, "shield") ? 1 : 0)) + " oil." + (hasBoon(st, "shield") ? " Counters attackers for " + B.player.shieldCounter + "." : "");
    }
    if (move === "mend") {
      var mh = B.player.mend + (hasBoon(st, "refrain") ? B.player.refrainMendBonus : 0);
      var lo = Math.round(mh * (1 - v)), hi = Math.round(mh * (1 + v));
      return "Costs " + B.player.mendCost + " oil" + (hasBoon(st, "refrain") ? " (1 refunded)" : "") + ". Restores " + lo + "–" + hi + " hull." + (hasBoon(st, "refrain") ? " Washes your debuffs away." : "");
    }
    return "";
  }

  function critChance(st) { return hasBoon(st, "bell") ? 0.22 : B.player.critChance; }

  function playerDmgMult(st) {
    var m = 1;
    if (getStatus(st.player, "dirge")) m *= B.statuses.dirge.dmgMult;
    if (getStatus(st.player, "weaken")) m *= B.statuses.weaken.dmgMult;
    return m;
  }

  /* ------------------ encounter setup ------------------ */
  function startEncounter(st, encIdx, events) {
    var enc = D.ENCOUNTERS[encIdx];
    st.encounterIdx = encIdx;
    st.phase = "combat";
    st.round = 1;
    st.enemies = [];
    st.bossFlags = { said75: false, said50: false, said25: false, phase: 1, lastUndertow: -99, enrageAnnounced: false, banterDone: false };
    var i;
    for (i = 0; i < enc.enemies.length; i++) spawnEnemy(st, enc.enemies[i], events, true);
    /* tide */
    var start = (enc.fixedTideStart !== undefined) ? enc.fixedTideStart : st.rng.int(0, enc.tidePattern.length - 1);
    st.tide = { pattern: enc.tidePattern.slice(), idx: start, step: 1 };
    /* player refresh: between crossings the lantern restores you */
    var p = st.player;
    p.hp = p.maxHp;
    p.oil = hasWare(st, "vial") ? p.maxOil : Math.min(p.maxOil, B.player.startOil + (hasBoon(st, "blood") ? 1 : 0));
    p.statuses = []; p.braced = false; p.twinUsed = false;
    events.push(ev("encounter", { idx: encIdx, title: enc.title }));
    log(events, "— " + enc.title + " —", "head");
    for (i = 0; i < st.enemies.length; i++) log(events, st.enemies[i].name + ": " + D.ENEMIES[st.enemies[i].kind].blurb, "dim");
    events.push(ev("tide", { idx: st.tide.idx, level: st.tide.pattern[st.tide.idx] }));
    chooseAllIntents(st, events);
  }

  function spawnEnemy(st, kind, events, silent) {
    var def = D.ENEMIES[kind];
    var en = {
      isPlayer: false, idx: st.enemies.length, kind: kind,
      name: def.name, hp: def.hp, maxHp: def.hp,
      statuses: [], intent: null, coiled: false, boss: !!def.boss
    };
    st.enemies.push(en);
    events.push(ev("spawn", { idx: en.idx, kind: kind, name: en.name, hp: en.hp, maxHp: en.maxHp }));
    if (!silent) log(events, en.name + " rises from the water!", "warn");
    return en;
  }

  /* ------------------ intents (enemy AI) ------------------ */
  function chooseAllIntents(st, events) {
    var foes = livingEnemies(st);
    for (var i = 0; i < foes.length; i++) {
      foes[i].intent = chooseIntent(st, foes[i]);
      events.push(ev("intent", { idx: foes[i].idx, intent: foes[i].intent }));
    }
  }

  function chooseIntent(st, en) {
    var M = D.MOVES, r = st.rng;
    switch (en.kind) {
      case "wisp": {
        var k = r.weighted([["flicker", M.wisp.flickerWeight], ["drain", M.wisp.drainWeight], ["waver", M.wisp.waverWeight]]);
        if (k === "flicker") return { key: "hit", label: "Flicker", power: M.wisp.flicker, desc: "a stinging dart of stolen light" };
        if (k === "drain") return { key: "drain", label: "Glimmer-Drain", power: M.wisp.drain, oil: M.wisp.drainOil, desc: "it drinks at your lantern" };
        return { key: "idle", label: "Waver", power: 0, desc: "it dims, confused by its own reflection" };
      }
      case "eel": {
        if (en.coiled) { en.coiled = false; return { key: "bighit", label: "LASH", power: M.eel.lash, desc: "the coiled strike — BRACE!" }; }
        if (r.chance(M.eel.coilChance)) { en.coiled = true; return { key: "telegraph", label: "Coil", power: 0, desc: "it gathers itself… Lash next round" }; }
        return { key: "hit", label: "Bite", power: M.eel.bite, desc: "a quick snap from below" };
      }
      case "basso": {
        var alto = st.enemies.filter(function (e) { return e.kind === "alto" && alive(e); })[0];
        var pow = M.basso.bellow + (alto ? 0 : M.basso.rageBonus);
        var k2 = r.weighted([["bellow", M.basso.bellowWeight], ["drone", M.basso.droneWeight]]);
        if (k2 === "drone") return { key: "drain", label: "Doleful Drone", power: M.basso.drone, oil: M.basso.droneOil, desc: "the note pulls light out of the flame" };
        return { key: "hit", label: "Bellow", power: pow, desc: alto ? "a wall of waterlogged sound" : "GRIEF-LOUD — his partner is gone" };
      }
      case "alto": {
        var basso = st.enemies.filter(function (e) { return e.kind === "basso" && alive(e); })[0];
        if (basso) {
          if (basso.hp < basso.maxHp && st.rng.chance(M.alto.mendWeight / 100)) {
            return { key: "mendAlly", label: "Mend the Duet", power: M.alto.mendAmount, targetIdx: basso.idx, desc: "she pours her voice into his wounds" };
          }
          return { key: "dirge", label: "Dirge", power: M.alto.dirgeHit, desc: "your arms grow heavy — −15% damage" };
        }
        return { key: "hit", label: "Wail", power: M.alto.wail, desc: "alone, the harmony curdles" };
      }
      case "echo": {
        var k3 = r.weighted([["drain", M.echo.drainWeight], ["scratch", M.echo.scratchWeight]]);
        if (k3 === "drain") return { key: "drain", label: "Drink Light", power: M.echo.drain, oil: M.echo.drainOil, desc: "it remembers being warm" };
        return { key: "hit", label: "Scratch", power: M.echo.scratch, desc: "cold fingers over the gunwale" };
      }
      case "vassago": return vassagoIntent(st, en);
    }
    return { key: "idle", label: "…", power: 0, desc: "" };
  }

  function vassagoIntent(st, en) {
    var M = D.MOVES.vassago, f = st.bossFlags, r = st.rng;
    /* forced release after Gather */
    if (f.pendingUndertow) {
      f.pendingUndertow = false;
      f.lastUndertow = st.round;
      return { key: "bighit", label: "UNDERTOW", power: M.undertow, desc: "the river itself drops away — BRACE!" };
    }
    if (f.phase === 1) {
      var hasMinion = st.enemies.some(function (e) { return e.kind === "echo" && alive(e); });
      var table = [["lash", M.p1.lash], ["breaker", M.p1.breaker]];
      if (!hasMinion) table.push(["beckon", M.p1.beckon]);
      var k = r.weighted(table);
      if (k === "lash") return { key: "hit", label: "River Lash", power: M.lash1, desc: "the oar he no longer has, swung anyway" };
      if (k === "breaker") return { key: "breaker", label: "Oar-Breaker", power: M.breakerHit, desc: "he knows your weapon’s old wounds — −20% damage" };
      return { key: "beckon", label: "Beckon", power: 0, desc: "he remembers something drowned at you" };
    } else {
      var canGather = (st.round - f.lastUndertow) >= D.BALANCE.boss.undertowMinGap;
      var t2 = [["lash", M.p2.lash], ["breaker", M.p2.breaker]];
      if (canGather) t2.push(["gather", M.p2.gather]);
      var k2 = r.weighted(t2);
      if (k2 === "lash") return { key: "hit", label: "River Lash", power: M.lash2, desc: "the whole current behind the blow" };
      if (k2 === "breaker") return { key: "breaker", label: "Oar-Breaker", power: M.breakerHit, desc: "he knows your weapon’s old wounds — −20% damage" };
      f.pendingUndertow = true;
      return { key: "telegraph", label: "GATHER", power: 0, desc: "the river recedes around him… UNDERTOW next round" };
    }
  }

  /* ------------------ damage / heal plumbing ------------------ */
  function dealToEnemy(st, en, base, events, opts) {
    opts = opts || {};
    var mult = playerDmgMult(st);
    var raw = base * mult;
    var crit = false;
    if (!opts.noCrit && st.rng.chance(critChance(st))) { crit = true; raw *= B.player.critMult; }
    var amt = Math.max(1, Math.round(st.rng.vary(raw, B.player.variance)));
    en.hp = clamp(en.hp - amt, 0, en.maxHp);
    st.stats.dmgDealt += amt; if (crit) st.stats.crits++;
    st.stats.biggestHit = Math.max(st.stats.biggestHit, amt);
    events.push(ev("dmg", { who: "enemy", idx: en.idx, amount: amt, crit: crit, kind: opts.kind || "hit", hp: en.hp, maxHp: en.maxHp }));
    if (crit && hasBoon(st, "bell")) { gainOil(st, 2, events, "the bell rings back"); }
    if (en.hp <= 0) {
      events.push(ev("die", { idx: en.idx, name: en.name }));
      log(events, en.name + " sinks beneath the water.", "good");
      if (en.kind === "alto") log(events, "The duet is broken. The Basso’s grief turns to rage (+2 damage).", "warn");
      if (en.kind === "basso") log(events, "Alone, the Alto’s harmony curdles into a wail.", "warn");
    }
    return amt;
  }

  function hitPlayer(st, src, base, events, opts) {
    opts = opts || {};
    var tideMult = B.tide.enemyMult[st.tide.pattern[st.tide.idx]];
    var raw = base * tideMult;
    if (getStatus(src, "sear")) raw *= B.statuses.sear.atkMult;
    /* boss enrage: flat add after multipliers */
    if (src.boss && st.round > B.boss.enrageRound - 1) {
      raw += B.boss.enragePerRound * (st.round - (B.boss.enrageRound - 1));
    }
    var amt = Math.max(1, Math.round(st.rng.vary(raw, B.player.variance)));
    var braced = st.player.braced;
    if (braced) amt = Math.max(1, Math.round(amt * (1 - B.player.braceReduce)));
    st.player.hp -= amt;
    st.stats.dmgTaken += amt;
    events.push(ev("dmg", { who: "player", amount: amt, braced: braced, kind: opts.kind || "hit", from: src.name, hp: Math.max(0, st.player.hp), maxHp: st.player.maxHp }));
    /* Shield Discipline counter */
    if (braced && hasBoon(st, "shield") && alive(src)) {
      var c = B.player.shieldCounter;
      src.hp = clamp(src.hp - c, 0, src.maxHp);
      st.stats.countersDealt += c; st.stats.dmgDealt += c;
      events.push(ev("dmg", { who: "enemy", idx: src.idx, amount: c, crit: false, kind: "counter", hp: src.hp, maxHp: src.maxHp }));
      log(events, "Your braced oar answers: " + c + " back to " + src.name + ".", "good");
      if (src.hp <= 0) { events.push(ev("die", { idx: src.idx, name: src.name })); log(events, src.name + " breaks against your guard.", "good"); }
    }
    /* lethal? Two as One check */
    if (st.player.hp <= 0) {
      if (hasBoon(st, "twin") && !st.player.twinUsed) {
        st.player.twinUsed = true;
        st.player.hp = 1;
        gainOil(st, 4, events, "the other twin pulls you back");
        log(events, "TWO AS ONE — a small hand hauls you out of the dark. You stand at 1 hull.", "boon");
        events.push(ev("cheatdeath", {}));
      }
    }
    return amt;
  }

  function gainOil(st, n, events, why) {
    var before = st.player.oil;
    st.player.oil = clamp(st.player.oil + n, 0, st.player.maxOil);
    var got = st.player.oil - before;
    if (got !== 0) events.push(ev("oil", { delta: got, oil: st.player.oil, why: why || "" }));
    return got;
  }
  function spendOil(st, n, events) {
    st.player.oil = clamp(st.player.oil - n, 0, st.player.maxOil);
    st.stats.oilSpent += n;
    events.push(ev("oil", { delta: -n, oil: st.player.oil }));
  }
  function healPlayer(st, n, events, why) {
    var amt = Math.round(st.rng.vary(n, B.player.variance));
    var before = st.player.hp;
    st.player.hp = clamp(st.player.hp + amt, 0, st.player.maxHp);
    events.push(ev("heal", { amount: st.player.hp - before, hp: st.player.hp, maxHp: st.player.maxHp, why: why || "" }));
    return st.player.hp - before;
  }

  /* ------------------ the combat round ------------------ */
  function playerAct(st, move, targetIdx, events) {
    var p = st.player;
    p.braced = false;
    var target = null;
    if (targetIdx !== undefined && st.enemies[targetIdx] && alive(st.enemies[targetIdx])) target = st.enemies[targetIdx];
    if (!target) target = livingEnemies(st)[0];

    if (move === "strike") {
      var base = B.player.strike + p.strikeBonus + (st.tide.pattern[st.tide.idx] === 0 ? B.tide.oarEbbBonus : 0);
      log(events, "You swing the oar at " + target.name + ".");
      dealToEnemy(st, target, base, events, { kind: "strike" });
      gainOil(st, B.player.strikeOilGain, events, "the swing trims the wick");
    } else if (move === "flare") {
      spendOil(st, B.player.flareCost, events);
      var fb = B.player.flare + p.flareBonus + (hasBoon(st, "embers") ? 5 : 0);
      log(events, "You open the lantern’s shutter — light like a shout.");
      dealToEnemy(st, target, fb, events, { kind: "flare" });
      if (alive(target)) {
        var turns = hasBoon(st, "embers") ? 3 : B.statuses.sear.baseTurns;
        addStatus(target, "sear", turns, events, "SEARED");
        log(events, target.name + " is SEARED: −25% damage for " + turns + " turns.", "good");
      }
    } else if (move === "brace") {
      p.braced = true;
      st.stats.braces++;
      log(events, "You ship the oar across the gunwales and brace.");
      gainOil(st, B.player.braceOilGain + (hasBoon(st, "shield") ? 1 : 0), events, "a steady hand spills no oil");
      events.push(ev("brace", {}));
    } else if (move === "mend") {
      spendOil(st, B.player.mendCost, events);
      st.stats.mends++;
      var mh = B.player.mend + (hasBoon(st, "refrain") ? B.player.refrainMendBonus : 0);
      log(events, "You bail the black water and bind the hull" + (hasBoon(st, "refrain") ? ", humming her refrain" : "") + ".");
      healPlayer(st, mh, events, "mend");
      if (hasBoon(st, "refrain")) {
        gainOil(st, 1, events, "the refrain gives a line back");
        var hadDebuff = p.statuses.length > 0;
        p.statuses = [];
        if (hadDebuff) log(events, "The refrain washes your debuffs away.", "boon");
      }
    }
  }

  function enemiesAct(st, events) {
    var foes = livingEnemies(st);
    for (var i = 0; i < foes.length; i++) {
      var en = foes[i];
      if (!alive(en)) continue; // may die to counters mid-loop
      var it = en.intent || { key: "idle", label: "…", power: 0 };
      switch (it.key) {
        case "idle":
          log(events, en.name + " — " + it.label + ": " + (it.desc || "nothing happens") + ".", "dim");
          break;
        case "telegraph":
          log(events, en.name + " — " + it.label + "! " + it.desc, "warn");
          events.push(ev("telegraph", { idx: en.idx }));
          break;
        case "hit":
          log(events, en.name + " uses " + it.label + ".");
          hitPlayer(st, en, it.power, events);
          break;
        case "bighit":
          log(events, en.name + " — " + it.label + "!", "warn");
          events.push(ev("shake", {}));
          hitPlayer(st, en, it.power, events, { kind: "big" });
          break;
        case "drain":
          log(events, en.name + " uses " + it.label + ".");
          hitPlayer(st, en, it.power, events);
          if (st.player.oil > 0 && alive(en)) {
            var stolen = Math.min(st.player.oil, it.oil);
            st.player.oil -= stolen;
            events.push(ev("oil", { delta: -stolen, oil: st.player.oil, why: "stolen" }));
            log(events, "It drinks " + stolen + " oil from your lantern.", "warn");
          }
          break;
        case "dirge":
          log(events, en.name + " sings the Dirge.");
          hitPlayer(st, en, it.power, events);
          if (st.player.hp > 0) {
            addStatus(st.player, "dirge", B.statuses.dirge.baseTurns, events, "DIRGE");
            log(events, "Your arms grow heavy: −15% damage for 2 turns.", "warn");
          }
          break;
        case "breaker":
          log(events, en.name + " — Oar-Breaker!", "warn");
          hitPlayer(st, en, it.power, events);
          if (st.player.hp > 0) {
            addStatus(st.player, "weaken", B.statuses.weaken.baseTurns, events, "OAR-CRACKED");
            log(events, "The oar takes a crack: −20% damage for 2 turns.", "warn");
          }
          break;
        case "mendAlly": {
          var ally = st.enemies[it.targetIdx];
          if (ally && alive(ally)) {
            ally.hp = clamp(ally.hp + it.power, 0, ally.maxHp);
            events.push(ev("eheal", { idx: ally.idx, amount: it.power, hp: ally.hp, maxHp: ally.maxHp }));
            log(events, en.name + " mends the duet: " + ally.name + " +" + it.power + ".", "warn");
          } else {
            log(events, en.name + " reaches for a voice that is gone.", "dim");
          }
          break;
        }
        case "beckon": {
          log(events, en.name + " — Beckon. " + it.desc + ".", "warn");
          spawnEnemy(st, "echo", events);
          break;
        }
      }
      if (st.player.hp <= 0) return; // defeat resolves in step()
    }
  }

  function endRound(st, events) {
    /* status ticks: sear burn (embers), durations down */
    var i, j;
    for (i = 0; i < st.enemies.length; i++) {
      var en = st.enemies[i];
      if (!alive(en)) continue;
      var sear = getStatus(en, "sear");
      if (sear && hasBoon(st, "embers")) {
        var burn = 4;
        en.hp = clamp(en.hp - burn, 0, en.maxHp);
        st.stats.dmgDealt += burn; st.stats.burns += burn;
        events.push(ev("dmg", { who: "enemy", idx: en.idx, amount: burn, crit: false, kind: "burn", hp: en.hp, maxHp: en.maxHp }));
        if (en.hp <= 0) { events.push(ev("die", { idx: en.idx, name: en.name })); log(events, en.name + " gutters out, burning.", "good"); }
      }
      for (j = en.statuses.length - 1; j >= 0; j--) { if (--en.statuses[j].t <= 0) en.statuses.splice(j, 1); }
    }
    for (j = st.player.statuses.length - 1; j >= 0; j--) { if (--st.player.statuses[j].t <= 0) st.player.statuses.splice(j, 1); }

    /* burn ticks can finish the last enemy: end the crossing here */
    if (livingEnemies(st).length === 0) { winEncounter(st, events); return; }

    /* tide advances (boss phase 2 drags it twice) */
    st.tide.idx = (st.tide.idx + st.tide.step) % st.tide.pattern.length;
    events.push(ev("tide", { idx: st.tide.idx, level: st.tide.pattern[st.tide.idx] }));

    st.round++;
    st.stats.rounds++;
    st.player.braced = false;

    /* boss bookkeeping: phase change, dialogue, enrage */
    var boss = st.enemies.filter(function (e) { return e.boss && alive(e); })[0];
    if (boss) {
      var frac = boss.hp / boss.maxHp, f = st.bossFlags;
      if (!f.said75 && frac <= 0.75) { f.said75 = true; sayLines(st, D.STORY.boss_75, events); }
      if (f.phase === 1 && frac <= B.boss.phase2At) {
        f.phase = 2;
        st.tide.step = 2;
        sayLines(st, D.STORY.boss_50, events);
        events.push(ev("phase", { n: 2 }));
        log(events, "PHASE II — Vassago drags the tide: it now advances TWO steps a round.", "warn");
      }
      if (!f.said25 && frac <= 0.25) { f.said25 = true; sayLines(st, D.STORY.boss_25, events); }
      if (!f.enrageAnnounced && st.round >= B.boss.enrageRound) {
        f.enrageAnnounced = true;
        log(events, "The Black Reach narrows. The river is done watching: Vassago gains +2 damage every round from here.", "warn");
        events.push(ev("enrage", {}));
      }
    }

    /* passenger banter, once, on round 2 */
    if (st.round === 2 && !st.bossFlags.banterDone) {
      st.bossFlags.banterDone = true;
      var enc = D.ENCOUNTERS[st.encounterIdx];
      var line = D.BANTER[enc.id];
      if (line) sayLines(st, [line], events);
    }

    chooseAllIntents(st, events);
    events.push(ev("round", { n: st.round }));
  }

  function sayLines(st, lines, events) {
    for (var i = 0; i < lines.length; i++) {
      var s = lines[i], cls = "story";
      if (s.charAt(0) === ">") { s = s.slice(1).trim(); cls = "speech"; }
      else if (s.charAt(0) === "*") { s = s.slice(1).trim(); cls = "whisper"; }
      log(events, s, cls);
    }
  }

  /* ------------------ sequence advance ------------------ */
  function advanceSeq(st, events) {
    st.seqIdx++;
    var node = SEQ[st.seqIdx];
    if (!node) { st.over = true; return; }
    switch (node.kind) {
      case "story":
        st.phase = "story";
        st.storyNode = node.node;
        events.push(ev("scene", { node: node.node }));
        break;
      case "boon": {
        st.phase = "boon";
        st.boonOffer = D.STORY[node.node].boons.slice();
        events.push(ev("offer", { boons: st.boonOffer }));
        break;
      }
      case "fight":
        startEncounter(st, node.enc, events);
        break;
      case "shrine":
        st.phase = "shrine";
        events.push(ev("shrine", {}));
        break;
      case "summary":
        st.phase = "summary";
        events.push(ev("summary", { stats: st.stats }));
        break;
    }
  }

  function applyBoon(st, id, events) {
    st.player.boons.push(id);
    var b = D.BOONS[id];
    log(events, "BOON — " + b.name + ": " + b.text, "boon");
    if (id === "blood") {
      st.player.maxHp += 14;
      st.player.hp = Math.min(st.player.hp + 14, st.player.maxHp);
      events.push(ev("heal", { amount: 14, hp: st.player.hp, maxHp: st.player.maxHp, why: "blood" }));
    }
    events.push(ev("boon", { id: id }));
  }

  function applyWare(st, idx, events) {
    var w = D.SHRINE[idx];
    st.player.obols -= w.cost;
    st.player.wares.push(w.id);
    log(events, "Bought: " + w.name + " — " + w.text, "boon");
    if (w.id === "hull") { st.player.maxHp += 14; st.player.hp = Math.min(st.player.hp + 14, st.player.maxHp); }
    if (w.id === "whetstone") { st.player.strikeBonus += 2; st.player.flareBonus += 2; }
    if (w.id === "vial") { st.player.maxOil += 2; st.player.oil = st.player.maxOil; }
    events.push(ev("ware", { id: w.id, obols: st.player.obols }));
  }

  /* ------------------ THE step function ------------------ */
  function step(st, action) {
    var events = [];
    if (st.over) return events;
    var legal = legalActions(st);
    var ok = legal.some(function (a) {
      return a.type === action.type &&
        (a.idx === undefined || a.idx === action.idx) &&
        (a.move === undefined || a.move === action.move) &&
        (a.target === undefined || action.target === undefined || a.target === action.target);
    });
    if (!ok) { log(events, "(The river ignores that.)", "dim"); return events; }

    switch (action.type) {
      case "continue":
        advanceSeq(st, events);
        break;

      case "choose":
        applyBoon(st, st.boonOffer[action.idx], events);
        st.boonOffer = null;
        advanceSeq(st, events);
        break;

      case "buy":
        applyWare(st, action.idx, events);
        break;

      case "leaveShrine":
        log(events, "You leave " + st.player.obols + " obol" + (st.player.obols === 1 ? "" : "s") + " in your coat for luck, and push off.", "dim");
        advanceSeq(st, events);
        break;

      case "act": {
        playerAct(st, action.move, action.target, events);
        if (livingEnemies(st).length === 0) { winEncounter(st, events); break; }
        enemiesAct(st, events);
        if (st.player.hp <= 0) { loseEncounter(st, events); break; }
        if (livingEnemies(st).length === 0) { winEncounter(st, events); break; } // counters can finish them
        endRound(st, events);
        break;
      }

      case "retry": {
        st.stats.retries++;
        var p = st.player;
        p.hp = p.maxHp;
        startEncounter(st, st.encounterIdx, events);
        break;
      }

      case "restart": {
        var fresh = newGame((st.seed + 1) >>> 0);
        for (var k in fresh) st[k] = fresh[k];
        events.push(ev("reset", {}));
        break;
      }
    }
    return events;
  }

  function winEncounter(st, events) {
    var enc = D.ENCOUNTERS[st.encounterIdx];
    events.push(ev("victory", { enc: enc.id }));
    if (enc.obols > 0) {
      st.player.obols += enc.obols;
      log(events, "The crossing holds. Toll collected: +" + enc.obols + " obols (" + st.player.obols + " total).", "good");
      events.push(ev("obols", { obols: st.player.obols }));
    } else {
      log(events, "The Black Reach goes still.", "good");
    }
    advanceSeq(st, events);
  }

  function loseEncounter(st, events) {
    st.phase = "defeat";
    events.push(ev("defeat", {}));
    sayLines(st, D.STORY.defeat, events);
  }

  /* ------------------ exports ------------------ */
  return {
    newGame: newGame,
    step: step,
    legalActions: legalActions,
    preview: preview,
    SEQ: SEQ,
    _internals: { critChance: critChance } // for the harness
  };
})();

if (typeof window !== "undefined") window.Engine = Engine;
if (typeof module !== "undefined" && module.exports) module.exports = Engine;
