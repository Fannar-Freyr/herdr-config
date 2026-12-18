# Herdr ideas

## Unified work dashboard

Group Jira tickets, worktrees, PRs, CI, agents, dev servers and changes in a
dedicated tab. Jump directly to the related space, review or server.

## Copilot and Pi integration

Share an agent interface for Ctrl+G, session identification and resume, file
activity, Mission TUI and read-only Tourist reviews. Leave Pi usage reporting
to OpenRouter.

## Start work from a Jira ticket

Extend Jira Sprint's existing **New worktree** action with a **Start work**
workflow:

1. Suggest an editable branch name from the ticket key and title.
2. Create a worktree from the latest remote default branch.
3. Open a Herdr space and apply the dev profile.
4. Show the ticket details beside the workspace.
5. Draft an editable agent prompt with the description, acceptance criteria
   and relevant recent comments. Wait for the user to review and send it.
6. Optionally start the dev server.

## While you were away

Compare the last visit with current PRs, review requests, comments, CI,
Jira tickets and worktrees. Link each change to its source.

## Worktree lifecycle manager

List all worktrees, including those without spaces. Show changes, PR status,
age, disk use and distance behind the default branch. Offer open, inspect
and explicitly confirmed removal actions.

## Search across everything

Extend the existing palette with prefixes for commands, agents, Jira tickets,
PRs, files, spaces, worktrees and keybindings. Keep ordinary search intact.

## Prompt library

Manage reusable Ctrl+G templates with branch, repository, ticket, PR and file
placeholders. Insert the expanded text for editing, never automatic submission.

## Diagnostics and health panel

Show dependency and configuration issues, integration health, refresh times,
watcher status, recent errors and upstream mod versions in one view.
