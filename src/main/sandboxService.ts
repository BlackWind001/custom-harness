import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { SandboxManager } from '@anthropic-ai/sandbox-runtime'
import {
  assertValidWorkdir,
  buildBaseConfig,
  buildFilesystemRules,
  filterSandboxEnv,
} from './sandboxConfig'

const DEFAULT_COMMAND_TIMEOUT_MS = 30_000
const MIN_COMMAND_TIMEOUT_MS = 1_000
const MAX_COMMAND_TIMEOUT_MS = 120_000
const MAX_STREAM_BYTES = 64 * 1024
const KILL_GRACE_PERIOD_MS = 2_000
const TRUNCATION_NOTICE = '\n...[output truncated]'

type SandboxManagerInstance = typeof SandboxManager

export type RunSandboxedBashOptions = {
  /** Folder the command runs in and can write to. */
  workdir: string
  command: string
  timeoutMs?: number
  abortSignal?: AbortSignal
}

export type SandboxedBashResult = {
  exitCode: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  timedOut: boolean
}

type RunProcessOptions = {
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
  abortSignal?: AbortSignal
}

let initializationPromise: Promise<SandboxManagerInstance> | null = null
let shuttingDown = false
const runningChildren = new Set<ChildProcess>()

function assertNotShuttingDown(): void {
  if (shuttingDown) throw new Error('The sandbox is shutting down.')
}

/** Starts the sandbox if it isn't running yet. Throws if it cannot start on this system. */
export async function ensureSandboxManager(): Promise<SandboxManagerInstance> {
  assertNotShuttingDown()
  initializationPromise ??= startSandbox().catch((err: unknown) => {
    initializationPromise = null
    throw err
  })
  return initializationPromise
}

async function startSandbox(): Promise<SandboxManagerInstance> {
  const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime')
  if (!SandboxManager.isSupportedPlatform()) {
    throw new Error(`Anthropic Sandbox Runtime does not support platform "${process.platform}".`)
  }
  await SandboxManager.initialize(buildBaseConfig(), undefined, true)
  return SandboxManager
}

function clampTimeoutMs(timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS): number {
  return Math.min(MAX_COMMAND_TIMEOUT_MS, Math.max(MIN_COMMAND_TIMEOUT_MS, Math.trunc(timeoutMs)))
}

/**
 * Signals the child and everything it started. Works after the child itself has
 * exited, since background processes stay in its process group.
 */
function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  if (process.platform === 'win32') {
    child.kill(signal)
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {
    child.kill(signal) // the group is already gone; a no-op if the child is too
  }
}

function createCappedCollector(maxBytes: number): {
  append: (chunk: Buffer) => void
  toString: () => string
} {
  const chunks: Buffer[] = []
  let collectedBytes = 0
  let truncated = false

  return {
    append(chunk: Buffer): void {
      if (truncated) return
      const remaining = maxBytes - collectedBytes
      if (chunk.byteLength <= remaining) {
        chunks.push(chunk)
        collectedBytes += chunk.byteLength
      } else {
        if (remaining > 0) {
          chunks.push(chunk.subarray(0, remaining))
          collectedBytes += remaining
        }
        truncated = true
      }
    },
    toString(): string {
      const text = Buffer.concat(chunks).toString('utf8')
      return truncated ? text + TRUNCATION_NOTICE : text
    },
  }
}

/**
 * Runs a process to completion with a timeout and capped output. Background
 * processes it leaves behind are killed when it exits.
 */
function runProcess(
  executable: string,
  args: string[],
  { cwd, env, timeoutMs, abortSignal }: RunProcessOptions,
): Promise<SandboxedBashResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(executable, args, {
      shell: false,
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32', // gives the child its own process group
    })
    runningChildren.add(child)

    const stdout = createCappedCollector(MAX_STREAM_BYTES)
    const stderr = createCappedCollector(MAX_STREAM_BYTES)
    child.stdout.on('data', stdout.append)
    child.stderr.on('data', stderr.append)

    let timedOut = false
    let forceStopTimer: NodeJS.Timeout | undefined

    // Stops the process group with `signal`, then by force if output is still open
    // after the grace period.
    const stop = (signal: NodeJS.Signals): void => {
      killProcessGroup(child, signal)
      clearTimeout(forceStopTimer)
      forceStopTimer = setTimeout(() => {
        killProcessGroup(child, 'SIGKILL')
        // A process that left the group can still hold the pipes open, which would
        // keep `close` from ever firing.
        child.stdout.destroy()
        child.stderr.destroy()
      }, KILL_GRACE_PERIOD_MS)
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true
      stop('SIGTERM')
    }, timeoutMs)
    const onAbort = (): void => stop('SIGTERM')
    abortSignal?.addEventListener('abort', onAbort, { once: true })

    const cleanup = (): void => {
      clearTimeout(timeoutTimer)
      clearTimeout(forceStopTimer)
      abortSignal?.removeEventListener('abort', onAbort)
      runningChildren.delete(child)
    }

    child.once('exit', () => {
      clearTimeout(timeoutTimer)
      stop('SIGKILL')
    })

    child.once('error', (err) => {
      cleanup()
      rejectPromise(err)
    })

    child.once('close', (exitCode, signal) => {
      cleanup()
      if (abortSignal?.aborted) {
        rejectPromise(abortSignal.reason)
        return
      }
      resolvePromise({
        exitCode,
        signal,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        timedOut,
      })
    })
  })
}

/**
 * Executes a shell command inside Anthropic's OS-level sandbox runtime.
 * Fails closed if the sandbox cannot be initialized on the current system.
 */
export async function runSandboxedBashCommand({
  workdir,
  command,
  timeoutMs,
  abortSignal,
}: RunSandboxedBashOptions): Promise<SandboxedBashResult> {
  if (command.trim() === '') {
    return { exitCode: 0, signal: null, stdout: '', stderr: '', timedOut: false }
  }
  abortSignal?.throwIfAborted()
  assertValidWorkdir(workdir)

  const sandboxManager = await ensureSandboxManager()
  // 128-bit random id (22 ASCII base64url chars) as required by SRT for per-command attribution.
  const commandId = randomBytes(16).toString('base64url')

  const { argv, env } = await sandboxManager.wrapWithSandboxArgv(
    command,
    undefined,
    { filesystem: buildFilesystemRules(workdir) },
    abortSignal,
    workdir,
    { commandId, commandText: command },
  )

  let result: SandboxedBashResult
  try {
    const [executable, ...args] = argv
    if (!executable) throw new Error('Sandbox runtime returned an empty command vector.')

    // Either may have happened while the command was being wrapped.
    assertNotShuttingDown()
    abortSignal?.throwIfAborted()

    result = await runProcess(executable, args, {
      cwd: workdir,
      env: filterSandboxEnv(env),
      timeoutMs: clampTimeoutMs(timeoutMs),
      abortSignal,
    })
  } finally {
    sandboxManager.cleanupAfterCommand()
  }

  return {
    ...result,
    stderr: sandboxManager.annotateStderrWithSandboxFailures(commandId, result.stderr),
  }
}

/** Kills running commands, refuses new ones, and tears down the sandbox. Call on app exit. */
export async function shutdownSandbox(): Promise<void> {
  shuttingDown = true
  for (const child of runningChildren) killProcessGroup(child, 'SIGKILL')

  try {
    const sandboxManager = await initializationPromise
    await sandboxManager?.reset()
  } catch (err) {
    console.error('[sandbox] Error while shutting down sandbox runtime', err)
  }
}
