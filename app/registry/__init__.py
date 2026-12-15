"""IUIN Node & Capability Registry — Phase 2."""

from app.registry.node_registry import NodeRegistry, get_node_registry
from app.registry.capability_registry import CapabilityRegistry, get_capability_registry

__all__ = [
    "NodeRegistry",
    "get_node_registry",
    "CapabilityRegistry",
    "get_capability_registry",
]