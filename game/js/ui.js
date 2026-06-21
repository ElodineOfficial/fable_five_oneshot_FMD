"use strict";
/* ============================================================
   THE FERRYMAN'S DUE — ui.js
   Renders engine state, plays back engine events with timing,
   wires input. All rules live in engine.js; this file only
   draws and narrates what the engine already decided.
   ============================================================ */
(function () {
  var E = window.Engine, D = window.DATA, B = D.BALANCE;
  var $ = function (id) { return document.getElementById(id); };

  /* ---------------- game state ---------------- */
  var st = E.newGame((Date.now() & 0x7fffffff) >>> 0);
  var queue = [];        // pending engine events to narrate
  var busy = false;      // true while playback drains
  var selTarget = null;  // selected enemy idx
  var reducedMotion = false;
  try {
    reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) { /* fine */ }

  /* ---------------- tiny sound kit (lazy, guarded) ---------------- */
  var sfxOn = false, actx = null;
  function tone(freq, dur, type, gain, when) {
    if (!sfxOn) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      var t0 = actx.currentTime + (when || 0);
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = type || "sine"; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain || 0.06, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    } catch (e) { /* no audio: fine */ }
  }
  var SFX = {
    ui:        function () { tone(660, 0.05, "sine", 0.03); },
    hit:       function () { tone(190, 0.09, "square", 0.045); },
    crit:      function () { tone(190, 0.08, "square", 0.05); tone(420, 0.1, "square", 0.05, 0.06); },
    hurt:      function () { tone(95, 0.16, "sawtooth", 0.05); },
    braced:    function () { tone(140, 0.1, "triangle", 0.05); },
    heal:      function () { tone(392, 0.09, "sine", 0.04); tone(523, 0.12, "sine", 0.04, 0.07); },
    oil:       function () { tone(880, 0.04, "sine", 0.022); },
    die:       function () { tone(160, 0.2, "triangle", 0.05); tone(80, 0.3, "triangle", 0.05, 0.1); },
    victory:   function () { [523, 659, 784].forEach(function (f, i) { tone(f, 0.14, "sine", 0.045, i * 0.09); }); },
    defeat:    function () { [330, 262, 196].forEach(function (f, i) { tone(f, 0.2, "triangle", 0.05, i * 0.12); }); },
    telegraph: function () { tone(110, 0.3, "sawtooth", 0.035); }
  };

  /* ---------------- enemy + passenger art ---------------- */
  function svg(vb, inner) {
    return '<svg viewBox="' + vb + '" xmlns="http://www.w3.org/2000/svg">' + inner + "</svg>";
  }
  var ART = {
    wisp: function () {
      return svg("0 0 100 90",
        '<ellipse cx="50" cy="46" rx="17" ry="20" fill="#bfe3e8" opacity="0.9"/>' +
        '<ellipse cx="50" cy="46" rx="26" ry="29" fill="#4f8d99" opacity="0.25"/>' +
        '<path d="M50,64 Q44,76 50,86 Q56,76 50,64" fill="#9fd2da" opacity="0.7"/>' +
        '<circle cx="44" cy="42" r="2.6" fill="#0a121b"/><circle cx="56" cy="42" r="2.6" fill="#0a121b"/>');
    },
    eel: function () {
      return svg("0 0 130 90",
        '<path d="M8,62 Q30,30 56,48 T104,44 Q118,40 122,28" fill="none" stroke="#3f7e8a" stroke-width="13" stroke-linecap="round"/>' +
        '<path d="M8,62 Q30,30 56,48 T104,44 Q118,40 122,28" fill="none" stroke="#7fc0cb" stroke-width="4" stroke-linecap="round" opacity="0.5"/>' +
        '<circle cx="118" cy="30" r="3" fill="#f2e9c9"/>' +
        '<path d="M122,36 L132,40 L122,43" fill="#3f7e8a"/>');
    },
    basso: function () {
      return svg("0 0 100 95",
        '<path d="M50,12 a13,13 0 1,0 0.1,0" fill="#27414c"/>' +
        '<path d="M28,92 Q30,46 50,40 Q70,46 72,92 Z" fill="#27414c"/>' +
        '<ellipse cx="50" cy="30" rx="6" ry="8" fill="#0a121b"/>' +
        '<path d="M30,60 q20,10 40,0" stroke="#4f8d99" stroke-width="2" fill="none" opacity="0.7"/>' +
        '<path d="M34,72 q16,8 32,0" stroke="#4f8d99" stroke-width="2" fill="none" opacity="0.5"/>');
    },
    alto: function () {
      return svg("0 0 100 95",
        '<path d="M50,16 a10,10 0 1,0 0.1,0" fill="#35525e"/>' +
        '<path d="M36,92 Q38,50 50,42 Q62,50 64,92 Z" fill="#35525e"/>' +
        '<ellipse cx="50" cy="31" rx="4.5" ry="6" fill="#0a121b"/>' +
        '<path d="M40,58 q10,6 20,0" stroke="#7fc0cb" stroke-width="2" fill="none" opacity="0.8"/>' +
        '<circle cx="50" cy="10" r="2" fill="#7fc0cb" opacity="0.8"/>');
    },
    vassago: function () {
      return svg("0 0 130 110",
        '<path d="M65,8 a15,15 0 1,0 0.1,0" fill="#1c2530"/>' +
        '<path d="M34,110 Q38,48 65,38 Q92,48 96,110 Z" fill="#1c2530"/>' +
        '<path d="M34,110 Q38,48 65,38 Q92,48 96,110" fill="none" stroke="#b65441" stroke-width="2" opacity="0.55"/>' +
        '<ellipse cx="58" cy="24" rx="4" ry="5.5" fill="#b65441" opacity="0.9"/>' +
        '<ellipse cx="72" cy="24" rx="4" ry="5.5" fill="#b65441" opacity="0.9"/>' +
        '<path d="M98,18 L106,98" stroke="#2a3a4c" stroke-width="5" stroke-linecap="round"/>' +
        '<path d="M98,18 L94,6" stroke="#2a3a4c" stroke-width="5" stroke-linecap="round"/>' +
        '<path d="M30,70 q-12,4 -18,14" stroke="#4f8d99" stroke-width="3" fill="none" opacity="0.5"/>' +
        '<path d="M100,74 q12,4 18,12" stroke="#4f8d99" stroke-width="3" fill="none" opacity="0.5"/>');
    },
    echo: function () {
      return svg("0 0 90 85",
        '<path d="M45,16 a9,9 0 1,0 0.1,0" fill="#2c4750" opacity="0.75"/>' +
        '<path d="M33,84 Q35,48 45,42 Q55,48 57,84 Z" fill="#2c4750" opacity="0.75"/>' +
        '<ellipse cx="45" cy="29" rx="4" ry="5" fill="#f2a541" opacity="0.85"/>');
    }
  };
  var PASSENGERS = [
    /* Brennic: upright soldier */
    '<g transform="translate(96,40)"><circle cx="0" cy="0" r="9" fill="#0d141d"/>' +
    '<path d="M0,9 Q-8,18 -9,46 L9,46 Q8,18 0,9 Z" fill="#0d141d"/>' +
    '<path d="M-10,18 L-10,44" stroke="#0d141d" stroke-width="4" stroke-linecap="round"/></g>',
    /* Liss: seated, hunched over a page */
    '<g transform="translate(96,52)"><circle cx="0" cy="0" r="8" fill="#0d141d"/>' +
    '<path d="M-2,7 Q-12,16 -10,36 L12,36 Q12,14 4,7 Z" fill="#0d141d"/>' +
    '<rect x="6" y="16" width="13" height="9" rx="1" fill="#1d2a38" transform="rotate(-14 12 20)"/></g>',
    /* Wren & Rook: two small shapes, holding hands */
    '<g transform="translate(86,52)"><circle cx="0" cy="0" r="6.5" fill="#0d141d"/>' +
    '<path d="M0,6 Q-6,12 -6,34 L6,34 Q6,12 0,6 Z" fill="#0d141d"/></g>' +
    '<g transform="translate(112,54)"><circle cx="0" cy="0" r="6" fill="#0d141d"/>' +
    '<path d="M0,6 Q-5,11 -5,32 L5,32 Q5,11 0,6 Z" fill="#0d141d"/></g>' +
    '<path d="M92,74 L106,76" stroke="#0d141d" stroke-width="3" stroke-linecap="round"/>',
    /* boss crossing: the boat rides empty */
    ""
  ];

  /* ---------------- floating numbers ---------------- */
  function floatOver(elm, txt, cls) {
    if (!elm) return;
    var r;
    try { r = elm.getBoundingClientRect(); } catch (e) { return; }
    if (!r || (!r.width && !r.height)) return; // headless / hidden: skip
    var f = document.createElement("div");
    f.className = "float " + cls;
    f.textContent = txt;
    f.style.left = (r.left + r.width / 2 + (Math.random() * 26 - 13)) + "px";
    f.style.top = (r.top + r.height * 0.3) + "px";
    $("floatLayer").appendChild(f);
    setTimeout(function () { if (f.parentNode) f.parentNode.removeChild(f); }, 1000);
  }

  /* ---------------- ledger log ---------------- */
  function logLine(s, cls) {
    var p = document.createElement("p");
    p.className = cls || "";
    p.textContent = s;
    var box = $("log");
    box.appendChild(p);
    box.scrollTop = box.scrollHeight;
  }
  function logRule(n) {
    var p = document.createElement("p");
    p.className = "roundRule";
    p.textContent = "— " + n + " —";
    var box = $("log");
    box.appendChild(p);
    box.scrollTop = box.scrollHeight;
  }

  /* ---------------- enemy cards ---------------- */
  function buildEnemyRow() {
    var row = $("enemyRow");
    row.innerHTML = "";
    st.enemies.forEach(function (en) { row.appendChild(makeCard(en)); });
    ensureTarget();
    paintAllCards();
  }
  function makeCard(en) {
    var c = document.createElement("div");
    c.className = "enemyCard" + (en.boss ? " boss" : "");
    c.id = "ecard-" + en.idx;
    c.tabIndex = 0;
    c.setAttribute("role", "button");
    c.innerHTML =
      '<div class="eArt">' + (ART[en.kind] ? ART[en.kind]() : "") + "</div>" +
      '<div class="eName">' + en.name + "</div>" +
      '<div class="bar"><div class="fill enemy"></div></div>' +
      '<div class="eHp num"></div>' +
      '<div class="eStatusRow"></div>' +
      '<div class="eIntent"></div>';
    function pick() {
      if (livingFoes().length > 1 && en.hp > 0 && !busy) {
        selTarget = en.idx; SFX.ui(); paintAllCards(); defaultHint();
      }
    }
    c.addEventListener("click", pick);
    c.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pick(); } });
    return c;
  }
  function livingFoes() { return st.enemies.filter(function (e) { return e.hp > 0; }); }
  function ensureTarget() {
    var live = livingFoes();
    if (!live.length) { selTarget = null; return; }
    if (selTarget === null || !live.some(function (e) { return e.idx === selTarget; })) {
      selTarget = live[0].idx;
    }
  }
  function statusLabel(k) {
    return { sear: "SEARED", dirge: "HEAVY ARMS", weaken: "OAR-BROKEN" }[k] || k.toUpperCase();
  }
  function paintCard(en) {
    var c = $("ecard-" + en.idx);
    if (!c) return;
    var pctW = Math.max(0, 100 * en.hp / en.maxHp);
    c.querySelector(".fill").style.width = pctW + "%";
    c.querySelector(".eHp").textContent = en.hp + " / " + en.maxHp;
    c.classList.toggle("dead", en.hp <= 0);
    var many = livingFoes().length > 1;
    c.classList.toggle("selectable", many && en.hp > 0);
    c.classList.toggle("selected", many && en.idx === selTarget && en.hp > 0);
    /* statuses */
    var sr = c.querySelector(".eStatusRow");
    sr.innerHTML = "";
    en.statuses.forEach(function (s) {
      var chip = document.createElement("span");
      chip.className = "chip good"; /* a debuff on them is good for you */
      chip.textContent = statusLabel(s.k) + " " + s.t;
      sr.appendChild(chip);
    });
    /* intent */
    var it = c.querySelector(".eIntent");
    if (en.hp <= 0) { it.innerHTML = ""; return; }
    if (en.intent) {
      var danger = en.intent.key === "bighit" || en.intent.key === "telegraph";
      it.className = "eIntent" + (danger ? " danger" : "");
      it.innerHTML = "<b>" + en.intent.label + "</b>" +
        (en.intent.power ? ' <span class="num">' + en.intent.power + "</span>" : "") +
        "<br>" + en.intent.desc;
    } else {
      it.innerHTML = '<span style="opacity:0.5">&mdash;</span>';
    }
  }
  function paintAllCards() { st.enemies.forEach(paintCard); }

  /* ---------------- side panel ---------------- */
  function paintPlayer() {
    var p = st.player;
    var fill = $("hpFill");
    fill.style.width = Math.max(0, 100 * p.hp / p.maxHp) + "%";
    fill.className = "fill player" + (p.hp / p.maxHp < 0.3 ? " low" : "");
    $("hpText").textContent = p.hp + " / " + p.maxHp;
    /* oil pips */
    var pips = $("oilPips");
    pips.innerHTML = "";
    for (var i = 0; i < p.maxOil; i++) {
      var d = document.createElement("div");
      d.className = "pip" + (i < p.oil ? " lit" : "");
      pips.appendChild(d);
    }
    $("oilText").textContent = p.oil + " / " + p.maxOil;
    /* lantern glow tracks oil */
    var glow = 64 + 130 * (p.oil / p.maxOil);
    $("lanternGlow").style.setProperty("--glowSize", glow.toFixed(0) + "px");
    $("lanternFlame").setAttribute("r", (3 + 3.5 * (p.oil / p.maxOil)).toFixed(1));
    /* statuses */
    var srow = $("playerStatuses");
    srow.innerHTML = "";
    if (p.braced) {
      var b = document.createElement("span");
      b.className = "chip good"; b.textContent = "BRACED";
      srow.appendChild(b);
    }
    p.statuses.forEach(function (s) {
      var chip = document.createElement("span");
      chip.className = "chip bad";
      chip.textContent = statusLabel(s.k) + " " + s.t;
      srow.appendChild(chip);
    });
    /* boons */
    var br = $("boonRow");
    br.innerHTML = "";
    p.boons.forEach(function (id) {
      var chip = document.createElement("span");
      chip.className = "chip good";
      chip.title = D.BOONS[id].text;
      chip.textContent = D.BOONS[id].name;
      br.appendChild(chip);
    });
    p.wares.forEach(function (id) {
      var w = null;
      D.SHRINE.forEach(function (x) { if (x.id === id) w = x; });
      if (!w) return;
      var chip = document.createElement("span");
      chip.className = "chip";
      chip.title = w.text;
      chip.textContent = w.name;
      br.appendChild(chip);
    });
    $("obolText").textContent = p.obols;
  }
  function paintTide() {
    var strip = $("tideStrip");
    strip.innerHTML = "";
    if (!st.tide) { strip.innerHTML = '<div class="tideCell t1"><span class="glyph">·</span><span class="tname">QUIET</span></div>'; return; }
    var t = st.tide;
    for (var n = 0; n < 4; n++) {
      var idx = (t.idx + n * t.step) % t.pattern.length;
      var lv = t.pattern[idx];
      var cell = document.createElement("div");
      cell.className = "tideCell t" + lv + (n === 0 ? " now" : "");
      cell.innerHTML = '<span class="glyph">' + B.tide.glyphs[lv] + '</span><span class="tname">' + B.tide.names[lv] + "</span>";
      cell.title = "enemy damage ×" + B.tide.enemyMult[lv].toFixed(1) + (lv === 0 ? " · Oar +2" : "");
      strip.appendChild(cell);
    }
  }

  /* ---------------- action buttons ---------------- */
  var MOVES = [
    { move: "strike", name: "Oar Strike", key: "1", cost: '<span class="gain">+' + B.player.strikeOilGain + " oil</span>" },
    { move: "flare",  name: "Lantern Flare", key: "2", cost: '<span class="spend">&minus;' + B.player.flareCost + " oil</span>" },
    { move: "brace",  name: "Brace", key: "3", cost: '<span class="gain">+' + B.player.braceOilGain + " oil</span>" },
    { move: "mend",   name: "Bail &amp; Bind", key: "4", cost: '<span class="spend">&minus;' + B.player.mendCost + " oil</span>" }
  ];
  function buildButtons() {
    var row = $("btnRow");
    row.innerHTML = "";
    MOVES.forEach(function (m) {
      var b = document.createElement("button");
      b.className = "moveBtn"; b.id = "btn-" + m.move;
      b.innerHTML = '<div class="mName"><span>' + m.name + '</span><span class="mKey">[' + m.key + ']</span></div>' +
        '<div class="mCost">' + m.cost + "</div>";
      b.addEventListener("click", function () { act(m.move); });
      b.addEventListener("mouseenter", function () { showPreview(m.move); });
      b.addEventListener("focus", function () { showPreview(m.move); });
      b.addEventListener("mouseleave", defaultHint);
      b.addEventListener("blur", defaultHint);
      row.appendChild(b);
    });
  }
  function paintButtons() {
    var legal = E.legalActions(st);
    MOVES.forEach(function (m) {
      var ok = !busy && st.phase === "combat" &&
        legal.some(function (a) { return a.type === "act" && a.move === m.move; });
      $("btn-" + m.move).disabled = !ok;
    });
  }
  function showPreview(move) {
    if (st.phase !== "combat") return;
    var txt = E.preview(st, move);
    if ((move === "strike" || move === "flare") && livingFoes().length > 1) {
      var t = st.enemies.filter(function (e) { return e.idx === selTarget; })[0];
      if (t) txt += "  → " + t.name;
    }
    $("hint").textContent = txt;
  }
  function defaultHint() {
    if (st.phase !== "combat") { $("hint").innerHTML = "&nbsp;"; return; }
    $("hint").textContent = livingFoes().length > 1
      ? "Click an enemy (or press Tab) to choose your target."
      : "Hover a move to see its numbers. The river shows its hand first.";
  }
  function act(move) {
    if (busy || st.phase !== "combat") return;
    ensureTarget();
    var legal = E.legalActions(st);
    var found = null;
    legal.forEach(function (a) {
      if (found) return;
      if (a.type !== "act" || a.move !== move) return;
      if (a.target !== undefined && selTarget !== null && a.target !== selTarget) return;
      found = a;
    });
    if (!found) {
      legal.forEach(function (a) { if (!found && a.type === "act" && a.move === move) found = a; });
    }
    if (found) { SFX.ui(); dispatch(found); }
  }

  /* ---------------- overlays ---------------- */
  function show(id, on) { $(id).classList.toggle("show", !!on); }
  function hideAllOverlays() {
    ["storyOverlay", "choiceOverlay", "shrineOverlay", "defeatOverlay", "summaryOverlay"].forEach(function (id) { show(id, false); });
  }
  function renderStoryLines(lines, intoEl) {
    intoEl.innerHTML = "";
    lines.forEach(function (l) {
      var p = document.createElement("p"), s = l;
      if (s.charAt(0) === ">") { p.className = "speech"; s = s.slice(1).trim(); }
      else if (s.charAt(0) === "*") { p.className = "whisper"; s = s.slice(1).trim(); }
      else if (s.charAt(0) === "#") { p.className = "cue"; s = s.replace(/^#+\s*/, ""); }
      p.textContent = s;
      intoEl.appendChild(p);
    });
  }
  function renderOverlays() {
    hideAllOverlays();
    if (st.phase === "title") {
      $("storyHead").textContent = "THE FERRYMAN’S DUE";
      $("storyBody").innerHTML =
        "<p>A night river. A lantern low on oil. Four names in a waterlogged ledger, and the last one is trouble.</p>" +
        "<p>A small turn-based crossing: three passengers, one debt, and a tide that tells you what it will do before it does it.</p>" +
        '<p class="whisper">Keys: 1–4 to act · Tab to switch targets · Enter to continue. The ? by the tide explains the rest.</p>';
      $("storyBtn").textContent = "Take the oar";
      show("storyOverlay", true);
    } else if (st.phase === "story") {
      var node = D.STORY[st.storyNode];
      $("storyHead").textContent = node.heading || "";
      renderStoryLines(node.lines, $("storyBody"));
      var legal = E.legalActions(st);
      $("storyBtn").textContent = (legal[0] && legal[0].label) || "Continue";
      show("storyOverlay", true);
    } else if (st.phase === "boon") {
      var offer = st.boonOffer || [];
      var from = offer.length ? D.BOONS[offer[0]].from : "";
      $("choiceHead").textContent = (from ? from.toUpperCase() + " OFFERS" : "A GIFT, OFFERED TWO WAYS");
      $("choiceIntro").innerHTML = "<p>Choose one. The other goes back into the river.</p>";
      var row = $("choiceRow");
      row.innerHTML = "";
      offer.forEach(function (id, i) {
        var bn = D.BOONS[id];
        var b = document.createElement("button");
        b.className = "choiceCard";
        b.innerHTML = '<div class="cName">' + bn.name + '</div><div class="cText">' + bn.text +
          '</div><div class="cFlavor">' + bn.flavor + "</div>";
        b.addEventListener("click", function () { SFX.ui(); dispatch({ type: "choose", idx: i }); });
        row.appendChild(b);
      });
      show("choiceOverlay", true);
    } else if (st.phase === "shrine") {
      $("shrineIntro").innerHTML = "<p>The bowl pays back. Spend the toll; the last name in the ledger is heavier than the first three together.</p>";
      $("shrineObols").innerHTML = "In your coat: <b>" + st.player.obols + " obols</b>";
      var wr = $("wareRow");
      wr.innerHTML = "";
      D.SHRINE.forEach(function (w, i) {
        var owned = st.player.wares.indexOf(w.id) >= 0;
        var can = !owned && st.player.obols >= w.cost;
        var b = document.createElement("button");
        b.className = "choiceCard";
        b.disabled = !can;
        b.innerHTML = '<div class="cName">' + w.name + '</div><div class="cText">' + w.text +
          '</div><div class="cFlavor">' + w.flavor + '</div>' +
          '<div class="cPrice">' + (owned ? "✓ aboard" : w.cost + " obols") + "</div>";
        b.addEventListener("click", function () { SFX.ui(); dispatch({ type: "buy", idx: i }); });
        wr.appendChild(b);
      });
      show("shrineOverlay", true);
    } else if (st.phase === "defeat") {
      renderStoryLines(D.STORY.defeat, $("defeatBody"));
      show("defeatOverlay", true);
    } else if (st.phase === "summary") {
      var s = st.stats;
      $("summaryBody").innerHTML = "<p>Four names, four crossings, one toll forgiven. The river runs quiet — for now.</p>";
      var rows = [
        ["Rounds rowed", s.rounds], ["Damage dealt", s.dmgDealt], ["Damage taken", s.dmgTaken],
        ["Biggest hit", s.biggestHit], ["Critical hits", s.crits], ["Hull mended", s.mends],
        ["Braces held", s.braces], ["Counters dealt", s.countersDealt], ["Oil burned", s.oilSpent],
        ["Burn damage", s.burns], ["Times refused", s.retries]
      ];
      var g = $("statGrid");
      g.innerHTML = "";
      rows.forEach(function (r) {
        var d = document.createElement("div");
        d.className = "stat";
        d.innerHTML = "<span>" + r[0] + "</span><b>" + r[1] + "</b>";
        g.appendChild(d);
      });
      show("summaryOverlay", true);
    }
  }

  /* ---------------- master render ---------------- */
  function render() {
    document.getElementById("app").className = "phase-" + st.phase;
    paintPlayer();
    paintTide();
    ensureTarget();
    paintAllCards();
    paintButtons();
    renderOverlays();
    defaultHint();
  }

  /* ---------------- event playback ---------------- */
  function dispatch(action) {
    if (busy) return;
    var evs = E.step(st, action);
    for (var i = 0; i < evs.length; i++) queue.push(evs[i]);
    busy = true;
    paintButtons();
    pump();
  }
  function delayFor(e) {
    if (reducedMotion) return 40;
    switch (e.t) {
      case "dmg": return 380;
      case "heal": case "eheal": return 320;
      case "oil": return 150;
      case "tide": return 170;
      case "die": return 430;
      case "intent": return 90;
      case "encounter": return 420;
      case "victory": return 650;
      case "defeat": return 550;
      case "phase": return 550;
      case "spawn": return 380;
      case "shake": return 60;
      case "round": return 80;
      case "cheatdeath": return 700;
      case "log":
        return (e.cls === "speech" || e.cls === "story") ? 300 :
               (e.cls === "head" || e.cls === "warn" || e.cls === "boon") ? 240 : 130;
      default: return 50;
    }
  }
  function enemyByIdx(idx) {
    return st.enemies.filter(function (e) { return e.idx === idx; })[0] || null;
  }
  function handle(e) {
    switch (e.t) {
      case "log": logLine(e.s, e.cls); break;
      case "round": logRule("round " + e.n); break;
      case "encounter": buildEnemyRow(); setPassenger(); break;
      case "spawn": buildEnemyRow(); break;
      case "intent": { var en0 = enemyByIdx(e.idx); if (en0) paintCard(en0); break; }
      case "tide": paintTide(); break;
      case "dmg":
        if (e.who === "enemy") {
          var en = enemyByIdx(e.idx);
          if (en) { en.hp = e.hp; paintCard(en); }
          var cls = e.crit ? "crit" : (e.kind === "counter" ? "braced" : "hitEnemy");
          floatOver($("ecard-" + e.idx), "−" + e.amount + (e.crit ? "!" : ""), cls);
          if (e.kind !== "burn") (e.crit ? SFX.crit : SFX.hit)();
        } else {
          $("hpFill").style.width = Math.max(0, 100 * e.hp / e.maxHp) + "%";
          $("hpText").textContent = e.hp + " / " + e.maxHp;
          floatOver($("playerPanel"), "−" + e.amount, e.braced ? "braced" : "hitPlayer");
          (e.braced ? SFX.braced : SFX.hurt)();
        }
        break;
      case "heal":
        $("hpFill").style.width = Math.max(0, 100 * e.hp / e.maxHp) + "%";
        $("hpText").textContent = e.hp + " / " + e.maxHp;
        if (e.amount > 0) { floatOver($("playerPanel"), "+" + e.amount, "heal"); SFX.heal(); }
        break;
      case "eheal": {
        var ea = enemyByIdx(e.idx);
        if (ea) { ea.hp = e.hp; paintCard(ea); }
        floatOver($("ecard-" + e.idx), "+" + e.amount, "heal");
        break;
      }
      case "oil":
        paintPlayer();
        floatOver($("oilPips"), (e.delta > 0 ? "+" : "") + e.delta + " oil", "oil");
        if (e.delta > 0) SFX.oil();
        break;
      case "die": {
        var ed = enemyByIdx(e.idx);
        if (ed) paintCard(ed);
        SFX.die();
        break;
      }
      case "telegraph": SFX.telegraph(); break;
      case "shake":
        if (!reducedMotion) {
          var stg = $("stage");
          stg.classList.remove("shake");
          void stg.offsetWidth; /* restart animation */
          stg.classList.add("shake");
        }
        break;
      case "brace": paintPlayer(); break;
      case "status": { var es = enemyByIdx(e.idx); if (e.who === "enemy" && es) paintCard(es); else paintPlayer(); break; }
      case "victory": SFX.victory(); break;
      case "defeat": SFX.defeat(); break;
      case "cheatdeath": paintPlayer(); floatOver($("playerPanel"), "NOT YET", "crit"); break;
      case "phase": break;     /* boss log lines carry it */
      case "enrage": break;
      case "obols": paintPlayer(); break;
      case "boon": paintPlayer(); break;
      case "ware": paintPlayer(); if (st.phase === "shrine") renderOverlays(); break;
      case "scene": break;     /* the story overlay renders at quiescence */
      case "summary": break;
      case "offer": break;
      case "reset": $("log").innerHTML = ""; selTarget = null; buildEnemyRow(); break;
      default: break;
    }
  }
  function pump() {
    if (!queue.length) { busy = false; render(); return; }
    var e = queue.shift();
    handle(e);
    setTimeout(pump, delayFor(e));
  }

  /* ---------------- passenger on the boat ---------------- */
  function setPassenger() {
    /* decorative; some headless DOMs can't set innerHTML on SVG nodes */
    try {
      var g = $("passenger");
      g.innerHTML = PASSENGERS[st.encounterIdx] || "";
    } catch (e) { /* the boat just rides empty */ }
  }

  /* ---------------- input wiring ---------------- */
  function primaryOverlayAction() {
    if (busy) return;
    if (st.phase === "title" || st.phase === "story") dispatch({ type: "continue" });
    else if (st.phase === "defeat") dispatch({ type: "retry" });
  }
  $("storyBtn").addEventListener("click", function () { SFX.ui(); primaryOverlayAction(); });
  $("retryBtn").addEventListener("click", function () { SFX.ui(); if (!busy) dispatch({ type: "retry" }); });
  $("restartBtn").addEventListener("click", function () { SFX.ui(); if (!busy) dispatch({ type: "restart" }); });
  $("leaveShrineBtn").addEventListener("click", function () { SFX.ui(); if (!busy && st.phase === "shrine") dispatch({ type: "leaveShrine" }); });
  $("helpBtn").addEventListener("click", function () { SFX.ui(); show("helpOverlay", true); });
  $("helpClose").addEventListener("click", function () { SFX.ui(); show("helpOverlay", false); });
  $("sfxToggle").addEventListener("click", function () {
    sfxOn = !sfxOn;
    this.textContent = "♪ " + (sfxOn ? "on" : "off");
    this.setAttribute("aria-pressed", String(sfxOn));
    if (sfxOn) SFX.ui();
  });

  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") { show("helpOverlay", false); return; }
    if ($("helpOverlay").classList.contains("show")) return;
    if (ev.key === "Enter") {
      if (st.phase === "title" || st.phase === "story" || st.phase === "defeat") {
        ev.preventDefault(); primaryOverlayAction();
      }
      return;
    }
    if (st.phase !== "combat" || busy) return;
    if (ev.key === "1") act("strike");
    else if (ev.key === "2") act("flare");
    else if (ev.key === "3") act("brace");
    else if (ev.key === "4") act("mend");
    else if (ev.key === "Tab") {
      var live = livingFoes();
      if (live.length > 1) {
        ev.preventDefault();
        var i = live.findIndex(function (e) { return e.idx === selTarget; });
        selTarget = live[(i + 1) % live.length].idx;
        SFX.ui(); paintAllCards(); defaultHint();
      }
    } else if (ev.key === "?") show("helpOverlay", true);
  });

  /* ---------------- boot ---------------- */
  buildButtons();
  render();

  /* tiny debug handle (used by dev/ui_smoke.js; harmless in play) */
  try {
    window.__FD = { state: st, isBusy: function () { return busy; } };
  } catch (e) { /* fine */ }
})();
