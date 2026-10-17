import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import { describeJj, runJj } from "./vcs/testing/JjTestSupport.ts";
import { cleanupFixture, runCleanupTest } from "./storageCleanup.testkit.ts";

describeJj("non-jj detection metadata preservation", () => {
  it.live("keeps jj metadata when the project selects Git", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        yield* runJj(fixture.worktree, ["git", "init", "--colocate"]);
        yield* fixture.fs.makeDirectory(`${fixture.worktree}/.t3code`);
        yield* fixture.fs.writeFileString(
          `${fixture.worktree}/.t3code/vcs.json`,
          JSON.stringify({ vcs: { kind: "git" } }),
        );
        const report = yield* fixture.service.runNow;
        expect(report.entries[0]).toMatchObject({
          outcome: "kept",
          reason: expect.stringContaining("Jujutsu"),
        });
        expect(yield* fixture.fs.exists(`${fixture.worktree}/.jj`)).toBe(true);
        expect(yield* fixture.fs.readFileString(`${fixture.worktree}/tracked.txt`)).toBe(
          "original\n",
        );
      }),
    ),
  );
});
