import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { createJjRepo, describeJj, runGit, runJj } from "../vcs/testing/JjTestSupport.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const layerResolver = RepositoryIdentityResolver.layer.pipe(Layer.provideMerge(NodeServices.layer));
const normalizeResolvedPath = (value: string) => value.replaceAll("\\", "/");

describeJj("RepositoryIdentityResolver activation", () => {
  it.effect("resolves a secondary Jujutsu workspace through the main workspace root", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-repository-identity-jj-test-" }),
      );
      const root = path.join(base, "project");
      yield* fileSystem.makeDirectory(root, { recursive: true });
      yield* createJjRepo(root);
      yield* runGit(root, ["remote", "add", "origin", "git@github.com:T3Tools/t3code.git"]);
      yield* fileSystem.writeFileString(path.join(root, "seed.txt"), "seed\n");
      yield* runJj(root, ["commit", "-m", "seed"]);
      const workspace = path.join(base, "thread");
      yield* runJj(root, ["workspace", "add", "--name", "t3-thread", workspace]);

      const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const nested = path.join(workspace, "nested");
      yield* fileSystem.makeDirectory(nested);
      const alias = path.join(base, "alias");
      yield* fileSystem.symlink(nested, alias);
      for (const cwd of [workspace, alias]) {
        const identity = yield* resolver.resolve(cwd);
        expect(identity?.canonicalKey).toBe("github.com/t3tools/t3code");
        expect(normalizeResolvedPath(identity?.rootPath ?? "")).toBe(normalizeResolvedPath(root));
      }
      expect(yield* resolver.resolve(path.join(workspace, "missing"))).toBeNull();
    }).pipe(Effect.provide(layerResolver)),
  );

  it.effect.each(["checkout", "bare clone", "dot-bare"] as const)(
    "keeps a nested Git %s from inheriting the ancestor Jujutsu identity",
    (layout) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-jj-nested-git-" });
        yield* createJjRepo(root);
        yield* runGit(root, ["remote", "add", "origin", "git@github.com:T3Tools/outer.git"]);
        const nested = path.join(root, "nested");
        yield* fs.makeDirectory(nested);
        const gitDir = layout === "dot-bare" ? path.join(nested, ".bare") : nested;
        if (layout === "checkout") {
          yield* runGit(nested, ["init"]);
          yield* runGit(nested, ["remote", "add", "origin", "git@github.com:T3Tools/nested.git"]);
        } else {
          yield* runGit(nested, ["init", "--bare", gitDir]);
          if (layout === "dot-bare") {
            yield* fs.writeFileString(path.join(nested, ".git"), "gitdir: ./.bare\n");
          }
          yield* runGit(nested, [
            "--git-dir",
            gitDir,
            "remote",
            "add",
            "origin",
            "git@github.com:T3Tools/nested.git",
          ]);
        }
        const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
        for (const cwd of new Set([nested, gitDir])) {
          const identity = yield* resolver.resolve(cwd);
          expect(identity?.canonicalKey).toBe("github.com/t3tools/nested");
          const rootPath = identity?.rootPath;
          if (rootPath === undefined) return expect.fail("nested Git identity has no root");
          expect(normalizeResolvedPath(yield* fs.realPath(rootPath))).toBe(
            normalizeResolvedPath(yield* fs.realPath(gitDir)),
          );
        }
      }).pipe(Effect.provide(layerResolver)),
  );
});
