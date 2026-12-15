"""Verification and comparison engine for IUIN Core."""

from collections import Counter
from typing import List, Dict, Set

from app.schemas import ModelResult, ComparisonSummary, VerificationNote


def _normalize(text: str) -> str:
    return " ".join(text.lower().split())


def compare_results(results: List[ModelResult]) -> ComparisonSummary:
    """Lexical overlap comparison (prototype limitation: not semantic)."""
    completed = [r for r in results if r.status == "completed"]
    if not completed:
        return ComparisonSummary(
            notes=["No completed model results to compare."]
        )

    # Collect all findings keyed by node
    findings_by_node: Dict[str, List[str]] = {
        r.node_id: r.findings for r in completed
    }

    # Build token sets for simple overlap scoring
    all_tokens: List[Set[str]] = []
    for r in completed:
        tokens = set()
        for f in r.findings:
            tokens.update(_normalize(f).split())
        all_tokens.append(tokens)

    # Agreement score = average pairwise Jaccard
    if len(all_tokens) < 2:
        agreement = 1.0
    else:
        scores = []
        for i in range(len(all_tokens)):
            for j in range(i + 1, len(all_tokens)):
                inter = len(all_tokens[i] & all_tokens[j])
                union = len(all_tokens[i] | all_tokens[j]) or 1
                scores.append(inter / union)
        agreement = sum(scores) / len(scores)

    # Common findings (appear in at least 2 models after normalization)
    norm_map: Dict[str, List[str]] = {}
    for r in completed:
        for f in r.findings:
            key = _normalize(f)
            norm_map.setdefault(key, []).append(f)

    common = []
    unique: Dict[str, List[str]] = {r.node_id: [] for r in completed}
    for key, originals in norm_map.items():
        if len(originals) >= 2:
            common.append(originals[0])
        else:
            # find which node owns it
            for r in completed:
                if any(_normalize(f) == key for f in r.findings):
                    unique[r.node_id].append(originals[0])
                    break

    conflicts = []
    # Simple heuristic: risk statements that contradict recommendations
    # (prototype does not perform deep semantic conflict detection)
    notes = [
        "Comparison uses lexical overlap only (prototype limitation).",
        "Semantic contradiction detection and independent evidence retrieval are future milestones.",
        "Model agreement is not proof of truth.",
    ]

    return ComparisonSummary(
        common_findings=common,
        unique_findings=unique,
        conflicts=conflicts,
        agreement_score=round(agreement, 3),
        notes=notes,
    )


def generate_verification_notes(results: List[ModelResult]) -> List[VerificationNote]:
    notes = []
    for r in results:
        if r.status != "completed":
            notes.append(
                VerificationNote(
                    claim=f"Result from {r.node_id}",
                    status="UNVERIFIED",
                    method="status_check",
                    note=f"Execution failed or incomplete: {r.error or 'unknown'}",
                )
            )
            continue
        for finding in r.findings[:3]:  # limit for prototype
            notes.append(
                VerificationNote(
                    claim=finding,
                    status="UNVERIFIED",
                    method="lexical_prototype",
                    note=(
                        "No independent source retrieval performed. "
                        "Claim remains unverified pending evidence engine."
                    ),
                )
            )
    return notes


def build_executive_summary(
    title: str, results: List[ModelResult], comparison: ComparisonSummary
) -> str:
    completed = [r for r in results if r.status == "completed"]
    failed = [r for r in results if r.status != "completed"]
    parts = [
        f"IUIN collaborative research task '{title}' was processed by {len(results)} independent model nodes.",
        f"{len(completed)} nodes completed successfully; {len(failed)} failed or timed out.",
        f"Lexical agreement score: {comparison.agreement_score}.",
    ]
    if comparison.common_findings:
        parts.append(
            "Shared themes across models: " + "; ".join(comparison.common_findings[:3]) + "."
        )
    parts.append(
        "All claims remain UNVERIFIED. Independent evidence collection and human review are required before operational use."
    )
    return " ".join(parts)