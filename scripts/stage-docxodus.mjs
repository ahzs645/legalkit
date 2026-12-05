import { copyFile, cp, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [, , publicDirectory] = process.argv
if (!publicDirectory) throw new Error('Provide the public asset directory for the Word redline runtime.')

const runtime = import.meta.resolve('docxodus/core')
const assetRoot = fileURLToPath(new URL('wasm/_framework/', runtime))
const destination = resolve(publicDirectory, '_framework')
await mkdir(destination, { recursive: true })
await cp(assetRoot, destination, {
  recursive: true,
  filter: (path) => !path.endsWith('.br'),
})
await copyFile(new URL('../LICENSE', runtime), resolve(publicDirectory, 'LICENSE.txt'))
