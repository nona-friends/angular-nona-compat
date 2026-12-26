"""Only these non-secret synthetic controls support the X11 driver's text checks."""

FIXTURE_FIELDS = frozenset((
    "Name", "Search vault", "Search sources", "Search settings",
    "Profile alias", "Shared folder name", "Inactivity timeout (minutes)",
    "Поиск в хранилище", "Поиск в настройках",
))


def require_fixture_field(name):
    if name not in FIXTURE_FIELDS:
        raise AssertionError("Only allowlisted synthetic controls may be read")
