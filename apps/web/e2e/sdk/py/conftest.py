"""Python SDK compat, driven by ../py.spec.ts once per SDK lane.

The Playwright spec seeds a fresh org (sdkWorld) and passes it in
E2E_SDK_WORLD with the base URL in E2E_SDK_BASE_URL. E2E_SDK_PY_VERSION is
the lane's agentset version, checked against the installed one, and
E2E_SDK_EXPECTED its key in ../expected-failures.json ("py" for 0.7.1).
Cases listed there run as strict xfail: one that passes fails the run until
its entry is removed.
"""

import json
import os
from importlib.metadata import version
from pathlib import Path

import httpx
import pytest
from agentset import Agentset

EXPECTED_FILE = Path(__file__).resolve().parent.parent / "expected-failures.json"
EXPECTED_KEY = os.environ.get("E2E_SDK_EXPECTED", "py")
EXPECTED = json.loads(EXPECTED_FILE.read_text())[EXPECTED_KEY]


def pytest_configure(config):
    want = os.environ.get("E2E_SDK_PY_VERSION")
    if want and version("agentset") != want:
        raise pytest.UsageError(f"lane wants agentset=={want}, found {version('agentset')}")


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
        raise pytest.UsageError(
            f"expected-failures.json names unknown {EXPECTED_KEY} cases: {stale}"
        )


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
