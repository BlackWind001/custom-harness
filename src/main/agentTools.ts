import { tool } from 'ai'
import { z } from 'zod'
import { runSandboxedBashCommand } from './sandboxService'

const bashInputSchema = z.object({
  command: z.string().describe('The bash command line string to execute inside the sandbox.'),
  timeoutMs: z
    .number()
    .optional()
    .describe('Optional timeout in milliseconds (clamped between 1000 and 120000). Defaults to 30000.'),
})

/** Creates the agent's tool set, whose commands run sandboxed in `workdir`. */
export function createAgentTools(workdir: string) {
  return {
    bash: tool({
      description: [
        `Execute a bash command inside an OS-level sandbox (working directory: ${workdir}).`,
        'Each invocation runs in a fresh non-interactive shell; directory changes, shell variables and background processes do not persist across calls.',
        'Writes outside the workspace/temp directories, reads of sensitive credential files (such as ~/.ssh or .env), and unapproved outbound network requests are blocked by the sandbox and reported via <sandbox_violations> in stderr.',
      ].join(' '),
      inputSchema: bashInputSchema,
      execute: ({ command, timeoutMs }, { abortSignal }) =>
        runSandboxedBashCommand({ workdir, command, timeoutMs, abortSignal }),
    }),
  }
}
