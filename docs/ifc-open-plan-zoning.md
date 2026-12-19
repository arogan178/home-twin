# Dining areas in an open-plan IFC4 room

Home Twin keeps the kitchen, dining area and living area in one
[IfcSpace](https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD2_TC1/HTML/link/ifcspace.htm).
Moving a table changes where the dining light belongs. It leaves the room
boundary and floor area unchanged.

For a placement check, derive the dining footprint from the table geometry
and compare it with the pendant position. Use the fixture's switching group
for control. Keep the footprint disposable so a furniture edit cannot leave
a stale polygon in the reviewed plan.

## When to give the area an identity

A saved lighting scene might need to refer to the same area across furniture
changes. In that case, use an
[IfcSpatialZone](https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD2_TC1/HTML/link/ifcspatialzone.htm)
with a stable GlobalId. Choose LIGHTING for a lighting target. For a general
dining region, use USERDEFINED and describe the function in ObjectType.

Keep each fixture contained in its room. Associate it with the zone through
[IfcRelReferencedInSpatialStructure](https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD2_TC1/HTML/link/ifcrelreferencedinspatialstructure.htm).
This lets a fixture serve overlapping areas while keeping one containment path.

## Alternatives and checks

- A nested IfcSpace would appear in room queries and could double-count floor
  area. Reserve it for subdivisions that need their own room boundaries.
- IfcZone can group spaces but cannot store an independent footprint.
- A virtual boundary makes sense when two adjoining spaces need a shared
  boundary without a wall. The edge of a movable table has no such role.

Before adding zone support, round-trip a synthetic IFC with two overlapping
zones and one shared fixture. Check that the room count, floor area, fixture
containment, zone identifiers and both references survive reopening. Verify
the same relationships in the intended downstream viewer or exporter.
