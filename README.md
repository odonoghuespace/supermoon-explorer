# Supermoon Explorer

Open [dist/index.html](dist/index.html) in a browser. The animation and catalog run from local files. No server or runtime data service is required.

By default the catalog covers every full Moon from 1900 through 2100. The **AD 1–3000** button loads every full Moon from AD 1 through 3000 (about 37,000) after a warning about the download size; the address then ends in `?range=all`. Daily positions for the animation are stored one file per century in `dist/data/tracks/` and load only when an event in that century is opened. Times are UT (UT1, from Skyfield's ΔT model), which is also the best forecast of future UTC; far from today ΔT is uncertain, so clock times are too. Dates before 15 October 1582 are Julian calendar dates. The catalog ranks their geometric geocentric distances at apparent full phase. Supermoons are in the closest 10% of the distance interval from the bracketing perigee to apogee. Micromoons are in the farthest 10% of that interval. The ranking initially loads 100 results.

The animation has three views. **Earth fixed** is an exaggerated teaching diagram. **Sun fixed** keeps the Sun at the centre with Earth on its orbit and the Moon's orbit enlarged about 75 times. **True scale** projects real sizes and distances onto the ecliptic, with a camera that follows Earth, the Moon, the Sun or the Earth–Moon barycentre and zooms (scroll, pinch or buttons) from a close-up of the Moon out to Earth's whole orbit. Earth and the Moon are drawn as seen from above the ecliptic: Earth's tilted axis and daily spin come from Greenwich sidereal time, and the Moon keeps its near side toward Earth. **Replay orbits** plays from up to 13 full moons before the selected one to up to 13 after (default 2 and 2), joining each month's daily positions, with a strip of the full moons passed on the way. Daily JPL positions supply the animation and are interpolated between samples. An optional overlay shows the Earth–Moon distance.

**Size in the sky** draws two full moons at their true relative apparent size: the selected event, the average full Moon, the average supermoon or micromoon, the closest or farthest full Moon, or any pinned event.

The Earth-around-Sun comparison uses the heliocentric position of Earth in the ecliptic of date at full phase. The Moon-around-Earth comparison shows offsets from perigee for supermoons and apogee for micromoons. The Sun-vs-Moon's-orbit comparison holds the lunar apse line still, perigee to the right, and plots the Sun's direction from Earth at each full Moon. It also plots that angle by date, which shows the 411.8-day full-moon cycle, and the full Moon distance against it. The apse line is the mean of the bracketing perigee direction and the direction opposite the bracketing apogee. Every view can show supermoons, micromoons, both, or all full moons, coloured by type or by date. Both plots can compare a single event, pinned events, a year, a custom year range, the top 10 or 100 of either type, or all events of either or both types. Pins stay in the browser.

Regenerate the browser data with Python, NumPy and Skyfield and the two parts of the [JPL DE441 kernel](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/) (about 3.3 GB together). Each full Moon is computed from whichever part covers the whole month around it.

```sh
python generate_data.py /path/to/de441_part-1.bsp /path/to/de441_part-2.bsp
```

Earth, Moon and Sun illustrations, and the embedded equirectangular Earth and Moon maps in `dist/assets/maps.js`, are derivatives of [Solar System Scope textures](https://www.solarsystemscope.com/textures/) by INOVE, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
