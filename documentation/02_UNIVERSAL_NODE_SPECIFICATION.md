# DOCUMENT 02: IUIN UNIVERSAL NODE SPECIFICATION (UNS)

**Project:** Infinity Universal Intelligence Network (IUIN) — Cloud Dynasty  
**Document Version:** 1.0  
**Blueprint Alignment:** Master Technical Blueprint v1.0 (Section 5 & Section 18, Document 02)  
**Codebase Reference:** `src/types.ts`, `src/registry.ts`, `src/distributed.ts`, `src/domains.ts`  

---

## 1. Universal Node Categories

Every participant in IUIN—whether an AI model, software agent, human specialist, tool, or compute cluster—is modeled as a typed node (`NodeType` enum in `src/types.ts`):

| `NodeType` Value | Role in Network | Seeded Example IDs |
| :--- | :--- | :--- |
| `ai_model` | Independent LLM / inference endpoints | `model-a`, `model-b`, `model-c` |
| `ai_agent` | Specialized task agents & planners | `agent-planning-001`, `agent-research-001`, `agent-meta-001`, `agent-innovation-001` |
| `human` | Domain experts, reviewers, UAMIE profession roles | `node-user-001`, `human-reviewer-001`, dynamic `prof-*` nodes |
| `research` | Research coordination & literature synthesis hubs | `research-node-001` |
| `tool` | Deterministic engineering, UICP, simulation & doc exporters | `tool-uicp-001`, `tool-simulation-001`, `tool-docgen-001` |
| `compute` | Execution pools and remote GPU/CPU workers | `compute-pool-001`, `worker-local-01`, `worker-gpu-01` |
| `domain` | 3 Master Design Teams + 17 Universal Domains + custom domains | `domain-interior-design`, `domain-cafe-design`, `domain-logic-design` |
| `knowledge` | Persistent knowledge repositories & graph engines | `knowledge-001`, `knowledge-graph-001` |
| `verification` | Cross-model comparison, audit & evidence validators | `verification-001`, `verification-audit-001` |

---

## 2. Universal Node Identity & Capability Schema

### 2.1 `NodeRecord` Schema (`src/types.ts`)

```json
{
  "node_id": "domain-cafe-design",
  "name": "Advanced Master Cafe Design Team",
  "node_type": "domain",
  "version": "1.0.0",
  "owner_id": "iuin-core",
  "description": "Hospitality architecture, commercial kitchen layout, HVAC, and cafe operations intelligence",
  "status": "active",
  "protocol_versions": ["0.1", "0.2"],
  "capabilities": ["domain_analysis", "spatial_planning", "cost_estimation"],
  "endpoints": { "rest": "/v1/domains/cafe_design/run" },
  "metadata": { "team_tier": "master", "requires_human_oversight": false },
  "last_heartbeat": "2026-12-15T06:50:00.000Z",
  "created_at": "2026-12-15T06:00:00.000Z",
  "updated_at": "2026-12-15T06:50:00.000Z"
}
```

### 2.2 `Capability` Schema (`CapabilityRegistry` in `src/registry.ts`)

Every declared capability exposes:
- `capability_id` (unique key, e.g., `research_synthesis`, `domain_interior_design`, `code_testing`)
- `name`, `version`, `description`
- `input_formats` (e.g., `["application/json", "text/markdown"]`)
- `output_formats` (e.g., `["structured_report", "application/json"]`)
- `supported_operations` (e.g., `["analyze", "verify", "summarize"]`)
- `resource_requirements` (e.g., `{"cpu": "2", "memory_gb": "4"}`)

---

## 3. Node Lifecycle State Machine

`NodeStatus` supports 10 explicit states persisted in SQLite (`nodes` table):

```text
created -> pending -> verified -> active <---> busy
                                    |  \
                                    v   v
                                degraded  suspended -> offline -> revoked -> deleted
```

1. **Registration (`POST /v1/nodes`):** Validates required fields and `NodeType`, assigns identity, persists node record, and logs `NODE_REGISTERED` in `audit_events`.
2. **Heartbeat & Liveness (`POST /v1/nodes/:node_id/heartbeat`):** Updates `last_heartbeat`, transitions `created`/`pending` or stale nodes appropriately, and preserves availability telemetry.
3. **Graph Connectivity (`POST /v1/nodes/connect`, `GET /v1/nodes/graph`):** Creates directed `NodeConnection` edges (`source_node_id`, `target_node_id`, `relation_type`, `protocol: 'UICP'`, `permissions`, `active`) stored in SQLite (`connections` table).
4. **Suspension / Revocation (`POST /v1/nodes/:node_id/suspend`):** Immediately disables task assignment to compromised or deprecated nodes and records an audit event.

---

## 4. Universal Domain Node Template (Section 3.3 Implementation)

Every Domain Node (`src/domains.ts`) implements a standardized multi-team domain contract:
1. Domain Research, Concept, Technical Engineering, Testing/Validation, and Production outputs.
2. Declared specialization list (e.g., 18 specializations in Interior Design, 20 in Cafe Design, 19 in Logic Design).
3. Cross-domain collaboration handoffs (`cross_domain_requests`) so domains like Cafe Design can request Spatial Planning from Interior Design, Smart Lighting Controllers from Logic Design, or HVAC sizing from Mechanical Engineering.
4. Safety oversight metadata (`requires_human_oversight: boolean`) flagging medical, biotechnology, civil, electrical, aerospace, and environmental outputs for mandatory human review.

---

## 5. Compute Node & Remote Worker Lease Protocol

Compute workers distinguish explicitly between execution backends (`src/distributed.ts`):
- `in_process_pool`: Local Node.js execution (`worker-local-01`, `worker-local-02`).
- `simulated_profile`: Prototype hardware telemetry profile (`worker-gpu-01`)—never mislabeled as physical remote GPU execution.
- `remote_http_lease`: External compute nodes registered via `POST /v1/workers/register` which receive a hashed `worker_token` (`scrypt`) and execute queued jobs via:
  1. `POST /v1/workers/:worker_id/lease` (claims next `queued` job with `lease_expires_at`, verified by `x-worker-token`)
  2. `POST /v1/workers/:worker_id/heartbeat` (refreshes status)
  3. `POST /v1/workers/:worker_id/complete` (submits result or error)
  4. Automatic expiry reaper re-queues expired leases after 60 seconds.

---

## 6. Twelve Node Connection Rules & Trust Governance

1. Authenticated communication only when `REQUIRE_API_KEY=true` or via worker tokens.
2. Explicit permission scopes (`permissions[]`) on every `NodeConnection` and `SecurityContext`.
3. No automatic cross-node access to private memory scopes (`owner_id` enforced).
4. Capability-based routing via `CapabilityRegistry` and `DomainRouter`.
5. Unique task (`task-*`), execution (`exec-*`), and message (`msg-*`) CSPRNG identifiers.
6. Evidence provenance required before knowledge promotion.
7. Immutable append-only audit logging (`audit_events`).
8. SSRF-guarded outbound URLs and HTTPS/TLS recommended at reverse proxy.
9. Per-tool execution timeouts and API rate limits (`240 req/min`).
10. Human approval required at workflow gates and high-impact domains.
11. Instant node suspension/revocation (`POST /v1/nodes/:id/suspend`).
12. Protocol version checks (`0.1` / `0.2`) at UICP ingress.

**Trust Record Rule:** Historical reliability (`success_rate`, `avg_latency_ms`, `error_rate`) guides routing efficiency but is **never** treated as proof of factual correctness.
