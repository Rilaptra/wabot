# Wabot Repository Rules

## Edits with `rpatch`

- **ALWAYS use `rpatch` (`apply_patch` MCP tool or `rpatch` CLI) for code and documentation edits** in `wabot`, batching related changes into a single atomic patch call with `cwd` set to the `wabot` workspace root.

## Automatic Release with `rship`

- **ALWAYS release changes immediately after verification using `rship`** instead of manual `git commit` or `git push`:
  - Run `rship release --cwd="c:\SHEVA\Project\wabot" --yes`
- `rship release` automatically handles formatting (`bun fmt`), typechecking (`bun check`), AI SemVer version bumping (`package.json`), `CHANGELOG.md` & `.rship/release-notes.md` updates, commit creation, tagging, and pushing to `origin`.
- **Exception:** Skip `rship release` only if the user explicitly asks to keep changes local/unreleased, or inside isolated temporary worktrees before merging back to `main`.
