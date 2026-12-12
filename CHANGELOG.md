# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-12

### Added

- Loopback MCP proxy for the GitHub MCP endpoint: token fetched host-side per
  request, never written to disk, never handed to the sandbox.
- Static call filter driven by `github-mcp-proxy.rules.json`; `tools/call`
  requests matching a rule are answered locally.
- Policy tier (`github-mcp-policy.mjs`) for decisions that need a forge lookup:
  write gating, repository scope, toolset ceiling, security advisories.
- Three rule profiles and the schema drift check in
  `skills/github-mcp-proxy-rules/`.
- Offline validation (`tests/validate.sh`) plus the live profile walk
  (`tests/e2e.sh`).
