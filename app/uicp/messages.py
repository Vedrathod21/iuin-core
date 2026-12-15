"""UICP 0.1 message structures and helpers."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional
from uuid import uuid4

from pydantic import BaseModel, Field


class MessageType(str, Enum):
    NODE_REGISTER = "NODE_REGISTER"
    NODE_UPDATE = "NODE_UPDATE"
    NODE_HEARTBEAT = "NODE_HEARTBEAT"
    CAPABILITY_ADVERTISEMENT = "CAPABILITY_ADVERTISEMENT"
    TASK_REQUEST = "TASK_REQUEST"
    TASK_ACCEPTED = "TASK_ACCEPTED"
    TASK_REJECTED = "TASK_REJECTED"
    TASK_STARTED = "TASK_STARTED"
    TASK_PROGRESS = "TASK_PROGRESS"
    TASK_COMPLETED = "TASK_COMPLETED"
    TASK_FAILED = "TASK_FAILED"
    TASK_CANCELLED = "TASK_CANCELLED"
    RESULT_SUBMITTED = "RESULT_SUBMITTED"
    EVIDENCE_SUBMITTED = "EVIDENCE_SUBMITTED"
    VERIFICATION_REQUEST = "VERIFICATION_REQUEST"
    VERIFICATION_RESULT = "VERIFICATION_RESULT"
    HUMAN_REVIEW_REQUEST = "HUMAN_REVIEW_REQUEST"
    HUMAN_REVIEW_RESULT = "HUMAN_REVIEW_RESULT"
    NODE_DISCONNECTED = "NODE_DISCONNECTED"


class SecurityContext(BaseModel):
    classification: str = "public"
    permissions: List[str] = Field(default_factory=lambda: ["execute", "submit_result"])


class UICPMessage(BaseModel):
    protocol: str = "UICP"
    protocol_version: str = "0.1"
    message_id: str = Field(default_factory=lambda: f"msg-{uuid4().hex[:10]}")
    message_type: MessageType
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    correlation_id: Optional[str] = None
    source_node_id: str
    target_node_id: Optional[str] = None
    payload: Dict[str, Any] = Field(default_factory=dict)
    security_context: SecurityContext = Field(default_factory=SecurityContext)


def create_task_request(
    source_node_id: str,
    target_node_id: Optional[str],
    title: str,
    description: str,
    input_data: Optional[Dict] = None,
    constraints: Optional[List[str]] = None,
    correlation_id: Optional[str] = None,
) -> UICPMessage:
    task_id = f"task-{uuid4().hex[:8]}"
    return UICPMessage(
        message_type=MessageType.TASK_REQUEST,
        source_node_id=source_node_id,
        target_node_id=target_node_id,
        correlation_id=correlation_id or task_id,
        payload={
            "task_id": task_id,
            "title": title,
            "description": description,
            "input": input_data or {},
            "constraints": constraints or [],
            "expected_output": {
                "format": "structured_report",
                "required_sections": ["findings", "evidence", "limitations", "recommendations"],
            },
            "execution": {
                "priority": "normal",
                "timeout_seconds": 300,
                "max_attempts": 2,
            },
        },
    )


def create_result_message(
    source_node_id: str,
    target_node_id: str,
    task_id: str,
    result: Dict[str, Any],
    status: str = "completed",
    correlation_id: Optional[str] = None,
) -> UICPMessage:
    return UICPMessage(
        message_type=MessageType.RESULT_SUBMITTED,
        source_node_id=source_node_id,
        target_node_id=target_node_id,
        correlation_id=correlation_id or task_id,
        payload={
            "result_id": f"result-{uuid4().hex[:8]}",
            "task_id": task_id,
            "execution_id": f"exec-{uuid4().hex[:8]}",
            "status": status,
            "result": result,
        },
    )


def validate_envelope(data: dict) -> tuple[bool, List[str]]:
    """Basic schema validation for UICP envelope."""
    errors = []
    required = ["protocol", "protocol_version", "message_id", "message_type", "source_node_id"]
    for field in required:
        if field not in data:
            errors.append(f"Missing required field: {field}")
    if data.get("protocol") != "UICP":
        errors.append("protocol must be 'UICP'")
    if data.get("protocol_version") not in ("0.1", "0.2"):
        errors.append(f"Unsupported protocol_version: {data.get('protocol_version')}")
    try:
        MessageType(data.get("message_type", ""))
    except ValueError:
        errors.append(f"Unknown message_type: {data.get('message_type')}")
    return len(errors) == 0, errors
