"""Python SDK compat (agentset==0.7.1), driven by ../py.spec.ts.

The Playwright spec seeds a fresh org (sdkWorld) and passes it in
E2E_SDK_WORLD with the base URL in E2E_SDK_BASE_URL. Cases listed under
"py" in ../expected-failures.json run as strict xfail: one that passes
fails the run until its entry is removed.
"""

import json
import os
from pathlib import Path

import httpx
import pytest
from agentset import Agentset

EXPECTED_FILE = Path(__file__).resolve().parent.parent / "expected-failures.json"
EXPECTED = json.loads(EXPECTED_FILE.read_text())["py"]


def pytest_collection_modifyitems(config, items):
    seen = set()
    for item in items:
        marker = item.get_closest_marker("case")
        if marker is None:
            continue
        case_id = marker.args[0]
        seen.add(case_id)
        if case_id in EXPECTED:
            item.add_marker(pytest.mark.xfail(strict=True, reason=EXPECTED[case_id]))
    stale = sorted(set(EXPECTED) - seen)
    if stale and not config.getoption("keyword"):
        raise pytest.UsageError(f"expected-failures.json names unknown py cases: {stale}")


@pytest.fixture(scope="session")
def world():
    return json.loads(os.environ["E2E_SDK_WORLD"])


@pytest.fixture(scope="session")
def base_url():
    return os.environ["E2E_SDK_BASE_URL"]


def _client():
    headers = {}
    secret = os.environ.get("VERCEL_AUTOMATION_BYPASS_SECRET")
    if secret:
        headers["x-vercel-protection-bypass"] = secret
    return httpx.Client(follow_redirects=True, headers=headers)


@pytest.fixture
def sdk_for(world, base_url):
    """SDK bound to one namespace (namespace_id is an SDK-wide global)."""

    def make(namespace_id=None, token=None):
        return Agentset(
            token=token or world["apiKey"],
            namespace_id=namespace_id,
            server_url=base_url,
            client=_client(),
        )

    return make


@pytest.fixture
def sdk(sdk_for, world):
    return sdk_for(world["namespaces"]["main"])
