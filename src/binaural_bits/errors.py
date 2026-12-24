"""Errors raised on purpose. The command line turns them into one readable line."""


class BinauralError(Exception):
    """Base class for every expected failure."""


class ConfigError(BinauralError, ValueError):
    """A setting is outside the range in which it makes sense."""


class AudioError(BinauralError):
    """A recording could not be read or written."""


class MeasurementError(BinauralError):
    """A recording is too short or too quiet to be measured."""
