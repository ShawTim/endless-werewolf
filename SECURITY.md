# Security and privacy

## Reporting an issue

Use [GitHub private vulnerability reporting](https://github.com/ShawTim/endless-werewolf/security/advisories/new) if available. If it is disabled, ask the maintainer for a private contact channel without posting the report publicly. Include the version, a minimal synthetic reproduction and the expected visibility boundary. Never attach real credentials, transcripts, provider responses, or a private game directory.

The current 0.x preview is the maintenance target. Use a supported Node.js release. There is no long-term support or guaranteed response time.

## Trust boundaries

- Game code, players, policies, hooks, CLI commands, tools and event listeners run as trusted host code. This is **not a sandbox**. Only run plugins and `--image-cmd` programs you trust. Do not run arbitrary archives as programs.
- Give each seat its own player instance and unique provider label. Reserve `gm` for the omniscient inspector. Never use a player-selected ID to authorize `viewFor`, `workspace`, or a channel sender. Scope each handler to the authenticated seat. Server-side authorization is the host's responsibility.
- The plugin decides what appears in system prompts, visible messages, action schemas and tool results. Treat table talk, generated text and retrieved notes as untrusted data. Canaries and hidden-state comparisons test specific executions, not every possible disclosure.
- LLM providers and any summary service receive seat-specific inputs. Do not send real secrets or personal data. Use mock or scripted players for offline evaluation. Hooks, provider retries, elapsed time and external actions are not covered by an end-to-end determinism guarantee.
- Treat each checkpoint and cassette as trusted, private, plaintext data. A request digest is a drift check, not authentication. Do not restore untrusted files. Use private directories with restrictive permissions outside the repository and the web root.

## Sharing a game

Run experiments under `--out` in a separate private folder. Do not serve the repository root. Use `scripts/build_pages.py` with a fresh `--site-dir` and inspect its output before sharing. For public JSONL, use `spectate`, not `inspect --seat gm`. A projection cannot remove a secret already put in a public text field.

- **Classic:** share the validated `public_report.json`, not night choices or the raw log. Only the winning faction, not individual affiliations, is included.
- **TRPG:** review the chronicle, image prompts and generated images for unintended revelations. Do not publish GM dossiers or private hooks.
- **One Night:** the bundled `data/games/onenight_*` and full-reveal website records deliberately contain spoilers, including private game state and recorded decision details. The 2D page's gradual reveal is a UI feature, not access control. Do not publish One Night records unless all these details may be shared.
- **All modes:** exclude `.env`, `.npmrc`, private keys, `record.json`, `events.jsonl`, `cassette.jsonl`, notebooks and session snapshots from public archives. Review staged files and run `bash scripts/prepublish_check.sh` before publishing.
