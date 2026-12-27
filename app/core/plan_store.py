"""
Decisions that /route has made, so that /execute can run exactly the plan the
caller was shown instead of choosing again.

Kept in memory: with several server processes, or after a restart, a plan may be
gone, and the caller is asked to route the request again.
"""

import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, List, Optional

from app.core.artifact_store import StoredArtifact
from app.models.schemas import RoutingDecision

MAX_PLANS = 500
KEEP_SECONDS = 60 * 60


@dataclass(frozen=True)
class RoutedRequest:
    """Everything needed to carry a decision out."""
    request: Any                       # the RouteRequest that was routed
    artifacts: List[StoredArtifact]
    decision: RoutingDecision


_lock = threading.Lock()
_plans: "OrderedDict[str, tuple[float, RoutedRequest]]" = OrderedDict()


def remember(routed: RoutedRequest) -> None:
    plan = routed.decision.selected_plan
    if plan is None:
        return
    with _lock:
        _plans[plan.plan_id] = (time.monotonic(), routed)
        while len(_plans) > MAX_PLANS:
            _plans.popitem(last=False)


def recall(plan_id: str) -> Optional[RoutedRequest]:
    with _lock:
        saved = _plans.get(plan_id)
        if saved is None:
            return None
        if time.monotonic() - saved[0] > KEEP_SECONDS:
            del _plans[plan_id]
            return None
        return saved[1]
