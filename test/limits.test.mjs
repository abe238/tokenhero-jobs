import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, scene } from "../fakes/world.mjs";

for (const [act, want] of [["no-test", /requires a test/], ["useless-test", /proves nothing/], ["huge", /allows 100/], ["forbidden", /off limits/], ["broken", /do not pass/], ["blocked", /needs an answer/]])
  scene(`a ${act} change never leaves the donor's computer`, (w) => {
    const r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: act }); assert.match(r.out, want); const s = w.job();
    assert.equal(s.phase, "open"); assert.equal(s.attempts, 1); assert.equal(s.build, null); assert.equal(s.lessons.length, 1); assert.ok(!existsSync(join(w.root, "ann/app.git")));
  });
