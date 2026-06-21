"use strict";
/* ============================================================
   THE FERRYMAN'S DUE — data.js
   Everything tunable lives here: numbers in BALANCE,
   creatures in ENEMIES, gifts in BOONS/SHRINE, words in STORY.
   The engine reads this file; it never hard-codes a number.
   ============================================================ */
var DATA = (function () {

  /* ----------------------- BALANCE ----------------------- */
  /* Tuned via Monte-Carlo simulation (see dev/sim.js and
     BALANCE_REPORT.md). Change numbers here, re-run the sim. */
  var BALANCE = {
    player: {
      maxHp: 62,
      maxOil: 8,
      startOil: 4,          // oil at the start of each crossing
      strike: 8,            // Oar Strike base damage
      strikeOilGain: 2,
      flare: 17,            // Lantern Flare base damage
      flareCost: 4,
      mend: 15,             // Bail & Bind base heal
      mendCost: 3,
      braceReduce: 0.65,    // Brace blocks 65% of incoming damage
      braceOilGain: 2,
      critChance: 0.08,
      critMult: 1.75,
      variance: 0.12,       // ±12% on damage and heals
      shieldCounter: 10,    // Shield Discipline boon: counter damage while braced
      refrainMendBonus: 10  // Quiet Refrain boon: extra healing on Bail & Bind
    },

    tide: {
      // enemy damage multiplier by tide level: 0=Ebb 1=Slack 2=Flood
      enemyMult: [0.80, 1.00, 1.30],
      oarEbbBonus: 2,       // at Ebb you can pole off the riverbed
      names: ["EBB", "SLACK", "FLOOD"],
      glyphs: ["▁", "▄", "█"]
    },

    statuses: {
      sear:   { atkMult: 0.75, baseTurns: 2 },  // enemy deals -25%
      dirge:  { dmgMult: 0.85, baseTurns: 2 },  // player deals -15%
      weaken: { dmgMult: 0.80, baseTurns: 2 }   // player deals -20% (Oar-Breaker)
    },

    boss: {
      phase2At: 0.50,       // fraction of max HP
      enrageRound: 16,      // from this round, +enragePerRound dmg each round
      enragePerRound: 2,
      undertowMinGap: 3     // rounds between Undertow sequences
    },

    obols: { fight0: 4, fight1: 4, fight2: 5 },

    retry: true             // the river refuses you: defeat = retry crossing
  };

  /* ----------------------- ENEMIES ----------------------- */
  /* ai: key into the engine's intent tables.
     tidePattern: deterministic cycle, index seeded per fight.  */
  var ENEMIES = {
    wisp: {
      id: "wisp", name: "Mirelight Wisp", art: "wisp",
      hp: 30, ai: "wisp",
      blurb: "A scrap of stolen lantern-light. It eats what it envies."
    },
    eel: {
      id: "eel", name: "Greedwater Eel", art: "eel",
      hp: 56, ai: "eel",
      blurb: "It collects shiny sorrows. It has heard yours jingling."
    },
    basso: {
      id: "basso", name: "Drowned Basso", art: "basso",
      hp: 30, ai: "basso",
      blurb: "He went into the river alone. His voice did not."
    },
    alto: {
      id: "alto", name: "Drowned Alto", art: "alto",
      hp: 32, ai: "alto",
      blurb: "She mends his voice with hers. End the duet and the choir fails."
    },
    vassago: {
      id: "vassago", name: "VASSAGO, the Unferried", art: "vassago",
      hp: 152, ai: "vassago", boss: true,
      blurb: "A century at the oar. He skimmed the toll; the river collected him."
    },
    echo: {
      id: "echo", name: "Echo of the Drowned", art: "echo",
      hp: 18, ai: "echo",
      blurb: "Something Vassago remembers at you. It drinks light."
    }
  };

  /* Per-fight enemy move tuning (engine AI reads these). */
  var MOVES = {
    wisp: {
      flicker: 6,          // plain hit
      drain: 4, drainOil: 2,
      waverWeight: 15, flickerWeight: 55, drainWeight: 30
    },
    eel: {
      bite: 9, lash: 26,
      coilChance: 0.42     // chance to Coil (telegraph) when not coiled
    },
    basso: {
      bellow: 11, drone: 5, droneOil: 1,
      bellowWeight: 70, droneWeight: 30, rageBonus: 2
    },
    alto: {
      mendAmount: 12, dirgeHit: 3, wail: 8,
      mendWeight: 68, dirgeWeight: 32
    },
    vassago: {
      lash1: 11, lash2: 12,
      breakerHit: 7,
      undertow: 32,
      p1: { lash: 55, breaker: 25, beckon: 20 },
      p2: { lash: 50, gather: 35, breaker: 15 }
    },
    echo: {
      drain: 5, drainOil: 2, scratch: 6,
      drainWeight: 60, scratchWeight: 40
    }
  };

  /* ----------------------- BOONS ----------------------- */
  /* Each delivered passenger offers a choice of two. */
  var BOONS = {
    shield: {
      id: "shield", name: "Shield Discipline", from: "Brennic",
      text: "Brace strikes back for 10 to each attacker and gathers +1 extra oil.",
      flavor: "“A wall that doesn’t answer is just a target.”"
    },
    blood: {
      id: "blood", name: "Veteran’s Blood", from: "Brennic",
      text: "+14 max hull (HP). Old soldiers wake ready: +1 oil at the start of each crossing.",
      flavor: "“Forty years. You learn what keeps.”"
    },
    embers: {
      id: "embers", name: "Verse of Embers", from: "Liss",
      text: "Lantern Flare deals +5 and its Sear lasts 3 turns, burning for 4 each turn.",
      flavor: "“Some lines are meant to be read by their own light.”"
    },
    refrain: {
      id: "refrain", name: "Quiet Refrain", from: "Liss",
      text: "Bail & Bind heals +10, refunds 1 oil, and washes your debuffs away.",
      flavor: "“A poem you repeat until it is true.”"
    },
    bell: {
      id: "bell", name: "Bell-Bright Echo", from: "Wren & Rook",
      text: "Critical chance 8% → 22%. Critical hits ring back 2 oil.",
      flavor: "“—and the second bell answers the first—”"
    },
    twin: {
      id: "twin", name: "Two as One", from: "Wren & Rook",
      text: "Once per battle, a killing blow leaves you at 1 HP instead, and you gain 4 oil.",
      flavor: "“—because one always goes back for the other.”"
    }
  };

  /* ----------------------- SHRINE ----------------------- */
  var SHRINE = [
    {
      id: "hull", name: "Hull Plating", cost: 6,
      text: "+14 max hull (HP).",
      flavor: "Coffin-oak. It has carried worse than you."
    },
    {
      id: "whetstone", name: "Whetstone Charm", cost: 6,
      text: "+2 damage to Oar Strike and Lantern Flare.",
      flavor: "An edge keeps an argument short."
    },
    {
      id: "vial", name: "Vial of Old Light", cost: 5,
      text: "+2 max oil, and every crossing begins with a full lantern.",
      flavor: "Light from before the river had a name."
    }
  ];

  /* ----------------------- ENCOUNTERS ----------------------- */
  var ENCOUNTERS = [
    {
      id: "crossing1", title: "First Crossing — the Shallows",
      enemies: ["wisp"], tidePattern: [0, 1, 2, 1], fixedTideStart: 0,
      obols: BALANCE.obols.fight0
    },
    {
      id: "crossing2", title: "Second Crossing — the Narrows",
      enemies: ["eel"], tidePattern: [1, 2, 0, 1],
      obols: BALANCE.obols.fight1
    },
    {
      id: "crossing3", title: "Third Crossing — the Deeps",
      enemies: ["basso", "alto"], tidePattern: [2, 1, 0, 1],
      obols: BALANCE.obols.fight2
    },
    {
      id: "boss", title: "Final Crossing — the Black Reach",
      enemies: ["vassago"], tidePattern: [1, 2, 2, 0], fixedTideStart: 0,
      obols: 0
    }
  ];

  /* ----------------------- STORY ----------------------- */
  /* Line markup: ">" = spoken line, "*" = whisper/aside,
     "#" = scene heading. Plain = narration.                 */
  var STORY = {

    prologue: {
      heading: "THE LEDGER",
      lines: [
        "The old ferryman drowned on a Tuesday. The river kept him for three days, then left his oar on your doorstep the way a cat leaves a bird.",
        "Three things make a ferryman. The LANTERN, which remembers the way. The OAR, which argues with the current. The LEDGER, which is for the toll —",
        "* — and the toll is always paid.",
        "Tonight there are four names in the ledger, and the river is in a mood."
      ]
    },

    p1_intro: {
      heading: "FIRST NAME: BRENNIC",
      lines: [
        "Your first passenger waits on the jetty at attention, as though death were an officer worth impressing.",
        "BRENNIC. Forty years a soldier. He holds his ribs out of habit — that is where the spear went in.",
        "> “New hand on the oar, eh. The last one charged me double.” He steps aboard without rocking the boat. Forty years teaches balance.",
        "Halfway out, the lantern gutters. Something small and bright and wrong skates across the water toward the light it wants to be.",
        "# THE RIVER OBJECTS"
      ]
    },

    p1_outro: {
      heading: "DELIVERED: BRENNIC",
      lines: [
        "The far shore takes him gently. He looks back once.",
        "> “Held a bridge, once. Nobody remembers the bridge.” He shrugs. “Doesn’t matter. The bridge held.”",
        "He presses four obols into your palm — the toll, exact — and something else, folded in cloth.",
        "> “Take my discipline, or take my blood. A soldier travels light.”"
      ],
      boons: ["shield", "blood"]
    },

    p2_intro: {
      heading: "SECOND NAME: LISS",
      lines: [
        "She is reading the river like a rough draft and frowning at it.",
        "LISS. Died at twenty-six with her best poem still inside her. She speaks in drafts.",
        "> “Ferryman. Question. Do you take — no. Strike that. Will the water mind if I look at it?”",
        "It minds. In the Narrows, something long and patient slides beneath the hull, drawn to the seventeen sorrows she carries.",
        "* They jingle when she walks.",
        "# THE RIVER OBJECTS"
      ]
    },

    p2_outro: {
      heading: "DELIVERED: LISS",
      lines: [
        "At the far shore she stands a long moment, lips moving, counting feet. Then, aloud, finished at last:",
        "> “We are the water’s better rumor — / brief, and bright, and bound for sea.”",
        "She laughs once, surprised at herself. “There. It was never about the words.”",
        "She pays the toll and leaves you a page torn from nothing you can see.",
        "> “Pick a verse, ferryman. The burning kind, or the kind that mends.”"
      ],
      boons: ["embers", "refrain"]
    },

    p3_intro: {
      heading: "THIRD NAME: WREN & ROOK",
      lines: [
        "Two children wait on the jetty, holding hands so the river can’t tell where one ends.",
        "WREN & ROOK. Bell-ringers, twins. The flood took the tower; each drowned going back for the other. The ledger lists them as one name, and the ledger is never wrong.",
        "> “We finish each other’s—” says one.",
        "> “—sentences,” says the other, and they grin like it’s still funny. It is.",
        "In the Deeps, the water starts to sing. Those who went under ALONE rise hungry for a harmony that was never theirs.",
        "# THE RIVER OBJECTS"
      ]
    },

    p3_outro: {
      heading: "DELIVERED: WREN & ROOK",
      lines: [
        "They hop ashore still joined at the hand, and for a heartbeat you see the tower, the rope, the two small stubborn shapes climbing back down into the flood for each other.",
        "> “For the boat-man—” “—a bell each.” They hold out two sounds, somehow, in their palms.",
        "> “The bright one rings true—” “—the deep one rings TWICE.”"
      ],
      boons: ["bell", "twin"]
    },

    shrine_intro: {
      heading: "THE SHRINE OF OBOLS",
      lines: [
        "Mid-river stands a shrine no map admits to: a leaning post, a bowl, a patience.",
        "Ferrymen have paid into the bowl for as long as the river has charged for the privilege. Tonight the bowl pays back.",
        "* Spend the toll you have gathered. The last name in the ledger is heavier than the first three together."
      ]
    },

    boss_intro: {
      heading: "FOURTH NAME: — — —",
      lines: [
        "The fourth name in the ledger is water-blotted, illegible, old. The ink has been drowned.",
        "Out past the Shrine the river goes wide and black and quiet — the Black Reach, where the current forgets which way the sea is.",
        "The lantern gutters. Something stands on the water as if the river were a floor.",
        "> “My oar,” says the dark. “My river. My toll.”",
        "VASSAGO. A hundred years he ferried, and skimmed the toll, a coin a crossing, and a coin a crossing for a century is a debt the river collects in person.",
        "Now he is neither passenger nor pilot. The ledger has been waiting for him to pay.",
        "# THE RIVER OBJECTS — LOUDLY"
      ]
    },

    boss_75: [
      "> “A century I rowed. They wept, and paid, and I ROWED.”"
    ],
    boss_50: [
      "Vassago stops pretending to be drowned. The river leans toward him like a dog to its master — or its meal.",
      "> “KEEP THE LANTERN. THE RIVER REMEMBERS ME.”"
    ],
    boss_25: [
      "> “I only kept… what was owed… to me.”",
      "* The ledger in your coat grows heavy, and warm, like a held breath."
    ],

    epilogue: {
      heading: "THE TOLL, FORGIVEN",
      lines: [
        "What is left of Vassago kneels on the water that no longer holds him up.",
        "> “…light the lantern,” he says, in a voice a hundred years younger. “…for me.”",
        "You write the fourth name into the ledger yourself, in your own hand, and you ferry him across for free.",
        "The toll, this once, is forgiven. The ledger does not object. The ledger, you suspect, has been waiting a century to balance.",
        "On the far shore he stands straighter, lighter, already forgetting — and for the first time in three nights, the river runs quiet.",
        "* Somewhere behind you, on a jetty, somebody new is waiting with exact change."
      ]
    },

    defeat: [
      "The water closes over you — and spits you out on your own jetty, coughing, furious, alive.",
      "* The river refuses you. You are the ferryman. Your fare was never paid, so you may not cross.",
      "The lantern relights itself, embarrassed. The crossing begins again."
    ]
  };

  /* Passenger banter during fights: one line fires per fight at round 2. */
  var BANTER = {
    crossing1: "> Brennic, dry: “Steady. It’s only light with bad manners.”",
    crossing2: "> Liss, scribbling: “‘The eel admires what it cannot keep’ — no, wait, hold still, I’m WORKING.”",
    crossing3: "> Wren & Rook, together: “They sing flat—” “—make them STOP.”",
    boss: "* The ledger turns its own page."
  };

  return {
    BALANCE: BALANCE,
    ENEMIES: ENEMIES,
    MOVES: MOVES,
    BOONS: BOONS,
    SHRINE: SHRINE,
    ENCOUNTERS: ENCOUNTERS,
    STORY: STORY,
    BANTER: BANTER
  };
})();

if (typeof window !== "undefined") window.DATA = DATA;
if (typeof module !== "undefined" && module.exports) module.exports = DATA;
