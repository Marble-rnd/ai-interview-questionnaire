from __future__ import annotations

from collections.abc import Iterator

import pytest

from questionnaire.harness.world import World, create_world


@pytest.fixture
def w() -> Iterator[World]:
    """A fresh world per test. After the test, the world's invariants must hold."""
    world = create_world()
    try:
        yield world
    finally:
        world.close()
    assert world.violations == [], "invariant violations:\n" + "\n".join(world.violations)
