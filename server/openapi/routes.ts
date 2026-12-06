// The public contract: the OpenAPI document and its reference page, served before sign-in.
import { Scalar } from '@scalar/hono-api-reference'
import { readResourceConfig } from '@server/config'
import type { RequestEnv } from '@server/kernel/http'
import { Hono } from 'hono'
import { openapiDocument } from './openapi'

export const publicContractRoutes = new Hono<RequestEnv>()

publicContractRoutes.get('/openapi.json', (c) => c.json(openapiDocument(readResourceConfig(c.env))))
publicContractRoutes.get('/docs', Scalar({ url: '/api/openapi.json', pageTitle: 'Airkino API' }))
