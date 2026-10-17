import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { VcsProcessSpawnError, VcsUnsupportedOperationError } from "@t3tools/contracts/vcs";
import { JjDriverLayer } from "../vcs/testing/JjTestSupport.ts";
import * as JjVcsDriver from "../vcs/JjVcsDriver.ts";

import { fakeSourceControlProvider } from "@t3tools/source-control-testing/fakeSourceControlDriver";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";

import * as ServerConfig from "../config.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as SourceControlDiscovery from "./SourceControlDiscovery.ts";
import * as SourceControlProviderRegistry from "./SourceControlProviderRegistry.ts";

it.effect("reports implemented tools separately from locally available executables", () => {
  const processMock = {
    run: (input: VcsProcess.VcsProcessInput) =>
      input.command === "git"
        ? Effect.succeed({
            exitCode: ChildProcessSpawner.ExitCode(0),
            stdout: "git version 2.51.0\n",
            stderr: "",
            stdoutTruncated: false,
            stderrTruncated: false,
          })
        : Effect.fail(
            new VcsProcessSpawnError({
              operation: input.operation,
              command: input.command,
              cwd: input.cwd,
              cause: new Error(`${input.command} not found`),
            }),
          ),
  } satisfies VcsProcess.VcsProcess["Service"];
  const provider = fakeSourceControlProvider("github");
  const layerTest = SourceControlDiscovery.layer.pipe(
    Layer.provide(
      Layer.effect(
        VcsDriverRegistry.VcsDriverRegistry,
        Effect.map(JjVcsDriver.JjVcsDriver, (jj) => ({
          get: (kind) =>
            kind === "jj"
              ? Effect.succeed(jj)
              : Effect.fail(
                  new VcsUnsupportedOperationError({
                    operation: "VcsDriverRegistry.get",
                    kind,
                    detail: "Only jj is registered in this test.",
                  }),
                ),
          detect: () => Effect.succeed(null),
          resolve: ({ cwd }) =>
            Effect.fail(
              new VcsUnsupportedOperationError({
                operation: "VcsDriverRegistry.resolve",
                kind: "unknown",
                detail: `No repository at ${cwd}.`,
              }),
            ),
        })),
      ).pipe(Layer.provide(JjDriverLayer)),
    ),
    Layer.provide(
      Layer.succeed(
        SourceControlProviderRegistry.SourceControlProviderRegistry,
        SourceControlProviderRegistry.SourceControlProviderRegistry.of({
          resolveLink: () => Effect.undefined,
          get: () => Effect.succeed(provider),
          resolveHandle: () => Effect.succeed({ provider, context: null }),
          resolve: () => Effect.succeed(provider),
          discover: Effect.succeed([]),
        }),
      ),
    ),
    Layer.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-source-control-discovery-" }),
    ),
    Layer.provide(Layer.succeed(VcsProcess.VcsProcess, processMock)),
    Layer.provideMerge(NodeServices.layer),
  );
  return Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    const result = yield* discovery.discover;
    assert.deepStrictEqual(
      result.versionControlSystems.map((item) => ({
        kind: item.kind,
        implemented: item.implemented,
        status: item.status,
      })),
      [
        { kind: "git", implemented: true, status: "available" },
        { kind: "jj", implemented: true, status: "missing" },
      ],
    );
  }).pipe(
    Effect.provide(layerTest),
    Effect.provideService(SpawnExecutableResolution, (command) =>
      command === "git" ? "/usr/bin/git" : undefined,
    ),
  );
});
