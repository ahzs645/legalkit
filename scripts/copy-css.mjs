import { copyFile } from 'node:fs/promises'

await Promise.all([
  copyFile(new URL('../src/contract-react.css', import.meta.url), new URL('../dist/contract.css', import.meta.url)),
  copyFile(new URL('../src/site-evidence.css', import.meta.url), new URL('../dist/site-evidence.css', import.meta.url)),
])
