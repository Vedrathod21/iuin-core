# IUIN Master Engineering Documentation

**Infinity Universal Intelligence Network (IUIN) — Cloud Dynasty**  
**Blueprint Baseline:** Master Technical Blueprint v1.0 (15 December 2026)

This directory contains the **Five Master Engineering Documents** specified in Section 18 of the IUIN Master Technical Blueprint v1.0, reconciled directly with the active TypeScript / Node.js 22 implementation (`iuin-core` v0.3.0).

## Document Index

| Doc # | File | Specification Scope |
| :---: | :--- | :--- |
| **01** | [`01_SYSTEM_ARCHITECTURE_SPECIFICATION.md`](./01_SYSTEM_ARCHITECTURE_SPECIFICATION.md) | **System Architecture Specification (SAS):** 12-layer architecture, 5 Departments, 7 Governance Offices, module boundaries, end-to-end data flows, failure recovery, and 5-stage deployment model. |
| **02** | [`02_UNIVERSAL_NODE_SPECIFICATION.md`](./02_UNIVERSAL_NODE_SPECIFICATION.md) | **Universal Node Specification (UNS):** 9 node categories, identity & capability schemas, 10-state lifecycle, Universal Domain Node template, remote worker leases, and 12 node connection rules. |
| **03** | [`03_UICP_PROTOCOL_SPECIFICATION.md`](./03_UICP_PROTOCOL_SPECIFICATION.md) | **UICP Protocol Specification:** 10 UICP modules (`UICP-ID` to `UICP-AUD`), wire versions `0.1` / `0.2`, 19 message types, HMAC-SHA256 signing, bounded replay defense, and error codes. |
| **04** | [`04_DATABASE_AND_API_SPECIFICATION.md`](./04_DATABASE_AND_API_SPECIFICATION.md) | **Database & API Specification:** All 19 SQLite WAL tables (migrations v1 & v2), PostgreSQL/`pgvector`/Neo4j target mapping, complete `/v1/*` + `/v2/*` REST & RBAC contracts, and TypeScript/Python SDKs. |
| **05** | [`05_SECURITY_VERIFICATION_GOVERNANCE_SPECIFICATION.md`](./05_SECURITY_VERIFICATION_GOVERNANCE_SPECIFICATION.md) | **Security, Verification & Governance Specification:** `scrypt` RBAC keys, SSRF/prompt/SSRF/eval defenses, semantic contradiction verification, mandatory human approval gates, incident playbook, and open-source licensing. |
