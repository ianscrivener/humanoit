# Issue and pull request triage

Labels help contributors find bugs, features and pending work without changing
the project's review or release rules. GitHub's labels are repository-specific;
maintainers can apply this optional convention without any new service,
permissions for workflows, or GitHub Actions runs.

## Change type

Use the repository's existing labels first:

| Label | Use |
| --- | --- |
| `bug` | A reproducible defect or regression, including its repair PR. |
| `enhancement` | A new capability, behavior or content preset. |
| `documentation` | Guides and explanatory changes. |
| `question` | An unresolved usage or design question. |
| `help wanted` | A maintainer welcomes assistance on a specific task. |

For infrastructure or test-only work, an optional `type: maintenance` or
`type: test` label can distinguish it from a product feature. The bug and
feature issue forms apply their existing type labels on submission.

## Current status

Review status is separate from the type of work. A draft or a clean merge
state is not approval. GitHub's native draft, review, and merge-conflict
indicators remain authoritative; the following labels are optional summaries
when useful for filtering.

| Label | Meaning |
| --- | --- |
| `status: needs triage` | Scope, reproduction or owner has not been established. |
| `status: in progress` | A contributor is working on a specific fix or proposal. |
| `status: needs information` | A specific input, reproduction or reporter response is missing. |
| `status: needs changes` | A review or test has identified concrete work to address. |
| `status: conflicts` | GitHub reports a merge conflict on the current head. |
| `status: validation` | Implementation exists; named tests or a native acceptance check remain. |
| `status: ready for review` | The author supplied the current diff and test evidence for review; not an approval. |

Keep the type label and update the old status when the evidence changes.
Keep genuine incompatible status labels separate from a mere CI availability
problem. Do not designate a PR as approved just because it is mergeable.

## Maintainer adoption

The predefined `bug` and `enhancement` labels can be applied immediately.
New optional labels can be created in **Issues → Labels** if desired; choose
colors that remain distinct in the repository's theme. For example, on a
maintainer-authenticated GitHub CLI:

```sh
gh label create "type: maintenance" --repo azakhary/humanoit --color "5319E7" --description "Build, tooling or maintenance"
gh label create "status: needs triage" --repo azakhary/humanoit --color "FBCA04" --description "Needs current scope or reproduction"
gh label create "status: needs information" --repo azakhary/humanoit --color "D876E3" --description "Specific input or reporter response needed"
gh label create "status: needs changes" --repo azakhary/humanoit --color "D93F0B" --description "Review or test identified changes"
gh label create "status: conflicts" --repo azakhary/humanoit --color "D93F0B" --description "Current merge conflict"
gh label create "status: validation" --repo azakhary/humanoit --color "1D76DB" --description "Named verification still needed"
gh label create "status: in progress" --repo azakhary/humanoit --color "1D76DB" --description "Contributor actively working"
gh label create "status: ready for review" --repo azakhary/humanoit --color "0E8A16" --description "Current evidence ready for review"
gh label create "type: test" --repo azakhary/humanoit --color "5319E7" --description "Test-only work"
```

Create only labels that do not exist; never overwrite an existing label's
meaning or color. Refresh the open issue and PR lists, then apply the requested
labels case by case using GitHub's UI or `gh issue edit` / `gh pr edit`.
An example type-only edit is `gh issue edit 185 --repo azakhary/humanoit
--add-label bug`. Verify the item is still open and the current evidence
supports the label before making any edit.

No automation applies labels to another contributor's work, closes entries,
requests reviews, changes permissions, or merges anything. Security reports
still use the private reporting process described in [SECURITY.md](../SECURITY.md).
