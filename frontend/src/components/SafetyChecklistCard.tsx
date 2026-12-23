import { useMemo, useState } from "react";
import type { TranslationKey } from "../i18n";
import { useCustomize } from "../personalize";
import type { ChecklistCategory, HomeSmartChecklistCard } from "../types/config";
import type { DiscoveredEntity, Room } from "../types/discovery";
import type { HomeAssistant } from "../types/home-assistant";
import { useEscape } from "../useEscape";
import { useTallTile, useWideTile } from "./EditableGrid";
import { HDIcon, type IconName } from "./HDIcon";
import { HDSelect } from "./HDSelect";

export interface SafetyIssue {
  entityId: string;
  name: string;
  roomName?: string;
  category: ChecklistCategory;
  domain: string;
  canFix: boolean;
}

export interface SafetyEvaluation {
  issues: SafetyIssue[];
  monitoredCount: number;
  allSafe: boolean;
}

const DOOR_CLASSES = new Set(["door", "window", "garage_door", "opening"]);
const ALL_CATEGORIES: ChecklistCategory[] = ["doors", "locks", "lights", "climate", "switches", "alarm"];

const CAT_ICON: Record<ChecklistCategory, IconName> = {
  doors: "door",
  locks: "unlock",
  lights: "light",
  climate: "climate",
  switches: "switch",
  alarm: "shield",
};

const CAT_LABEL: Record<ChecklistCategory, TranslationKey> = {
  doors: "checklistCatDoors",
  locks: "checklistCatLocks",
  lights: "checklistCatLights",
  climate: "checklistCatClimate",
  switches: "checklistCatSwitches",
  alarm: "checklistCatAlarm",
};

/** Pure evaluator for Safety & Leave-Home / Sleep Guard across any Home Assistant setup. */
export function evaluateSafetyChecklist(
  hass: HomeAssistant,
  rooms: Room[],
  card: HomeSmartChecklistCard,
): SafetyEvaluation {
  const categories = new Set<ChecklistCategory>(card.categories && card.categories.length > 0 ? card.categories : ["doors", "locks", "lights", "climate"]);
  const excluded = new Set(card.excluded ?? []);
  const trackedSwitches = new Set(card.tracked_switches ?? []);
  const seen = new Set<string>();
  const issues: SafetyIssue[] = [];
  let monitoredCount = 0;

  const inspect = (entity: DiscoveredEntity, roomName?: string) => {
    if (seen.has(entity.entity_id) || excluded.has(entity.entity_id)) return;
    seen.add(entity.entity_id);
    const st = hass.states[entity.entity_id];
    if (!st || st.state === "unavailable" || st.state === "unknown") return;
    const dc = String(st.attributes?.device_class ?? entity.device_class ?? "").toLowerCase();

    if (categories.has("doors")) {
      if (entity.domain === "binary_sensor" && DOOR_CLASSES.has(dc)) {
        monitoredCount += 1;
        if (st.state === "on") {
          issues.push({ entityId: entity.entity_id, name: entity.name, roomName, category: "doors", domain: entity.domain, canFix: false });
        }
        return;
      }
      if (entity.domain === "cover") {
        monitoredCount += 1;
        if (st.state === "open" || st.state === "opening") {
          issues.push({ entityId: entity.entity_id, name: entity.name, roomName, category: "doors", domain: entity.domain, canFix: true });
        }
        return;
      }
    }

    if (categories.has("locks") && entity.domain === "lock") {
      monitoredCount += 1;
      if (st.state === "unlocked") {
        issues.push({ entityId: entity.entity_id, name: entity.name, roomName, category: "locks", domain: entity.domain, canFix: true });
      }
      return;
    }

    if (categories.has("lights") && entity.domain === "light") {
      monitoredCount += 1;
      if (st.state === "on") {
        issues.push({ entityId: entity.entity_id, name: entity.name, roomName, category: "lights", domain: entity.domain, canFix: true });
      }
      return;
    }

    if (categories.has("climate") && entity.domain === "climate") {
      monitoredCount += 1;
      if (st.state !== "off") {
        issues.push({ entityId: entity.entity_id, name: entity.name, roomName, category: "climate", domain: entity.domain, canFix: true });
      }
      return;
    }

    if (categories.has("switches") && ["switch", "input_boolean", "fan"].includes(entity.domain)) {
      if (trackedSwitches.size > 0 && !trackedSwitches.has(entity.entity_id)) return;
      if (trackedSwitches.size === 0 && entity.domain !== "fan") return;
      monitoredCount += 1;
      if (st.state === "on") {
        issues.push({ entityId: entity.entity_id, name: entity.name, roomName, category: "switches", domain: entity.domain, canFix: true });
      }
      return;
    }

    if (categories.has("alarm") && entity.domain === "alarm_control_panel") {
      monitoredCount += 1;
      if (st.state === "disarmed") {
        issues.push({ entityId: entity.entity_id, name: entity.name, roomName, category: "alarm", domain: entity.domain, canFix: false });
      }
    }
  };

  for (const room of rooms) {
    const rName = room.id === "__unassigned__" ? undefined : room.name;
    for (const entity of room.entities) inspect(entity, rName);
  }

  // Also inspect explicitly tracked switches that might not be inside a discovered room
  for (const id of trackedSwitches) {
    if (seen.has(id) || excluded.has(id)) continue;
    const st = hass.states[id];
    if (!st) continue;
    inspect({
      entity_id: id,
      domain: id.split(".")[0],
      name: String(st.attributes?.friendly_name ?? id),
      area_id: "",
      device_id: null,
      device_class: (st.attributes?.device_class as string | undefined) ?? null,
      icon: null,
    });
  }

  return { issues, monitoredCount, allSafe: issues.length === 0 };
}

async function fixIssue(hass: HomeAssistant, issue: SafetyIssue): Promise<void> {
  if (issue.domain === "light") await hass.callService("light", "turn_off", { entity_id: issue.entityId });
  else if (issue.domain === "climate") await hass.callService("climate", "turn_off", { entity_id: issue.entityId });
  else if (issue.domain === "cover") await hass.callService("cover", "close_cover", { entity_id: issue.entityId });
  else if (issue.domain === "lock") await hass.callService("lock", "lock", { entity_id: issue.entityId });
  else if (issue.domain === "switch") await hass.callService("switch", "turn_off", { entity_id: issue.entityId });
  else if (issue.domain === "fan") await hass.callService("fan", "turn_off", { entity_id: issue.entityId });
  else if (issue.domain === "input_boolean") await hass.callService("input_boolean", "turn_off", { entity_id: issue.entityId });
}

export function SafetyChecklistCard({
  card,
  editing,
  hass,
  onOpenConfig,
  t,
}: {
  card: HomeSmartChecklistCard;
  editing: boolean;
  hass: HomeAssistant;
  onOpenConfig?: () => void;
  t: (key: TranslationKey) => string;
}) {
  const wide = useWideTile();
  const tall = useTallTile();
  const customize = useCustomize();
  const rooms = customize?.rooms() ?? [];
  const evalRes = useMemo(() => evaluateSafetyChecklist(hass, rooms, card), [hass.states, rooms, card]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const fixable = evalRes.issues.filter((i) => i.canFix);
  const title = card.title || (card.mode === "sleep" ? t("checklistModeSleep") : t("checklistTitle"));

  const secureAll = async () => {
    if (busy) return;
    if (card.confirm_action !== false && !confirming) {
      setConfirming(true);
      window.setTimeout(() => setConfirming(false), 3500);
      return;
    }
    setConfirming(false);
    setBusy(true);
    try {
      const byDomain = new Map<string, string[]>();
      for (const issue of fixable) {
        byDomain.set(issue.domain, [...(byDomain.get(issue.domain) ?? []), issue.entityId]);
      }
      const calls: Promise<unknown>[] = [];
      for (const [dom, ids] of byDomain.entries()) {
        const svc = dom === "cover" ? "close_cover" : dom === "lock" ? "lock" : "turn_off";
        calls.push(hass.callService(dom, svc, { entity_id: ids }));
      }
      if (card.action_scene) {
        const dom = card.action_scene.split(".")[0];
        if (dom === "scene" || dom === "script") {
          calls.push(hass.callService(dom, "turn_on", { entity_id: card.action_scene }));
        }
      }
      await Promise.allSettled(calls);
    } finally {
      setBusy(false);
    }
  };

  const maxRows = tall ? 8 : wide ? 4 : 2;

  return (
    <article className={`device-tile hs-chk-card${evalRes.allSafe ? " hs-chk-card--safe" : " hs-chk-card--warn"}`}>
      <header className="hs-chk-head">
        <div className="hs-chk-head__left">
          <span className={`hs-chk-icon${evalRes.allSafe ? " hs-chk-icon--safe" : " hs-chk-icon--warn"}`}>
            <HDIcon name={evalRes.allSafe ? "check" : "shield"} size={17} />
          </span>
          <div className="hs-chk-title">
            <strong>{title}</strong>
            <small>
              {evalRes.allSafe
                ? t("checklistAllSafe").replace("{count}", String(evalRes.monitoredCount))
                : t("checklistNeedsAttention").replace("{count}", String(evalRes.issues.length))}
            </small>
          </div>
        </div>
        {editing && onOpenConfig && (
          <button aria-label={t("checklistConfigure")} className="device-sub-btn" onClick={onOpenConfig} type="button">
            <HDIcon name="settings" size={14} />
          </button>
        )}
      </header>

      {!evalRes.allSafe && (
        <div className="hs-chk-list" onPointerDown={(e) => e.stopPropagation()}>
          {evalRes.issues.slice(0, maxRows).map((issue) => (
            <div className="hs-chk-row" key={issue.entityId}>
              <HDIcon name={CAT_ICON[issue.category]} size={14} />
              <span className="hs-chk-row__name">
                <b>{issue.name}</b>
                {issue.roomName && <small> · {issue.roomName}</small>}
              </span>
              {issue.canFix && !editing && (
                <button
                  className="hs-chk-fix-btn"
                  onClick={() => void fixIssue(hass, issue)}
                  type="button"
                >
                  {issue.domain === "lock" ? t("lock") : issue.domain === "cover" ? t("close") : t("turnOff")}
                </button>
              )}
            </div>
          ))}
          {evalRes.issues.length > maxRows && (
            <small className="hs-chk-more">+{evalRes.issues.length - maxRows} {t("checklistMore")}</small>
          )}
        </div>
      )}

      {(fixable.length > 0 || card.action_scene) && !editing && (
        <button
          className={`hs-chk-master${confirming ? " hs-chk-master--confirm" : ""}`}
          disabled={busy}
          onClick={() => void secureAll()}
          onPointerDown={(e) => e.stopPropagation()}
          type="button"
        >
          <HDIcon name={confirming ? "check" : "power"} size={15} />
          <span>{confirming ? t("checklistConfirmSecure") : t("checklistSecureAll")}</span>
        </button>
      )}
    </article>
  );
}

export function SafetyChecklistSheet({
  card,
  hass,
  onChange,
  onClose,
  t,
}: {
  card: HomeSmartChecklistCard;
  hass: HomeAssistant;
  onChange: (next: HomeSmartChecklistCard) => void;
  onClose: () => void;
  t: (key: TranslationKey) => string;
}) {
  useEscape(onClose);
  const customize = useCustomize();
  const rooms = customize?.rooms() ?? [];
  const [query, setQuery] = useState("");
  const categories: ChecklistCategory[] = card.categories && card.categories.length > 0 ? card.categories : ["doors", "locks", "lights", "climate"];
  const q = query.trim().toLowerCase();

  const allEntities = useMemo(() => {
    const seen = new Set<string>();
    const out: DiscoveredEntity[] = [];
    for (const r of rooms) {
      for (const e of r.entities) {
        if (!seen.has(e.entity_id)) { seen.add(e.entity_id); out.push(e); }
      }
    }
    return out;
  }, [rooms]);

  const switchCandidates = useMemo(
    () => allEntities.filter((e) => ["switch", "input_boolean", "fan"].includes(e.domain) && (!q || `${e.name} ${e.entity_id}`.toLowerCase().includes(q))).slice(0, 40),
    [allEntities, q],
  );
  const excludeCandidates = useMemo(
    () => allEntities.filter((e) => ["light", "climate", "cover", "lock", "binary_sensor", "switch", "fan"].includes(e.domain) && (!q || `${e.name} ${e.entity_id}`.toLowerCase().includes(q))).slice(0, 40),
    [allEntities, q],
  );
  const sceneOptions = useMemo(() => {
    const items = Object.entries(hass.states ?? {})
      .filter(([id]) => id.startsWith("scene.") || id.startsWith("script."))
      .map(([id, st]) => ({ value: id, label: `${String(st.attributes?.friendly_name ?? id)} (${id.split(".")[0]})` }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [{ value: "", label: t("none") }, ...items];
  }, [hass.states, t]);

  const toggleCat = (cat: ChecklistCategory) => {
    const next = categories.includes(cat) ? categories.filter((c) => c !== cat) : [...categories, cat];
    if (next.length > 0) onChange({ ...card, categories: next });
  };

  const toggleList = (field: "tracked_switches" | "excluded", id: string) => {
    const cur = card[field] ?? [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    onChange({ ...card, [field]: next });
  };

  return (
    <div aria-label={t("checklistConfigure")} aria-modal="true" className="hd-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog">
      <section className="hd-sheet hs-studio-sheet">
        <header className="hd-sheet__header">
          <div>
            <span className="eyebrow">{t("checklistTitle")}</span>
            <h2>{t("checklistConfigure")}</h2>
          </div>
          <button className="hd-sheet__close" onClick={onClose} type="button">{t("doneEditing")}</button>
        </header>

        <div className="hs-studio-body">
          <div className="hs-studio-row">
            <label className="hs-studio-field">
              <span className="eyebrow">{t("pageName")}</span>
              <input className="st-input st-input--framed" maxLength={60} onChange={(e) => onChange({ ...card, title: e.target.value })} placeholder={t("checklistTitle")} value={card.title} />
            </label>
            <label className="hs-studio-field">
              <span className="eyebrow">{t("checklistMode")}</span>
              <HDSelect
                ariaLabel={t("checklistMode")}
                onChange={(mode) => onChange({ ...card, mode: mode as HomeSmartChecklistCard["mode"] })}
                options={[
                  { value: "leave", label: t("checklistModeLeave") },
                  { value: "sleep", label: t("checklistModeSleep") },
                  { value: "custom", label: t("checklistModeCustom") },
                ]}
                value={card.mode ?? "leave"}
              />
            </label>
          </div>

          <div className="hs-studio-field">
            <span className="eyebrow">{t("checklistCategories")}</span>
            <div className="hs-domain-chips">
              {ALL_CATEGORIES.map((cat) => {
                const on = categories.includes(cat);
                return (
                  <button aria-pressed={on} className={`hs-domain-chip${on ? " hs-domain-chip--on" : ""}`} key={cat} onClick={() => toggleCat(cat)} type="button">
                    {t(CAT_LABEL[cat])}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="hs-studio-field">
            <span className="eyebrow">{t("checklistActionScene")}</span>
            <HDSelect
              ariaLabel={t("checklistActionScene")}
              onChange={(action_scene) => onChange({ ...card, action_scene: action_scene || undefined })}
              options={sceneOptions}
              value={card.action_scene ?? ""}
            />
          </label>

          <label className="hd-detail__confirm">
            <span><b>{t("checklistConfirmToggle")}</b></span>
            <input checked={card.confirm_action !== false} className="st-switch" onChange={(e) => onChange({ ...card, confirm_action: e.target.checked })} type="checkbox" />
          </label>

          <label className="hd-search">
            <HDIcon name="search" size={16} />
            <input onChange={(e) => setQuery(e.target.value)} placeholder={t("searchDevices")} type="search" value={query} />
          </label>

          {categories.includes("switches") && (
            <div className="hs-studio-field">
              <span className="eyebrow">{t("checklistTrackedSwitches")} ({card.tracked_switches?.length ?? 0})</span>
              <div className="hd-picker__rows" style={{ maxHeight: 140, overflowY: "auto" }}>
                {switchCandidates.map((e) => {
                  const on = (card.tracked_switches ?? []).includes(e.entity_id);
                  return (
                    <button aria-pressed={on} className={`hd-picker__row${on ? " hd-picker__row--on" : ""}`} key={e.entity_id} onClick={() => toggleList("tracked_switches", e.entity_id)} type="button">
                      <span className="hd-picker__copy"><strong>{e.name}</strong><code>{e.entity_id}</code></span>
                      <span className="hd-picker__check">{on && <HDIcon name="check" size={16} />}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="hs-studio-field">
            <span className="eyebrow">{t("checklistExcluded")} ({card.excluded?.length ?? 0})</span>
            <small className="hs-ic-hint">{t("checklistExcludedHint")}</small>
            <div className="hd-picker__rows" style={{ maxHeight: 150, overflowY: "auto" }}>
              {excludeCandidates.map((e) => {
                const on = (card.excluded ?? []).includes(e.entity_id);
                return (
                  <button aria-pressed={on} className={`hd-picker__row${on ? " hd-picker__row--on" : ""}`} key={e.entity_id} onClick={() => toggleList("excluded", e.entity_id)} type="button">
                    <span className="hd-picker__copy"><strong>{e.name}</strong><code>{e.entity_id}</code></span>
                    <span className="hd-picker__check">{on && <HDIcon name="check" size={16} />}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export const CHECKLIST_CSS = String.raw`
.app-shell .hs-chk-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: calc(var(--u, 8px) * 1.1);
  padding: calc(var(--u, 8px) * 1.6);
  min-width: 0;
  min-height: 0;
  cursor: default;
}
.app-shell .hs-chk-card--safe {
  border-color: rgba(52, 211, 153, 0.34);
  background: linear-gradient(155deg, rgba(16, 185, 129, 0.14), rgba(255, 255, 255, 0.08));
}
.app-shell .hs-chk-card--warn {
  border-color: rgba(251, 191, 36, 0.36);
}
.app-shell .hs-chk-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(var(--u, 8px) * 0.9);
}
.app-shell .hs-chk-head__left {
  display: flex;
  align-items: center;
  gap: calc(var(--u, 8px) * 1);
  min-width: 0;
}
.app-shell .hs-chk-icon {
  width: calc(var(--u, 8px) * 3.8);
  height: calc(var(--u, 8px) * 3.8);
  flex: none;
  border-radius: 50%;
  display: grid;
  place-items: center;
}
.app-shell .hs-chk-icon--safe {
  background: rgba(52, 211, 153, 0.24);
  color: #6ee7b7;
}
.app-shell .hs-chk-icon--warn {
  background: rgba(251, 191, 36, 0.22);
  color: #fcd34d;
}
.app-shell .hs-chk-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.app-shell .hs-chk-title strong {
  font-size: calc(var(--u, 8px) * 1.85);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-shell .hs-chk-title small {
  font-size: calc(var(--u, 8px) * 1.35);
  opacity: 0.78;
}
.app-shell .hs-chk-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.app-shell .hs-chk-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: calc(var(--u, 8px) * 0.65) calc(var(--u, 8px) * 1);
  border-radius: calc(var(--u, 8px) * 1.2);
  background: rgba(255, 255, 255, 0.08);
  font-size: calc(var(--u, 8px) * 1.4);
}
.app-shell .hs-chk-row__name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-shell .hs-chk-row__name small {
  opacity: 0.68;
}
.app-shell .hs-chk-fix-btn {
  flex: none;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.12);
  color: inherit;
  font-size: calc(var(--u, 8px) * 1.25);
  font-weight: 600;
  cursor: pointer;
}
.app-shell .hs-chk-more {
  font-size: calc(var(--u, 8px) * 1.25);
  opacity: 0.7;
  text-align: center;
}
.app-shell .hs-chk-master {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  height: calc(var(--u, 8px) * 4.4);
  border-radius: 999px;
  border: 0;
  background: var(--paper, #f4edd9);
  color: var(--paper-ink, #2b2418);
  font-size: calc(var(--u, 8px) * 1.45);
  font-weight: 700;
  cursor: pointer;
}
.app-shell .hs-chk-master--confirm {
  background: #ef4444;
  color: #fff;
}
`;
