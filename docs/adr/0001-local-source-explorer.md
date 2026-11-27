# Run the source explorer as a standalone local CLI

## Context

The explorer needs to connect code across independent frontend and backend directories and work while those apps are stopped.

## Decision

The CLI scans selected roots with the TypeScript compiler API, builds an in-memory graph with source locations, and serves it to a browser UI over loopback. Framework-specific relationships use recognizable source patterns. Every displayed connection carries source evidence.

## Consequences

Projects require no runtime integration for browsing. The graph is a snapshot and route matching is inferred from source. Features driven by runtime configuration or execution require a separate source of evidence.
