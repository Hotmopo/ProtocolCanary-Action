# Reusable Protocol Canary workflow

`.github/workflows/reusable-canary-check.yml` wraps
[`StellarCanary/ProtocolCanary-Action`](../action.yml) in a maintained
reusable workflow, so a repository can standardise its compatibility check
with a single `uses:` declaration instead of repeating the checkout, input
mapping and verdict logic in every workflow.

The workflow is read-only by contract: `permissions: contents: read` is
declared at the top level and on the job, so a caller can never grant it
write access through inputs. It is not configurable, and no step pushes,
comments, or modifies the caller's repository.

## Availability: ships with the v2 line (#840)

This workflow was added on `main` in #366, after the last published release.
**No published tag contains it yet.** `v1` and `v0.1.1` point at the
2026-09-03 release commit, which has no `reusable-canary-check.yml`, so
calling the workflow at `@v1` fails to resolve. The workflow
first ships with the v2 Action line ("v2 (prepared)" in the README's
[engine defaults table](../README.md#engine-defaults-and-compatibility-status)),
so every example below calls it at `@v2` or an exact `v2.x.y` tag. Those refs
resolve only once v2 is published.

Do not call it from a branch or an unstamped `main` commit in the meantime.
On `main` its Action reference is the `@v1` stamp template (see
[What your pin guarantees](#what-your-pin-guarantees-457)), and the `v1`
Action (`v0.1.1`) does not accept `fixtures-pack-version`, `fail-on-warning`,
`baseline-report` or `github-token`, which this workflow forwards.

## Usage

```yaml
name: Stellar Compatibility

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  canary:
    uses: StellarCanary/ProtocolCanary-Action/.github/workflows/reusable-canary-check.yml@v2
    with:
      protocol: 28
      fixtures-version: v1.2.0
```

Pin the `uses:` ref to the major tag (`@v2`), an exact release tag
(`@v2.0.0`), or a stamped release commit SHA. A reusable workflow
cannot be called with `uses: ./...` from another repository, and a caller's
`permissions` can only narrow, never widen, the workflow's own
`contents: read`.

### What your pin guarantees (#457)

The Action reference *inside* `reusable-canary-check.yml` is fixed text — a
`uses:` value cannot contain an expression — so on `main` it reads
`uses: StellarCanary/ProtocolCanary-Action@v1`, the **stamp template**. The
release workflow stamps it: for every release tag it creates a **stamped
commit** whose workflow file refers to the Action at that release's own
commit SHA (a literal 40-hex value, marked `# release-stamp: <tag>`), then
moves the release tag — and the line's floating major tag (`v2` for this
workflow) — to that stamped commit.

| You call the workflow at | The Action that runs |
|---|---|
| an exact release tag (`@v2.0.0`) | the commit that release shipped: the stamped workflow file contains that release's SHA as literal text, so the guarantee is readable off the ref you pinned |
| the stamped commit's own SHA | the same, read directly from the workflow file at that SHA |
| `@v2` (floating) | whatever release `v2` points at when the job runs — reproducible only if you pin to an exact tag or SHA |
| a branch (`main`) or an unstamped commit | the `@v1` stamp template, which resolves to the `v1` Action (today `v0.1.1`). That release predates this workflow and lacks four of the inputs it forwards, so do not call it this way (see [Availability](#availability-ships-with-the-v2-line-840)). |

Notes on the model:

- Nothing in any `uses:` value is computed from a context, and no local
  `uses: ./...` path is used without checking out this repository at a known
  ref.
- The stamped commit is not on `main`'s branch history — only the release
  tags point at it. The workflow file changes there and nothing else, so the
  stamped commit runs the exact code the release verified.
- Re-running a release is idempotent: a workflow already carrying its
  `# release-stamp:` marker is never stamped again, so moving the tag cannot
  loop.
- Stamping happens only in the release job, which holds `contents: write`
  for exactly that tag push. The reusable workflow itself — and every caller
  of it — keeps `permissions: contents: read`.

Reusable workflows do not accept `runs-on`, `environment`, or job-level
`timeout-minutes` overrides from the caller. The job runs on
`ubuntu-latest` and relies on the runner's Cargo toolchain, exactly like the
single-step Action (see the README's
[Installation & integrity](../README.md#installation--integrity) section).

## Inputs

Every input is optional (`required: false` in `workflow_call.inputs`).

| Input | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `project-root` | string | no | `.` | Project root relative to the caller's workspace. The workflow looks for `<project-root>/.stellar-canary.toml` and uses `<project-root>/fixtures` as `fixtures-dir`. |
| `protocol` | number | no | `28` | Target Stellar protocol version, forwarded as the Action's `protocol` input. |
| `fixtures-version` | string | no | `""` | Fixture-pack release tag, e.g. `v1.2.0`. Validated by the Action, but **not forwarded to the engine**: `stellar-canary` has no fixture-pack flag, so the run still reads `<project-root>/fixtures`. Check that pack out into `fixtures-dir` to pin it. |
| `fail-on-warning` | boolean | no | `false` | Forwarded directly to the Action's `fail-on-warning` input (`--fail-on-warning` on Protocol-Canary v0.3.0+; older engine releases log a note instead). |
| `baseline-report` | string | no | `""` | Path to a previous report. The Action validates that the file exists and is a schemaVersion 1 report for the same target protocol; the engine's diff command is not released, so a supplied baseline leaves `diff-verdict` as `unavailable` and the run is not compared. |
| `version` | string | no | `0.2.0` | Protocol Canary version to install and run, without a leading `v` (for example `0.2.0`). This must match a real release tag on `StellarCanary/Protocol-Canary`. Reproducibility matters: this Action never tracks `main` or an unpinned "latest" build. Forwarded as the Action's `version` input. |
| `strict-integrity` | boolean | no | `false` | Fail the check when supported engines report warnings. Default `false` preserves the historical degrade-to-pinning behaviour. When `true`, source-built binaries are rejected if they have no applicable published release checksum. Forwarded as the Action's `strict-integrity` input. |

`config` is not an input: the workflow passes `<project-root>/.stellar-canary.toml`
only when that file exists, so a project without a configuration file keeps
the CLI's default lookup instead of failing an input validation check.

## Outputs

| Output | Meaning |
|---|---|
| `report-path` | Absolute path to the generated JSON report, or empty when the Action could not produce one (`status: execution-failed`). |
| `diff-verdict` | `not-requested` when `baseline-report` is empty, `unavailable` when a baseline was supplied (diffing is not available yet). |
| `exit-code` | `0` for a successful run, `1` when the Action step failed (including warnings promoted by `fail-on-warning` on supporting engines). |

Outputs are available even when the job fails, so a downstream job can react
with `needs.canary.outputs.exit-code`.

```yaml
jobs:
  canary:
    uses: StellarCanary/ProtocolCanary-Action/.github/workflows/reusable-canary-check.yml@v2
    with:
      fail-on-warning: true
```

## Reusable workflow vs single-step Action inputs

The workflow exposes a smaller, fixed interface and maps it onto the
Action's inputs. Inputs the workflow does not expose take the Action's own
defaults (for example the engine `version`).

| Reusable workflow | Single-step Action | How the workflow maps it |
|---|---|---|
| `project-root` | `config`, `fixtures-dir` | Passes `<project-root>/.stellar-canary.toml` as `config` (only when it exists) and `<project-root>/fixtures` as `fixtures-dir`. |
| — | `working-directory` | Not forwarded; see [Limitations](#limitations). |
| `protocol` | `protocol` | Forwarded unchanged. |
| `fixtures-version` | `fixtures-pack-version` | Renamed and forwarded. |
| `fail-on-warning` | `fail-on-warning` | Forwarded unchanged. |
| `baseline-report` | `baseline-report` | Forwarded unchanged. |
| `github-token` **secret** | `github-token` input | Forwarded as `secrets.github-token \|\| github.token`. |
| — | `upload-report`, `annotations` | Always `"true"`. |
| `version` | `version` | Forwarded unchanged. |
| `strict-integrity` | `strict-integrity` | Forwarded unchanged. |
| — | `network`, `rpc-url`, `timeout-minutes`, and the rest | Not exposed; the Action defaults apply. Use the single-step Action to set them. |

## Secrets

| Secret | Required | Meaning |
|---|---|---|
| `github-token` | no | Forwarded directly to the Action's `github-token` input to raise the GitHub REST rate limit while resolving the engine tag's commit. Defaults to the caller's `github.token`; the workflow never logs it. |

```yaml
jobs:
  canary:
    uses: StellarCanary/ProtocolCanary-Action/.github/workflows/reusable-canary-check.yml@v2
    secrets:
      github-token: ${{ secrets.CANARY_GITHUB_TOKEN }}
```

## Limitations

- `baseline-report` is validated by the Action (existence, report shape, and
  target protocol), but the current engine release has no `diff` command, so
  no regression verdict is produced. `fixtures-version` is validated but has
  no fixture-pack command to forward to. The workflow warns rather than
  silently pretending they applied.
- The reusable workflow and the single-step Action expose different inputs
  for choosing a project directory. The workflow accepts `project-root`,
  which scopes configuration and fixture discovery only: it selects
  `<project-root>/.stellar-canary.toml` and `<project-root>/fixtures`, and the
  workflow does not forward `working-directory` to the Action. The
  single-step Action separately accepts `working-directory`, which it
  forwards to the engine as `--project-root` (this needs an engine release
  that supports that flag). A project that needs the engine itself to run
  against a different root should use the single-step Action.
- The report artifact is uploaded as
  `stellar-protocol-canary-report`, the Action's stable artifact name. A
  caller running the workflow twice in one workflow run gets the Action's
  documented suffixed fallback name for the second artifact.

## Matrix checks

One verdict per protocol version, in a single job. Matrix legs of a reusable
workflow call are independent, so pin `fail-fast: false` to collect every
verdict instead of stopping at the first failure.

```yaml
name: Protocol matrix
on:
  pull_request:
permissions:
  contents: read
jobs:
  canary:
    strategy:
      fail-fast: false
      matrix:
        protocol: [27, 28]
    uses: StellarCanary/ProtocolCanary-Action/.github/workflows/reusable-canary-check.yml@v2
    with:
      protocol: ${{ matrix.protocol }}
```

A matrix fans the call out into one job per combination, so its outputs are
addressed per leg and cannot be consumed through a plain `needs:` reference.
Gate on the matrix result with job-level status checks, and reserve the
output-consuming pattern below for a single (non-matrix) call.

## Monorepo configurations

`project-root` scopes configuration and fixture discovery to one package, so a
monorepo can check every package that owns a `.stellar-canary.toml` with the
same declared contract. Listing the packages explicitly in the matrix keeps
the set reviewable; a generated `matrix.include` from a path-detection job
works the same way.

```yaml
name: Monorepo compatibility
on:
  pull_request:
permissions:
  contents: read
jobs:
  canary:
    strategy:
      fail-fast: false
      matrix:
        project:
          - packages/core
          - services/ledger
    uses: StellarCanary/ProtocolCanary-Action/.github/workflows/reusable-canary-check.yml@v2
    with:
      project-root: ${{ matrix.project }}
      protocol: 28
```

## PR gating patterns

The `exit-code` output survives a failed job, so a downstream job can react
without duplicating the verdict logic — the reusable workflow is called once
and the gate is expressed in plain job dependencies:

```yaml
name: Compatibility gate
on:
  pull_request:
  merge_group:
permissions:
  contents: read
jobs:
  canary:
    uses: StellarCanary/ProtocolCanary-Action/.github/workflows/reusable-canary-check.yml@v2
    with:
      fail-on-warning: true
  require-green:
    needs: canary
    runs-on: ubuntu-latest
    if: needs.canary.outputs.exit-code == '0'
    steps:
      - run: echo "Protocol Canary passed; the change is safe to merge."
```

For required status checks, pin the check to the `canary` job's name
(`Protocol Canary (28)`) rather than to the downstream job; `fail-on-warning`
already converts a `warning` verdict into a failed job, and the downstream
pattern is for reactions beyond blocking (summaries, notifications).

When a baseline comparison is requested (`baseline-report`), gate on
`diff-verdict` as well: while the engine's diff command is unreleased the
output is `unavailable`, and a policy that "the diff must show no regressions"
must not silently pass on that value.
