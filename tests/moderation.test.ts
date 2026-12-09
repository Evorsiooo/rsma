import test from "node:test";
import assert from "node:assert/strict";
import { bodyIsClean, isClean } from "../shared/moderation.ts";

test("clean text passes", () => {
  for (const t of ["Alpha Roadster", "Bolt GT", "Scunthorpe", "Assassin's Creed", "Class A", "Peter Dickson", "Hello", "Cockpit", "Passenger", "retardant", "Mishit", ""]) {
    assert.equal(isClean(t), true, t);
  }
});
test("bad words are caught however they are written", () => {
  for (const t of ["fuck", "F.U.C.K", "f u c k", "fuuuck", "sh1t", "what a b!tch", "NIGGER", "you cunt", "motherfucker", "$h!t", "kys"]) assert.equal(isClean(t), false, t);
});
test("bodies are checked, usernames are not", () => {
  assert.equal(bodyIsClean({ car: "fuck car" }), false);
  assert.equal(bodyIsClean({ a: { b: ["ok", { c: "shit" }] } }), false);
  assert.equal(bodyIsClean({ username: "shit_racer", car: "Alpha" }), true);
  assert.equal(bodyIsClean({ n: 5, ok: true, s: null }), true);
});
