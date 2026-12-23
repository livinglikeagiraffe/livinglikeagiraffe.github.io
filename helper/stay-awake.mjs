import { spawn } from 'node:child_process'

// Closing the lid still sleeps; an idle Mac does not while a job runs. On
// Windows the process that runs Blender asks for the same.
export function stayAwake() {
  if (process.platform !== 'darwin') return () => {}
  const child = spawn(
    '/usr/bin/caffeinate',
    ['-i', '-w', String(process.pid)],
    { stdio: 'ignore' },
  )
  child.on('error', () => {})
  return () => child.kill()
}
