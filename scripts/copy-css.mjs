import { copyFile } from 'node:fs/promises'

await copyFile(new URL('../src/contract-react.css', import.meta.url), new URL('../dist/contract.css', import.meta.url))
