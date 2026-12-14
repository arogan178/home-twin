import type { RoomId, WholePlan } from "./types";

/** Compact plan navigator. The room list provides the same destinations by keyboard. */
export function FloorLocator({ plan, active, onSelect }: {
  plan: WholePlan;
  active: RoomId | null;
  onSelect: (id: RoomId) => void;
}) {
  const points = plan.rooms.flatMap(({ ceiling }) => ceiling.polygon.outer);
  if (!points.length) return null;
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => -y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;
  if (!width || !height) return null;
  return (
    <svg className="floor-locator" viewBox={`${left} ${top} ${width} ${height}`} aria-hidden="true">
      {plan.rooms.map(({ room, ceiling }) => (
        <path key={room.id} className={room.id === active ? "is-current" : undefined}
          fillRule="evenodd" vectorEffect="non-scaling-stroke"
          d={[ceiling.polygon.outer, ...ceiling.polygon.holes].map((ring) =>
            `M${ring.map(({ x, y }) => `${x},${-y}`).join("L")}Z`).join(" ")}
          onClick={() => onSelect(room.id)}>
          <title>{room.name}</title>
        </path>
      ))}
    </svg>
  );
}
