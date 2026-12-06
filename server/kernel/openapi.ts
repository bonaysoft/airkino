// What every part of the OpenAPI document is written with, whichever module describes its routes.

export const sessionSecurity = [{ accountSession: [] }]

/** The trace headers every operation accepts. */
export const traceParameters = [
  { $ref: '#/components/parameters/Traceparent' },
  { $ref: '#/components/parameters/Tracestate' },
]
export const parameters = traceParameters

export const errors = {
  '400': { $ref: '#/components/responses/BadRequest' },
  '401': { $ref: '#/components/responses/Unauthorized' },
  '403': { $ref: '#/components/responses/Forbidden' },
  '404': { $ref: '#/components/responses/NotFound' },
  '409': { $ref: '#/components/responses/Conflict' },
  '415': { $ref: '#/components/responses/UnsupportedMediaType' },
  '422': { $ref: '#/components/responses/ValidationError' },
  '429': { $ref: '#/components/responses/TooManyRequests' },
  '502': { $ref: '#/components/responses/BadGateway' },
  '503': { $ref: '#/components/responses/ServiceUnavailable' },
  '500': { $ref: '#/components/responses/InternalError' },
}

export const dateTime = { type: 'string', format: 'date-time' }
export const nullableDateTime = { type: ['string', 'null'], format: 'date-time' }

/** A collection of the schema at `item`. */
export const items = (item: string) => ({
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: { items: { type: 'array', items: { $ref: item } } },
})

export function pathParameter(name: string, schema: object = { type: 'string', format: 'uuid' }) {
  return { name, in: 'path', required: true, schema }
}

export function json(schema: object) {
  return { 'application/json': { schema } }
}

export function baseHeaders() {
  return {
    'Request-Id': { $ref: '#/components/headers/RequestId' },
    Link: { $ref: '#/components/headers/Link' },
  }
}

export function headers() {
  return baseHeaders()
}

export function success(schema: string) {
  return { description: 'Successful response', headers: headers(), content: json({ $ref: schema }) }
}
