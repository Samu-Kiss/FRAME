// Process lifecycle shared by the API (server.ts) and the standalone export
// worker (worker.ts): crash logging + one graceful shutdown path.

export interface ShutdownStep {
  name: string
  close: () => Promise<unknown> | unknown
}

export interface LifecycleOptions {
  /** Log prefix, e.g. "api" or "export-worker". */
  name: string
  /** Closed in order on SIGINT/SIGTERM (or a fatal error). */
  steps: () => ShutdownStep[]
  /** Hard deadline before forcing exit (default 25 s — under most platforms' 30 s kill). */
  forceExitMs?: number
}

/**
 * Registers unhandledRejection / uncaughtException loggers and a single
 * graceful shutdown for SIGINT/SIGTERM. Returns the shutdown function.
 *
 * - unhandledRejection: logged; the process keeps serving.
 * - uncaughtException: logged, then a graceful shutdown with exit code 1
 *   (process state is undefined after one).
 */
export function installLifecycle(opts: LifecycleOptions): (reason: string, exitCode?: number) => Promise<void> {
  const tag = `[${opts.name}]`
  let shuttingDown: Promise<void> | null = null

  const shutdown = (reason: string, exitCode = 0): Promise<void> => {
    if (shuttingDown) return shuttingDown
    console.log(`${tag} ${reason} — shutting down gracefully…`)
    const force = setTimeout(() => {
      console.error(`${tag} shutdown timed out after ${opts.forceExitMs ?? 25_000}ms — forcing exit`)
      process.exit(exitCode || 1)
    }, opts.forceExitMs ?? 25_000)
    force.unref()

    shuttingDown = (async () => {
      for (const step of opts.steps()) {
        try {
          await step.close()
        } catch (err) {
          console.error(`${tag} error while closing ${step.name}:`, err)
        }
      }
      clearTimeout(force)
      process.exit(exitCode)
    })()
    return shuttingDown
  }

  process.on("unhandledRejection", (reason) => {
    console.error(`${tag} unhandled promise rejection:`, reason)
  })
  process.on("uncaughtException", (err) => {
    console.error(`${tag} uncaught exception:`, err)
    void shutdown("uncaughtException", 1)
  })
  process.once("SIGINT", () => void shutdown("SIGINT"))
  process.once("SIGTERM", () => void shutdown("SIGTERM"))

  return shutdown
}
