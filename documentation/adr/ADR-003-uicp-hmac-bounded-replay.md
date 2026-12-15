# ADR-003: UICP Envelope Signing & Bounded FIFO Replay Window

- **Decision ID:** ADR-003
- **Date:** 2026-12-15
- **Review Status:** Accepted (Active Baseline)

## Problem
Prevent tampered UICP messages, unbounded memory growth, and replay-cache bypasses caused by full-cache `.clear()` eviction.

## Context
Early prototypes kept `seenMessageIds` in an unbounded in-memory `Set` that cleared all entries once reaching size limits, reopening replay attack windows across the entire cache.

## Options Considered
1. Keep an in-memory LRU cache (lost on server restart).
2. Persist seen `message_id` values in SQLite (`uicp_seen`) with bounded FIFO eviction (`MAX_REPLAY_WINDOW = 5000`), paired with canonical HMAC-SHA256 envelope signing (`signEnvelope` / `verifyPayloadHmac`).

## Selected Approach
Option 2: Persistent bounded FIFO replay window + canonical HMAC-SHA256 signing across UICP `0.1` and `0.2`.

## Consequences
- Replay protection survives server restarts and never resets the full window at once.
- Both `0.1` (Blueprint draft) and `0.2` (HMAC-signed) envelopes interoperate cleanly.
