"use strict";
/* ============================================================
   THE FERRYMAN'S DUE — dev/ui_smoke.js
   Headless UI test (jsdom). Loads game/index.html with its real
   scripts, then drives the DOM like a player: through the title,
   the prologue, the whole first fight, and a boon pick.
   Passes if the UI reaches the boon screen with no exceptions.
   ============================================================ */
var path = require("path");
var { JSDOM, VirtualConsole } = require("jsdom");
var vc = new VirtualConsole();
vc.on("jsdomError", function (e) { errors.push("jsdomError: " + (e && e.message ? e.message : e)); });
vc.on("error", function (m) { errors.push("console.error: " + m); });

var INDEX = path.join(__dirname, "..", "game", "index.html");
var errors = [];

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function waitFor(window, pred, label, timeoutMs) {
  var t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 15000)) {
    if (pred(window)) return true;
    await sleep(45);
  }
  throw new Error("timeout waiting for: " + label);
}
function phase(window) {
  return (window.document.getElementById("app").className || "").replace("phase-", "");
}
function quiet(window) {
  return window.__FD && !window.__FD.isBusy();
}
function key(window, k) {
  var ev = new window.KeyboardEvent("keydown", { key: k, bubbles: true });
  window.document.dispatchEvent(ev);
}

(async function main() {
  var dom = await JSDOM.fromFile(INDEX, {
    runScripts: "dangerously",
    resources: "usable",
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse: function (window) {
      /* fast playback path: pretend the OS asked for reduced motion */
      window.matchMedia = function () {
        return { matches: true, addListener: function () {}, removeListener: function () {} };
      };
      window.addEventListener("error", function (e) { errors.push("window error: " + e.message); });
    }
  });
  var window = dom.window, d = window.document;

  await waitFor(window, function () { return d.getElementById("btn-strike"); }, "scripts booted", 8000);
  await sleep(150);

  /* 1 — title overlay is up */
  if (!d.getElementById("storyOverlay").classList.contains("show")) throw new Error("title overlay not shown");
  if (phase(window) !== "title") throw new Error("expected phase title, got " + phase(window));
  console.log("[1] title overlay shown, phase=title");

  /* 2 — Enter advances title → prologue story */
  key(window, "Enter");
  await waitFor(window, function () { return phase(window) === "story"; }, "prologue story");
  var head = d.getElementById("storyHead").textContent;
  if (!/LEDGER/.test(head)) throw new Error("prologue heading wrong: " + head);
  if (!d.getElementById("storyBody").querySelector("p")) throw new Error("prologue body empty");
  console.log("[2] prologue rendered: " + head);

  /* 3 — click Continue through story beats until combat */
  for (var guard = 0; guard < 6 && phase(window) !== "combat"; guard++) {
    d.getElementById("storyBtn").click();
    await waitFor(window, quiet, "story advance " + guard);
  }
  if (phase(window) !== "combat") throw new Error("never reached combat, stuck at " + phase(window));
  await waitFor(window, function () { return !d.getElementById("btn-strike").disabled; }, "first player turn");
  var card = d.getElementById("ecard-0");
  if (!card) throw new Error("no enemy card rendered");
  if (!card.querySelector(".eArt svg")) throw new Error("enemy art missing");
  if (!card.querySelector(".eIntent").textContent.trim()) throw new Error("enemy intent not declared");
  var logCount = d.getElementById("log").children.length;
  if (logCount < 2) throw new Error("ledger log too quiet: " + logCount);
  console.log("[3] combat began: enemy card + intent + " + logCount + " ledger lines");

  /* 4 — fight it: flare when the button allows, else strike (hotkeys) */
  var won = false;
  for (var turn = 0; turn < 30; turn++) {
    await waitFor(window, quiet, "turn " + turn);
    var p = phase(window);
    if (p === "story" || p === "boon") { won = true; break; }      /* fight over */
    if (p === "defeat") { d.getElementById("retryBtn").click(); continue; }
    if (p !== "combat") throw new Error("unexpected phase mid-fight: " + p);
    if (!d.getElementById("btn-flare").disabled) key(window, "2");
    else key(window, "1");
    await sleep(80);
  }
  if (!won) throw new Error("fight never resolved in 30 turns");
  var hpW = d.getElementById("ecard-0").querySelector(".fill").style.width;
  if (hpW !== "0%") throw new Error("dead wisp's bar not empty: " + hpW);
  console.log("[4] first crossing won; wisp bar at 0%");

  /* 5 — outro → boon offer renders two real choices */
  for (guard = 0; guard < 4 && phase(window) !== "boon"; guard++) {
    if (d.getElementById("storyOverlay").classList.contains("show")) d.getElementById("storyBtn").click();
    await waitFor(window, quiet, "outro advance " + guard);
  }
  if (phase(window) !== "boon") throw new Error("no boon phase after fight, at " + phase(window));
  var cards = d.querySelectorAll("#choiceRow .choiceCard");
  if (cards.length !== 2) throw new Error("expected 2 boon cards, got " + cards.length);
  if (!/Shield|Blood/.test(cards[0].textContent)) throw new Error("boon card text wrong");
  console.log("[5] boon offer: \u201C" + cards[0].querySelector(".cName").textContent +
    "\u201D vs \u201C" + cards[1].querySelector(".cName").textContent + "\u201D");

  /* 6 — take the second boon; boon chip appears on the player panel */
  cards[1].click();
  await waitFor(window, quiet, "after boon pick");
  await waitFor(window, function () { return d.querySelectorAll("#boonRow .chip").length === 1; }, "boon chip");
  console.log("[6] boon taken; chip on player panel: " +
    d.querySelector("#boonRow .chip").textContent);

  /* 7 — oil pips and tide strip sane */
  var pips = d.querySelectorAll("#oilPips .pip").length;
  var cells = d.querySelectorAll("#tideStrip .tideCell").length;
  if (pips < 8) throw new Error("oil pips missing: " + pips);
  if (cells !== 4) throw new Error("tide strip cells: " + cells);
  console.log("[7] " + pips + " oil pips, " + cells + " tide cells, NOW marker: " +
    (d.querySelector("#tideStrip .tideCell.now") ? "yes" : "NO"));

  if (errors.length) throw new Error("window errors: " + errors.join(" | "));
  console.log("\nUI SMOKE: PASS — title, story, full fight, boon, panels all live.");
  window.close();
  process.exit(0);
})().catch(function (e) {
  console.error("\nUI SMOKE: FAIL — " + (e && e.message ? e.message : e));
  if (errors.length) console.error("window errors: " + errors.join(" | "));
  process.exit(1);
});
