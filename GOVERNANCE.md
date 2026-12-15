# IUIN Open-Source Governance

**Project:** Infinity Universal Intelligence Network (IUIN) — Cloud Dynasty  
**Alignment:** Master Engineering Specification v1.0 (Section 5.13 & Blueprint Section 2.2)

## Governance Structure

1. **Governance Council**
   - Sets long-term ecosystem direction, open-source community policies, and foundational ethical guidelines.
   - Oversees the Seven Central Governance Offices (Architecture Review, Open-Source Governance, AI Ethics, Security & Privacy, Global Research Coordination, Human Expert Advisory, Standards & Interoperability).

2. **Technical Steering Committee (TSC)**
   - Maintains the five Master Engineering Specifications (`documentation/`) and Architecture Decision Records (`documentation/adr/`).
   - Approves UICP protocol revisions, breaking API changes, and release baselines.

3. **Security Committee**
   - Coordinates vulnerability triage, security advisories, RBAC/UICP hardening, and Marketplace 2.0 extension reviews.
   - Governs responsible disclosure and incident response per `SECURITY.md`.

4. **Community Contributors & Domain Maintainers**
   - Contribute code, tests, documentation, ADRs, domain knowledge modules, and peer reviews across the 5 Major Departments and 20 Domain Intelligence Nodes.

## Decision & Release Process

- Significant architectural or protocol changes require an Architecture Decision Record (`documentation/adr/ADR-*.md`) and automated Vitest verification (`npm test` + `npm run lint` + `npm run build`).
- High-impact domain outputs and marketplace listings require explicit human reviewer sign-off before promotion.
