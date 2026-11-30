import { MODULE_ID } from "../constants/module-constants.js";

/**
 * Wraps a method other modules may wrap too. With libWrapper active it is
 * registered there, so it chains with the others instead of replacing their
 * wrapper (which libWrapper reports as a conflict); without it, the method is
 * replaced on its prototype. If libWrapper refuses, the method stays as it is:
 * replacing it would be that same conflict, and would run the wrapper twice
 * when the refusal is of a wrapper already registered. `target` is the same
 * method as a path from the global scope, as libWrapper names it.
 *
 * `wrapper` is called on the instance with the wrapped method (already bound)
 * and the call's arguments, and must always call it. Returns whether the
 * method was wrapped, so a caller that depends on it can allow for a refusal.
 */
export function wrapMethod({ prototype, name, target, wrapper }) {
  if (globalThis.game?.modules?.get("lib-wrapper")?.active && globalThis.libWrapper) {
    try {
      globalThis.libWrapper.register(MODULE_ID, target, wrapper, "WRAPPER");
      return true;
    } catch (error) {
      console.error(`${MODULE_ID} | libWrapper could not wrap ${target}; leaving it as it is`, error);
      return false;
    }
  }
  const original = prototype[name];
  prototype[name] = function wrappedMethod(...args) {
    return wrapper.call(this, original.bind(this), ...args);
  };
  return true;
}
