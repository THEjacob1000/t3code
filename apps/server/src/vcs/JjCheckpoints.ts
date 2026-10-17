import * as Cause from "effect/Cause";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { CheckpointRef } from "@t3tools/contracts/baseSchemas";
import { type VcsError, VcsProcessExitError } from "@t3tools/contracts/vcs";
import { PATCH_RENDER_PREFIX_ARGS } from "./GitVcsDriverCore.ts";
import { colocatedGitCommand, jjCommand } from "./JjProcess.ts";
import type { JjChange } from "./JjVcsDriver.ts";
import { literalFilesetPrefix } from "./JjRevset.ts";
import { JJ_CHECKPOINT_CAPTURE_OPERATION } from "./VcsProcess.ts";
import { CHECKPOINT_DIFF_MAX_OUTPUT_BYTES } from "./VcsDriver.ts";
import type * as VcsDriver from "./VcsDriver.ts";
import type * as VcsProcess from "./VcsProcess.ts";

export interface JjCheckpointDeps {
  readonly random: SecureRandom.SecureRandom["Service"];
  readonly process: VcsProcess.VcsProcess["Service"];
  /** Fails unless jj can operate here; yields the colocated git store. */
  readonly ensureGitDir: (operation: string, cwd: string) => Effect.Effect<string, VcsError>;
  readonly currentChange: (cwd: string) => Effect.Effect<JjChange, VcsError>;
}

// Hide jj's reserved conflict side trees without glob magic that stops `*` matching `/`.
// The conflicted path itself still shows an arbitrary side rather than on-disk markers.
export const JJ_CONFLICT_PATHSPECS = [
  "--",
  ".",
  ":(exclude).jjconflict-*",
  ":(exclude)JJ-CONFLICT-README",
] as const;

/** git's empty tree. The diff base when `@` has no real parent. */
export const EMPTY_TREE_OID = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// A checkpoint is not the user's Git command, so its ref writes don't run their hooks.
const UPDATE_REF = ["-c", "core.hooksPath=/dev/null", "update-ref"] as const;

const CHECKPOINT_REF_UNAVAILABLE_DETAIL = "Checkpoint ref is unavailable for diff operation.";
const MISSING_REVISION_PATTERN = /Revision .* doesn't exist/i;

export const makeJjCheckpointOps = (deps: JjCheckpointDeps): VcsDriver.VcsCheckpointOps => {
  const resolveRefCommit = (gitDir: string, cwd: string, checkpointRef: string) =>
    colocatedGitCommand(
      deps.process,
      "JjVcsDriver.checkpoints.resolveCheckpointCommit",
      { gitDir, cwd },
      ["rev-parse", "--verify", "--quiet", `${checkpointRef}^{commit}`],
      { allowNonZeroExit: true },
    ).pipe(
      Effect.map((result) => {
        if (result.exitCode !== 0) {
          return null;
        }
        const commitId = result.stdout.trim();
        return commitId.length > 0 ? commitId : null;
      }),
    );

  const updateRef = (
    gitDir: string,
    cwd: string,
    ref: string,
    commit: string,
    options?: { readonly onlyIfAbsent?: boolean; readonly seenAt?: number },
  ) =>
    colocatedGitCommand(
      deps.process,
      JJ_CHECKPOINT_CAPTURE_OPERATION,
      { gitDir, cwd },
      [
        "-c",
        "core.fsync=objects,reference",
        "-c",
        "core.fsyncMethod=fsync",
        ...UPDATE_REF,
        "--create-reflog",
        ref,
        commit,
        ...(options?.onlyIfAbsent ? [""] : []),
      ],
      {
        retryTransientFailures: true,
        ...(options?.seenAt === undefined
          ? {}
          : { env: { GIT_COMMITTER_DATE: `@${options.seenAt} +0000` } }),
      },
    );

  const copyRef = (gitDir: string, cwd: string, ref: string, commit: string) =>
    updateRef(gitDir, cwd, ref, commit, { onlyIfAbsent: true }).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.flatMap(resolveRefCommit(gitDir, cwd, ref), (existing) =>
          existing === null ? Effect.fail(error) : Effect.succeed(true),
        ),
      ),
    );

  const capturedAt = (operation: string, gitDir: string, cwd: string, ref: string) =>
    colocatedGitCommand(deps.process, operation, { gitDir, cwd }, [
      "reflog",
      "show",
      "-1",
      "--format=%gD",
      "--date=unix",
      ref,
    ]).pipe(Effect.map((log) => /@\{(\d+)\}/.exec(log.stdout)?.[1]));

  const restoreFrom = (
    operation: string,
    cwd: string,
    commitId: string,
    paths: ReadonlyArray<string>,
  ) =>
    jjCommand(deps.process, operation, cwd, ["restore", "--from", commitId, ...paths], {
      allowNonZeroExit: true,
    });

  /**
   * Only reachable once `jj op abandon` or `jj util gc` dropped the commit from jj's index; the
   * object itself survives in git because the checkpoint ref pins it.
   */
  const restoreThroughGitObject = Effect.fn("JjVcsDriver.checkpoints.restoreThroughGitObject")(
    function* (
      operation: string,
      gitDir: string,
      cwd: string,
      commitId: string,
      paths: ReadonlyArray<string>,
    ): Effect.fn.Return<void, VcsError> {
      const tempBookmark = `t3-restore-${yield* deps.random.uuidV4()}`;
      const tempRef = `refs/heads/${tempBookmark}`;
      const beforeImport = (yield* jjCommand(deps.process, operation, cwd, [
        "--ignore-working-copy",
        "op",
        "log",
        "--no-graph",
        "-n",
        "1",
        "-T",
        "self.id()",
      ])).stdout.trim();
      // Only revisions revived by this import belong to recovery, not the user's visible history.
      const importedAncestors = `::present("${commitId}") ~ ::at_operation(${beforeImport}, visible_heads())`;

      yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          // Cleanup uses repository state, not an interruptible post-import boolean assignment.
          const result = yield* restore(
            Effect.gen(function* () {
              yield* colocatedGitCommand(deps.process, operation, { gitDir, cwd }, [
                ...UPDATE_REF,
                tempRef,
                commitId,
              ]);
              yield* jjCommand(deps.process, operation, cwd, ["git", "import"]);

              const retried = yield* restoreFrom(operation, cwd, commitId, paths);
              if (retried.exitCode !== 0) {
                return yield* new VcsProcessExitError({
                  operation,
                  command: "jj restore",
                  cwd,
                  exitCode: retried.exitCode,
                  detail: retried.stderr.trim() || "jj restore failed.",
                });
              }
            }),
          ).pipe(Effect.exit);
          // Try every cleanup even when an earlier command fails, and report failures to the caller.
          const cleanups = yield* Effect.all([
            jjCommand(deps.process, operation, cwd, ["bookmark", "forget", tempBookmark]).pipe(
              Effect.exit,
            ),
            colocatedGitCommand(deps.process, operation, { gitDir, cwd }, [
              ...UPDATE_REF,
              "-d",
              tempRef,
            ]).pipe(Effect.exit),
            jjCommand(deps.process, operation, cwd, ["abandon", "-r", importedAncestors]).pipe(
              Effect.exit,
            ),
          ]);
          let cause = Exit.isFailure(result) ? result.cause : Cause.empty;
          for (const cleanup of cleanups) {
            if (Exit.isFailure(cleanup)) cause = Cause.combine(cause, cleanup.cause);
          }
          if (cause.reasons.length > 0) return yield* Effect.failCause(cause);
        }),
      );
    },
  );

  return {
    captureCheckpoint: Effect.fn("JjVcsDriver.checkpoints.captureCheckpoint")(function* (input) {
      const operation = JJ_CHECKPOINT_CAPTURE_OPERATION;
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);

      // Reading `@` without `--ignore-working-copy` is the snapshot: jj writes a new commit id
      // under the same change id, moving neither `@` nor any bookmark.
      const change = yield* deps.currentChange(input.cwd);
      if (change.conflict) {
        yield* Effect.logWarning("jj checkpoint captured a conflicted working copy", {
          cwd: input.cwd,
          checkpointRef: input.checkpointRef,
        });
      }

      const previousRef = input.previousCheckpointRef;
      const from =
        previousRef === undefined ? null : yield* resolveRefCommit(gitDir, input.cwd, previousRef);
      const fromCapturedAt =
        from === null || previousRef === undefined
          ? undefined
          : yield* capturedAt(operation, gitDir, input.cwd, previousRef);
      yield* updateRef(gitDir, input.cwd, input.checkpointRef, change.commitId);
      if (from === null || fromCapturedAt === undefined) return null;

      const fromCommit = yield* colocatedGitCommand(
        deps.process,
        operation,
        { gitDir, cwd: input.cwd },
        ["log", "-1", "--format=%P%n%T", from],
      );
      const [parents = "", tree = ""] = fromCommit.stdout.trimEnd().split("\n");
      const toTree =
        from === change.commitId
          ? tree
          : (yield* colocatedGitCommand(deps.process, operation, { gitDir, cwd: input.cwd }, [
              "rev-parse",
              `${change.commitId}^{tree}`,
            ])).stdout.trim();
      return {
        from,
        to: change.commitId,
        fromCapturedAt,
        startHead: parents.includes(" ") ? "" : parents,
        endHead: change.parentCommitIds.length === 1 ? change.parentCommitIds[0]! : "",
        unchanged: tree === toTree,
      };
    }),

    resolveCleanHead: Effect.fn("JjVcsDriver.checkpoints.resolveCleanHead")(function* (cwd) {
      const change = yield* deps.currentChange(cwd);
      return change.empty && !change.conflict ? change.commitId : null;
    }),

    captureHeadCheckpoint: Effect.fn("JjVcsDriver.checkpoints.captureHeadCheckpoint")(
      function* (input) {
        const gitDir = yield* deps.ensureGitDir(JJ_CHECKPOINT_CAPTURE_OPERATION, input.cwd);
        yield* updateRef(
          gitDir,
          input.cwd,
          input.checkpointRef,
          input.head,
          input.seenAt === undefined ? {} : { seenAt: input.seenAt },
        );
      },
    ),

    markCheckpointScope: Effect.fn("JjVcsDriver.checkpoints.markCheckpointScope")(
      function* (input) {
        const operation = JJ_CHECKPOINT_CAPTURE_OPERATION;
        const gitDir = yield* deps.ensureGitDir(operation, input.cwd);
        const saved = (yield* colocatedGitCommand(
          deps.process,
          operation,
          { gitDir, cwd: input.cwd },
          [
            "for-each-ref",
            "--count=1",
            "--format=%(objectname)",
            input.checkpointRef.slice(0, input.checkpointRef.lastIndexOf("/")),
          ],
        )).stdout.trim();
        if (saved.length > 0) yield* updateRef(gitDir, input.cwd, input.markRef, saved);
      },
    ),

    copyCheckpointRef: Effect.fn("JjVcsDriver.checkpoints.copyCheckpointRef")(function* (input) {
      const gitDir = yield* deps.ensureGitDir(JJ_CHECKPOINT_CAPTURE_OPERATION, input.cwd);
      const commit = yield* resolveRefCommit(gitDir, input.cwd, input.fromCheckpointRef);
      return commit !== null && (yield* copyRef(gitDir, input.cwd, input.toCheckpointRef, commit));
    }),

    copyCheckpointRefIfUnchanged: Effect.fn("JjVcsDriver.checkpoints.copyCheckpointRefIfUnchanged")(
      function* (input) {
        const gitDir = yield* deps.ensureGitDir(JJ_CHECKPOINT_CAPTURE_OPERATION, input.cwd);
        const commit = yield* resolveRefCommit(gitDir, input.cwd, input.fromCheckpointRef);
        if (commit === null || (yield* deps.currentChange(input.cwd)).commitId !== commit)
          return false;
        return yield* copyRef(gitDir, input.cwd, input.toCheckpointRef, commit);
      },
    ),

    hasCheckpointRef: Effect.fn("JjVcsDriver.checkpoints.hasCheckpointRef")(function* (input) {
      const gitDir = yield* deps.ensureGitDir(
        "JjVcsDriver.checkpoints.hasCheckpointRef",
        input.cwd,
      );
      return (yield* resolveRefCommit(gitDir, input.cwd, input.checkpointRef)) !== null;
    }),

    listCheckpointRefs: Effect.fn("JjVcsDriver.checkpoints.listCheckpointRefs")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.listCheckpointRefs";
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);
      const listed = yield* colocatedGitCommand(
        deps.process,
        operation,
        { gitDir, cwd: input.cwd },
        ["for-each-ref", "--format=%(committerdate:unix) %(refname)", `${input.prefix}*`],
        // A cut-off list would pass for one without the ref the caller looks for.
        { outputMode: "error" },
      );
      return yield* Effect.forEach(
        listed.stdout.split("\n").filter((line) => line !== ""),
        (line) => {
          const space = line.indexOf(" ");
          const ref = line.slice(space + 1);
          // `@` can be far older than the checkpoint that captured it, so prefer the capture time.
          return capturedAt(operation, gitDir, input.cwd, ref).pipe(
            Effect.map((seconds) => ({
              checkpointRef: CheckpointRef.make(ref),
              committedAtSeconds: Number(seconds ?? line.slice(0, space)),
            })),
          );
        },
      );
    }),

    restoreCheckpoint: Effect.fn("JjVcsDriver.checkpoints.restoreCheckpoint")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.restoreCheckpoint";
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);

      const captured = yield* resolveRefCommit(gitDir, input.cwd, input.checkpointRef);
      if (captured === null) return false;
      const exclusions = input.excludePaths?.map(literalFilesetPrefix) ?? [];
      const paths = exclusions.length === 0 ? [] : [`all() ~ (${exclusions.join(" | ")})`];

      const restored = yield* restoreFrom(operation, input.cwd, captured, paths);
      if (restored.exitCode === 0) {
        return true;
      }

      if (!MISSING_REVISION_PATTERN.test(restored.stderr)) {
        return yield* new VcsProcessExitError({
          operation,
          command: "jj restore",
          cwd: input.cwd,
          exitCode: restored.exitCode,
          detail: restored.stderr.trim() || "jj restore failed.",
        });
      }

      yield* restoreThroughGitObject(operation, gitDir, input.cwd, captured, paths);
      return true;
    }),

    // jj has no staging area for a failed rewind to lose.
    saveIndex: () => Effect.succeed(Effect.void),

    diffCheckpoints: Effect.fn("JjVcsDriver.checkpoints.diffCheckpoints")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.diffCheckpoints";
      yield* Effect.annotateCurrentSpan({
        "checkpoint.cwd": input.cwd,
        "checkpoint.from_ref": input.fromCheckpointRef,
        "checkpoint.to_ref": input.toCheckpointRef,
        "checkpoint.ignore_whitespace": input.ignoreWhitespace,
        "checkpoint.format": input.format ?? "patch",
      });
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);
      if (input.filePaths?.length === 0) {
        return "";
      }

      const [fromOid, toOid] = input.range
        ? [input.range.from, input.range.to]
        : yield* Effect.all([
            resolveRefCommit(gitDir, input.cwd, input.fromCheckpointRef),
            resolveRefCommit(gitDir, input.cwd, input.toCheckpointRef),
          ]);

      if (fromOid === null || toOid === null) {
        return yield* new VcsProcessExitError({
          operation,
          command: "git diff",
          cwd: input.cwd,
          exitCode: 1,
          detail: CHECKPOINT_REF_UNAVAILABLE_DETAIL,
        });
      }

      const result = yield* colocatedGitCommand(
        deps.process,
        operation,
        { gitDir, cwd: input.cwd },
        [
          "diff",
          ...(input.format === "numstat" ? ["--numstat", "-z"] : ["--patch"]),
          "--no-color",
          "--no-ext-diff",
          "--no-textconv",
          ...PATCH_RENDER_PREFIX_ARGS,
          ...(input.ignoreWhitespace ? ["--ignore-all-space"] : []),
          fromOid,
          toOid,
          ...(input.filePaths
            ? [
                "--",
                ...input.filePaths.map((path) => `:(top,literal)${path}`),
                ...JJ_CONFLICT_PATHSPECS.slice(2),
              ]
            : JJ_CONFLICT_PATHSPECS),
          ...(input.excludePaths ?? []).map((path) => `:(exclude,literal)${path}`),
        ],
        {
          allowNonZeroExit: true,
          maxOutputBytes: input.maxOutputBytes ?? CHECKPOINT_DIFF_MAX_OUTPUT_BYTES,
          outputMode: input.format === "numstat" ? "error" : "truncate",
        },
      );

      if (result.exitCode !== 0) {
        return yield* new VcsProcessExitError({
          operation,
          command: "git diff",
          cwd: input.cwd,
          exitCode: result.exitCode,
          detail: result.stderr.trim() || CHECKPOINT_REF_UNAVAILABLE_DETAIL,
        });
      }

      return result.stdout;
    }),

    listAuthoredPaths: Effect.fn("JjVcsDriver.checkpoints.listAuthoredPaths")(function* (input) {
      const operation = "JjVcsDriver.checkpoints.listAuthoredPaths";
      const gitDir = yield* deps.ensureGitDir(operation, input.cwd);
      const run = (args: ReadonlyArray<string>) =>
        colocatedGitCommand(deps.process, operation, { gitDir, cwd: input.cwd }, args, {
          maxOutputBytes: CHECKPOINT_DIFF_MAX_OUTPUT_BYTES,
          outputMode: "error",
        });
      const from = input.range?.from ?? `${input.fromCheckpointRef}^{commit}`;
      const to = input.range?.to ?? `${input.toCheckpointRef}^{commit}`;
      const [startHead = "", endHead = ""] = input.range
        ? [input.range.startHead, input.range.endHead]
        : (yield* run(["log", "--no-walk=unsorted", "--format=%P", from, to])).stdout
            .trimEnd()
            .split("\n");
      // Root and merge snapshots have no unique parent to attribute the working-copy changes to.
      if (
        startHead === "" ||
        endHead === "" ||
        startHead === endHead ||
        startHead.includes(" ") ||
        endHead.includes(" ")
      ) {
        return null;
      }
      const fromCapturedAt =
        input.range?.fromCapturedAt ??
        (yield* capturedAt(operation, gitDir, input.cwd, input.fromCheckpointRef));
      // Older checkpoint refs have no reflog; a jj commit's time is not the capture time.
      if (fromCapturedAt === undefined) return null;
      const listPaths = (args: ReadonlyArray<string>) =>
        run([
          ...args,
          "--name-only",
          "-z",
          "--no-renames",
          "--no-ext-diff",
          ...JJ_CONFLICT_PATHSPECS,
        ]).pipe(Effect.map((result) => result.stdout.split("\0")));
      const pathLists = yield* Effect.all(
        [
          listPaths(["diff", startHead, from]),
          listPaths(["diff", endHead, to]),
          listPaths(["log", "--format=", "--diff-merges=remerge", `${endHead}..${startHead}`]),
          listPaths([
            "log",
            "--format=",
            "--diff-merges=remerge",
            `--since=@${fromCapturedAt}`,
            `${startHead}..${endHead}`,
          ]),
        ],
        { concurrency: "unbounded" },
      );
      return new Set(pathLists.flat().filter((path) => path.length > 0));
    }),

    deleteCheckpointRefs: Effect.fn("JjVcsDriver.checkpoints.deleteCheckpointRefs")(
      function* (input) {
        const operation = "JjVcsDriver.checkpoints.deleteCheckpointRefs";
        const gitDir = yield* deps.ensureGitDir(operation, input.cwd);

        yield* Effect.forEach(
          input.checkpointRefs,
          (checkpointRef) =>
            colocatedGitCommand(
              deps.process,
              operation,
              { gitDir, cwd: input.cwd },
              [...UPDATE_REF, "-d", checkpointRef],
              { allowNonZeroExit: true },
            ),
          { discard: true },
        );
      },
    ),
  };
};
