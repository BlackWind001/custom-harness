import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, parse, resolve } from 'node:path'
import type { FilesystemPathEntry, SandboxRuntimeConfig } from '@anthropic-ai/sandbox-runtime'
import { app } from 'electron'

const SECRET_PATHS = [
  '~/.ssh',
  '~/.aws',
  '~/.gnupg',
  '~/.config/gcloud',
  '~/.config/gh',
  '~/.git-credentials',
  '~/.netrc',
  '~/.npmrc',
]

/**
 * Files in the workdir that can run code outside the sandbox later. The runtime
 * protects the same list, but only under `process.cwd()`.
 */
const PROTECTED_WORKDIR_PATHS = [
  '.git/hooks',
  '.git/config',
  '.gitconfig',
  '.gitmodules',
  '.bashrc',
  '.bash_profile',
  '.zshrc',
  '.zprofile',
  '.profile',
  '.ripgreprc',
  '.mcp.json',
  '.vscode',
  '.idea',
  '.claude/commands',
  '.claude/agents',
]

/** The only host environment variables sandboxed commands inherit. */
const ALLOWED_ENV_VARS = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TZ',
]

/**
 * The folder commands run in when no workspace is open. Not the launch folder: in dev
 * that is this repo, whose code runs outside the sandbox.
 */
export function getDefaultWorkspace(): string {
  const workspace = join(app.getPath('userData'), 'workspace')
  mkdirSync(workspace, { recursive: true })
  return workspace
}

/** Checks a folder before commands are given write access to it. */
export function assertValidWorkdir(workdir: string): void {
  if (!isAbsolute(workdir)) {
    throw new Error(`The workspace folder must be an absolute path: ${workdir}`)
  }
  if (!existsSync(workdir) || !statSync(workdir).isDirectory()) {
    throw new Error(`The workspace folder does not exist or is not a directory: ${workdir}`)
  }
  const realPath = realpathSync(workdir)
  if (parse(realPath).root === realPath) {
    throw new Error(`The workspace folder cannot be the filesystem root (${workdir}).`)
  }
}

function parseAllowedDomainsEnv(): string[] {
  return (process.env.SANDBOX_ALLOWED_DOMAINS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

/** Resolves the writable temp directories, creating the one the runtime sets as `TMPDIR`. */
function prepareTempDirs(): string[] {
  if (process.platform === 'win32') return [tmpdir()]
  mkdirSync('/tmp/claude', { recursive: true })
  // On macOS `/tmp` is a symlink, and the sandbox only matches real paths.
  return [realpathSync(tmpdir()), realpathSync('/tmp')]
}

/**
 * Rules shared by every command, set once when the sandbox starts. Grants no workspace
 * write access; that comes from `buildFilesystemRules`.
 */
export function buildBaseConfig(): SandboxRuntimeConfig {
  return {
    network: {
      allowedDomains: parseAllowedDomainsEnv(),
      deniedDomains: [],
    },
    filesystem: {
      denyRead: SECRET_PATHS,
      allowRead: [],
      allowWrite: [],
      denyWrite: [],
    },
    credentials: {
      envVars: [{ name: 'ANTHROPIC_API_KEY', mode: 'deny' }],
    },
  }
}

/** File rules for one command running in `workdir`. Replaces the base file rules. */
export function buildFilesystemRules(workdir: string): SandboxRuntimeConfig['filesystem'] {
  const literal = (path: string): FilesystemPathEntry => ({ path, literal: true })
  const envDirs = [...new Set([workdir, resolve(app.getAppPath())])]
  const envFiles = envDirs.map((dir) => literal(join(dir, '.env')))
  // ponytail: a directory name containing glob characters breaks this pattern; the
  // runtime has no way to escape them.
  const envVariants = envDirs.map((dir) => join(dir, '.env.*'))

  return {
    denyRead: [...SECRET_PATHS, ...envFiles, ...envVariants],
    allowRead: [],
    allowWrite: [...new Set([workdir, ...prepareTempDirs()])],
    denyWrite: [
      ...envFiles,
      ...PROTECTED_WORKDIR_PATHS.map((path) => literal(join(workdir, path))),
    ],
  }
}

/** Drops every host variable not in `ALLOWED_ENV_VARS`, so secrets don't reach commands. */
export function filterSandboxEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // On Windows this env is for the sandbox launcher; commands already get a fresh one.
  if (process.platform === 'win32') return env
  return Object.fromEntries(ALLOWED_ENV_VARS.map((name) => [name, env[name]]))
}
