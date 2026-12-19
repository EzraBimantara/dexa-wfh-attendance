import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'

// Always compile a fresh test graph; never run stale emitted tests.
rmSync(new URL('../.test-dist', import.meta.url), { recursive: true, force: true })
const compile = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.test.json'], { stdio: 'inherit' })
if (compile.status !== 0) process.exit(compile.status ?? 1)
mkdirSync('.test-dist', { recursive: true })
writeFileSync('.test-dist/package.json', '{"type":"commonjs"}\n')
const tests = readdirSync('.test-dist/tests').filter(name => name.endsWith('.test.js')).map(name => `.test-dist/tests/${name}`)
const result = spawnSync(process.execPath, ['--test', ...tests], { stdio: 'inherit' })
process.exit(result.status ?? 1)
