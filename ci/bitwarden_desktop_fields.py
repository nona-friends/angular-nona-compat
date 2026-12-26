"""Shared AT-SPI checks for the offline and loopback Desktop drivers."""


def effective_sensitive(node, atspi):
    """Return None for a transient or invalid path, including detached widgets."""
    # Nona 0.38 applies gtk_widget_set_sensitive to the clipping wrapper.
    # GTK 4.14 exposes each widget's own disabled property via AT-SPI.
    enabled = True
    for _ in range(64):
        if node is None:
            return None
        role = node.getRole()
        if role == atspi.ROLE_APPLICATION:
            return enabled
        state = node.getState()
        if state.contains(atspi.STATE_DEFUNCT):
            return None
        if not state.contains(atspi.STATE_SENSITIVE):
            enabled = False
        if role == atspi.ROLE_FRAME:
            return enabled
        node = node.parent
    return None


FIXTURE_FIELDS = frozenset((
    "Name", "Search vault", "Search sources", "Search settings",
    "Profile alias", "Shared folder name", "Inactivity timeout (minutes)",
    "Поиск в хранилище", "Поиск в настройках",
))


def require_fixture_field(name):
    if name not in FIXTURE_FIELDS:
        raise AssertionError("Only allowlisted synthetic controls may be read")
