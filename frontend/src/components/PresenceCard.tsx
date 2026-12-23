import { useMemo } from "react";
import type { TranslationKey } from "../i18n";
import { isTemperatureSensor } from "../personalize";
import type { DiscoveryResponse, Room } from "../types/discovery";
import type { HomeAssistant } from "../types/home-assistant";
import { useTallTile, useWideTile } from "./EditableGrid";
import { HDIcon, RoomIcon } from "./HDIcon";
import { since } from "./WideControls";

export interface RoomPresenceStatus {
  room: Room;
  occupied: boolean;
  sensorCount: number;
  lastChanged?: string;
  lightsOn: number;
  temperature?: string;
}

export interface PresenceOverview {
  people: Array<{ id: string; name: string; home: boolean; state: string; picture?: string }>;
  rooms: RoomPresenceStatus[];
  occupiedCount: number;
}

const PRESENCE_CLASSES = new Set(["occupancy", "presence", "motion"]);
const PRESENCE_RX = /(presence|occupancy|mmwave|fp2|ld2410|human|motion)/i;

/** Pure evaluator for Room Presence & mmWave Occupancy across any Home Assistant setup. */
export function computeRoomPresence(hass: HomeAssistant, rooms: Room[]): PresenceOverview {
  const people = Object.entries(hass.states ?? {})
    .filter(([id]) => id.startsWith("person."))
    .map(([id, st]) => ({
      id,
      name: String(st.attributes?.friendly_name ?? id.slice("person.".length)),
      home: st.state === "home",
      state: st.state,
      picture: typeof st.attributes?.entity_picture === "string" ? st.attributes.entity_picture : undefined,
    }))
    .sort((a, b) => Number(b.home) - Number(a.home) || a.name.localeCompare(b.name));

  const evaluated: RoomPresenceStatus[] = [];
  for (const room of rooms) {
    if (room.id === "__unassigned__") continue;
    let sensorCount = 0;
    let occupied = false;
    let latestTs = 0;
    let lastChanged: string | undefined;
    let lightsOn = 0;
    let temperature: string | undefined;

    for (const entity of room.entities) {
      const st = hass.states[entity.entity_id];
      if (!st) continue;
      if (entity.domain === "light" && st.state === "on") {
        lightsOn += 1;
      }
      if (!temperature && entity.domain === "sensor" && isTemperatureSensor({ ...st, entity_id: st.entity_id ?? entity.entity_id })) {
        const val = Number.parseFloat(st.state);
        if (Number.isFinite(val)) {
          const unit = typeof st.attributes?.unit_of_measurement === "string" ? st.attributes.unit_of_measurement : "°";
          temperature = `${Math.round(val * 10) / 10}${unit}`;
        }
      }
      if (entity.domain === "binary_sensor") {
        const dc = String(st.attributes?.device_class ?? entity.device_class ?? "").toLowerCase();
        if (PRESENCE_CLASSES.has(dc) || PRESENCE_RX.test(`${entity.entity_id} ${entity.name}`)) {
          sensorCount += 1;
          if (st.state === "on") occupied = true;
          const ts = Date.parse(st.last_changed || "");
          if (Number.isFinite(ts) && ts > latestTs) {
            latestTs = ts;
            lastChanged = st.last_changed;
          }
        }
      }
    }

    if (sensorCount > 0 || lightsOn > 0) {
      evaluated.push({ room, occupied, sensorCount, lastChanged, lightsOn, temperature });
    }
  }

  evaluated.sort(
    (a, b) =>
      Number(b.occupied) - Number(a.occupied) ||
      Number(b.sensorCount > 0) - Number(a.sensorCount > 0) ||
      b.lightsOn - a.lightsOn ||
      a.room.name.localeCompare(b.room.name),
  );

  return {
    people,
    rooms: evaluated,
    occupiedCount: evaluated.filter((r) => r.occupied).length,
  };
}

export function PresenceCard({
  data,
  hass,
  language,
  t,
}: {
  data: DiscoveryResponse;
  hass: HomeAssistant;
  language?: string;
  t: (key: TranslationKey) => string;
}) {
  const wide = useWideTile();
  const tall = useTallTile();
  const overview = useMemo(() => computeRoomPresence(hass, data.rooms), [hass.states, data.rooms]);

  const openRoom = (roomId: string) => {
    window.dispatchEvent(new CustomEvent("HOMESMART-open-room", { detail: roomId }));
  };

  const maxRooms = tall ? 8 : wide ? 6 : 3;
  const shownRooms = overview.rooms.slice(0, maxRooms);
  const homePeople = overview.people.filter((p) => p.home);

  return (
    <div className={`widget-card hs-pres-card${wide ? " hs-pres-card--wide" : ""}`}>
      <header className="hs-pres-head">
        <div className="hs-pres-head__left">
          <span className="hs-pres-icon"><HDIcon name="people" size={18} /></span>
          <div>
            <strong>{t("presenceRadarTitle")}</strong>
            <small>
              {overview.occupiedCount > 0
                ? t("presenceRoomsOccupied").replace("{count}", String(overview.occupiedCount))
                : t("presenceNoMotion")}
            </small>
          </div>
        </div>
        {overview.people.length > 0 && (
          <div className="hs-pres-people">
            {overview.people.slice(0, wide ? 5 : 2).map((p) => (
              <span className={`hs-pres-person${p.home ? " hs-pres-person--home" : ""}`} key={p.id} title={`${p.name}: ${p.state}`}>
                <i />
                {p.name}
              </span>
            ))}
            {!wide && homePeople.length > 2 && <span className="hs-pres-person hs-pres-person--home">+{homePeople.length - 2}</span>}
          </div>
        )}
      </header>

      {shownRooms.length === 0 ? (
        <p className="hs-pres-empty">{t("presenceNoSensors")}</p>
      ) : (
        <div className={`hs-pres-grid${wide ? " hs-pres-grid--wide" : ""}`}>
          {shownRooms.map((item) => (
            <button
              className={`hs-pres-room${item.occupied ? " hs-pres-room--on" : ""}`}
              key={item.room.id}
              onClick={() => openRoom(item.room.id)}
              type="button"
            >
              <span className="hs-pres-room__top">
                <RoomIcon room={item.room} size={16} />
                <i className={`hs-pres-dot${item.occupied ? " hs-pres-dot--on" : ""}`} />
              </span>
              <b>{item.room.name}</b>
              <small>
                {item.occupied
                  ? t("presenceOccupied")
                  : item.lastChanged
                    ? since(item.lastChanged, language)
                    : t("presenceClear")}
                {item.temperature ? ` · ${item.temperature}` : ""}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const PRESENCE_CSS = String.raw`
.app-shell .hs-pres-card {
  display: flex;
  flex-direction: column;
  gap: calc(var(--u, 8px) * 1.2);
  padding: calc(var(--u, 8px) * 1.6);
  min-width: 0;
  min-height: 0;
}
.app-shell .hs-pres-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(var(--u, 8px) * 1);
  flex-wrap: wrap;
}
.app-shell .hs-pres-head__left {
  display: flex;
  align-items: center;
  gap: calc(var(--u, 8px) * 1);
  min-width: 0;
}
.app-shell .hs-pres-head__left strong {
  display: block;
  margin: 0;
  max-width: none;
  font-size: calc(var(--u, 8px) * 1.85);
  font-weight: 650;
  line-height: 1.2;
}
.app-shell .hs-pres-head__left small {
  font-size: calc(var(--u, 8px) * 1.3);
  opacity: 0.72;
}
.app-shell .hs-pres-icon {
  width: calc(var(--u, 8px) * 3.8);
  height: calc(var(--u, 8px) * 3.8);
  flex: none;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: rgba(52, 211, 153, 0.2);
  color: #6ee7b7;
}
.app-shell .hs-pres-people {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.app-shell .hs-pres-person {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  font-size: calc(var(--u, 8px) * 1.25);
  opacity: 0.65;
}
.app-shell .hs-pres-person i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.45);
}
.app-shell .hs-pres-person--home {
  opacity: 1;
  background: rgba(52, 211, 153, 0.18);
  color: #a7f3d0;
}
.app-shell .hs-pres-person--home i {
  background: #34d399;
  box-shadow: 0 0 6px #34d399;
}
.app-shell .hs-pres-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: calc(var(--u, 8px) * 0.8);
  flex: 1;
  align-content: start;
}
.app-shell .hs-pres-grid--wide {
  grid-template-columns: repeat(auto-fill, minmax(calc(var(--u, 8px) * 14), 1fr));
}
.app-shell .hs-pres-room {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: calc(var(--u, 8px) * 0.9) calc(var(--u, 8px) * 1.1);
  border-radius: calc(var(--u, 8px) * 1.5 * var(--hd-r, 1));
  border: 1px solid rgba(255, 255, 255, 0.11);
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.app-shell .hs-pres-room--on {
  border-color: rgba(52, 211, 153, 0.45);
  background: rgba(16, 185, 129, 0.16);
}
.app-shell .hs-pres-room__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.app-shell .hs-pres-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.26);
}
.app-shell .hs-pres-dot--on {
  background: #34d399;
  box-shadow: 0 0 8px #34d399;
}
.app-shell .hs-pres-room b {
  font-size: calc(var(--u, 8px) * 1.45);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-shell .hs-pres-room small {
  font-size: calc(var(--u, 8px) * 1.2);
  opacity: 0.72;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-shell .hs-pres-empty {
  margin: 0;
  font-size: calc(var(--u, 8px) * 1.35);
  opacity: 0.7;
}
`;
