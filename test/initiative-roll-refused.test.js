import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DISPOSITION, MODULE_ID, SETTINGS } from "../scripts/constants/module-constants.js";
import { IDENTITY_REVEALED_FLAG } from "../scripts/helpers/identity-reveal.js";
import { INITIATIVE_SHOWN_FLAG, ROLLED_IN_FLAG, rollReach } from "../scripts/helpers/initiative-reveal.js";

const CORE = "foundry.documents.Combat.prototype.rollInitiative";
const SYSTEM = "CONFIG.Combat.documentClass.prototype.rollInitiative";

/** A hostile combatant, shown on its turn, with only what the reveal reads and writes. */
function shownCombatant(tokenId, { revealed = false } = {}) {
  const flags = { [MODULE_ID]: { [INITIATIVE_SHOWN_FLAG]: 17, [IDENTITY_REVEALED_FLAG]: revealed } };
  return {
    initiative: 17,
    tokenId,
    sceneId: "scene",
    actorId: `actor-${tokenId}`,
    token: { parent: { id: "scene" }, disposition: DISPOSITION.HOSTILE },
    getFlag: (scope, key) => flags[scope]?.[key],
    setFlag: async (scope, key, value) => {
      flags[scope][key] = value;
    },
  };
}

function shownOf(combatant) {
  return combatant.getFlag(MODULE_ID, INITIATIVE_SHOWN_FLAG);
}

function rollMessage(flags = {}) {
  return {
    flags: { core: { initiativeRoll: true }, ...flags },
    speaker: { token: "goblin", scene: "scene", actor: "actor-goblin" },
    whisper: [],
    applyMode(mode) {
      this.mode = mode;
    },
  };
}

/**
 * The module started on its own copy, with libWrapper refusing `refuse` and
 * really wrapping the rest: the same goblin in A (identity revealed) and B
 * (not), an orc in A only. `whileRolling` runs inside the system's roll,
 * before it calls core, as PF2e creates its messages.
 */
async function started(t, name, refuse, { conceal = false, ownRoll = true } = {}) {
  t.mock.method(console, "error", () => {});
  const hooks = new Map();
  class CoreCombat {
    constructor(id, combatants) {
      this.id = id;
      this.combatants = { contents: combatants };
      this.scene = { id: "scene" };
    }

    async rollInitiative(ids, { messageOptions = {}, whileRolling } = {}) {
      await whileRolling?.();
      const message = rollMessage(messageOptions.flags);
      hooks.get("preCreateChatMessage")(message);
      return message;
    }
  }
  class SystemCombat extends CoreCombat {}
  if (ownRoll) {
    SystemCombat.prototype.rollInitiative = async function rollInitiative(ids, options) {
      return CoreCombat.prototype.rollInitiative.call(this, ids, options);
    };
  }
  const prototypes = { [CORE]: CoreCombat.prototype, [SYSTEM]: SystemCombat.prototype };
  globalThis.foundry = { documents: { Combat: CoreCombat } };
  globalThis.CONFIG = { Combat: { documentClass: SystemCombat } };
  globalThis.Hooks = { on: (hook, handler) => hooks.set(hook, handler), once() {}, callAll() {} };
  globalThis.libWrapper = {
    register(id, target, wrapper) {
      if (refuse.includes(target)) throw new Error("refused");
      const original = prototypes[target].rollInitiative;
      prototypes[target].rollInitiative = function chained(...args) {
        return wrapper.call(this, original.bind(this), ...args);
      };
    },
  };
  const goblinA = shownCombatant("goblin", { revealed: true });
  const goblinB = shownCombatant("goblin");
  const orc = shownCombatant("orc");
  const combatA = new SystemCombat("A", [goblinA, orc]);
  const combatB = new SystemCombat("B", [goblinB]);
  globalThis.game = {
    modules: new Map([["lib-wrapper", { active: true }]]),
    combats: [combatA, combatB],
    settings: {
      get: (scope, key) => {
        if (key === SETTINGS.concealEnemyIdentity) return conceal ? "placeholder" : "off";
        return key === SETTINGS.hideEnemyInitiative && !conceal;
      },
    },
  };
  const { default: InitiativeReveal } = await import(`../scripts/services/InitiativeReveal.js?${name}`);
  InitiativeReveal.install();
  InitiativeReveal.start();
  return { combatA, goblinA, goblinB, orc, send: (message) => (hooks.get("preCreateChatMessage")(message), message) };
}

describe("which combats a roll message reaches (#11, roadmap #78)", () => {
  const both = { candidates: ["A", "B"] };

  it("is the known origin, and everyone's privacy when there is none", () => {
    assert.deepEqual(rollReach({ ...both, rolledIn: null, rolling: ["A"] }), { forget: ["A"], conceal: ["A"] });
    assert.deepEqual(rollReach({ ...both, rolledIn: null, rolling: [] }), { forget: [], conceal: ["A", "B"] });
  });

  it("always takes a message that names its combat at its word", () => {
    const named = { ...both, rolledIn: "B", rolling: ["A"], refused: true, untracked: true };
    assert.deepEqual(rollReach(named), { forget: ["B"], conceal: ["B"] });
  });

  it("after a refusal, keeps privacy for every candidate but forgets only a followed roll", () => {
    const partial = { ...both, rolledIn: null, rolling: ["A"], refused: true };
    assert.deepEqual(rollReach(partial), { forget: ["A"], conceal: ["A", "B"] });
    assert.deepEqual(rollReach({ ...partial, untracked: true }), { forget: ["A", "B"], conceal: ["A", "B"] });
  });
});

describe("initiative rolls after libWrapper refused a wrapper (#11, #14, roadmap #78)", () => {
  it("core refused: a roll followed by the system's wrapper forgets only in its own combat", async (t) => {
    const { combatA, goblinA, goblinB, orc } = await started(t, "core", [CORE]);
    await combatA.rollInitiative(["ga"]);
    assert.equal(shownOf(goblinA), null);
    assert.equal(shownOf(goblinB), 17, "B did not roll");
    assert.equal(shownOf(orc), 17);
  });

  for (const [name, refuse] of [["core", [CORE]], ["system", [SYSTEM]]]) {
    it(`${name} refused: a message of unknown combat is not shown because another, rolling, is revealed`, async (t) => {
      const { combatA, send } = await started(t, `conceal-${name}`, refuse, { conceal: true });
      let message = null;
      await combatA.rollInitiative(["ga"], { whileRolling: () => { message = send(rollMessage()); } });
      assert.equal(message.mode, "gm", "B's goblin has not been revealed");
    });
  }

  it("system refused: core's own message still names its combat, and its revealed goblin is shown", async (t) => {
    const { combatA, goblinA, goblinB } = await started(t, "system-named", [SYSTEM], { conceal: true });
    const message = await combatA.rollInitiative(["ga"]);
    assert.equal(message.flags[MODULE_ID][ROLLED_IN_FLAG], "A");
    assert.equal(message.mode, undefined);
    assert.equal(shownOf(goblinA), null);
    assert.equal(shownOf(goblinB), 17);
  });

  it("both refused: a repeated number hides again everywhere its token is, and nowhere else", async (t) => {
    const { goblinA, goblinB, orc, send } = await started(t, "both", [CORE, SYSTEM]);
    assert.equal(send(rollMessage()).mode, "gm");
    assert.equal(shownOf(goblinA), null);
    assert.equal(shownOf(goblinB), null);
    assert.equal(shownOf(orc), 17);
  });

  it("core refused under a system class with no roll of its own: not followed, so the same", async (t) => {
    const { combatA, goblinA, goblinB } = await started(t, "inherited", [CORE], { ownRoll: false });
    await combatA.rollInitiative(["ga"]);
    assert.equal(shownOf(goblinA), null);
    assert.equal(shownOf(goblinB), null);
  });
});
