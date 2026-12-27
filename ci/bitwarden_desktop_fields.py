"""Shared AT-SPI checks for the offline and loopback Desktop drivers."""


class RegistrationProgress:
    """Separate test registration from login and the GTK challenge view."""

    # The first alias is deliberately abandoned before submitting a password.
    stages = ("issued", "issued", "accepted", "prelogin", "device")

    def __init__(self, timeout, report):
        self.timeout = timeout
        self.report = report
        self.count = 0
        self.accepted = None

    def observe(self, events, elapsed):
        events = tuple(events)
        if events and events[-1] in ("expired", "rejected"):
            raise AssertionError("Test server registration or login " + events[-1])
        if len(events) < max(2, self.count) or events != self.stages[:len(events)]:
            raise AssertionError("Unexpected test server registration stages")
        if self.accepted is None:
            if elapsed >= self.timeout:
                raise AssertionError("No timely registration acceptance from test server")
            if "accepted" in events:
                self.accepted = elapsed
        elif elapsed - self.accepted >= self.timeout:
            raise AssertionError("No timely device challenge after registration")
        for stage in events[max(2, self.count):]:
            self.report(f"Test server {stage} observed at {elapsed:.1f}s")
        self.count = len(events)
        return self.count == len(self.stages)


class ProfileCreation:
    """Observe the synthetic create operation, independently of widget readiness."""

    stages = ("profile-init", "profile-initialized", "profile-saved")

    def __init__(self, timeout, report):
        self.timeout = timeout
        self.report = report
        self.count = 0
        self.sample = None
        self.extended = False

    def observe(self, events, elapsed, cpu):
        events = tuple(events)
        if events and events[-1] == "profile-failed":
            raise AssertionError("Profile creation reported a failure")
        if len(events) < self.count or events != self.stages[:len(events)]:
            raise AssertionError("Unexpected profile creation stage sequence")
        if self.count < len(events):
            self.count = len(events)
            self.report(f"{events[-1]} elapsed={elapsed:.1f}s cpu={cpu:.1f}s")
        if elapsed >= self.timeout * 2:
            raise AssertionError("Profile creation exceeded its hard deadline")
        if self.timeout * 0.8 <= elapsed < self.timeout and self.sample is None:
            self.sample = cpu
        if elapsed >= self.timeout and not self.extended:
            self.report(f"Profile creation deadline stage={self.count} elapsed={elapsed:.1f}s cpu={cpu:.1f}s")
            # Allow a single bounded continuation only while the SDK is
            # initializing and the ELF was consuming CPU in the last minute.
            if self.count != 1 or self.sample is None or cpu - self.sample < 1:
                raise AssertionError("Profile creation stalled or storage did not finish")
            self.extended = True
            self.report("SDK initialization is active beyond the initial deadline")
        return self.count == len(self.stages)


def click_point(bounds, width, height, *, fully_visible=False):
    """Choose a centre inside the window without clamping a clipped target."""
    if bounds.width <= 0 or bounds.height <= 0:
        return None
    if fully_visible and (bounds.x < 0 or bounds.y < 0
                          or bounds.x + bounds.width > width or bounds.y + bounds.height > height):
        return None
    x = bounds.x + bounds.width // 2
    y = bounds.y + bounds.height // 2
    return (x, y) if 0 <= x < width and 0 <= y < height else None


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
