# Supermoon Explorer

Open [dist/index.html](dist/index.html) in a browser. The animation and catalog run from local files. No server or runtime data service is required.

The catalog covers all 1,249 full moons between 1 January 2000 and 31 December 2100 UTC. It ranks their geometric geocentric distances at apparent full phase. The supermoon filter selects events in the closest 10% of the distance interval from the bracketing perigee to apogee. The orbit is schematic, with an exaggerated ellipse oriented by the actual periapsis direction. Daily JPL positions supply the animation and are interpolated between samples.

Regenerate the browser data with Python, NumPy and Skyfield and the [JPL DE440s kernel](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp).

```sh
python generate_data.py /path/to/de440s.bsp
```

Earth, Moon and Sun illustrations are orthographic derivatives of [Solar System Scope textures](https://www.solarsystemscope.com/textures/) by INOVE, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
