import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { MODULE_ID } from "../scripts/constants/module-constants.js";
import { wrapMethod } from "../scripts/helpers/wrap-method.js";

const TARGET = "CONFIG.Sample.documentClass.prototype.greet";

function sample() {
  return class Sample {
    name = "Ana";

    greet(word) {
      return `${word} ${this.name}`;
    }
  };
}

/** The wrapper under test: passes another argument on and adds to the result. */
function louder(wrapped, word) {
  return `${wrapped(word.toUpperCase())}! (${this.name})`;
}

function withLibWrapper({ active = true, register }) {
  globalThis.game = { modules: new Map([["lib-wrapper", { active }]]) };
  globalThis.libWrapper = { register };
}

describe("wrapping a method other modules may wrap too (roadmap #78)", () => {
  afterEach(() => {
    delete globalThis.game;
    delete globalThis.libWrapper;
  });

  it("registers with libWrapper when it is active and leaves the prototype alone", () => {
    const Sample = sample();
    const original = Sample.prototype.greet;
    const calls = [];
    withLibWrapper({ register: (...args) => calls.push(args) });
    const wrapped = wrapMethod({ prototype: Sample.prototype, name: "greet", target: TARGET, wrapper: louder });
    assert.equal(wrapped, true);
    assert.deepEqual(calls, [[MODULE_ID, TARGET, louder, "WRAPPER"]]);
    assert.equal(Sample.prototype.greet, original);
  });

  it("wraps directly without libWrapper, bound to the instance", () => {
    const Sample = sample();
    const wrapped = wrapMethod({ prototype: Sample.prototype, name: "greet", target: TARGET, wrapper: louder });
    assert.equal(wrapped, true);
    assert.equal(new Sample().greet("hi"), "HI Ana! (Ana)");
  });

  it("wraps directly when libWrapper is installed but not active", () => {
    const Sample = sample();
    withLibWrapper({ active: false, register: () => assert.fail("must not register") });
    wrapMethod({ prototype: Sample.prototype, name: "greet", target: TARGET, wrapper: louder });
    assert.equal(new Sample().greet("hi"), "HI Ana! (Ana)");
  });

  it("leaves the method alone, without throwing, when libWrapper refuses", (t) => {
    const Sample = sample();
    const original = Sample.prototype.greet;
    const error = t.mock.method(console, "error", () => {});
    withLibWrapper({ register: () => { throw new Error("refused"); } });
    const wrapped = wrapMethod({ prototype: Sample.prototype, name: "greet", target: TARGET, wrapper: louder });
    assert.equal(wrapped, false);
    assert.equal(Sample.prototype.greet, original);
    assert.equal(error.mock.callCount(), 1);
  });
});
