import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { createArchitecturalMaterials } from "./architecturalMaterials";
import { parseBays, parseOutline, renderBedroomObject, runEdges } from "./bedroomRendering";
import { joineryLabels, joineryParts } from "./joineryGeometry";
import type { BuildingObject } from "./types";

function harness() {
  const finishes = createArchitecturalMaterials();
  const resources: Array<THREE.Material | THREE.BufferGeometry> = [];
  const track = <T extends THREE.Material | THREE.BufferGeometry>(item: T): T => {
    resources.push(item);
    return item;
  };
  const dispose = () => {
    for (const resource of [...resources, ...finishes.resources]) resource.dispose();
  };
  return { finishes, track, dispose };
}

it("draws the bed inside its authored envelope with the headboard on the wall side", () => {
  const object = {
    id: "bed",
    name: "Bed BD01",
    ifc_class: "IfcFurniture",
    kind: "furniture",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 1000, y: 2000, z: 1050 }, maximum: { x: 2620, y: 4080, z: 2150 } },
    properties: { "Pset_HomeTwinBedroom.Role": "bed", "Pset_HomeTwinBedroom.RotationDegrees": 180 },
  } as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    expect(renderBedroomObject(object, finishes, track, group)).toBe(true);
    const bounds = new THREE.Box3().setFromObject(group);
    expect(bounds.min.x).toBeGreaterThanOrEqual(1.0 - 1e-6);
    expect(bounds.max.x).toBeLessThanOrEqual(2.62 + 1e-6);
    expect(bounds.min.y).toBeGreaterThanOrEqual(2.0 - 1e-6);
    expect(bounds.max.y).toBeLessThanOrEqual(4.08 + 1e-6);
    expect(bounds.min.z).toBeCloseTo(1.05);
    // Only the headboard is full height, and a 180 degree bed puts it at min y.
    const tall = new THREE.Box3().setFromObject(
      group.children[0]!.children.find((child) => (child as THREE.Mesh).material === finishes.fabric)!,
    );
    expect(tall.max.z).toBeCloseTo(2.15);
    expect(tall.max.y).toBeCloseTo(2.08, 3);
  } finally {
    dispose();
  }
});

it("follows the scribed outline of a tapered wardrobe rather than its bounding box", () => {
  const object = {
    id: "wardrobe",
    name: "Wardrobe WR02",
    ifc_class: "IfcFurniture",
    kind: "cabinet",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 2000, y: 3000, z: 1050 }, maximum: { x: 3614, y: 3433.5, z: 3750 } },
    properties: {
      "Pset_HomeTwinBedroom.Role": "wardrobe",
      "Pset_HomeTwinBedroom.OutlineMm":
        "2000,3000;3614,3000;3614,3433.5;2000,3317.74",
    },
  } as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    expect(renderBedroomObject(object, finishes, track, group)).toBe(true);
    const carcass = group.children[0] as THREE.Mesh;
    const position = carcass.geometry.getAttribute("position");
    const cornersAtWestEnd = [...Array(position.count).keys()]
      .filter((index) => Math.abs(position.getX(index) - 2.0) < 1e-6)
      .map((index) => position.getY(index));
    // The back of the run is 116 mm nearer the front at its west end than at its east.
    expect(Math.max(...cornersAtWestEnd)).toBeCloseTo(3.31774, 5);
    expect(new THREE.Box3().setFromObject(group).max.y).toBeCloseTo(3.4335, 4);
  } finally {
    dispose();
  }
});

it("reads a plan outline and rejects a malformed one", () => {
  expect(parseOutline("0,0;1000,0;1000,500")).toHaveLength(3);
  expect(parseOutline("0,0;1000,0")).toBeNull();
  expect(parseOutline("0,0;1000;1000,500")).toBeNull();
  expect(parseOutline(undefined)).toBeNull();
});

describe("parseBays", () => {
  it("reads a bay's fit-out, not just its width", () => {
    const bays = parseBays("long_hang@0+674.5|s=1486,1804|r=1468;return@674.5+600|d=266,514|v=670");
    expect(bays).not.toBeNull();
    expect(bays).toHaveLength(2);
    expect(bays![0]!.role).toBe("long_hang");
    expect(bays![0]!.shelves).toEqual([1.486, 1.804]);
    expect(bays![0]!.rails).toEqual([1.468]);
    expect(bays![0]!.divider).toBeNull();
    expect(bays![1]!.startM).toBeCloseTo(0.6745, 6);
    expect(bays![1]!.drawers).toEqual([0.266, 0.514]);
    expect(bays![1]!.divider).toBeCloseTo(0.67, 6);
  });

  it("refuses a malformed string rather than drawing half a run", () => {
    expect(parseBays("")).toBeNull();
    expect(parseBays("long_hang")).toBeNull();
    expect(parseBays(undefined)).toBeNull();
  });
});

describe("runEdges", () => {
  it("pairs the long edges of a tapered run so a board can span part of it", () => {
    // A run 2000 along x, its back sloping away by 100: the taper the north
    // wall puts on the wardrobe's return.
    const run = runEdges([
      new THREE.Vector2(0, 0),
      new THREE.Vector2(2, 0),
      new THREE.Vector2(2, 0.7),
      new THREE.Vector2(0, 0.6),
    ]);
    expect(run).not.toBeNull();
    expect(run!.alongY).toBe(false);
    expect(run!.lengthM).toBeCloseTo(2, 6);
    // Both edges must start at the same end, or a board spanning [0, t] twists.
    expect(run!.side[0]![0].x).toBeCloseTo(0, 6);
    expect(run!.side[1]![0].x).toBeCloseTo(0, 6);
    expect(run!.side[0]![1].x).toBeCloseTo(2, 6);
  });

  it("refuses an outline that is not a four-cornered run", () => {
    expect(runEdges([new THREE.Vector2(0, 0), new THREE.Vector2(1, 0), new THREE.Vector2(1, 1)])).toBeNull();
  });
});

it("draws a wardrobe open, with its fronts off, rather than as one solid slab", () => {
  const object = {
    id: "wr01",
    name: "Wardrobe WR01",
    ifc_class: "IfcFurniture",
    kind: "furniture",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 3614, y: 1000, z: 1050 }, maximum: { x: 4234, y: 2349, z: 3750 } },
    properties: {
      "Pset_HomeTwinBedroom.Role": "wardrobe",
      "Pset_HomeTwinBedroom.OutlineMm":
        "4234,1000;3614,1000;3614,2349;4234,2349",
      "Pset_HomeTwinBedroom.PlinthHeightMm": 80,
      "Pset_HomeTwinBedroom.Bays":
        "long_hang@0+674.5|s=1486,1804|r=1468;pull_down@674.5+674.5|s=1982|r=1964|d=266,514",
    },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    expect(renderBedroomObject(object, finishes, track, group)).toBe(true);
    // Plinth, base, two ends, one divider, four boards and two rails: a solid
    // extrusion is two parts, and that is what made this read as a closed door.
    expect(joineryLabels(group).length).toBeGreaterThanOrEqual(10);
    // Drawn as one mesh a material, not one a board.
    let meshes = 0;
    group.traverse((child) => { if (child instanceof THREE.Mesh) meshes += 1; });
    expect(meshes).toBeLessThanOrEqual(5);
    const bounds = new THREE.Box3().setFromObject(group);
    expect(bounds.min.z).toBeCloseTo(1.05, 3);
    expect(bounds.max.z).toBeLessThanOrEqual(3.75 + 1e-6);
    expect(bounds.min.x).toBeGreaterThanOrEqual(3.614 - 1e-6);
    expect(bounds.max.x).toBeLessThanOrEqual(4.234 + 1e-6);
  } finally {
    dispose();
  }
});

it("falls back to a solid run when no bays are stated, rather than drawing nothing", () => {
  const object = {
    id: "wr9",
    name: "Wardrobe WR09",
    ifc_class: "IfcFurniture",
    kind: "furniture",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 0, y: 0, z: 0 }, maximum: { x: 600, y: 2000, z: 2000 } },
    properties: {
      "Pset_HomeTwinBedroom.Role": "wardrobe",
      "Pset_HomeTwinBedroom.OutlineMm": "0,0;600,0;600,2000;0,2000",
    },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    expect(renderBedroomObject(object, finishes, track, group)).toBe(true);
    expect(group.children.length).toBe(2);
  } finally {
    dispose();
  }
});

it("keeps a sliding wardrobe's fit-out behind the 80 mm its tracks take, in the stated interior finish", () => {
  const object = {
    id: "wr01",
    name: "Wardrobe WR01",
    ifc_class: "IfcFurniture",
    kind: "cabinet",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 3614, y: 1000, z: 1050 }, maximum: { x: 4234, y: 2349, z: 3750 } },
    properties: {
      "Pset_HomeTwinBedroom.Role": "wardrobe",
      "Pset_HomeTwinBedroom.OutlineMm": "4234,1000;3614,1000;3614,2349;4234,2349",
      "Pset_HomeTwinBedroom.FrontBearingDeg": 180,
      "Pset_HomeTwinBedroom.PlinthHeightMm": 80,
      "Pset_HomeTwinBedroom.Front": "sliding_walnut_with_one_smoked_bronze_mirror_panel",
      "Pset_HomeTwinBedroom.InteriorFinish": "warm_linen_oak",
      "Pset_HomeTwinBedroom.Bays": "long_hang@0+674.5|s=1486|r=1468;pull_down@674.5+674.5|s=1982|r=1964|d=266,514",
    },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    renderBedroomObject(object, finishes, track, group);
    // The front faces west, so the shelves start 80 mm east of x = 3614.
    for (const shelf of joineryParts(group, "Shelf")) {
      expect(shelf.box.min.x).toBeCloseTo(3.694, 4);
      expect(shelf.material).toBe(finishes.linenOak);
    }
    expect(joineryParts(group, "Sliding track")).toHaveLength(2);
    expect(joineryParts(group, "Drawer front").map((part) => Math.round((part.box.max.z - part.box.min.z) * 1000))).toEqual([245, 245]);
    const [back] = joineryParts(group, "Back panel");
    expect(back!.box.max.x).toBeCloseTo(4.234, 4);
    expect(back!.box.max.x - back!.box.min.x).toBeCloseTo(0.008, 4);
    // Two ends of the run carry the walnut; the rest is the interior.
    expect(joineryParts(group, "End panel").every((part) => part.material === finishes.joineryWood)).toBe(true);
    expect(joineryParts(group, "Hanging rail").every((part) => part.material === finishes.chrome)).toBe(true);
  } finally {
    dispose();
  }
});

it("draws a bedside table as a carcass framing one inset drawer", () => {
  const object = {
    id: "bt01",
    name: "Bedside table BT01",
    ifc_class: "IfcFurniture",
    kind: "furniture",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 500, y: 1000, z: 1390 }, maximum: { x: 900, y: 1320, z: 1570 } },
    properties: { "Pset_HomeTwinBedroom.Role": "bedside_table", "Pset_HomeTwinBedroom.RotationDegrees": 180 },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    renderBedroomObject(object, finishes, track, group);
    const bounds = new THREE.Box3().setFromObject(group);
    expect([bounds.min.x, bounds.max.x, bounds.min.y, bounds.max.y, bounds.min.z, bounds.max.z].map((v) => +v.toFixed(4)))
      .toEqual([0.5, 0.9, 1.0, 1.32, 1.39, 1.57]);
    const [drawer] = joineryParts(group, "Drawer front");
    // 400 wide less two 18 mm sides and two 3 mm gaps; turned 180, so it faces +Y.
    expect((drawer!.box.max.x - drawer!.box.min.x) * 1000).toBeCloseTo(358, 3);
    expect(drawer!.box.max.y).toBeCloseTo(1.32, 4);
  } finally {
    dispose();
  }
});

it("draws a taller floating bedside table with two stacked inset drawers", () => {
  const object = {
    id: "bt02",
    name: "Bedside table BT02",
    ifc_class: "IfcFurniture",
    kind: "furniture",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 2420, y: 1500, z: 1250 }, maximum: { x: 2920, y: 1880, z: 1570 } },
    properties: { "Pset_HomeTwinBedroom.Role": "bedside_table", "Pset_HomeTwinBedroom.RotationDegrees": 180 },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    renderBedroomObject(object, finishes, track, group);
    expect(joineryParts(group, "Drawer front")).toHaveLength(2);
    expect(joineryParts(group, "Finger pull")).toHaveLength(2);
  } finally {
    dispose();
  }
});

it("parses and draws a suspended vanity apron drawer clear of the knee hole", () => {
  const bays = parseBays("drawers@0+300|s=700|d=158,316,474,632;knee@300+633|d=700|db=600|v=682");
  expect(bays![1]!.drawerBaseM).toBeCloseTo(0.6, 6);
  const object = {
    id: "vn01",
    name: "Vanity VN01",
    ifc_class: "IfcFurniture",
    kind: "furniture",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 3834, y: 2000, z: 1050 }, maximum: { x: 4234, y: 2933, z: 1750 } },
    properties: {
      "Pset_HomeTwinBedroom.Role": "vanity",
      "Pset_HomeTwinBedroom.OutlineMm": "3834,2000;4234,2000;4234,2933;3834,2933",
      "Pset_HomeTwinBedroom.FrontBearingDeg": 180,
      "Pset_HomeTwinBedroom.Bays": "drawers@0+300|s=700|d=158,316,474,632;knee@300+633|d=700|db=600|v=682",
    },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    renderBedroomObject(object, finishes, track, group);
    const apron = joineryParts(group, "Drawer front").find((part) => part.box.min.y > 2.3);
    expect(apron).toBeDefined();
    expect((apron!.box.min.z - 1.05) * 1000).toBeCloseTo(601.5, 1);
    expect((apron!.box.max.z - 1.05) * 1000).toBeCloseTo(680.5, 1);
  } finally {
    dispose();
  }
});

it("raises the bed base to 350 mm when StorageBase is set", () => {
  const object = {
    id: "bed",
    name: "Bed BD01",
    ifc_class: "IfcFurniture",
    kind: "furniture",
    room_ids: ["bedroom"],
    bounds: { minimum: { x: 900, y: 1500, z: 1050 }, maximum: { x: 2420, y: 3580, z: 2150 } },
    properties: {
      "Pset_HomeTwinBedroom.Role": "bed",
      "Pset_HomeTwinBedroom.RotationDegrees": 180,
      "Pset_HomeTwinBedroom.StorageBase": true,
    },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    renderBedroomObject(object, finishes, track, group);
    const base = group.children[0]!.children.find((child) => (child as THREE.Mesh).material === finishes.joineryWood)!;
    const box = new THREE.Box3().setFromObject(base);
    expect((box.max.z - box.min.z) * 1000).toBeCloseTo(350, 1);
  } finally {
    dispose();
  }
});

it.each(["wall_panel", "curtain"])("keeps the %s within its IFC envelope", (role) => {
  const object = {
    name: role,
    bounds: { minimum: { x: 100, y: 200, z: 300 }, maximum: { x: 150, y: 1800, z: 2900 } },
    properties: { "Pset_HomeTwinBedroom.Role": role, "Pset_HomeTwinBedroom.Finish": "sheer_linen" },
  } as unknown as BuildingObject;
  const { finishes, track, dispose } = harness();
  try {
    const group = new THREE.Group();
    expect(renderBedroomObject(object, finishes, track, group)).toBe(true);
    const box = new THREE.Box3().setFromObject(group);
    expect([...box.min.toArray(), ...box.max.toArray()].map((v) => Math.round(v * 1000)))
      .toEqual([100, 200, 300, 150, 1800, 2900]);
  } finally {
    dispose();
  }
});
