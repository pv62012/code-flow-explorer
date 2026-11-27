# ADR 0002: Serve a paged project map from the local index

- Status: accepted
- Date: 2026-11-28

## Context

Developers need searchable access to the local index while the initial map stays understandable on projects with many source files and relationships.

## Decision

Group indexed symbols by source root, package, and folder, with an overview group for detected data models. Allow directory rules to override the top-level grouping. The loopback server owns the complete snapshot and supplies overview, group, evidence, and search pages. The browser requests source snippets when inspecting a node or connection.

## Alternatives considered

- Sending the complete snapshot and filtering it in the browser would make the initial payload and browser memory grow with every indexed relationship.

## Trade-offs

The UI needs a request for each drill-down. Search scans the local index, so search time and CLI memory still depend on the size of the repository. Group relationships summarize indexed evidence and are not runtime observations.

## Consequences

Measure index time, search, and navigation with representative projects before changing the indexing or storage model.
