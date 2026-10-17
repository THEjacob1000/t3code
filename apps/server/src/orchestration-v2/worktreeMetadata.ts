import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

export const hasWorktreeMetadata = Effect.fnUntraced(function* (
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  cwd: string,
) {
  return (
    (yield* fileSystem.exists(path.join(cwd, ".git"))) ||
    (yield* fileSystem.exists(path.join(cwd, ".jj")))
  );
});
