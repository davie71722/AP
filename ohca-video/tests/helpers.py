from ohca.model import (
    Device, DeviceEvent, Episode, Phase, Scope, Segment, Timeline,
)


def sec(x):
    return int(round(x * 1000))


def make_timeline(rows, episodes=((0, 120),), phases=(), events=(), devices=(), confirmed=True,
                  true_start=True, true_end=True):
    tl = Timeline(case_id="T")
    tl.scope = Scope(label="審查者指定", confirmed=confirmed, episodes=[
        Episode(f"E{i+1}", sec(a), sec(b), start_is_true_start=true_start, end_is_true_end=true_end)
        for i, (a, b) in enumerate(episodes)])
    for i, row in enumerate(rows):
        a, b, state = row[:3]
        provider = row[3] if len(row) > 3 else ("EMT" if state == "MANUAL" else None)
        tl.segments.append(Segment(f"S{i+1:04d}", sec(a), sec(b), state, provider))
    for i, ph in enumerate(phases):
        typ, a, b = ph
        tl.phases.append(Phase(f"PH{i+1:04d}", typ, sec(a) if a is not None else None,
                               sec(b) if b is not None else None))
    for e in events:
        tl.device_events.append(e)
    for d in devices:
        tl.devices.append(d)
    return tl


CASE_A_ROWS = [
    (0, 30, "MANUAL"), (30, 34, "PAUSE"), (34, 44, "MANUAL"), (44, 50, "PAUSE"),
    (50, 70, "LUCAS"), (70, 78, "PAUSE"), (78, 95, "LUCAS"), (95, 105, "PAUSE"), (105, 120, "LUCAS"),
]
CASE_A_PHASES = [
    ("BACKPLATE", 25, 34), ("MOUNT", 40, 50), ("FIRST_LUCAS", 50, None), ("LOADING", 90, 102),
]


def case_a(rows=None, events=None, devices=None):
    if events is None:
        events = [DeviceEvent("C0001", "DELIVERED", "confirmed", device_id="AED1", shock_id="SH1",
                              time_ms=sec(75), source="device_record")]
    if devices is None:
        devices = [Device("AED1", record_complete=True)]
    return make_timeline(rows or CASE_A_ROWS, phases=CASE_A_PHASES, events=events, devices=devices)
