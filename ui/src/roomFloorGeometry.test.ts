import { describe, expect, it } from "vitest";

import { roomFloorLayers, unifyStairwellHoles } from "./roomFloorGeometry";

const upper = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 4000 },
  { x: 0, y: 4000 },
];
const landing = [
  { x: 1000, y: 0 },
  { x: 2200, y: 0 },
  { x: 2200, y: 1400 },
  { x: 1000, y: 1400 },
];

describe("roomFloorLayers", () => {
  it("draws a lower landing beneath the opening in its parent room", () => {
    const layers = roomFloorLayers({
      upperOutline: upper,
      upperElevationMm: 1050,
      lowerLevels: [{ outline: landing, elevationMm: 0 }],
    });

    expect(layers.map((layer) => layer.elevationMm)).toEqual([1050, 0]);
    expect(layers[1]?.outline).toEqual(landing);
  });
});

describe("unifyStairwellHoles", () => {
  it("merges adjacent stair flight and entrance landing into one clean opening snapped to walls", () => {
    const roomPolygon = [
      { x: 3000, y: 200 },
      { x: 4900, y: 200 },
      { x: 4900, y: 5000 },
      { x: 1000, y: 5000 },
      { x: 1000, y: 7800 },
      { x: 3000, y: 7800 },
    ];
    const stairHole = [
      { x: 3500, y: 1500 },
      { x: 4886, y: 1500 },
      { x: 4886, y: 2778 },
      { x: 3500, y: 2778 },
    ];
    const landingHole = [
      { x: 3500, y: 194 },
      { x: 4886, y: 194 },
      { x: 4886, y: 1500 },
      { x: 3500, y: 1500 },
    ];

    const unified = unifyStairwellHoles(roomPolygon, [stairHole, landingHole]);
    expect(unified).toHaveLength(1);
    expect(unified[0]).toEqual([
      { x: 3500, y: 200 },
      { x: 4900, y: 200 },
      { x: 4900, y: 2778 },
      { x: 3500, y: 2778 },
    ]);
  });

  it("leaves empty holes empty", () => {
    expect(unifyStairwellHoles(upper, [])).toEqual([]);
  });
});
