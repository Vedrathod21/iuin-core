"""Model adapters for IUIN Core — supports mock and OpenAI-compatible endpoints."""

import asyncio
import time
from typing import List

import httpx

from app.config import get_settings
from app.schemas import ModelResult


# Deterministic mock responses for reproducible testing
MOCK_RESPONSES = {
    "model-a": {
        "findings": [
            "Multi-model collaboration reduces single-point failure risk.",
            "Task decomposition enables parallel execution across independent nodes.",
            "Evidence tracking is essential for reproducibility.",
        ],
        "risks": [
            "Model agreement does not guarantee correctness.",
            "Latency variance across nodes can delay consensus.",
        ],
        "recommendations": [
            "Implement independent verification before accepting consensus.",
            "Use capability-based routing for specialized subtasks.",
        ],
        "limitations": [
            "Mock analysis only; real-world model behaviour may differ.",
        ],
    },
    "model-b": {
        "findings": [
            "Distributed orchestration improves scalability of intelligence networks.",
            "Cross-model comparison surfaces contradictions that single models miss.",
            "Human expert review remains critical for high-stakes decisions.",
        ],
        "risks": [
            "Prompt injection can corrupt multi-agent pipelines.",
            "Resource exhaustion under concurrent load.",
        ],
        "recommendations": [
            "Sandbox untrusted agent code.",
            "Record full provenance for every execution.",
        ],
        "limitations": [
            "Limited to three-model prototype scope.",
        ],
    },
    "model-c": {
        "findings": [
            "Open-source protocols enable vendor-neutral collaboration.",
            "Knowledge graphs support long-term institutional memory.",
            "Standardised communication protocols are a prerequisite for interoperability.",
        ],
        "risks": [
            "Protocol version skew can break node interoperability.",
            "Unverified knowledge pollution if models write unchecked claims.",
        ],
        "recommendations": [
            "Version the UICP protocol strictly.",
            "Require evidence records before knowledge ingestion.",
        ],
        "limitations": [
            "No live external research retrieval in mock mode.",
        ],
    },
}


class BaseAdapter:
    def __init__(self, node_id: str, model_name: str, base_url: str, api_key: str):
        self.node_id = node_id
        self.model_name = model_name
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key

    async def execute(self, title: str, question: str, context: str | None, constraints: List[str]) -> ModelResult:
        raise NotImplementedError


class MockAdapter(BaseAdapter):
    async def execute(self, title: str, question: str, context: str | None, constraints: List[str]) -> ModelResult:
        await asyncio.sleep(0.05)  # simulate small latency
        data = MOCK_RESPONSES.get(self.node_id, MOCK_RESPONSES["model-a"])
        return ModelResult(
            node_id=self.node_id,
            model_name=self.model_name,
            status="completed",
            findings=data["findings"],
            risks=data["risks"],
            recommendations=data["recommendations"],
            limitations=data["limitations"],
            raw_text=f"[MOCK] Analysis of: {title}",
            latency_ms=50.0,
        )


class OpenAICompatibleAdapter(BaseAdapter):
    async def execute(self, title: str, question: str, context: str | None, constraints: List[str]) -> ModelResult:
        prompt = self._build_prompt(title, question, context, constraints)
        start = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{self.base_url}/chat/completions",
                    headers={
                        "Authorization": f"Bearer {self.api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": self.model_name,
                        "messages": [
                            {
                                "role": "system",
                                "content": (
                                    "You are an independent research intelligence node in the "
                                    "Infinity Universal Intelligence Network (IUIN). "
                                    "Respond with structured findings, risks, recommendations "
                                    "and limitations. Be concise and factual."
                                ),
                            },
                            {"role": "user", "content": prompt},
                        ],
                        "temperature": 0.3,
                        "max_tokens": 800,
                    },
                )
                resp.raise_for_status()
                body = resp.json()
                text = body["choices"][0]["message"]["content"]
                latency = (time.perf_counter() - start) * 1000
                return self._parse_response(text, latency)
        except Exception as exc:
            return ModelResult(
                node_id=self.node_id,
                model_name=self.model_name,
                status="failed",
                error=str(exc),
                latency_ms=(time.perf_counter() - start) * 1000,
            )

    def _build_prompt(self, title: str, question: str, context: str | None, constraints: List[str]) -> str:
        parts = [f"Title: {title}", f"Question: {question}"]
        if context:
            parts.append(f"Context: {context}")
        if constraints:
            parts.append("Constraints:\n- " + "\n- ".join(constraints))
        parts.append(
            "Return sections exactly as:\n"
            "FINDINGS:\n- item\n"
            "RISKS:\n- item\n"
            "RECOMMENDATIONS:\n- item\n"
            "LIMITATIONS:\n- item"
        )
        return "\n\n".join(parts)

    def _parse_response(self, text: str, latency: float) -> ModelResult:
        sections = {"findings": [], "risks": [], "recommendations": [], "limitations": []}
        current = None
        for line in text.splitlines():
            stripped = line.strip()
            upper = stripped.upper()
            if upper.startswith("FINDINGS"):
                current = "findings"
            elif upper.startswith("RISKS"):
                current = "risks"
            elif upper.startswith("RECOMMENDATIONS"):
                current = "recommendations"
            elif upper.startswith("LIMITATIONS"):
                current = "limitations"
            elif stripped.startswith("-") and current:
                sections[current].append(stripped.lstrip("- ").strip())
        return ModelResult(
            node_id=self.node_id,
            model_name=self.model_name,
            status="completed",
            findings=sections["findings"] or ["No structured findings extracted."],
            risks=sections["risks"],
            recommendations=sections["recommendations"],
            limitations=sections["limitations"],
            raw_text=text,
            latency_ms=latency,
        )


def build_adapters() -> List[BaseAdapter]:
    settings = get_settings()
    if settings.mock_mode:
        return [
            MockAdapter("model-a", settings.model_a_name, "", ""),
            MockAdapter("model-b", settings.model_b_name, "", ""),
            MockAdapter("model-c", settings.model_c_name, "", ""),
        ]
    return [
        OpenAICompatibleAdapter(
            "model-a", settings.model_a_name, settings.model_a_base_url, settings.model_a_api_key
        ),
        OpenAICompatibleAdapter(
            "model-b", settings.model_b_name, settings.model_b_base_url, settings.model_b_api_key
        ),
        OpenAICompatibleAdapter(
            "model-c", settings.model_c_name, settings.model_c_base_url, settings.model_c_api_key
        ),
    ]