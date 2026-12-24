# custom-harness

## Sandbox support

The agent's commands run in [`@anthropic-ai/sandbox-runtime`](https://www.npmjs.com/package/@anthropic-ai/sandbox-runtime). Each command gets its own file rules, built from its workspace folder.

### Known issue: commands don't work on Windows

On Windows, the library's default backend rejects per-command write rules, so every agent command fails with an error. File access there is fixed when the sandbox starts and applies to the whole process.

Possible fix: run one helper process per workspace, each starting its own sandbox with that workspace as its writable folder.
