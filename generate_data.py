"""Build the browser dataset from JPL DE440s. Requires NumPy and Skyfield."""

import argparse
from pathlib import Path
import json

import numpy as np
from skyfield import almanac
from skyfield.api import load, load_file
from skyfield.framelib import ecliptic_frame


def wrapped(angle):
    return (angle + 180) % 360 - 180


def build(kernel, output):
    ephemeris = load_file(str(kernel))
    ts = load.timescale()
    earth, moon, sun = (ephemeris[name] for name in ("earth", "moon", "sun"))
    geocentric_moon = moon - earth
    geocentric_sun = sun - earth

    def longitude(body, time):
        return earth.at(time).observe(body).apparent().frame_latlon(ecliptic_frame)[1].degrees

    def receding(time):
        position, velocity = geocentric_moon.at(time).xyz.au, geocentric_moon.at(time).velocity.au_per_d
        return np.sum(position * velocity, axis=0) > 0

    receding.step_days = 0.5
    extrema, minima = almanac.find_discrete(ts.utc(1999, 12, 1), ts.utc(2101, 2, 1), receding)
    phases, names = almanac.find_discrete(ts.utc(2000, 1, 1), ts.utc(2101, 1, 1), almanac.moon_phases(ephemeris))
    full = phases[names == 2]
    right = np.searchsorted(extrema.tt, full.tt)
    left = right - 1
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
    earth_heliocentric = (earth - sun).at(full).frame_xyz(ecliptic_frame).au
    earth_xy = earth_heliocentric[:2].T.round(7)
    peri_lat, peri_lon, _ = geocentric_moon.at(perigee).frame_latlon(ecliptic_frame)
    apo_lat, apo_lon, _ = geocentric_moon.at(apogee).frame_latlon(ecliptic_frame)
    apsides = np.column_stack((
        wrapped(peri_lon.degrees - reference), peri_lat.degrees,
        wrapped(apo_lon.degrees - reference), apo_lat.degrees,
    ))
    offsets = np.arange(-15, 16)
    full_minutes = np.array([round(d.timestamp() / 60) for d in full.utc_datetime()], dtype=np.int64)
    peri_offset = np.rint((perigee.tt - full.tt) * 1440).astype(int)
    apogee_offset = np.rint((apogee.tt - full.tt) * 1440).astype(int)
    assert np.max(np.abs(peri_offset)) <= 15 * 1440
    data = []
    for start in range(0, len(full.tt), 40):
        end = min(start + 40, len(full.tt))
        dates = ts.tt_jd((full.tt[start:end, None] + offsets).ravel())
        ref = np.repeat(reference[start:end], len(offsets))
        angles = wrapped(longitude(moon, dates) - ref)
        sunlight = wrapped(longitude(sun, dates) - ref - 180)
        moon_lat, moon_lon, moon_range = geocentric_moon.at(dates).frame_latlon(ecliptic_frame)
        sun_lat, sun_lon, sun_range = geocentric_sun.at(dates).frame_latlon(ecliptic_frame)
        tracks = np.rint(np.column_stack((
            angles * 100, moon_range.km, sunlight * 100,
            wrapped(moon_lon.degrees - ref) * 100, moon_lat.degrees * 100,
            wrapped(sun_lon.degrees - ref - 180) * 100, sun_range.km * np.cos(sun_lat.radians),
        ))).astype(int)
        for index, track in zip(range(start, end), tracks.reshape(end - start, -1)):
            data.append([
                int(full_minutes[index]), round(float(full_distance[index]), 3),
                int(peri_offset[index]), round(float(perigee_distance[index]), 3),
                int(apogee_offset[index]), round(float(apogee_distance[index]), 3),
                round(float(peri_angle[index]), 3), round(float(apo_angle[index]), 3),
                apsides[index].round(5).tolist(), earth_xy[index].tolist(), track.tolist(),
            ])

    rows = ",\n".join(json.dumps(event, separators=(",", ":")) for event in data)
    output.write_text(f"window.SUPERMOON_EVENTS = [\n{rows}\n];\n", encoding="utf-8", newline="\n")
    ranks = np.argsort(full_distance)
    for index in ranks[:5]:
        print(full[index].utc_iso(), round(float(full_distance[index]), 3), int(peri_offset[index]))
    print(f"{len(data)} full moons, {sum(full_distance <= perigee_distance + .1 * (apogee_distance - perigee_distance))} supermoons")
    micromoons = full_distance >= apogee_distance - .1 * (apogee_distance - perigee_distance)
    farthest = np.argmax(full_distance)
    print(f"{sum(micromoons)} micromoons. Farthest: {full[farthest].utc_iso()} at {full_distance[farthest]:.3f} km")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kernel", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "dist" / "events.js")
    args = parser.parse_args()
    build(args.kernel, args.output)
