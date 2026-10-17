# Git, diffs and pull requests

## Connect an account

Install Git and sign in on the machine running your agents. Enable the host in **Settings → Source control & issues** and choose **Rescan**. Git clone, fetch and push need their own SSH or HTTPS credentials.

| Host            | Sign in                                                                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub          | [`gh`](https://cli.github.com/) 2.81.0+ → `gh auth login`, a saved token or `GH_TOKEN`. For Enterprise use `--hostname` or `GH_ENTERPRISE_TOKEN` and `GH_HOST`.  |
| GitLab          | [`glab auth login`](https://gitlab.com/gitlab-org/cli)                                                                                                           |
| Forgejo / Gitea | `fj --host https://your-server auth add-token` or `gt auth login --host https://your-server` (gt 2.0+, including subpaths). Use full URLs with multiple servers. |
| Bitbucket       | [Cloud token](#bitbucket-tokens) or [Data Center](#bitbucket-data-center)                                                                                        |
| Azure DevOps    | `az extension add --name azure-devops` then `az login`                                                                                                           |
| GitCafe         | Saved token, `CAFE_TOKEN` and `CAFE_HOST`, or `cafe auth login --host https://git.cafe/api`                                                                      |
| Cursor Origin   | `origin auth login` then `origin auth setup-git` if push prompts                                                                                                 |
| TanStack Source | Saved token, `SRC_TOKEN` or `src auth login --web`                                                                                                               |

### Several GitHub accounts

Update all clients first. On web or desktop select a `gh` account per owner in **Source control & issues → GitHub** or per repository in project **Source control**. Saved tokens and `GH_TOKEN` override these choices. Otherwise T3 tries repository, owner, host, then active `gh` login.

Restart agent sessions after switching and verify the account before writing. Explicit provider credentials, external OpenCode, Grok Build, Copilot and Enterprise Server can use different logins. See [Copilot](./providers-copilot.md).

### Bitbucket tokens

In **Source control & issues → Bitbucket Cloud**, prefer a repository, project or workspace access token. Grant repository and PR read/write, pipeline read for logs or write for reruns. Publishing requires a workspace token with `repository:admin`.

For account-wide access, clear **Access token** first and use your Atlassian email and **Create an API token**. Review the preselected permissions and expiry. Server equivalents are `T3CODE_BITBUCKET_ACCESS_TOKEN` or `T3CODE_BITBUCKET_EMAIL` and `T3CODE_BITBUCKET_API_TOKEN`.

### Bitbucket Data Center

For version 8+, save the server's web URL including any subpath and a repository-write token from **Manage account → HTTP access tokens**. Use `PROJECT/repository` or `~user/repository`. Creating repositories needs project admin access.

## Show Git actions

On web and desktop enable **Settings → Appearance → Thread details → Git actions**. Canceling a push leaves completed commits and any accepted push in place.

## Start, clone, or publish a project

Choose **Add Project** to select a host or paste a Git URL. **New project** initializes a repository under `~/.t3/projects`. For a local repo without a remote, **Git actions → Publish Repository** adds `origin` and pushes your commits.

## Review turn changes

On web or desktop open **Diff** in the right panel. In the source picker choose **Latest turn** or **Turn** and a number. Select lines and leave comments, then send the collected feedback from the composer. These comments go to the agent.

- **Uncommitted** shows working changes. **Changes** compares against the base branch. **Commits** lists up to 100 recent local commits. Use the repository picker for [multi-repo projects](./multi-repo-projects.md).
- Search loaded files with `Cmd/Ctrl+F`. Change layout, colors or whitespace handling in **Settings → Diffs & pull requests**.
- Open workspace files from the diff or chat. Edits save automatically and require `filesystem:write` remotely. Outside files are read-only. Use **Open in panel** to keep a file beside chat.

## Create, review, and merge pull requests

Use **Git actions** to commit, push and open a PR. In **Pull requests**, draft comments stay local until submitted. **Load new commits** before submitting or merging if the branch changed. On mobile choose **Work on PR** to start a worktree on that branch.

- Enable **Settings → Source control & issues → Review guides**, then **Guide → Write guide** for a Claude or Codex walkthrough. Use **Rewrite guide** after pushes.
- To route PRs through another machine signed into the same account, enable **Settings → Environments → Pull request sharing** (**Pull request routing** on mobile) on both. Grant **Read and act** only to machines you control.

## Linked pull requests and watching

Manage PRs in **Linked items**. Ask the parent agent to watch a PR or toggle the eye in thread details. Required checks passing, failures, approval requests, reviews, comments, conflicts and merge or closure can wake the agent. Toggle off to stop watching without stopping the thread.

Watching also ends on merge, close, Stop, settlement, archive, ten consecutive comment-only wakes or eight consecutive read failures. Unsupported hosts can save links without tracking status.

## GitHub stacks

**Merge stack** includes every open layer below the selected PR. **Rebase stack** rewrites remote branches bottom-up and can restart checks. It leaves your checkout alone.

## Issues

Choose **Open issues** in the command palette and **Link to this thread** to track one. Remote writes require `source-control:write`. In **Settings → Source control & issues** connect:

- **Linear** with an API key and project teams. New issues default to the first team. Full URLs can reach other issues your account can access.
- **Jira Cloud** with site, email and [API token](https://id.atlassian.com/manage-profile/security/api-tokens), then bind projects. Service Management comments default to **Internal note**. Choose **Reply to customer** for a public reply.

## Jujutsu repositories

T3 Code supports [Jujutsu](https://jj-vcs.github.io/jj/) repositories colocated with Git. Install Jujutsu 0.46.0 or newer on the machine running the T3 Code server, including the remote machine when using a remote environment. Git is still required for the shared object store and diff rendering.

jj manages changes, bookmarks and workspaces. Hosting integrations use the colocated Git store and the same accounts, tokens and writing settings as Git projects. Adding or cloning a project does not automatically convert a Git repository to jj.

Terms follow the repository: bookmarks instead of branches, workspaces instead of worktrees, changes instead of commits. New isolated thread environments use jj workspaces, with the same submodule initialization settings as Git worktrees. Existing Git worktrees remain Git checkouts. Idle jj workspaces follow the same cleanup settings as Git worktrees, but are kept, with an explanation, while they hold uncommitted tracked edits, a description, conflicts, or commits not on a bookmark. **Uncommitted changes** also keeps untracked files but deletes ignored files, including `.env`. **Any local files** keeps ignored files except `node_modules`; **Edited tracked files** allows untracked and ignored files to be removed, like Git cleanup. These files remain intact until jj successfully forgets the workspace. Stale workspaces and workspaces where jj is unavailable are kept without updating their files. Cleanup never moves your local bookmarks.

Checkpoints snapshot the working-copy change without committing it or moving bookmarks. Restoring a turn restores the full saved workspace, not just the files shown in its diff. `jj undo` undoes an ordinary restore; if a restore had to recover a checkpoint jj no longer knew about, find that restore in `jj op log` to undo it.

### Detecting the version control system

T3 Code uses the nearest `.jj` or `.git` marker, resolving symlinks first. When both are at the same root, jj takes precedence. A nearer Git checkout inside a jj repository still uses Git.

If jj is not found on the server’s PATH, is older than 0.46.0, or cannot run, a colocated repository uses Git instead and shows a notice explaining why. Colocated Git has a detached HEAD: commits won't be on a branch; push needs a branch. Detection notices server executable path or modification-time changes automatically and rechecks successful probes at least every five minutes. **Settings → Source Control → Rescan** refreshes immediately. **New project** and cloning still create Git repositories.

An existing `.t3code/vcs.json` preference is honored: `{"vcs":{"kind":"git"}}` selects Git without a notice, `"jj"` selects jj without automatic fallback, and `"unknown"` or an omitted kind uses automatic detection and fallback. Explicit driver requests take precedence. In a colocated repository, jj automatically tracks this file, so the preference will be included in pushes unless you explicitly exclude it.

If you run `jj git init --colocate` inside a Git linked worktree, T3 Code keeps using Git there and shows a notice that jj in linked Git worktrees is unsupported. If the repository explicitly prefers jj, source control actions are refused with that explanation instead.

For a non-colocated jj repository, the unsupported reason explains the colocation requirement first. If jj is also missing, it additionally reports that Jujutsu was not found on the server’s PATH and asks you to install jj and rescan.

### Commit, push and pull

Committing runs `jj commit`, using your typed message first, then an existing change description, and generating one only when both are empty. A new bookmark uses the same selected text. T3 Code selects the workspace's bookmark, or the nearest bookmarked descendant or ancestor of `@` in an ordinary workspace. Editing in the middle of a feature stack pushes its feature bookmark without rewinding the descendant tip or moving `main`. If the agent already committed the work and `@` is empty, T3 Code can advance the bookmark without creating another empty commit.

Pull fetches the remote and refuses when the selected bookmark has unpublished commits. It rebases the existing working-copy change and its unbookmarked descendants onto that bookmark, keeping descriptions and edits, including dirty files. Automatic pull doesn't apply to Jujutsu repositories; use **Pull**.

### What is different under Jujutsu

- **Git hooks do not run** for commits made through T3 Code. Hooks that read the Git index, such as
  `lint-staged` or a staged-diff format check, see nothing under Jujutsu, so T3 Code skips them
  rather than reporting a hook run that did nothing. Run them yourself if you depend on them.
- A change with conflicts cannot be committed or pushed until you resolve it, and its diff shows one side of each
  conflicted file rather than the markers on disk.
- Jujutsu refuses to snapshot a new file above `snapshot.max-new-file-size`, 1 MiB by default. That
  file is outside checkpoints, so reverting a turn leaves it on disk. Raise the limit in your own
  Jujutsu config if you want those files tracked.
- A repository without a reachable colocated Git store remains unsupported. Source control actions are disabled with the reason, and checkpoints are skipped. Use a Git-colocated repository.

## Troubleshooting

- **Background fetch or start from origin cannot authenticate, but `git fetch` works**: These fetches never prompt, so T3 Code clears `GIT_ASKPASS` for them. For a noninteractive helper, set both `GIT_ASKPASS` to the helper path and `T3CODE_GIT_PRESERVE_ASKPASS=1` on the host, then restart. This preserves only Git’s helper. SSH prompts and interactive Git Credential Manager dialogs stay disabled, including on Windows. See [service.env](./background-service.md#configure-the-service-environment).
- **Fork PR badge missing**: Set upstream with `git branch --set-upstream-to=<remote>/<branch>`.
