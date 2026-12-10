# Agent Rules

## Git Workflow (HARD RULE)

**Development happens on `dev` branch (or feature branches), never directly on `main`.**

- All changes must be pushed to GitHub and merged to `main` via Pull Request
- PR requires review and CI tests to pass
- After merge, pull the updated remote `main` locally and rebase development branches onto it
- **NO git state-altering commands** (`commit`, `merge`, `reset`, `rebase`, `checkout` to switch branches, `push`, `stash`, etc.) unless explicitly requested or granted permission

## Current Branch Context

- `dev` = active development branch
- `main` = production branch (protected, only updated via PR merge)
- `ci` = CI branch used for testing

The user will explicitly tell you when to perform git operations.

## Drizzle Database Changes

- For versioned database schema changes, use the Drizzle generate workflow first, then apply the generated migration with the project's migration command. Do not hand-write migration SQL or skip generation.
