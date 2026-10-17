import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  SourceControlProviderKind,
  SourceControlRepositoryError,
} from "@t3tools/contracts/sourceControl";
import type * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import { fakeSourceControlProvider } from "@t3tools/source-control-testing/fakeSourceControlDriver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as JjVcsDriver from "../vcs/JjVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import {
  describeJj,
  JJ_VERSION,
  runGit,
  runJj,
  withJjRepo,
  type JjRepoFixture,
} from "../vcs/testing/JjTestSupport.ts";
import * as SourceControlProviderRegistry from "./SourceControlProviderRegistry.ts";
import * as SourceControlRepositoryService from "./SourceControlRepositoryService.ts";

const providerKind = SourceControlProviderKind.make("github");

function makeService(
  repo: JjRepoFixture,
  createRepository: SourceControlProvider.SourceControlProvider["Service"]["createRepository"],
) {
  const provider = fakeSourceControlProvider(providerKind, { createRepository });
  const infrastructure = Layer.mergeAll(
    Layer.succeed(SourceControlProviderRegistry.SourceControlProviderRegistry, {
      get: () => Effect.succeed(provider),
      resolve: () => Effect.succeed(provider),
      resolveHandle: () => Effect.succeed({ provider, context: null }),
      resolveLink: () => Effect.undefined,
      discover: Effect.succeed([]),
    }),
    NodeCrypto.layer,
    ServerConfig.layerTest(repo.root, repo.path.join(repo.base, "config")),
    Layer.succeed(JjVcsDriver.JjVcsDriver, repo.driver),
    Layer.succeed(VcsProcess.VcsProcess, repo.process),
  );
  const git = GitVcsDriver.layer.pipe(Layer.provideMerge(infrastructure));
  return SourceControlRepositoryService.make.pipe(
    Effect.provide(
      VcsDriverRegistry.layer.pipe(Layer.provideMerge(git), Layer.provide(NodeServices.layer)),
    ),
  );
}

describeJj("public Jujutsu repository publishing", () => {
  it.effect.each([false, true])(
    `refuses unsupported real jj publishing before allocating a hosted repository (unreadable pointer=%s, jj ${JJ_VERSION})`,
    (unreadablePointer) =>
      withJjRepo({ prefix: "t3-jj-unsupported-publish-", colocated: unreadablePointer }, (repo) =>
        Effect.gen(function* () {
          const operationBefore = yield* runJj(repo.root, [
            "--ignore-working-copy",
            "op",
            "log",
            "--limit",
            "1",
            "--no-graph",
            "-T",
            "id",
          ]);
          const remotesBefore = yield* runJj(repo.root, ["git", "remote", "list"]);
          const pointer = repo.path.join(repo.root, ".jj", "repo");
          const held = repo.path.join(repo.root, ".jj", "repo-held");
          const expectedReason = unreadablePointer
            ? "Could not read the Jujutsu workspace repository pointer."
            : "jj git colocation enable";
          if (unreadablePointer) {
            yield* repo.fileSystem.rename(pointer, held);
            yield* repo.fileSystem.symlink("repo", pointer);
          }
          let created = 0;
          const service = yield* makeService(repo, () =>
            Effect.sync(() => {
              created += 1;
              return {
                nameWithOwner: "octocat/t3code",
                url: "https://github.com/octocat/t3code",
                sshUrl: repo.remotePath,
              };
            }),
          );
          const failure = yield* service
            .publishRepository({
              cwd: repo.root,
              provider: SourceControlProviderKind.make("github"),
              repository: "octocat/t3code",
              visibility: "private",
            })
            .pipe(Effect.flip);
          assert.instanceOf(failure, SourceControlRepositoryError);
          assert.equal(created, 0);
          assert.include(failure.detail, expectedReason);
          if (unreadablePointer) {
            yield* repo.fileSystem.remove(pointer);
            yield* repo.fileSystem.rename(held, pointer);
          }
          assert.equal(yield* runJj(repo.root, ["git", "remote", "list"]), remotesBefore);
          assert.equal(
            yield* runJj(repo.root, [
              "--ignore-working-copy",
              "op",
              "log",
              "--limit",
              "1",
              "--no-graph",
              "-T",
              "id",
            ]),
            operationBefore,
          );
        }),
      ),
  );

  it.effect("pushes the current bookmark without relying on Git HEAD", () =>
    withJjRepo({ prefix: "t3-jj-publish-bookmark-", seed: true }, (repo) =>
      Effect.gen(function* () {
        const remote = repo.path.join(repo.base, "hosted.git");
        yield* runGit(repo.root, ["init", "--bare", remote]);
        const service = yield* makeService(repo, () =>
          Effect.succeed({
            nameWithOwner: "octocat/t3code",
            url: "https://github.com/octocat/t3code",
            sshUrl: remote,
          }),
        );
        const result = yield* service.publishRepository({
          cwd: repo.root,
          provider: providerKind,
          repository: "octocat/t3code",
          visibility: "private",
          protocol: "ssh",
        });
        assert.equal(result.status, "pushed");
        assert.equal(result.branch, "main");
        assert.equal(
          (yield* runGit(remote, ["rev-parse", "refs/heads/main"])).trim(),
          (yield* runJj(repo.root, ["log", "-r", "main", "--no-graph", "-T", "commit_id"])).trim(),
        );
      }),
    ),
  );

  it.effect.each([
    {
      undescribed: false,
      name: "preserves real jj firstpush guidance through the public repository service",
    },
    {
      undescribed: true,
      name: "preserves real jj local preflight guidance through the public repository service",
    },
  ])("$name", ({ undescribed }) =>
    withJjRepo({ prefix: "t3-jj-public-publish-", seed: true }, (repo) =>
      Effect.gen(function* () {
        const remote = repo.path.join(repo.base, "rejected.git");
        yield* runGit(repo.root, ["init", "--bare", remote]);
        yield* runGit(repo.root, ["--git-dir", remote, "config", "core.hooksPath", "hooks"]);
        const hook = repo.path.join(remote, "hooks", "pre-receive");
        yield* repo.fileSystem.writeFileString(hook, "#!/bin/sh\necho rejected >&2\nexit 1\n");
        yield* repo.fileSystem.chmod(hook, 0o755);
        yield* repo.fileSystem.writeFileString(repo.path.join(repo.root, "work.txt"), "work\n");
        yield* runJj(repo.root, undescribed ? ["new"] : ["commit", "-m", "Publish work"]);
        const service = yield* makeService(repo, () =>
          Effect.succeed({
            nameWithOwner: "octocat/t3code",
            url: "https://github.com/octocat/t3code",
            sshUrl: remote,
            httpsUrl: remote,
          }),
        );
        const failure = yield* service
          .publishRepository({
            cwd: repo.root,
            provider: SourceControlProviderKind.make("github"),
            repository: "octocat/t3code",
            visibility: "private",
            protocol: "ssh",
          })
          .pipe(Effect.flip);
        assert.instanceOf(failure, SourceControlRepositoryError);
        assert.include(
          failure.detail,
          undescribed
            ? "Describe this change before pushing"
            : 'Created octocat/t3code and added it as remote "origin", but the push failed.',
        );
        if (!undescribed) assert.include(failure.detail, "push again");
        assert.notInclude(failure.detail, "The source control operation could not be completed");
        assert.equal(
          (yield* runGit(remote, ["for-each-ref", "--format=%(refname)", "refs/heads"])).trim(),
          "",
        );
      }),
    ),
  );
});
