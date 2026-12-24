import numpy as np
import pytest

from binaural_bits import ArraySource, synthesise

SR = 44_100


@pytest.fixture(scope="session")
def noise() -> ArraySource:
    return synthesise("noise", 6, SR)


@pytest.fixture(scope="session")
def tone() -> ArraySource:
    return synthesise("tone", 6, SR)


@pytest.fixture
def rng() -> np.random.Generator:
    return np.random.default_rng(1)
