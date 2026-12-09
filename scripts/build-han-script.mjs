import { writeFile } from 'node:fs/promises'

const OPENCC_COMMIT = '5c764a5a886f46eb365656ed91a0410d7162fac6'
const SOURCE = `https://raw.githubusercontent.com/BYVoid/OpenCC/${OPENCC_COMMIT}/data/dictionary/TSCharacters.txt`

const text = await fetch(SOURCE).then(async (response) => {
  if (!response.ok) throw new Error(`OpenCC could not be read (${response.status})`)
  return response.text()
})

const pairs = []
for (const line of text.split('\n')) {
  if (line.startsWith('#') || line.trim() === '') continue
  const [character, readings] = line.split('\t')
  const simplified = readings?.trim().split(' ')
  if ([...character].length !== 1) continue
  if (simplified?.length !== 1 || [...simplified[0]].length !== 1) continue
  pairs.push([character, simplified[0]])
}

const header = `/**
 * OpenCC TSCharacters.txt at ${OPENCC_COMMIT}
 * https://github.com/BYVoid/OpenCC
 * SPDX-License-Identifier: Apache-2.0
 */
const PAIRS =
  '${pairs.map(([traditional, simplified]) => `${traditional}${simplified}`).join('')}'

const CHARACTERS = Array.from(PAIRS)
const SIMPLIFIED = new Map<string, string>()
for (let index = 0; index < CHARACTERS.length; index += 2) SIMPLIFIED.set(CHARACTERS[index], CHARACTERS[index + 1])

export function foldHanScript(value: string): string {
  let folded = ''
  for (const character of value) folded += SIMPLIFIED.get(character) ?? character
  return folded
}
`

await writeFile(new URL('../shared/han-script.ts', import.meta.url), header)
console.log(`${pairs.length} pairs written to shared/han-script.ts`)
