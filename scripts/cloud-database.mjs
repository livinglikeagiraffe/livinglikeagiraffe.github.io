// The cloud studio's database as the operator's scripts reach it.
import { execFileSync } from 'node:child_process'

export const DATABASE = 'giraffe-studio'
export const BUCKET = 'giraffe-files'

export const wrangler = (...args) =>
  execFileSync('npx', ['--yes', 'wrangler@4.167.0', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
export const quote = (value) => "'" + String(value).replaceAll("'", "''") + "'"
export const rows = (sql) =>
  JSON.parse(
    wrangler('d1', 'execute', DATABASE, '--remote', '--json', '--command', sql),
  )[0].results
/** Statements that store `bytes` under `name`, small enough for one each. */
export function fileStatements(name, bytes) {
  const statements = []
  for (let start = 0, part = 0; start < bytes.length; start += 48000, part++)
    statements.push(
      'INSERT OR IGNORE INTO files VALUES (' +
        [name, part, bytes.subarray(start, start + 48000).toString('base64')]
          .map(quote)
          .join(',') +
        ');',
    )
  return statements
}
