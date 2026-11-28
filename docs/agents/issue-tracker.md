# Issue tracker: GitHub

Issues and PRDs for this repo live in GitHub Issues for
`lindsayjspencer/ai-coding-crash-course`. Use the `gh` CLI from the repo root,
where it can infer the repository from the Git remote.

## Conventions

- Create an issue with `gh issue create --title "..." --body-file <file>`.
- Read an issue with `gh issue view <number> --comments`. Use `--json` and
  `--jq` when filtering comments or fetching labels.
- List issues with `gh issue list --state open --json number,title,body,labels,comments`.
  Apply `--label`, `--state`, and `--jq` filters as needed.
- Comment with `gh issue comment <number> --body-file <file>`.
- Apply or remove labels with `gh issue edit <number> --add-label "..."` or
  `--remove-label "..."`.
- Close an issue with `gh issue close <number> --comment "..."`.

## Pull requests as a triage surface

**PRs as a request surface: no.**

When enabled, apply the same labels and states as for issues. Read PRs with
`gh pr view <number> --comments` and `gh pr diff <number>`. Use `gh pr list`
to find open PRs whose author association is `CONTRIBUTOR`,
`FIRST_TIME_CONTRIBUTOR`, or `NONE`. Use `gh pr comment`, `gh pr edit`, and
`gh pr close` for updates. For an ambiguous number, try `gh pr view` and
fall back to `gh issue view`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.

## Wayfinding operations

- Keep one map issue labelled `wayfinder:map` with Notes, Decisions-so-far,
  and Fog sections.
- Link tickets as GitHub sub-issues. If unavailable, list tickets in the
  map's task list and add `Part of #<map>` to each ticket. Label each ticket
  `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or
  `wayfinder:task`.
- Use GitHub issue dependencies to record blockers. Fetch the blocker's
  numeric database ID with `gh api repos/<owner>/<repo>/issues/<n> --jq .id`
  and pass it as `issue_id` to
  `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by`.
  If dependencies are unavailable, add `Blocked by: #<n>, #<n>` to the
  child issue body.
- Select the first open, unassigned child in map order with no open blockers.
  Check `issue_dependencies_summary.blocked_by` or the issues listed in the
  `Blocked by` line.
- Claim the ticket with `gh issue edit <number> --add-assignee @me` as the
  session's first write. To resolve it, comment with the outcome, close the
  issue, and add a short summary and link to the map's Decisions-so-far section.
