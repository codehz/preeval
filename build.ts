import { mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = import.meta.dir
const outdir = join(root, 'dist')
const entrypoints = ['index', 'vite', 'rollup', 'rolldown', 'esbuild', 'bun'].map((name) =>
  join(root, 'src', `${name}.ts`),
)

const result = await Bun.build({
  entrypoints,
  target: 'node',
  format: 'esm',
  splitting: true,
  packages: 'external',
  dts: true,
})

rmSync(outdir, { recursive: true, force: true })
for (const output of result.outputs) {
  if (output.kind === 'aot-source') continue
  const dest = join(outdir, output.path)
  mkdirSync(dirname(dest), { recursive: true })
  await Bun.write(dest, output)
}
