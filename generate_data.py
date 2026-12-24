"""Build the browser dataset from JPL DE441 (both parts). Requires NumPy and Skyfield.

    python generate_data.py de441_part-1.bsp de441_part-2.bsp

Writes, under dist/data/:
  events-1900-2100.js   full moons from 1900 through 2100 (loaded by default)
  events-1-3000.js      full moons from AD 1 through 3000 (the advanced range)
  tracks/cNN.js         daily positions for +/-15 days around each full Moon, one file per century

Kernels may overlap. Each full Moon is computed from a single kernel that covers
the whole +/-16 day window around it. Times are UT (UT1, with Skyfield's Delta T);
dates before 15 October 1582 are Julian calendar dates.
"""

import argparse
import json
import math
from pathlib import Path

import numpy as np
from skyfield import almanac
from skyfield.api import GREGORIAN_START, load, load_file
from skyfield.framelib import ecliptic_frame

FIRST_YEAR, LAST_YEAR = 1, 3000
DEFAULT_RANGE = (1900, 2100)
MARGIN = 16.0  # days searched beyond each span: the bracketing apsides and the track lie within 15 days


def wrapped(angle):
    return (angle + 180) % 360 - 180


def calendar_year(minutes):
    """Year of a UT instant (minutes after 1970), Julian before 1582-10-15. Matches the browser code."""
    jd = minutes / 1440 + 2440587.5
    z = math.floor(jd + .5)
    if z >= 2299161:
        alpha = math.floor((z - 1867216.25) / 36524.25)
        z = z + 1 + alpha - math.floor(alpha / 4)
    b = z + 1524
    c = math.floor((b - 122.1) / 365.25)
    e = math.floor((b - math.floor(365.25 * c)) / 30.6001)
    month = e - 1 if e < 14 else e - 13
    return c - 4716 if month > 2 else c - 4715


def coverage(kernel):
    return (max(s.spk_segment.start_jd for s in kernel.segments),
            min(s.spk_segment.end_jd for s in kernel.segments))


def build_span(ephemeris, ts, start, end, low, high):
    """Full moons with TT in [start, end), searched only within [low, high] (TT Julian dates)."""
    earth, moon, sun = (ephemeris[name] for name in ("earth", "moon", "sun"))
    geocentric_moon = moon - earth
    geocentric_sun = sun - earth
    search_from, search_to = max(start - MARGIN, low + .01), min(end + MARGIN, high - .01)

    def longitude(body, time):
        return earth.at(time).observe(body).apparent().frame_latlon(ecliptic_frame)[1].degrees

    def receding(time):
        state = geocentric_moon.at(time)
        return np.sum(state.xyz.au * state.velocity.au_per_d, axis=0) > 0

    receding.step_days = 0.5
    extrema, minima = almanac.find_discrete(ts.tt_jd(search_from), ts.tt_jd(search_to), receding)
    phases, names = almanac.find_discrete(ts.tt_jd(start), ts.tt_jd(end), almanac.moon_phases(ephemeris))
    full = phases[names == 2]
    if not len(full):
        return []
    right = np.searchsorted(extrema.tt, full.tt)
    left = right - 1
    assert left.min() >= 0 and right.max() < len(extrema.tt), "Apsis search window too short."
    assert np.all(minima[left] != minima[right]), "Every full Moon must lie between a perigee and an apogee."
    perigee = extrema[np.where(minima[left], left, right)]
    apogee = extrema[np.where(minima[left], right, left)]
    full_distance = geocentric_moon.at(full).distance().km
    perigee_distance = geocentric_moon.at(perigee).distance().km
    apogee_distance = geocentric_moon.at(apogee).distance().km
    assert np.all((perigee_distance <= full_distance) & (full_distance <= apogee_distance))

    reference = longitude(moon, full)
    peri_angle = wrapped(longitude(moon, perigee) - reference)
    apo_angle = wrapped(longitude(moon, apogee) - reference)
    earth_xy = (earth - sun).at(full).frame_xyz(ecliptic_frame).au[:2].T.round(6)
    peri_lat, peri_lon, _ = geocentric_moon.at(perigee).frame_latlon(ecliptic_frame)
    apo_lat, apo_lon, _ = geocentric_moon.at(apogee).frame_latlon(ecliptic_frame)
    apsides = np.column_stack((
        wrapped(peri_lon.degrees - reference), peri_lat.degrees,
        wrapped(apo_lon.degrees - reference), apo_lat.degrees,
    ))
    offsets = np.arange(-15, 16)
    full_minutes = np.rint((full.ut1 - 2440587.5) * 1440).astype(np.int64)
    peri_offset = np.rint((perigee.tt - full.tt) * 1440).astype(int)
    apogee_offset = np.rint((apogee.tt - full.tt) * 1440).astype(int)
    assert np.max(np.abs(peri_offset)) <= 15 * 1440
    assert full.tt.min() - 15 >= low and full.tt.max() + 15 <= high, "Track outside the kernel."
    rows = []
    for first in range(0, len(full.tt), 40):
        last = min(first + 40, len(full.tt))
        dates = ts.tt_jd((full.tt[first:last, None] + offsets).ravel())
        ref = np.repeat(reference[first:last], len(offsets))
        angles = wrapped(longitude(moon, dates) - ref)
        sunlight = wrapped(longitude(sun, dates) - ref - 180)
        moon_lat, moon_lon, moon_range = geocentric_moon.at(dates).frame_latlon(ecliptic_frame)
        sun_lat, sun_lon, sun_range = geocentric_sun.at(dates).frame_latlon(ecliptic_frame)
        tracks = np.rint(np.column_stack((
            angles * 100, moon_range.km, sunlight * 100,
            wrapped(moon_lon.degrees - ref) * 100, moon_lat.degrees * 100,
            wrapped(sun_lon.degrees - ref - 180) * 100, sun_range.km * np.cos(sun_lat.radians),
        ))).astype(int)
        for index, track in zip(range(first, last), tracks.reshape(last - first, -1)):
            rows.append(([
                int(full_minutes[index]), round(float(full_distance[index]), 3),
                int(peri_offset[index]), round(float(perigee_distance[index]), 3),
                int(apogee_offset[index]), round(float(apogee_distance[index]), 3),
                round(float(peri_angle[index]), 3), round(float(apo_angle[index]), 3),
                apsides[index].round(4).tolist(), earth_xy[index].tolist(),
            ], track.tolist()))
    return rows


def build(kernels, output):
    ts = load.timescale(builtin=True)
    ts.julian_calendar_cutoff = GREGORIAN_START
    ephemerides = sorted(((load_file(str(path)), path) for path in kernels), key=lambda pair: coverage(pair[0])[0])
    start, end = ts.tt(FIRST_YEAR - 1, 12, 1).tt, ts.tt(LAST_YEAR + 1, 2, 1).tt
    # Hand over between kernels halfway through each overlap.
    pieces, cursor = [], start
    for index, (ephemeris, path) in enumerate(ephemerides):
        low, high = coverage(ephemeris)
        if index + 1 < len(ephemerides):
            next_low = coverage(ephemerides[index + 1][0])[0]
            assert high - next_low > MARGIN, f"{path} and the next kernel overlap too little."
            handover = (high + next_low) / 2
        else:
            handover = end
        stop = min(handover, end)
        if stop > cursor:
            assert low <= cursor, f"{path} does not cover {cursor}."
            pieces.append((ephemeris, path, cursor, stop, low, high))
            cursor = stop
    assert cursor >= end, "The kernels do not cover the whole range."

    events, tracks = [], {}
    for ephemeris, path, piece_start, piece_end, low, high in pieces:
        # Work a century at a time to keep the arrays small.
        edges = np.append(np.arange(piece_start, piece_end, 36525.0), piece_end)
        for a, b in zip(edges[:-1], edges[1:]):
            for row, track in build_span(ephemeris, ts, a, b, low, high):
                year = calendar_year(row[0])
                if FIRST_YEAR <= year <= LAST_YEAR:
                    chunk = year // 100
                    events.append(row + [chunk])
                    tracks.setdefault(chunk, {})[row[0]] = track
            print(f"{Path(path).name}: through year {calendar_year((ts.tt_jd(b).ut1 - 2440587.5) * 1440)}, {len(events)} full moons", flush=True)

    events.sort(key=lambda row: row[0])
    epochs = [row[0] for row in events]
    assert len(set(epochs)) == len(epochs), "Duplicate full Moon."
    gaps = np.diff(epochs) / 1440
    assert gaps.min() > 29.2 and gaps.max() < 29.9, f"Unexpected gap between full moons: {gaps.min()}-{gaps.max()} days."

    data = output / "data"
    (data / "tracks").mkdir(parents=True, exist_ok=True)
    for first, last, name in [(*DEFAULT_RANGE, "events-1900-2100.js"), (FIRST_YEAR, LAST_YEAR, "events-1-3000.js")]:
        chosen = [row for row in events if first <= calendar_year(row[0]) <= last]
        rows = ",\n".join(json.dumps(row, separators=(",", ":")) for row in chosen)
        (data / name).write_text(
            f'window.SUPERMOON_DATA = {{"first":{first},"last":{last},"events":[\n{rows}\n]}};\n',
            encoding="utf-8", newline="\n")
        print(f"{name}: {len(chosen)} full moons")
    for chunk, table in sorted(tracks.items()):
        body = ",\n".join(f'"{epoch}":{json.dumps(track, separators=(",", ":"))}' for epoch, track in sorted(table.items()))
        (data / "tracks" / f"c{chunk:02d}.js").write_text(
            f"window.SUPERMOON_TRACKS = window.SUPERMOON_TRACKS || {{}};\n"
            f"window.SUPERMOON_TRACKS[{chunk}] = {{\n{body}\n}};\n", encoding="utf-8", newline="\n")
    distances = np.array([row[1] for row in events])
    for index in np.argsort(distances)[:5]:
        print("closest:", events[index][0], distances[index])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("kernels", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "dist")
    args = parser.parse_args()
    build(args.kernels, args.output)
