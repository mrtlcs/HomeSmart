import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { safeIntlLocale, type TranslationKey } from "../i18n";
import type { HomeSmartIntercomCard, HomeSmartIntercomPreset } from "../types/config";
import type { HomeAssistant } from "../types/home-assistant";
import { useEscape } from "../useEscape";
import { useTallTile, useWideTile } from "./EditableGrid";
import { HDIcon } from "./HDIcon";
import { HDSelect } from "./HDSelect";

export interface IntercomTargetOption {
  id: string;
  name: string;
  kind: "speaker" | "tv" | "satellite";
  available: boolean;
}

export interface IntercomNotifyOption {
  id: string; // e.g. "notify.mobile_app_iphone"
  service: string; // e.g. "mobile_app_iphone"
  name: string;
  kind: "phone" | "tv" | "other";
}

export interface IntercomTtsOption {
  value: string; // "auto" | "tts.<entity>" | "service:tts.<svc>" | "service:chime_tts.say"
  label: string;
  kind: "auto" | "entity" | "service" | "chime";
}

export interface IntercomLogEntry {
  id: string;
  card_id?: string;
  sender: string;
  sender_id?: string;
  text: string;
  targets: string[];
  notify_targets: string[];
  at: number;
}

const LOCAL_LOG_KEY = "homesmart_intercom_log_v1";

function isTvPlayer(entityId: string, attrs: Record<string, unknown>): boolean {
  const dc = String(attrs.device_class ?? "").toLowerCase();
  const hay = `${entityId} ${String(attrs.friendly_name ?? "")}`.toLowerCase();
  return dc === "tv" || /\b(tv|tivi|television|samsung|webos|bravia|chromecast|android_tv|shield)\b/.test(hay);
}

/** Dynamically discover all speakers, TVs, and Assist satellites from Home Assistant (no hardcoded devices). */
export function discoverMediaTargets(hass: HomeAssistant): IntercomTargetOption[] {
  const out: IntercomTargetOption[] = [];
  for (const [id, st] of Object.entries(hass.states ?? {})) {
    if (!id.startsWith("media_player.") && !id.startsWith("assist_satellite.")) continue;
    const available = st.state !== "unavailable";
    const name = String(st.attributes?.friendly_name ?? id.split(".")[1].replaceAll("_", " "));
    const kind: IntercomTargetOption["kind"] = id.startsWith("assist_satellite.")
      ? "satellite"
      : isTvPlayer(id, st.attributes ?? {})
        ? "tv"
        : "speaker";
    out.push({ id, name, kind, available });
  }
  return out.sort((a, b) => Number(b.available) - Number(a.available) || a.name.localeCompare(b.name));
}

/** Dynamically discover all notify.* services (phones via mobile_app, TVs, etc.) for Home <-> Away communication. */
export function discoverNotifyTargets(hass: HomeAssistant): IntercomNotifyOption[] {
  const notifyDomain = hass.services?.notify ?? {};
  const out: IntercomNotifyOption[] = [];
  for (const [svc, meta] of Object.entries(notifyDomain)) {
    if (svc === "send_message" || svc === "persistent_notification") continue;
    const id = `notify.${svc}`;
    const rawName = (typeof meta?.name === "string" && meta.name.trim()) ? meta.name.trim() : svc.replace(/^mobile_app_/, "").replaceAll("_", " ");
    const kind: IntercomNotifyOption["kind"] = svc.startsWith("mobile_app_")
      ? "phone"
      : /(tv|webos|samsung|lg|android|firetv)/i.test(svc)
        ? "tv"
        : "other";
    out.push({ id, service: svc, name: rawName, kind });
  }
  return out.sort((a, b) => (a.kind === "phone" ? 0 : 1) - (b.kind === "phone" ? 0 : 1) || a.name.localeCompare(b.name));
}

/** Dynamically discover all installed TTS engines (tts.* entities, tts.*_say services, chime_tts.say). */
export function discoverTtsEngines(hass: HomeAssistant): IntercomTtsOption[] {
  const out: IntercomTtsOption[] = [];
  const seen = new Set<string>();

  for (const [id, st] of Object.entries(hass.states ?? {})) {
    if (!id.startsWith("tts.")) continue;
    const label = String(st.attributes?.friendly_name ?? id.slice(4).replaceAll("_", " "));
    out.push({ value: id, label: `${label} (${id})`, kind: "entity" });
    seen.add(id);
  }

  if (hass.services?.chime_tts?.say) {
    out.push({ value: "service:chime_tts.say", label: "Chime TTS (chime_tts.say)", kind: "chime" });
  }

  for (const svc of Object.keys(hass.services?.tts ?? {})) {
    if (svc === "speak" || svc === "clear_cache" || svc === "remove_cache") continue;
    const value = `service:tts.${svc}`;
    if (seen.has(value)) continue;
    const metaName = hass.services?.tts?.[svc]?.name;
    const label = typeof metaName === "string" && metaName.trim() ? `${metaName.trim()} (tts.${svc})` : `tts.${svc}`;
    out.push({ value, label, kind: "service" });
  }

  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** Match away family members (`person.*` not "home") to their `notify.mobile_app_*` services. */
export function resolveAwayNotifyTargets(hass: HomeAssistant, available: IntercomNotifyOption[]): string[] {
  const phones = available.filter((n) => n.kind === "phone");
  if (phones.length === 0) return [];
  const awayPeople = Object.entries(hass.states ?? {})
    .filter(([id, st]) => id.startsWith("person.") && st.state !== "home" && st.state !== "unavailable" && st.state !== "unknown")
    .map(([id, st]) => ({
      slug: id.slice("person.".length).toLowerCase(),
      name: String(st.attributes?.friendly_name ?? "").toLowerCase(),
    }));
  if (awayPeople.length === 0) return [];
  const matched = phones.filter((phone) => {
    const hay = `${phone.service} ${phone.name}`.toLowerCase();
    return awayPeople.some((p) => (p.slug.length >= 2 && hay.includes(p.slug)) || (p.name.length >= 2 && hay.includes(p.name)));
  });
  return (matched.length > 0 ? matched : phones).map((p) => p.id);
}

async function callHaService(
  hass: HomeAssistant,
  domain: string,
  service: string,
  serviceData?: Record<string, unknown>,
  target?: Record<string, unknown>,
): Promise<unknown> {
  if (target && hass.connection?.sendMessagePromise) {
    return hass.connection.sendMessagePromise({
      type: "call_service",
      domain,
      service,
      ...(serviceData ? { service_data: serviceData } : {}),
      target,
    });
  }
  return hass.callService(domain, service, serviceData, target);
}

/** Dispatch announcement to selected speakers/TVs via any chosen/auto TTS engine AND push to selected notify.* targets. */
export async function broadcastIntercom(
  hass: HomeAssistant,
  opts: {
    message: string;
    cardId?: string;
    speakerTargets: string[];
    notifyTargets: string[];
    ttsTarget?: string;
    language?: string;
    volume?: number;
    restoreVolume?: boolean;
    chime?: string;
    senderTitle?: string;
  },
): Promise<{ sent: number; errors: string[] }> {
  const text = opts.message.trim();
  if (!text) return { sent: 0, errors: [] };
  const errors: string[] = [];
  let sent = 0;

  const satellites = opts.speakerTargets.filter((id) => id.startsWith("assist_satellite."));
  const players = opts.speakerTargets.filter((id) => id.startsWith("media_player."));

  // 1. Snapshot and optionally adjust speaker volume
  const prevVolumes: Array<{ id: string; level: number }> = [];
  if (players.length > 0 && typeof opts.volume === "number" && opts.volume >= 0.05 && opts.volume <= 1) {
    for (const pid of players) {
      const vol = hass.states[pid]?.attributes?.volume_level;
      if (typeof vol === "number" && Number.isFinite(vol)) {
        prevVolumes.push({ id: pid, level: vol });
      }
    }
    try {
      await callHaService(hass, "media_player", "volume_set", { entity_id: players, volume_level: opts.volume });
    } catch { /* ignore unsupported volume_set on some TVs */ }
  }

  // 2. Assist satellites
  if (satellites.length > 0) {
    try {
      await callHaService(hass, "assist_satellite", "announce", { message: text }, { entity_id: satellites });
      sent += satellites.length;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "assist_satellite.announce failed");
    }
  }

  // 3. Media players via dynamically selected or auto-detected TTS engine
  if (players.length > 0) {
    const engines = discoverTtsEngines(hass);
    let chosen = opts.ttsTarget && opts.ttsTarget !== "auto" ? opts.ttsTarget : engines[0]?.value;
    if (!chosen) {
      chosen = "service:tts.google_translate_say";
    }
    try {
      if (chosen.startsWith("tts.")) {
        const data: Record<string, unknown> = {
          media_player_entity_id: players.length === 1 ? players[0] : players,
          message: text,
          cache: true,
        };
        if (opts.language?.trim()) data.language = opts.language.trim();
        await callHaService(hass, "tts", "speak", data, { entity_id: chosen });
        sent += players.length;
      } else if (chosen === "service:chime_tts.say") {
        const data: Record<string, unknown> = {
          entity_id: players.length === 1 ? players[0] : players,
          message: text,
        };
        if (opts.chime?.trim()) data.chime_path = opts.chime.trim();
        await callHaService(hass, "chime_tts", "say", data);
        sent += players.length;
      } else if (chosen.startsWith("service:")) {
        const [dom, svc] = chosen.slice("service:".length).split(".");
        if (dom && svc) {
          const data: Record<string, unknown> = {
            entity_id: players.length === 1 ? players[0] : players,
            message: text,
          };
          if (opts.language?.trim()) data.language = opts.language.trim();
          await callHaService(hass, dom, svc, data);
          sent += players.length;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "TTS failed");
    }
  }

  // 4. Notify targets (Phones / TVs / Home <-> Away push alerts)
  for (const notifyId of opts.notifyTargets) {
    if (!notifyId.startsWith("notify.")) continue;
    const svc = notifyId.slice("notify.".length);
    try {
      await callHaService(hass, "notify", svc, {
        title: opts.senderTitle || "HomeSmart Intercom",
        message: text,
      });
      sent += 1;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `${notifyId} failed`);
    }
  }

  // 5. Restore previous speaker volumes cleanly after speech finishes
  if (opts.restoreVolume !== false && prevVolumes.length > 0 && typeof opts.volume === "number") {
    const delayMs = Math.max(4500, Math.min(20000, text.length * 95 + 2600));
    window.setTimeout(() => {
      for (const item of prevVolumes) {
        void callHaService(hass, "media_player", "volume_set", { entity_id: item.id, volume_level: item.level }).catch(() => undefined);
      }
    }, delayMs);
  }

  // 6. Post to shared HomeSmart real-time family feed (with local fallback)
  if (sent > 0) {
    const fallbackEntry: IntercomLogEntry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      card_id: opts.cardId ?? "",
      sender: hass.user?.name || "HomeSmart",
      sender_id: hass.user?.id || "",
      text,
      targets: opts.speakerTargets,
      notify_targets: opts.notifyTargets,
      at: Date.now(),
    };
    try {
      await hass.connection.sendMessagePromise({
        type: "homesmart/intercom/post",
        card_id: opts.cardId ?? "",
        text,
        targets: opts.speakerTargets,
        notify_targets: opts.notifyTargets,
      });
    } catch {
      try {
        const prev: IntercomLogEntry[] = JSON.parse(window.localStorage.getItem(LOCAL_LOG_KEY) || "[]");
        window.localStorage.setItem(LOCAL_LOG_KEY, JSON.stringify([fallbackEntry, ...prev].slice(0, 20)));
        window.dispatchEvent(new CustomEvent("homesmart-intercom-local"));
      } catch { /* ignore storage quota */ }
    }
  }

  return { sent, errors };
}

function useIntercomHistory(hass: HomeAssistant): IntercomLogEntry[] {
  const [messages, setMessages] = useState<IntercomLogEntry[]>(() => {
    try {
      return JSON.parse(window.localStorage.getItem(LOCAL_LOG_KEY) || "[]");
    } catch {
      return [];
    }
  });

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;
    const onLocal = () => {
      try {
        setMessages(JSON.parse(window.localStorage.getItem(LOCAL_LOG_KEY) || "[]"));
      } catch { /* ignore */ }
    };
    window.addEventListener("homesmart-intercom-local", onLocal);
    if (hass.connection?.subscribeMessage) {
      void hass.connection
        .subscribeMessage<{ messages: IntercomLogEntry[] }>(
          (payload) => {
            if (active && Array.isArray(payload?.messages)) setMessages(payload.messages);
          },
          { type: "homesmart/intercom/subscribe" },
        )
        .then((fn) => {
          if (active) unsub = fn;
          else fn();
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
      window.removeEventListener("homesmart-intercom-local", onLocal);
      unsub?.();
    };
  }, [hass.connection]);

  return messages;
}

function defaultPresets(t: (key: TranslationKey) => string): HomeSmartIntercomPreset[] {
  return [
    { id: "p-dinner", label: t("intercomPresetDinner"), text: t("intercomPresetDinnerText") },
    { id: "p-door", label: t("intercomPresetDoor"), text: t("intercomPresetDoorText") },
    { id: "p-bed", label: t("intercomPresetBed"), text: t("intercomPresetBedText") },
  ];
}

function formatClockTime(ts: number, language?: string): string {
  try {
    return new Intl.DateTimeFormat(safeIntlLocale(language), { hour: "2-digit", minute: "2-digit" }).format(new Date(ts));
  } catch {
    return "";
  }
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function getSpeechCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function IntercomCard({
  card,
  cardKey,
  editing,
  hass,
  language,
  onOpenConfig,
  t,
}: {
  card: HomeSmartIntercomCard;
  cardKey: string;
  editing: boolean;
  hass: HomeAssistant;
  language?: string;
  onOpenConfig?: () => void;
  t: (key: TranslationKey) => string;
}) {
  const wide = useWideTile();
  const tall = useTallTile();
  const allSpeakers = useMemo(() => discoverMediaTargets(hass), [hass.states]);
  const allNotifies = useMemo(() => discoverNotifyTargets(hass), [hass.services]);
  const history = useIntercomHistory(hass);

  const speakers = useMemo(() => {
    if (card.targets.length > 0) {
      const set = new Set(card.targets);
      return allSpeakers.filter((s) => set.has(s.id));
    }
    return allSpeakers.slice(0, 6);
  }, [allSpeakers, card.targets]);

  const notifies = useMemo(() => {
    if ((card.notify_targets?.length ?? 0) > 0) {
      const set = new Set(card.notify_targets);
      return allNotifies.filter((n) => set.has(n.id));
    }
    return allNotifies.filter((n) => n.kind === "phone").slice(0, 4);
  }, [allNotifies, card.notify_targets]);

  const [selectedSpeakers, setSelectedSpeakers] = useState<string[]>(() =>
    card.default_targets?.length ? card.default_targets : speakers.filter((s) => s.available).map((s) => s.id),
  );
  const [selectedNotifies, setSelectedNotifies] = useState<string[]>(() => card.default_notify_targets ?? []);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [listening, setListening] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [liveVolume, setLiveVolume] = useState<number | undefined>(card.volume);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setLiveVolume(card.volume);
  }, [card.volume]);

  useEffect(() => {
    const validIds = new Set(speakers.map((s) => s.id));
    setSelectedSpeakers((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      if (card.default_targets?.length) return card.default_targets.filter((id) => validIds.has(id));
      return speakers.filter((s) => s.available).slice(0, 1).map((s) => s.id);
    });
  }, [speakers.map((s) => s.id).join("|")]);

  const presets = (card.presets && card.presets.length > 0) ? card.presets : defaultPresets(t);
  const speechAvailable = Boolean(getSpeechCtor());
  const awayPhones = useMemo(() => resolveAwayNotifyTargets(hass, allNotifies), [hass.states, allNotifies]);

  const toggleSpeaker = (id: string) => {
    setSelectedSpeakers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const toggleNotify = (id: string) => {
    setSelectedNotifies((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const selectAllSpeakers = () => {
    const allIds = speakers.map((s) => s.id);
    const everyOn = allIds.length > 0 && allIds.every((id) => selectedSpeakers.includes(id));
    setSelectedSpeakers(everyOn ? [] : allIds);
  };
  const selectAway = () => {
    if (awayPhones.length === 0) return;
    const everyOn = awayPhones.every((id) => selectedNotifies.includes(id));
    setSelectedNotifies(everyOn ? [] : awayPhones);
  };

  const triggerDictation = () => {
    const Ctor = getSpeechCtor();
    if (!Ctor) return;
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new Ctor();
    rec.lang = card.language || ((language ?? "").startsWith("vi") ? "vi-VN" : "en-US");
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript ?? "";
      if (transcript) setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const sendText = async (override?: string, customSpeakers?: string[], customNotifies?: string[]) => {
    const msg = (override ?? text).trim();
    const spk = customSpeakers ?? selectedSpeakers;
    const ntf = customNotifies ?? selectedNotifies;
    if (!msg || sending) return;
    if (spk.length === 0 && ntf.length === 0) {
      setFeedback({ ok: false, msg: t("intercomPickTarget") });
      return;
    }
    setSending(true);
    setFeedback(null);
    try {
      const res = await broadcastIntercom(hass, {
        message: msg,
        cardId: cardKey,
        speakerTargets: spk,
        notifyTargets: ntf,
        ttsTarget: card.tts_target,
        language: card.language,
        volume: liveVolume,
        restoreVolume: card.restore_volume !== false,
        chime: card.chime,
        senderTitle: `${card.title || t("intercomTitle")} · ${hass.user?.name || "HomeSmart"}`,
      });
      if (res.sent > 0) {
        if (!override) setText("");
        setFeedback({ ok: true, msg: t("intercomSent") });
      } else {
        setFeedback({ ok: false, msg: res.errors[0] || t("intercomError") });
      }
    } finally {
      setSending(false);
      window.setTimeout(() => setFeedback(null), 3200);
    }
  };

  const title = card.title || t("intercomTitle");
  const latest = history[0];
  const shell = cardRef.current?.closest(".app-shell") ?? null;

  const targetChips = (
    <div className="hs-ic-targets" onPointerDown={(e) => e.stopPropagation()}>
      {speakers.length > 1 && (
        <button
          aria-pressed={speakers.every((s) => selectedSpeakers.includes(s.id))}
          className={`hs-ic-chip${speakers.every((s) => selectedSpeakers.includes(s.id)) ? " hs-ic-chip--on" : ""}`}
          onClick={selectAllSpeakers}
          type="button"
        >
          <HDIcon name="speaker" size={13} />
          <span>{t("intercomAllSpeakers")}</span>
        </button>
      )}
      {speakers.map((sp) => {
        const on = selectedSpeakers.includes(sp.id);
        return (
          <button
            aria-pressed={on}
            className={`hs-ic-chip${on ? " hs-ic-chip--on" : ""}${!sp.available ? " hs-ic-chip--off" : ""}`}
            key={sp.id}
            onClick={() => toggleSpeaker(sp.id)}
            type="button"
          >
            <HDIcon name={sp.kind === "tv" ? "tv" : sp.kind === "satellite" ? "mic" : "speaker"} size={13} />
            <span>{sp.name}</span>
          </button>
        );
      })}
      {awayPhones.length > 0 && (
        <button
          aria-pressed={awayPhones.every((id) => selectedNotifies.includes(id))}
          className={`hs-ic-chip hs-ic-chip--away${awayPhones.every((id) => selectedNotifies.includes(id)) ? " hs-ic-chip--on" : ""}`}
          onClick={selectAway}
          type="button"
        >
          <HDIcon name="people" size={13} />
          <span>{t("intercomAwayPeople")}</span>
        </button>
      )}
      {notifies.map((nt) => {
        const on = selectedNotifies.includes(nt.id);
        return (
          <button
            aria-pressed={on}
            className={`hs-ic-chip hs-ic-chip--notify${on ? " hs-ic-chip--on" : ""}`}
            key={nt.id}
            onClick={() => toggleNotify(nt.id)}
            type="button"
          >
            <HDIcon name={nt.kind === "tv" ? "tv" : "bell"} size={13} />
            <span>{nt.name}</span>
          </button>
        );
      })}
    </div>
  );

  const composer = (
    <form
      className="hs-ic-form"
      onPointerDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        void sendText();
      }}
    >
      <input
        aria-label={t("intercomPlaceholder")}
        className="hs-ic-input"
        disabled={editing}
        maxLength={280}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("intercomPlaceholder")}
        value={text}
      />
      {speechAvailable && (
        <button
          aria-label={t("intercomVoiceInput")}
          aria-pressed={listening}
          className={`hs-ic-icon-btn${listening ? " hs-ic-icon-btn--rec" : ""}`}
          disabled={editing}
          onClick={triggerDictation}
          title={t("intercomVoiceInput")}
          type="button"
        >
          <HDIcon name="mic" size={16} />
        </button>
      )}
      <button className="hs-ic-send" disabled={editing || sending || !text.trim()} type="submit">
        <HDIcon name="volume" size={15} />
        <span>{sending ? t("intercomSending") : t("intercomSend")}</span>
      </button>
    </form>
  );

  const presetStrip = presets.length > 0 && (
    <div className="hs-ic-presets" onPointerDown={(e) => e.stopPropagation()}>
      {presets.map((p) => (
        <button
          className="hs-ic-preset"
          disabled={editing || sending}
          key={p.id}
          onClick={() => void sendText(p.text)}
          title={p.text}
          type="button"
        >
          {p.label}
        </button>
      ))}
    </div>
  );

  // 1x1 compact view -> tap to open full Intercom Studio modal
  if (!wide) {
    return (
      <>
        <article
          className="device-tile hs-ic-card hs-ic-card--compact"
          onClick={() => { if (!editing) setModalOpen(true); }}
          ref={cardRef}
          role="button"
          tabIndex={0}
        >
          <div className="hs-ic-head">
            <span className="hs-ic-badge-icon"><HDIcon name="volume" size={18} /></span>
            <span className="hs-ic-count">{speakers.length + notifies.length}</span>
          </div>
          <div className="hs-ic-copy">
            <strong>{title}</strong>
            <span>{latest ? `${latest.sender}: ${latest.text}` : t("intercomCompactHint")}</span>
          </div>
          {presets[0] && (
            <button
              className="hs-ic-quick-one"
              disabled={editing || sending}
              onClick={(e) => {
                e.stopPropagation();
                void sendText(presets[0].text);
              }}
              type="button"
            >
              <HDIcon name="play" size={12} />
              <span>{presets[0].label}</span>
            </button>
          )}
        </article>
        {modalOpen && shell && createPortal(
          <IntercomModal
            composer={composer}
            feedback={feedback}
            history={history}
            language={language}
            liveVolume={liveVolume}
            onClose={() => setModalOpen(false)}
            onReplay={(msg) => void sendText(msg)}
            onVolume={setLiveVolume}
            presetStrip={presetStrip}
            t={t}
            targetChips={targetChips}
            title={title}
          />,
          shell,
        )}
      </>
    );
  }

  return (
    <article className={`device-tile hs-ic-card${tall ? " hs-ic-card--tall" : " hs-ic-card--wide"}`} ref={cardRef}>
      <header className="hs-ic-top">
        <div className="hs-ic-top__left">
          <span className="hs-ic-badge-icon"><HDIcon name="volume" size={16} /></span>
          <strong>{title}</strong>
          {feedback && (
            <span className={`hs-ic-status${feedback.ok ? " hs-ic-status--ok" : " hs-ic-status--err"}`} role="status">
              {feedback.msg}
            </span>
          )}
        </div>
        {editing && onOpenConfig && (
          <button aria-label={t("intercomConfigure")} className="device-sub-btn" onClick={onOpenConfig} type="button">
            <HDIcon name="settings" size={14} />
          </button>
        )}
      </header>

      {targetChips}
      {composer}
      {presetStrip}

      {tall && (
        <div className="hs-ic-tall-extra" onPointerDown={(e) => e.stopPropagation()}>
          <label className="hs-ic-vol-row">
            <HDIcon name="volume" size={14} />
            <span>{t("intercomVolume")}</span>
            <input
              max={100}
              min={10}
              onChange={(e) => setLiveVolume(Number(e.target.value) / 100)}
              step={5}
              type="range"
              value={Math.round((liveVolume ?? 0.65) * 100)}
            />
            <b>{liveVolume != null ? `${Math.round(liveVolume * 100)}%` : t("intercomVolumeKeep")}</b>
          </label>
          <div className="hs-ic-feed">
            <span className="eyebrow">{t("intercomHistory")}</span>
            {history.length === 0 ? (
              <p className="hs-ic-feed__empty">{t("intercomNoHistory")}</p>
            ) : (
              history.slice(0, 5).map((entry) => (
                <div className="hs-ic-feed__row" key={entry.id}>
                  <div className="hs-ic-feed__copy">
                    <small>{entry.sender} · {formatClockTime(entry.at, language)}</small>
                    <span>{entry.text}</span>
                  </div>
                  <button
                    aria-label={t("intercomReplay")}
                    className="hs-ic-replay"
                    onClick={() => void sendText(entry.text)}
                    title={t("intercomReplay")}
                    type="button"
                  >
                    <HDIcon name="play" size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {!tall && latest && (
        <div className="hs-ic-ticker" onPointerDown={(e) => e.stopPropagation()}>
          <small>{latest.sender} ({formatClockTime(latest.at, language)}):</small>
          <span>{latest.text}</span>
          <button aria-label={t("intercomReplay")} className="hs-ic-replay" onClick={() => void sendText(latest.text)} type="button">
            <HDIcon name="play" size={12} />
          </button>
        </div>
      )}
    </article>
  );
}

function IntercomModal({
  composer,
  feedback,
  history,
  language,
  liveVolume,
  onClose,
  onReplay,
  onVolume,
  presetStrip,
  t,
  targetChips,
  title,
}: {
  composer: React.ReactNode;
  feedback: { ok: boolean; msg: string } | null;
  history: IntercomLogEntry[];
  language?: string;
  liveVolume?: number;
  onClose: () => void;
  onReplay: (text: string) => void;
  onVolume: (v: number) => void;
  presetStrip: React.ReactNode;
  t: (key: TranslationKey) => string;
  targetChips: React.ReactNode;
  title: string;
}) {
  useEscape(onClose);
  return (
    <div aria-label={title} aria-modal="true" className="hd-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog">
      <section className="hd-sheet hs-studio-sheet">
        <header className="hd-sheet__header">
          <div>
            <span className="eyebrow">{t("intercomTitle")}</span>
            <h2>{title}</h2>
          </div>
          <button aria-label={t("close")} className="hd-close" onClick={onClose} type="button"><HDIcon name="close" size={20} /></button>
        </header>
        <div className="hs-studio-body">
          {feedback && (
            <span className={`hs-ic-status${feedback.ok ? " hs-ic-status--ok" : " hs-ic-status--err"}`} role="status">
              {feedback.msg}
            </span>
          )}
          {targetChips}
          {composer}
          {presetStrip}
          <label className="hs-ic-vol-row">
            <HDIcon name="volume" size={15} />
            <span>{t("intercomVolume")}</span>
            <input max={100} min={10} onChange={(e) => onVolume(Number(e.target.value) / 100)} step={5} type="range" value={Math.round((liveVolume ?? 0.65) * 100)} />
            <b>{liveVolume != null ? `${Math.round(liveVolume * 100)}%` : t("intercomVolumeKeep")}</b>
          </label>
          <div className="hs-ic-feed">
            <span className="eyebrow">{t("intercomHistory")}</span>
            {history.length === 0 ? (
              <p className="hs-ic-feed__empty">{t("intercomNoHistory")}</p>
            ) : (
              history.slice(0, 8).map((entry) => (
                <div className="hs-ic-feed__row" key={entry.id}>
                  <div className="hs-ic-feed__copy">
                    <small>{entry.sender} · {formatClockTime(entry.at, language)}</small>
                    <span>{entry.text}</span>
                  </div>
                  <button aria-label={t("intercomReplay")} className="hs-ic-replay" onClick={() => onReplay(entry.text)} type="button">
                    <HDIcon name="play" size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

/** Edit-mode configuration sheet for IntercomCard (pick any discovered speakers/TVs, notify services, TTS engines & presets). */
export function IntercomSheet({
  card,
  hass,
  onChange,
  onClose,
  t,
}: {
  card: HomeSmartIntercomCard;
  hass: HomeAssistant;
  onChange: (next: HomeSmartIntercomCard) => void;
  onClose: () => void;
  t: (key: TranslationKey) => string;
}) {
  useEscape(onClose);
  const allSpeakers = useMemo(() => discoverMediaTargets(hass), [hass.states]);
  const allNotifies = useMemo(() => discoverNotifyTargets(hass), [hass.services]);
  const ttsEngines = useMemo(() => discoverTtsEngines(hass), [hass.states, hass.services]);

  const [query, setQuery] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newText, setNewText] = useState("");
  const [testing, setTesting] = useState(false);

  const q = query.trim().toLowerCase();
  const shownSpeakers = allSpeakers.filter((s) => !q || `${s.name} ${s.id}`.toLowerCase().includes(q));
  const shownNotifies = allNotifies.filter((n) => !q || `${n.name} ${n.id}`.toLowerCase().includes(q));

  const presets = card.presets ?? defaultPresets(t);

  const toggleTarget = (id: string) => {
    const next = card.targets.includes(id) ? card.targets.filter((x) => x !== id) : [...card.targets, id];
    onChange({ ...card, targets: next });
  };

  const toggleNotify = (id: string) => {
    const cur = card.notify_targets ?? [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    onChange({ ...card, notify_targets: next });
  };

  const addPreset = () => {
    const text = newText.trim();
    if (!text) return;
    const label = newLabel.trim() || text.slice(0, 24);
    onChange({
      ...card,
      presets: [...presets, { id: `p-${Date.now().toString(36)}`, label: label.slice(0, 40), text: text.slice(0, 240) }].slice(0, 16),
    });
    setNewLabel("");
    setNewText("");
  };

  const testVoice = async () => {
    const firstSpeaker = card.targets[0] ?? allSpeakers.find((s) => s.available)?.id;
    const firstNotify = card.notify_targets?.[0];
    if (!firstSpeaker && !firstNotify) return;
    setTesting(true);
    try {
      await broadcastIntercom(hass, {
        message: t("intercomTestMessage"),
        speakerTargets: firstSpeaker ? [firstSpeaker] : [],
        notifyTargets: !firstSpeaker && firstNotify ? [firstNotify] : [],
        ttsTarget: card.tts_target,
        language: card.language,
        volume: card.volume,
        restoreVolume: card.restore_volume !== false,
        chime: card.chime,
        senderTitle: card.title || t("intercomTitle"),
      });
    } finally {
      setTesting(false);
    }
  };

  const ttsOptions = [
    { value: "auto", label: t("intercomTtsAuto") },
    ...ttsEngines.map((e) => ({ value: e.value, label: e.label })),
  ];

  return (
    <div aria-label={t("intercomConfigure")} aria-modal="true" className="hd-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog">
      <section className="hd-sheet hs-studio-sheet">
        <header className="hd-sheet__header">
          <div>
            <span className="eyebrow">{t("intercomTitle")}</span>
            <h2>{t("intercomConfigure")}</h2>
          </div>
          <button className="hd-sheet__close" onClick={onClose} type="button">{t("doneEditing")}</button>
        </header>

        <div className="hs-studio-body">
          <label className="hs-studio-field">
            <span className="eyebrow">{t("pageName")}</span>
            <input
              className="st-input st-input--framed"
              maxLength={60}
              onChange={(e) => onChange({ ...card, title: e.target.value })}
              placeholder={t("intercomTitle")}
              value={card.title}
            />
          </label>

          <div className="hs-studio-row">
            <label className="hs-studio-field">
              <span className="eyebrow">{t("intercomTtsEngine")}</span>
              <HDSelect
                ariaLabel={t("intercomTtsEngine")}
                onChange={(tts_target) => onChange({ ...card, tts_target })}
                options={ttsOptions}
                value={card.tts_target ?? "auto"}
              />
            </label>
            <button className="hd-pill" disabled={testing} onClick={() => void testVoice()} type="button">
              <HDIcon name="play" size={14} />{testing ? t("intercomSending") : t("intercomTestVoice")}
            </button>
          </div>

          <div className="hs-studio-row">
            <label className="hs-studio-field">
              <span className="eyebrow">{t("intercomLanguage")}</span>
              <input
                className="st-input st-input--framed"
                maxLength={24}
                onChange={(e) => onChange({ ...card, language: e.target.value || undefined })}
                placeholder={t("intercomLanguageHint")}
                value={card.language ?? ""}
              />
            </label>
            <label className="hs-studio-field">
              <span className="eyebrow">{t("intercomVolume")}</span>
              <div className="hs-ic-vol-toggle">
                <input
                  checked={card.volume != null}
                  className="st-switch"
                  onChange={(e) => onChange({ ...card, volume: e.target.checked ? 0.65 : undefined })}
                  type="checkbox"
                />
                {card.volume != null && (
                  <>
                    <input
                      max={100}
                      min={10}
                      onChange={(e) => onChange({ ...card, volume: Number(e.target.value) / 100 })}
                      step={5}
                      type="range"
                      value={Math.round(card.volume * 100)}
                    />
                    <b>{Math.round(card.volume * 100)}%</b>
                  </>
                )}
              </div>
            </label>
          </div>

          {card.volume != null && (
            <label className="hd-detail__confirm">
              <span><b>{t("intercomRestoreVolume")}</b></span>
              <input
                checked={card.restore_volume !== false}
                className="st-switch"
                onChange={(e) => onChange({ ...card, restore_volume: e.target.checked })}
                type="checkbox"
              />
            </label>
          )}

          <label className="hd-search">
            <HDIcon name="search" size={16} />
            <input onChange={(e) => setQuery(e.target.value)} placeholder={t("searchDevices")} type="search" value={query} />
          </label>

          <div className="hs-studio-field">
            <span className="eyebrow">{t("intercomSpeakersTitle")} ({card.targets.length})</span>
            <small className="hs-ic-hint">{t("intercomSpeakersHint")}</small>
            <div className="hd-picker__rows" style={{ maxHeight: 170, overflowY: "auto" }}>
              {shownSpeakers.map((sp) => {
                const on = card.targets.includes(sp.id);
                return (
                  <button aria-pressed={on} className={`hd-picker__row${on ? " hd-picker__row--on" : ""}`} key={sp.id} onClick={() => toggleTarget(sp.id)} type="button">
                    <span className="hd-picker__icon"><HDIcon name={sp.kind === "tv" ? "tv" : sp.kind === "satellite" ? "mic" : "speaker"} size={16} /></span>
                    <span className="hd-picker__copy"><strong>{sp.name}</strong><code>{sp.id}</code></span>
                    <span className="hd-picker__check">{on && <HDIcon name="check" size={16} />}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {shownNotifies.length > 0 && (
            <div className="hs-studio-field">
              <span className="eyebrow">{t("intercomNotifyTitle")} ({card.notify_targets?.length ?? 0})</span>
              <small className="hs-ic-hint">{t("intercomNotifyHint")}</small>
              <div className="hd-picker__rows" style={{ maxHeight: 150, overflowY: "auto" }}>
                {shownNotifies.map((nt) => {
                  const on = (card.notify_targets ?? []).includes(nt.id);
                  return (
                    <button aria-pressed={on} className={`hd-picker__row${on ? " hd-picker__row--on" : ""}`} key={nt.id} onClick={() => toggleNotify(nt.id)} type="button">
                      <span className="hd-picker__icon"><HDIcon name={nt.kind === "tv" ? "tv" : "bell"} size={16} /></span>
                      <span className="hd-picker__copy"><strong>{nt.name}</strong><code>{nt.id}</code></span>
                      <span className="hd-picker__check">{on && <HDIcon name="check" size={16} />}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="hs-studio-field">
            <span className="eyebrow">{t("intercomPresetsTitle")}</span>
            <div className="hs-ic-preset-editor">
              {presets.map((p) => (
                <div className="hs-ic-preset-item" key={p.id}>
                  <div><strong>{p.label}</strong><small>{p.text}</small></div>
                  <button
                    aria-label={t("removeItem")}
                    className="st-icon-button st-icon-button--danger"
                    onClick={() => onChange({ ...card, presets: presets.filter((x) => x.id !== p.id) })}
                    type="button"
                  >
                    <HDIcon name="trash" size={15} />
                  </button>
                </div>
              ))}
              <div className="hs-ic-preset-add">
                <input className="st-input st-input--framed" maxLength={40} onChange={(e) => setNewLabel(e.target.value)} placeholder={t("intercomPresetLabel")} value={newLabel} />
                <input className="st-input st-input--framed" maxLength={240} onChange={(e) => setNewText(e.target.value)} placeholder={t("intercomPresetText")} value={newText} />
                <button className="hd-pill" disabled={!newText.trim()} onClick={addPreset} type="button">
                  <HDIcon name="plus" size={15} />{t("addItem")}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export const INTERCOM_CSS = String.raw`
.app-shell .hs-ic-card {
  display: flex;
  flex-direction: column;
  gap: calc(var(--u, 8px) * 1.1);
  padding: calc(var(--u, 8px) * 1.6);
  min-width: 0;
  min-height: 0;
  cursor: default;
}
.app-shell .hs-ic-card--compact {
  cursor: pointer;
  justify-content: space-between;
}
.app-shell .hs-ic-head,
.app-shell .hs-ic-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(var(--u, 8px) * 0.9);
}
.app-shell .hs-ic-top__left {
  display: flex;
  align-items: center;
  gap: calc(var(--u, 8px) * 0.9);
  min-width: 0;
}
.app-shell .hs-ic-top__left strong {
  font-size: calc(var(--u, 8px) * 1.85);
  font-weight: 650;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-shell .hs-ic-badge-icon {
  width: calc(var(--u, 8px) * 3.6);
  height: calc(var(--u, 8px) * 3.6);
  flex: none;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--hd-highlight, #60a5fa) 22%, rgba(255, 255, 255, 0.1));
  color: var(--ink, #fff);
}
.app-shell .hs-ic-count {
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  font-size: calc(var(--u, 8px) * 1.35);
  font-weight: 700;
}
.app-shell .hs-ic-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.app-shell .hs-ic-copy strong {
  font-size: calc(var(--u, 8px) * 1.85);
}
.app-shell .hs-ic-copy span {
  font-size: calc(var(--u, 8px) * 1.45);
  opacity: 0.75;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.app-shell .hs-ic-quick-one {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: calc(var(--u, 8px) * 0.7) calc(var(--u, 8px) * 1.1);
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.12);
  color: inherit;
  font-size: calc(var(--u, 8px) * 1.4);
  font-weight: 600;
  cursor: pointer;
}
.app-shell .hs-ic-targets {
  display: flex;
  flex-wrap: nowrap;
  gap: calc(var(--u, 8px) * 0.65);
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 2px;
}
.app-shell .hs-ic-targets::-webkit-scrollbar,
.app-shell .hs-ic-presets::-webkit-scrollbar {
  display: none;
}
.app-shell .hs-ic-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: calc(var(--u, 8px) * 0.5) calc(var(--u, 8px) * 1.1);
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.07);
  color: inherit;
  font-size: calc(var(--u, 8px) * 1.35);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.app-shell .hs-ic-chip--on {
  background: var(--paper, #f4edd9);
  color: var(--paper-ink, #2b2418);
  border-color: transparent;
}
.app-shell .hs-ic-chip--notify.hs-ic-chip--on,
.app-shell .hs-ic-chip--away.hs-ic-chip--on {
  background: #38bdf8;
  color: #062134;
}
.app-shell .hs-ic-chip--off {
  opacity: 0.48;
}
.app-shell .hs-ic-form {
  display: flex;
  align-items: center;
  gap: calc(var(--u, 8px) * 0.7);
}
.app-shell .hs-ic-input {
  flex: 1;
  min-width: 0;
  height: calc(var(--u, 8px) * 4.4);
  padding: 0 calc(var(--u, 8px) * 1.3);
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(0, 0, 0, 0.22);
  color: var(--ink, #fff);
  font: 500 calc(var(--u, 8px) * 1.55) / 1.2 var(--f-body);
}
.app-shell .hs-ic-input::placeholder {
  color: rgba(255, 255, 255, 0.52);
}
.app-shell .hs-ic-icon-btn {
  width: calc(var(--u, 8px) * 4.4);
  height: calc(var(--u, 8px) * 4.4);
  flex: none;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.1);
  color: inherit;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.app-shell .hs-ic-icon-btn--rec {
  background: #ef4444;
  border-color: #ef4444;
  color: #fff;
  box-shadow: 0 0 0 4px rgba(239, 68, 68, 0.28);
}
.app-shell .hs-ic-send {
  flex: none;
  height: calc(var(--u, 8px) * 4.4);
  padding: 0 calc(var(--u, 8px) * 1.5);
  border-radius: 999px;
  border: 0;
  background: var(--paper, #f4edd9);
  color: var(--paper-ink, #2b2418);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: calc(var(--u, 8px) * 1.45);
  font-weight: 700;
  cursor: pointer;
}
.app-shell .hs-ic-send:disabled {
  opacity: 0.45;
  cursor: default;
}
.app-shell .hs-ic-presets {
  display: flex;
  gap: calc(var(--u, 8px) * 0.65);
  overflow-x: auto;
  scrollbar-width: none;
}
.app-shell .hs-ic-preset {
  flex: none;
  padding: calc(var(--u, 8px) * 0.5) calc(var(--u, 8px) * 1.15);
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
  font-size: calc(var(--u, 8px) * 1.35);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.app-shell .hs-ic-preset:hover {
  background: rgba(255, 255, 255, 0.16);
}
.app-shell .hs-ic-status {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: calc(var(--u, 8px) * 1.25);
  font-weight: 600;
}
.app-shell .hs-ic-status--ok {
  background: rgba(52, 211, 153, 0.22);
  color: #6ee7b7;
}
.app-shell .hs-ic-status--err {
  background: rgba(239, 68, 68, 0.22);
  color: #fca5a5;
}
.app-shell .hs-ic-ticker {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: calc(var(--u, 8px) * 0.55) calc(var(--u, 8px) * 1);
  border-radius: calc(var(--u, 8px) * 1.2);
  background: rgba(255, 255, 255, 0.06);
  font-size: calc(var(--u, 8px) * 1.3);
  min-width: 0;
}
.app-shell .hs-ic-ticker small {
  opacity: 0.7;
  flex: none;
}
.app-shell .hs-ic-ticker span {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-shell .hs-ic-replay {
  width: calc(var(--u, 8px) * 3);
  height: calc(var(--u, 8px) * 3);
  flex: none;
  border-radius: 50%;
  border: 0;
  background: rgba(255, 255, 255, 0.14);
  color: inherit;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.app-shell .hs-ic-tall-extra {
  display: flex;
  flex-direction: column;
  gap: calc(var(--u, 8px) * 1);
  flex: 1;
  min-height: 0;
}
.app-shell .hs-ic-vol-row {
  display: flex;
  align-items: center;
  gap: calc(var(--u, 8px) * 0.9);
  font-size: calc(var(--u, 8px) * 1.35);
}
.app-shell .hs-ic-vol-row input[type="range"] {
  flex: 1;
  accent-color: var(--on, #ffc94d);
}
.app-shell .hs-ic-vol-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
}
.app-shell .hs-ic-feed {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  flex: 1;
}
.app-shell .hs-ic-feed__empty {
  margin: 0;
  font-size: calc(var(--u, 8px) * 1.35);
  opacity: 0.65;
}
.app-shell .hs-ic-feed__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: calc(var(--u, 8px) * 0.7) calc(var(--u, 8px) * 1);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.06);
}
.app-shell .hs-ic-feed__copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.app-shell .hs-ic-feed__copy small {
  font-size: calc(var(--u, 8px) * 1.2);
  opacity: 0.68;
}
.app-shell .hs-ic-feed__copy span {
  font-size: calc(var(--u, 8px) * 1.4);
  overflow-wrap: anywhere;
}
.app-shell .hs-ic-hint {
  opacity: 0.7;
  font-size: 0.8rem;
}
.app-shell .hs-ic-preset-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.app-shell .hs-ic-preset-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.06);
}
.app-shell .hs-ic-preset-item div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.app-shell .hs-ic-preset-item small {
  opacity: 0.72;
  font-size: 0.82rem;
}
.app-shell .hs-ic-preset-add {
  display: grid;
  grid-template-columns: 0.9fr 1.4fr auto;
  gap: 8px;
}
@media (max-width: 600px) {
  .app-shell .hs-ic-preset-add {
    grid-template-columns: 1fr;
  }
}
`;
