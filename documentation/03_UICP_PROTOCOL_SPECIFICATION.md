# DOCUMENT 03: IUIN UNIVERSAL INTELLIGENCE COMMUNICATION PROTOCOL (UICP)

**Project:** Infinity Universal Intelligence Network (IUIN) — Cloud Dynasty  
**Document Version:** 1.0 (Covers Wire Versions `0.1` and `0.2`)  
**Blueprint Alignment:** Master Technical Blueprint v1.0 (Section 6 & Section 18, Document 03)  
**Codebase Reference:** `src/uicp.ts`, `src/security.ts`, `src/registry.ts`, `src/types.ts`  

---

## 1. Protocol Architecture & 10 Modules

UICP standardizes authenticated, traceable messaging between independent AI models, agents, humans, tools, domain teams, and distributed workers.

| Module | Name | Implementation Mapping |
| :--- | :--- | :--- |
| `UICP-ID` | Universal Node Identity | `source_node_id`, `target_node_id`, `NodeRecord` |
| `UICP-CAP` | Node Capability Declaration | `CapabilityRegistry`, `CAPABILITY_ADVERTISEMENT` |
| `UICP-TASK` | Standardized Task Structure | `createTaskRequest()` payload (`task_id`, `constraints`, `expected_output`) |
| `UICP-MSG` | Node Messaging | Signed JSON envelope (`UICPMessage`) |
| `UICP-ROUTE` | Intelligent Task Routing | Orchestrator + `DomainRouter` + `ModelHub` |
| `UICP-EVID` | Evidence Tracking | `EVIDENCE_SUBMITTED` + `EvidenceRecord` linkage |
| `UICP-SEC` | Authentication & Permissions | `security_context` (`classification`, `permissions`, `signature`, `signature_alg`) |
| `UICP-RES` | Result Exchange | `createResultMessage()` (`RESULT_SUBMITTED`) |
| `UICP-VER` | Result Verification | `VERIFICATION_REQUEST`, `VERIFICATION_RESULT`, `HUMAN_REVIEW_*` |
| `UICP-AUD` | Audit & Reproducibility | `correlation_id`, `AuditLog`, `ReproducibilityRecord` |

---

## 2. Standard UICP Envelope Specification

### 2.1 Top-Level Fields (`UICPMessage`)

```json
{
  "protocol": "UICP",
  "protocol_version": "0.2",
  "message_id": "msg-8f3c2a1b4d9e",
  "message_type": "TASK_REQUEST",
  "timestamp": "2026-12-15T06:50:00.000Z",
  "correlation_id": "task-901a7e2c1104",
  "source_node_id": "node-user-001",
  "target_node_id": "agent-planning-001",
  "payload": {
    "task_id": "task-901a7e2c1104",
    "title": "Microgrid Fault Isolation Analysis",
    "description": "Compare decentralized protection strategies.",
    "input": {},
    "constraints": ["Verify fault clearing times"],
    "expected_output": {
      "format": "structured_report",
      "required_sections": ["findings", "evidence", "limitations", "recommendations"]
    },
    "execution": {
      "priority": "normal",
      "timeout_seconds": 300,
      "max_attempts": 2
    }
  },
  "security_context": {
    "classification": "public",
    "permissions": ["execute", "submit_result"],
    "signature_alg": "HMAC-SHA256",
    "signature": "a1b2c3d4..."
  }
}
```

### 2.2 Supported `MessageType` Values (19 Canonical Types)

- **Node Lifecycle:** `NODE_REGISTER`, `NODE_UPDATE`, `NODE_HEARTBEAT`, `CAPABILITY_ADVERTISEMENT`, `NODE_DISCONNECTED`
- **Task Lifecycle:** `TASK_REQUEST`, `TASK_ACCEPTED`, `TASK_REJECTED`, `TASK_STARTED`, `TASK_PROGRESS`, `TASK_COMPLETED`, `TASK_FAILED`, `TASK_CANCELLED`
- **Results & Verification:** `RESULT_SUBMITTED`, `EVIDENCE_SUBMITTED`, `VERIFICATION_REQUEST`, `VERIFICATION_RESULT`, `HUMAN_REVIEW_REQUEST`, `HUMAN_REVIEW_RESULT`

---

## 3. Signing, Authentication & Replay Protection

### 3.1 HMAC-SHA256 Canonical Signing (`signEnvelope`)

Signatures are computed over the deterministic JSON serialization of the canonical header + payload object:
```ts
{
  protocol,
  protocol_version,
  message_id,
  message_type,
  timestamp,
  source_node_id,
  target_node_id: target_node_id ?? null,
  payload: payload ?? {}
}
```
Signing key resolution (`src/security.ts`): uses `process.env.UICP_SIGNING_SECRET`, falling back to `process.env.API_KEY` if set, or an ephemeral CSPRNG secret (`crypto.randomBytes(32)`) generated per process startup (never a hardcoded string). Signature comparison uses constant-time `crypto.timingSafeEqual`.

### 3.2 Persistent Replay Protection (`recordSeenMessageId`)

Every validated ingress envelope with `checkReplay: true` checks `uicp_seen(message_id)` in SQLite:
1. Duplicate `message_id` values are immediately rejected (`DUPLICATE_MESSAGE`).
2. When `COUNT(*) > 5000`, bounded FIFO eviction removes only the oldest entries (`ORDER BY seq ASC LIMIT excess`), eliminating full-cache-wipe replay vulnerabilities.

---

## 4. Validation Error Codes & Version Compatibility

| Error Code | Trigger Condition | HTTP Mapping |
| :--- | :--- | :--- |
| `INVALID_MESSAGE` | Non-object payload, missing required fields (`protocol`, `protocol_version`, `message_id`, `message_type`, `source_node_id`), unknown `message_type`, or invalid ISO-8601 `timestamp` | `200` (`valid: false`) on `/v1/uicp/validate` |
| `UNSUPPORTED_VERSION` | `protocol_version` not in `['0.1', '0.2']` | `200` (`valid: false`) |
| `INVALID_SIGNATURE` | Present `security_context.signature` or `verify_signature: true` fails HMAC-SHA256 check | `200` (`valid: false`) |
| `DUPLICATE_MESSAGE` | `message_id` already seen in `uicp_seen` replay window | `200` (`valid: false`) |

**Version Compatibility:** `0.1` (Blueprint initial wire schema) and `0.2` (HMAC-SHA256 signed envelopes) are both accepted simultaneously by `validateEnvelope()`. New extensions must preserve additive-only payload fields within minor versions.

---

## 5. Protocol Endpoints & Interoperability Verification

- `POST /v1/uicp/sign` — Signs any unsigned envelope with server HMAC-SHA256 (`rbacGuard('node')`).
- `POST /v1/uicp/validate` — Validates schema, protocol version, timestamp, optional HMAC signature (`verify_signature`), and replay protection (`check_replay`).
- **Automated Interoperability Tests (`tests/security.test.ts`):** Verifies valid envelope signing/validation, tampering detection (`INVALID_SIGNATURE`), and duplicate `message_id` replay rejection (`DUPLICATE_MESSAGE`).
