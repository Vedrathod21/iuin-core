"""Unit tests for verification and comparison engine."""

import pytest
from app.schemas import ModelResult
from app.verification import compare_results, generate_verification_notes, build_executive_summary


def _make_result(node_id: str, findings: list, status: str = "completed") -> ModelResult:
    return ModelResult(
        node_id=node_id,
        model_name=f"model-{node_id}",
        status=status,
        findings=findings,
        risks=[],
        recommendations=[],
        limitations=[],
    )


def test_compare_identical_findings():
    r1 = _make_result("a", ["Shared finding one", "Shared finding two"])
    r2 = _make_result("b", ["Shared finding one", "Shared finding two"])
    r3 = _make_result("c", ["Shared finding one", "Shared finding two"])
    summary = compare_results([r1, r2, r3])
    assert summary.agreement_score > 0.5
    assert len(summary.common_findings) >= 1


def test_compare_empty_results():
    summary = compare_results([])
    assert summary.agreement_score == 0.0
    assert "No completed" in summary.notes[0]


def test_compare_partial_failure():
    r1 = _make_result("a", ["Only one model succeeded"])
    r2 = _make_result("b", [], status="failed")
    summary = compare_results([r1, r2])
    assert summary.agreement_score == 1.0  # single completed result


def test_verification_notes_unverified():
    r = _make_result("a", ["A claim that needs evidence"])
    notes = generate_verification_notes([r])
    assert len(notes) >= 1
    assert notes[0].status == "UNVERIFIED"


def test_executive_summary_contains_key_info():
    r1 = _make_result("a", ["Finding A"])
    r2 = _make_result("b", ["Finding B"])
    summary = compare_results([r1, r2])
    text = build_executive_summary("Test Task", [r1, r2], summary)
    assert "Test Task" in text
    assert "UNVERIFIED" in text