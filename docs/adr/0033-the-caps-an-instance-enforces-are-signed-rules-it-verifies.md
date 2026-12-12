# ADR 0033: The caps an instance enforces are signed rules it verifies

- Status: accepted
- Date: 2026-12-10

## Context

A sync response crosses the boundary between the licensing service and a self-hosted instance. Trusting the response alone would let a substituted service grant itself any edition. Keeping grants in each build would tie policy changes to releases.

## Decision

The cloud signs edition rules. The instance verifies the signature, subject, product line and validity period before using them. The build pins the verification key independently of the sync response.

## Consequences

The cloud can revise grants without a client release. Replacing its trust anchor requires a new build. A modified response cannot grant privileges, though an owner who controls the executable can replace the verifier.
