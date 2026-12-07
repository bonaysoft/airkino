import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openapiDocument } from '../server/openapi/openapi'

const document = openapiDocument({ resourceUrl: 'https://airkino.example.test/api' })
writeFileSync(join(process.cwd(), 'docs/openapi.json'), `${JSON.stringify(document, null, 2)}\n`)
