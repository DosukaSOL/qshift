import { test } from "node:test";
import assert from "node:assert/strict";
import { CLUSTERS } from "@qshift/schemas";
import { QshiftError } from "@qshift/core";
import { getCapability } from "@qshift/protocol-adapters";
import { authorizeModeChange, selectSignerMode, signerModes } from "../src/signers.ts";

test("only watch-only can be selected; an unsupported PQ mode cannot", () => {
  for (const cluster of CLUSTERS) {
    const cap = getCapability(cluster);
    assert.deepEqual(signerModes(cap).filter((m) => m.selectable).map((m) => m.mode), ["watch-only"]);
    assert.equal(selectSignerMode(cap, "watch-only"), "watch-only");
    for (const mode of ["official-pq", "local-classical", "external-classical"]) {
      assert.throws(() => selectSignerMode(cap, mode), (e) => e instanceof QshiftError && e.code === "unsupported");
    }
    assert.throws(() => selectSignerMode(cap, "falcon"), (e) => e instanceof QshiftError && e.code === "invalid-input");
  }
});

test("a dApp cannot switch the signer or network silently", () => {
  const cap = getCapability("mainnet-beta");
  assert.throws(() => authorizeModeChange("dapp", cap, "watch-only"), (e) => e instanceof QshiftError && e.code === "authorization");
  assert.equal(authorizeModeChange("user", cap, "watch-only"), "watch-only");
});
