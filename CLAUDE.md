# CLAUDE.md

How to work in this repository. Do not record progress, development notes, or architecture here.

## Before you start

1. Check that the skills below are available. If any are missing, stop and guide the user through the installation.
2. Read `docs/progress.md` for the current state and the next step.
3. Read `docs/spec/SPEC.md` before changing behavior.

## Required skills

Development here relies on [agent-skills](https://github.com/addyosmani/agent-skills). In Claude Code, ask the user to run:

```
/plugin marketplace add addyosmani/agent-skills
/plugin install agent-skills@addy-agent-skills
```

For other agents: `npx skills add addyosmani/agent-skills`

| Skill                         | Use it for                                |
| ----------------------------- | ----------------------------------------- |
| `interview-me`                | Clarifying an underspecified request      |
| `spec-driven-development`     | Writing or changing the spec              |
| `planning-and-task-breakdown` | Turning an approved spec into tasks       |
| `incremental-implementation`  | Implementing one verified slice at a time |
| `test-driven-development`     | Adding or changing behavior               |
| `documentation-and-adrs`      | Keeping documents in step with the code   |

`bmw-workflow` (branches and PRs) is bundled in this repository. Changing the shared part of the installer also needs the `bootstrap-ci-builder` plugin from the `nekono-dev/claude-plugins` marketplace.

## Workflow

Invoke the skill for each phase, in this order. Do not write these documents without it. Follow the skill's content and gates, but save to the paths below instead of the skill's defaults.

| Phase        | Skill                                                   | Output                                                         |
| ------------ | ------------------------------------------------------- | -------------------------------------------------------------- |
| 1. Clarify   | `interview-me`                                          | `docs/intent/<topic>.md`                                       |
| 2. Specify   | `spec-driven-development`                               | `docs/spec/SPEC.md`, and `docs/architecture.md` for the design |
| 3. Plan      | `planning-and-task-breakdown`                           | `docs/spec/plan.md`, and tasks in `docs/progress.md`           |
| 4. Implement | `incremental-implementation`, `test-driven-development` | Code, tests, and matching documents                            |

- Stop at the end of each phase and wait for the user's explicit approval. An answer to one question is not approval of the whole document.
- After a spec has shipped, write each follow-up change as `docs/spec/SPEC-<change>.md`.
- Make changes on a branch, following `bmw-workflow`. Never commit to `main`.
- Resolve unknowns by testing or asking, not by guessing.
- Update the matching document in the same change, then update `docs/progress.md`.

Write documents, comments, and messages in Japanese. This file and `AGENTS.md` are in English.

## Where things are written

| Document               | Content                                                              |
| ---------------------- | -------------------------------------------------------------------- |
| `README.md`            | Introduction for users                                               |
| `docs/usage.md`        | Installation and operation                                           |
| `docs/architecture.md` | Structure, mechanisms, and design reasons                            |
| `docs/development.md`  | Setup, commands, tests, and conventions                              |
| `docs/spec/`           | What to build, how completion is judged, and the implementation plan |
| `docs/progress.md`     | Current state, task list, and open issues                            |
| `docs/intent/`         | Confirmed intent behind the work                                     |
