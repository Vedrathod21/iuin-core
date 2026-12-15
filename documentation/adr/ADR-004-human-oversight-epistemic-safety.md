# ADR-004: Non-Bypassable Human Oversight & Epistemic Labeling

- **Decision ID:** ADR-004
- **Date:** 2026-12-15
- **Review Status:** Accepted (Active Baseline)

## Problem
Prevent AI model consensus or unreviewed extensions from silently masquerading as verified truth or professionally approved safety decisions.

## Context
Master Technical Blueprint Section 7.3, 9.3, and 10.3 mandate that model agreement is never proof of truth, unverified model claims never become verified knowledge silently, and high-impact decisions require human control.

## Options Considered
1. Auto-promote claims to `SUPPORTED` whenever 3 models agree.
2. Enforce structural oversight gates: AI claims default to `UNVERIFIED`, autonomous workflows pause in `awaiting_approval` for human gates, high-impact domains declare `requires_human_oversight: true`, and Marketplace installs block unreviewed extensions.

## Selected Approach
Option 2: Structural oversight gates across workflows, knowledge promotion, high-impact domains, and marketplace installs.

## Consequences
- Prevents silent knowledge pollution and unverified safety approvals.
- Requires explicit `reviewer` or `admin` API interaction to promote claims or approve gated workflows.
