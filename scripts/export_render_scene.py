"""Freeze an IFC model into geometry and lights a renderer can read.

Blender ships its own Python and has no IfcOpenShell, so tessellation happens
here and the renderer reads plain files. The output is a derived view: it is
disposable, it is rebuilt from IFC, and nothing reads it back.

Wavefront OBJ is metres, which is what both IfcOpenShell and Blender use, so no
coordinate is rescaled on the way through. Lights stay in millimetres to match
the installation exports and are converted once, in the renderer.

    uv run python scripts/export_render_scene.py --model model/draft.ifc
"""

from __future__ import annotations

import argparse
import json
import math
import multiprocessing
from dataclasses import asdict
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom

from home_twin.finishes import load_finishes
from home_twin.fixtures import PendantFixture, RopeLightFixture, WallLightFixture
from home_twin.geometry import point_in_polygon, polygon_edge_distance
from home_twin.model import HomeTwin, Point2D, Polygon2D

# A space is a volume and an opening is a void. Rendering either as a solid
# fills the flat with blocks.
SKIPPED = frozenset({"IfcSpace", "IfcOpeningElement", "IfcSite", "IfcAnnotation"})


# Each domain writes its own finish name into its own property set. The renderer
# only wants the name, so it is read from whichever one this product carries.
_FINISH_KEYS = (
    "Pset_HomeTwinKitchen.Finish",
    "Pset_HomeTwinBedroom.Finish",
    "Pset_HomeTwinWetRoom.Finish",
)


def _finish_of(obj) -> str | None:
    return next((value for key in _FINISH_KEYS if (value := obj.properties.get(key))), None)


def write_geometry(model_path: Path, obj_path: Path) -> dict[str, int]:
    """Tessellate every product into one OBJ, one named object per IFC product."""

    model = ifcopenshell.open(str(model_path))
    settings = ifcopenshell.geom.settings()
    settings.set(settings.USE_WORLD_COORDS, True)
    iterator = ifcopenshell.geom.iterator(settings, model, multiprocessing.cpu_count())

    counts: dict[str, int] = {}
    offset = 1
    with obj_path.open("w", encoding="utf-8") as handle:
        handle.write(f"# derived from {model_path.name}; rebuild rather than edit\n")
        if not iterator.initialize():
            return counts
        while True:
            shape = iterator.get()
            kind = model.by_guid(shape.guid).is_a()
            if kind in SKIPPED:
                if not iterator.next():
                    break
                continue
            vertices = shape.geometry.verts
            faces = shape.geometry.faces
            handle.write(f"o {kind}__{shape.guid}\n")
            for index in range(0, len(vertices), 3):
                handle.write(
                    f"v {vertices[index]:.6f} {vertices[index + 1]:.6f} {vertices[index + 2]:.6f}\n"
                )
            for index in range(0, len(faces), 3):
                handle.write(
                    f"f {faces[index] + offset} {faces[index + 1] + offset} {faces[index + 2] + offset}\n"
                )
            offset += len(vertices) // 3
            counts[kind] = counts.get(kind, 0) + 1
            if not iterator.next():
                break
    return counts


# Wardrobe fronts are recorded in the model, not drawn, so the IFC shows what a
# run holds. A picture of the room wants them shut: flush leaves no wider than
# 600, 3 mm shadow gaps, stopping short of the ceiling, over a dark recessed
# plinth. They are derived here from Front, Bays and OutlineMm and go no further.
_BEDROOM = "Pset_HomeTwinBedroom."
LEAF_MAX_MM = 600.0
LEAF_GAP_MM = 3.0
LEAF_MM = 18.0
# The open carcass draws drawer fronts on the outline's front face; a leaf in
# that same plane renders as a black grid, so it stands 1.5 mm proud of it.
LEAF_PROUD_MM = 1.5
CANE_FRAME_MM = 60.0
# A painted leaf shows a walnut finger-pull edge on its latch side.
PULL_EDGE_MM = 20.0
PLINTH_SETBACK_MM = 60


def _prism(base: list[tuple[float, float]], z0: float, z1: float) -> tuple[list, list]:
    """A plan quad extruded from z0 to z1, in millimetres in and metres out."""
    vertices = [(x / 1000, y / 1000, z / 1000) for z in (z0, z1) for x, y in base]
    faces = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7)]
    faces += [(i, (i + 1) % 4, 4 + (i + 1) % 4) for i in range(4)]
    faces += [(i, 4 + (i + 1) % 4, 4 + i) for i in range(4)]
    return vertices, faces


def wardrobe_fronts(objects: list[dict]) -> list[tuple[str, str, list, list]]:
    """Closed fronts for every wardrobe run: ``(id, finish, vertices, faces)``."""
    parts = []
    for obj in objects:
        props = obj["properties"]
        front, outline, bays = (props.get(_BEDROOM + key) for key in ("Front", "OutlineMm", "Bays"))
        bearing = props.get(_BEDROOM + "FrontBearingDeg")
        if props.get(_BEDROOM + "Role") != "wardrobe" or not (front and outline and bays) or bearing is None:
            continue
        points = [tuple(float(v) for v in pair.split(",")) for pair in outline.split(";")]
        normal = (math.cos(math.radians(bearing)), math.sin(math.radians(bearing)))
        edges = list(zip(points, points[1:] + points[:1], strict=True))
        a, b = max(edges, key=lambda e: ((e[0][0] + e[1][0]) * normal[0] + (e[0][1] + e[1][1]) * normal[1]))
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        axis = 1 if max(ys) - min(ys) >= max(xs) - min(xs) else 0
        origin = min(ys) if axis else min(xs)

        def on_front(c: float, inset: float, a=a, b=b, axis=axis, normal=normal) -> tuple[float, float]:
            t = (c - a[axis]) / (b[axis] - a[axis])
            return (a[0] + t * (b[0] - a[0]) - inset * normal[0], a[1] + t * (b[1] - a[1]) - inset * normal[1])

        def quad(c0: float, c1: float, outer: float, inner: float, on_front=on_front) -> list:
            return [on_front(c0, outer), on_front(c1, outer), on_front(c1, inner), on_front(c0, inner)]

        floor = obj["bounds_mm"]["minimum"]["z"]
        top = obj["bounds_mm"]["maximum"]["z"]
        plinth = float(props.get(_BEDROOM + "PlinthHeightMm") or 0)
        head = float(props.get(_BEDROOM + "HeadInfillMm") or 0)
        z0, z1 = floor + plinth + LEAF_GAP_MM, top - head
        run = (origin, origin + max(ys) - min(ys) if axis else origin + max(xs) - min(xs))
        if head:
            parts.append((f"{obj['id']}-head", "plinth_shadow",
                          *_prism(quad(*run, PLINTH_SETBACK_MM, PLINTH_SETBACK_MM + 1), top - head, top)))
        if plinth:
            parts.append((f"{obj['id']}-plinth", "plinth_shadow",
                          *_prism(quad(*run, PLINTH_SETBACK_MM, PLINTH_SETBACK_MM + 1), floor, floor + plinth)))
        spans = []
        for bay in bays.split(";"):
            role, _, span = bay.split("|")[0].partition("@")
            if "corner" in role:
                continue
            start, width = (float(v) for v in span.split("+"))
            count = math.ceil(width / LEAF_MAX_MM)
            if "paired_leaves" in front:
                count = max(count, 2)
            low = origin + start
            # A pair of leaves meets on its latch edges; a single leaf latches on its far edge.
            spans += [(low + width * i / count, low + width * (i + 1) / count, count == 2 and i == 1)
                      for i in range(count)]
        painted = "painted" in front
        for index, (c0, c1, latch_low) in enumerate(spans):
            c0, c1 = c0 + LEAF_GAP_MM / 2, c1 - LEAF_GAP_MM / 2
            finish = "ncs_s_1002_y" if painted else "warmia_walnut"
            mirror = "mirror" in front and index == 0
            if mirror:
                finish = "smoked_bronze_mirror" if "bronze" in front else "clear_mirror"
            leaf = quad(c0, c1, -LEAF_PROUD_MM, LEAF_MM - LEAF_PROUD_MM)
            parts.append((f"{obj['id']}-leaf{index}", finish, *_prism(leaf, z0, z1)))
            if "walnut_pull_edge" in front and not mirror:
                e0, e1 = (c0, c0 + PULL_EDGE_MM) if latch_low else (c1 - PULL_EDGE_MM, c1)
                edge = quad(e0, e1, -LEAF_PROUD_MM - 0.5, LEAF_MM - LEAF_PROUD_MM)
                parts.append((f"{obj['id']}-pull{index}", "warmia_walnut", *_prism(edge, z0, z1)))
            if "cane" in front:
                parts.append((f"{obj['id']}-cane{index}", "cane",
                               *_prism(quad(c0 + CANE_FRAME_MM, c1 - CANE_FRAME_MM, -LEAF_PROUD_MM - 1, -LEAF_PROUD_MM),
                                       z0 + CANE_FRAME_MM, z1 - CANE_FRAME_MM)))
    return parts


def append_parts(obj_path: Path, parts: list[tuple[str, str, list, list]]) -> None:
    """Add derived parts to the OBJ, continuing its vertex numbering."""
    with obj_path.open("r", encoding="utf-8") as handle:
        offset = 1 + sum(1 for line in handle if line.startswith("v "))
    with obj_path.open("a", encoding="utf-8") as handle:
        for part_id, _, vertices, faces in parts:
            handle.write(f"o WardrobeFront__{part_id}\n")
            for x, y, z in vertices:
                handle.write(f"v {x:.6f} {y:.6f} {z:.6f}\n")
            for f in faces:
                handle.write(f"f {f[0] + offset} {f[1] + offset} {f[2] + offset}\n")
            offset += len(vertices)


EYE_HEIGHT_MM = 1600.0


def standing_point(polygon: Polygon2D, step_mm: float = 250.0) -> list[float] | None:
    """The interior point furthest from any wall, for a walkthrough to start at.

    A centroid falls outside an L-shaped room and lands the camera inside a
    wall. The most open point never does, and it is also the most useful place
    to stand and look around from.
    """

    min_x, min_y, max_x, max_y = polygon.bounds
    best: tuple[float, Point2D] | None = None
    y = min_y
    while y <= max_y:
        x = min_x
        while x <= max_x:
            candidate = Point2D(x, y)
            if point_in_polygon(candidate, polygon):
                clearance = polygon_edge_distance(candidate, polygon)
                if best is None or clearance > best[0]:
                    best = (clearance, candidate)
            x += step_mm
        y += step_mm
    return [best[1].x, best[1].y] if best is not None else None


def collect_scene(model_path: Path) -> dict:
    """Room floors, luminaires and switches, straight from the domain facade.

    The draft carries no floor slab, so a room's own polygon is the only thing
    light can land on. The ring is passed through in order and closed by the
    renderer as one face, which keeps a concave room concave.
    """

    twin = HomeTwin.open(model_path)
    colours = load_finishes(Path(model_path).parent).colours
    floors = []
    lights = []
    # The OBJ names a product by GlobalId alone, so a renderer that wants to
    # finish a surface by what it is has no way back to the name without this.
    objects = [
        {
            "id": obj.id,
            "name": obj.name,
            "kind": str(obj.kind),
            "finish": _finish_of(obj),
            # A renderer that only knows a box and a colour draws a fridge as a
            # dark slab. The declared role, front and appliance are what let it
            # draw the thing instead, from the same properties the browser reads
            # rather than a second copy of the schedule.
            "declared": {
                key.split(".", 1)[1]: value
                for key, value in obj.properties.items()
                if key.startswith(("Pset_HomeTwinKitchen.", "Pset_HomeTwinFurniture."))
                and value is not None
            },
            "bounds_mm": {
                "minimum": asdict(obj.bounds.minimum),
                "maximum": asdict(obj.bounds.maximum),
            },
        }
        for obj in twin.get_objects()
    ]
    for room in twin.get_rooms():
        try:
            polygon = twin.get_ceiling_polygon(room.id)
        except (KeyError, ValueError):
            continue
        floors.append(
            {
                "room_id": room.id,
                "name": room.name,
                "elevation_mm": room.elevation_mm,
                "ring_mm": [[point.x, point.y] for point in polygon.outer],
                "standing_point_mm": standing_point(polygon),
                "eye_height_mm": EYE_HEIGHT_MM,
                "floor_finish": room.floor_finish,
                "floor_colour": colours.get(room.floor_finish or ""),
                "wall_finish": room.wall_finish,
                "wall_colour": colours.get(room.wall_finish or ""),
                "feature_wall_id": room.feature_wall_id,
                "feature_wall_colour": room.feature_wall_colour,
            }
        )
        for fixture in twin.get_light_fixtures(room.id):
            lights.append(
                {
                    "tag": fixture.tag,
                    "kind": fixture.kind,
                    "room": room.name,
                    "point_mm": asdict(fixture.point),
                    "direction": asdict(fixture.direction),
                    "lumens": fixture.spec.lumens,
                    "beam_angle_deg": fixture.spec.beam_angle_deg,
                    "cct_kelvin": fixture.spec.cct_kelvin,
                }
            )
        # A pendant emits from the bottom of its drop in every direction, so it
        # carries no beam. Leaving it out renders a room lit only by a pendant
        # black, which is what the main bedroom is.
        for pendant in twin.get_luminaires(room.id):
            if not isinstance(pendant, PendantFixture):
                continue
            lights.append(
                {
                    "tag": pendant.tag,
                    "kind": pendant.kind,
                    "room": room.name,
                    "point_mm": asdict(pendant.emitter_point),
                    "direction": {"x": 0.0, "y": 0.0, "z": -1.0},
                    "lumens": pendant.spec.lumens,
                    "beam_angle_deg": None,
                    "cct_kelvin": pendant.spec.cct_kelvin,
                    "shade_diameter_mm": pendant.spec.bulb_diameter_mm,
                }
            )
        # A wall light exports as a point source at its head, as a pendant does.
        for wall_light in twin.get_luminaires(room.id):
            if not isinstance(wall_light, WallLightFixture):
                continue
            lights.append(
                {
                    "tag": wall_light.tag,
                    "kind": wall_light.kind,
                    "room": room.name,
                    "point_mm": asdict(wall_light.emitter_point),
                    "direction": {"x": 0.0, "y": 0.0, "z": -1.0},
                    "lumens": wall_light.spec.lumens,
                    "beam_angle_deg": None,
                    "cct_kelvin": wall_light.spec.cct_kelvin,
                    "shade_diameter_mm": wall_light.spec.head_diameter_mm,
                }
            )
        # A strip is a line source with no aim recorded, so it exports as its
        # path and the renderer spaces emitters along it. Leaving it out renders
        # the whole concealed layer dark: every wardrobe LED, every cove.
        for strip in twin.get_luminaires(room.id):
            if not isinstance(strip, RopeLightFixture) or not strip.spec.lumens_per_m:
                continue
            lights.append(
                {
                    "tag": strip.tag,
                    "kind": strip.kind,
                    "room": room.name,
                    "path_mm": [asdict(point) for point in strip.path],
                    "lumens_per_m": strip.spec.lumens_per_m,
                    "diameter_mm": strip.spec.diameter_mm,
                    "cct_kelvin": strip.spec.cct_kelvin,
                }
            )
    # The renderer paints surfaces at these values, so the picture and the
    # interreflection term in docs/validation.md share one set of numbers.
    return {
        "model": model_path.name,
        "revision": twin.revision,
        "reflectances": twin.constraints.reflectances,
        "maintenance_factor": twin.constraints.maintenance_factor,
        "floors": floors,
        "lights": lights,
        "objects": objects,
    }


def main() -> None:
    parser = argparse.ArgumentParser(prog="export-render-scene")
    parser.add_argument("--model", type=Path, default=Path("model/house.ifc"))
    parser.add_argument("--out-dir", type=Path, default=Path("exports"))
    parser.add_argument("--open-joinery", action="store_true", help="leave wardrobe fronts off to show the fit-out")
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    stem = args.model.stem
    obj_path = args.out_dir / f"{stem}-scene.obj"
    scene_path = args.out_dir / f"{stem}-scene.json"

    counts = write_geometry(args.model, obj_path)
    scene = collect_scene(args.model)
    if not args.open_joinery:
        runs = [
            {"id": obj.id, "properties": obj.properties,
             "bounds_mm": {"minimum": asdict(obj.bounds.minimum), "maximum": asdict(obj.bounds.maximum)}}
            for obj in HomeTwin.open(args.model).get_objects()
        ]
        parts = wardrobe_fronts(runs)
        append_parts(obj_path, parts)
        scene["objects"] += [{"id": part_id, "name": part_id, "finish": finish} for part_id, finish, _, _ in parts]
        counts["WardrobeFront"] = len(parts)
    scene_path.write_text(json.dumps(scene, indent=2), encoding="utf-8")

    print(f"{obj_path}: " + ", ".join(f"{n} {kind}" for kind, n in sorted(counts.items())))
    print(f"{scene_path}: {len(scene['floors'])} floors, {len(scene['lights'])} lights")


if __name__ == "__main__":
    main()
