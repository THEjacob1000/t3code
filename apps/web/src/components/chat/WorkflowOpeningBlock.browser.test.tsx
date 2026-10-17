import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
  type WorkflowOpening,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { WorkflowOpeningBlock } from "./WorkflowOpeningBlock";

const SCRIPT = "export const meta = { name: 'repo-check' }\nagent('Run SCRIPTONLY with Bash')";

it("shows a workflow member's hover card from the opening block", async () => {
  const [group] = deriveWorkflowGroups(
    projectedSubagentsToRuntime([
      {
        id: "workflow",
        title: "Checkout review",
        prompt: "",
        model: null,
        status: "running",
        result: null,
        startedAt: null,
        completedAt: null,
        updatedAt: DateTime.makeUnsafe("2026-09-21T12:00:00Z"),
        workflow: {
          name: "Checkout review",
          phases: [{ index: 0, title: "Inspect" }],
          agents: [
            {
              index: 0,
              label: "Checker",
              state: "running",
              phaseIndex: 0,
              childThreadId: ThreadId.make("checker"),
            },
          ],
        },
      },
    ]),
  );
  if (!group) throw new Error("Workflow fixture did not produce a group.");
  const opening: WorkflowOpening = {
    messageId: "message-script",
    script: SCRIPT,
    name: "repo-check",
    description: "Two agents each inspect one file",
    driver: null,
    providerInstanceId: ProviderInstanceId.make("claude-work"),
    group,
  };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <WorkflowOpeningBlock
        opening={opening}
        environmentId={EnvironmentId.make("environment-local")}
        onOpenThread={() => undefined}
      />
    </AppAtomRegistryProvider>,
  );
  await userEvent.hover(page.getByRole("button", { name: "Open Checker", exact: true }));
  // The member row shows no model; only its hover card reports it.
  await expect.element(page.getByText("Not reported")).toBeVisible();
});
