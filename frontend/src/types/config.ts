import type { ScreenProfiles } from "../screenProfiles";
export type HOMESMARTTheme = "glass" | "minimal" | "dark";
export type HOMESMARTDensity = "compact" | "comfortable";
export type HomeSmartBackgroundPreset =
  | "adaptive_ember"
  | "adaptive_aurora"
  | "adaptive_sunset"
  | "fixed_night"
  | "fixed_ocean"
  | "fixed_graphite"
  | "adaptive_forest"
  | "adaptive_lagoon"
  | "adaptive_orchid"
  | "adaptive_reef"
  | "adaptive_berry"
  | "adaptive_glacier"
  | "adaptive_citrus"
  | "fixed_wine"
  | "fixed_plum"
  | "fixed_cobalt"
  | "fixed_violet"
  | "fixed_magenta"
  | "fixed_coral"
  | "fixed_emerald"
  | "fixed_teal"
  | "fixed_indigo"
  | "fixed_rose"
  | "fixed_amber"
  | "fixed_lime";

export type HomeSmartViewMode = "grid" | "sidebar" | "list" | "focus" | "kids" | "photo";
/** The animated scenes behind the Kids layout. */
export type HOMESMARTKidsScene = "sky" | "ocean" | "space" | "candy" | "fairy" | "road";

export type HomeSmartPageType = "favorites" | "scenes" | "custom" | "cameras";
export type HomeSmartPageTemplate = "blank" | "server" | "energy" | "environment" | "favorites" | "scenes" | "cameras";

export interface PageCustomGauge {
  id: string;
  entity_id: string;
  label?: string;
  style?: SensorStyleMode;
  color?: string;
  min?: number;
  max?: number;
}

export interface PageAutoFilter {
  domains?: string[];
  device_classes?: string[];
  areas?: string[];
}

export interface HomeSmartPageConfig {
  id: string;
  title: string;
  type: HomeSmartPageType;
  icon: string;
  entity_ids: string[];
  /** Camera / custom studio pages: grid columns (1 to 4). */
  columns?: number;
  /** Visual Tab Studio template metadata. */
  template?: HomeSmartPageTemplate;
  /** Dashboard widgets pinned onto this custom tab ("widget:energy", "widget:insights", etc.). */
  widgets?: string[];
  /** Custom sensor gauges / charts pinned onto this tab. */
  custom_gauges?: PageCustomGauge[];
  /** Optional smart auto-fill filter by domain / device_class / area. */
  auto_filter?: PageAutoFilter;
  /** Optional custom hex accent color for the tab header. */
  accent?: string;
  /** Optional subtitle displayed in the tab header eyebrow. */
  subtitle?: string;
}

export type BentoSpan = "1x1" | "2x1" | "1x2" | "2x2" | "3x1";
export type GlassDepth = "subtle" | "standard" | "intense";

export interface ScreenLayout {
  order: string[];
  hidden: string[];
  wide: string[];
  /** Item keys shown large (two columns and two rows); always also in `wide`. */
  tall?: string[];
  /** Flexible asymmetric Bento spans by item key ("1x2", "2x2", "3x1", etc.). */
  bento?: Record<string, BentoSpan>;
  /** Bigger sizes by item: 6 or 8 for camera cards, 4, 9 or 16 cells on a camera page. */
  cells?: Record<string, number>;
  /** Sensor keys shown small (half the height of a normal card). */
  small?: string[];
  /** Entities from other rooms shown on this screen (room screens only). */
  added?: string[];
  /** Separators placed in the order, by key ("section:<id>") with their title. */
  sections?: Record<string, string>;
  /** List cards placed in the order (Pro), by key ("list:<id>"). */
  lists?: Record<string, HomeSmartEntityList>;
  /** Folder cards placed in the order (Pro), by key ("folder:<id>"). */
  folders?: Record<string, HOMESMARTFolder>;
  /** Vehicle cards placed in the order (Pro), by key ("vehicle:<id>"). */
  vehicles?: Record<string, HOMESMARTVehicle>;
  /** Intercom / Broadcast cards placed in the order, by key ("intercom:<id>"). */
  intercoms?: Record<string, HomeSmartIntercomCard>;
  /** Safety & Leave-Home checklist cards placed in the order, by key ("checklist:<id>"). */
  checklists?: Record<string, HomeSmartChecklistCard>;
}

export interface HomeSmartIntercomPreset {
  id: string;
  label: string;
  text: string;
  icon?: string;
}

export interface HomeSmartIntercomCard {
  title: string;
  /** Media players or Assist satellites available as speaker/TV chips on this card. */
  targets: string[];
  /** Speaker/TV targets selected by default. */
  default_targets?: string[];
  /** Home Assistant notify.* services (phones, TVs, etc.) for Home <-> Away communication. */
  notify_targets?: string[];
  /** Notify services selected by default. */
  default_notify_targets?: string[];
  /** Selected TTS engine: "auto", "tts.<entity>", "service:tts.<svc>", or "service:chime_tts.say". */
  tts_target?: string;
  /** Optional TTS language override (e.g. "vi", "en-US"). */
  language?: string;
  /** Optional temporary announcement volume (0.05 to 1.0). */
  volume?: number;
  /** Restore speaker volume after reading the announcement. */
  restore_volume?: boolean;
  /** Optional chime sound identifier when using Chime TTS. */
  chime?: string;
  /** Quick one-tap announcement phrases. */
  presets?: HomeSmartIntercomPreset[];
}

export type ChecklistCategory = "doors" | "locks" | "lights" | "climate" | "switches" | "alarm";

export interface HomeSmartChecklistCard {
  title: string;
  mode?: "leave" | "sleep" | "custom";
  categories?: ChecklistCategory[];
  /** Optional specific switches/fans to watch (e.g. iron, stove, water heater). */
  tracked_switches?: string[];
  /** Entity IDs excluded from warnings and from the "Secure all" action. */
  excluded?: string[];
  /** Optional scene.* or script.* to trigger alongside securing devices. */
  action_scene?: string;
  /** Require double-tap confirmation on the master action button (true by default). */
  confirm_action?: boolean;
}

/** What a vehicle card reads, each found on its own on the car's (or charger's) device unless chosen. */
export type VehicleSlot = "battery" | "fuel" | "range" | "charging" | "plug" | "power" | "time" | "location" | "lock" | "climate" | "charge_switch" | "odometer";
export type VehicleKind = "ev" | "phev" | "fuel" | "moto";

/** A vehicle card (Pro): a car (or motorbike) with its battery or fuel, charging, range and where it is. */
export interface HOMESMARTVehicle {
  name: string;
  kind?: VehicleKind;
  icon?: string;
  /** The card's accent, as a hex color. */
  color?: string;
  /** Home Assistant device of the vehicle and, optionally, of its charger (wallbox or smart plug). */
  device?: string;
  charger?: string;
  /** Entities chosen by hand, by slot; "" leaves that slot out. Missing slots are found on their own. */
  entities?: Partial<Record<VehicleSlot, string>>;
}

/** A card that opens a window with its own cards, arranged like a room (never another folder). */
export interface HOMESMARTFolder {
  title: string;
  icon?: string;
  entities: string[];
  layout?: ScreenLayout;
}

/** Visual layout modes for a grouped Multi-Sensor Container (EntityList). */
export type EntityListStyle = "rows" | "tiles" | "rings" | "hero_chips" | "grid_2col";

/** A card with several entities, one per line or grouped into metric tiles / progress rings. */
export interface HomeSmartEntityList {
  title: string;
  entities: string[];
  /** The name each entity shows in this list; none means its own name. */
  names?: Record<string, string>;
  /** Its entities leave the other cards of the same screen. */
  hide_cards?: boolean;
  /** Visual layout style inside the container ("rows" default, "tiles" dual/grid boxes, "rings", "hero_chips", "grid_2col"). */
  style?: EntityListStyle;
  /** Custom hex accent colors per entity inside tiles / rings modes. */
  colors?: Record<string, string>;
}

export interface HomeSmartConfig {
  revision?: number;
  screen_profiles?: ScreenProfiles;
  version: number;
  onboarding_complete: boolean;
  theme: HOMESMARTTheme;
  /** Cream surface of lit cards. */
  accent_color: string;
  /** Vivid color for lit icons, light dots, sliders and counters. */
  highlight_color: string;
  locale: string;
  selected_rooms: string[];
  /** Per room (area id): its name in HOMESMART, and the icon and temperature sensor chosen in Edit mode. */
  rooms: Record<string, HOMESMARTRoomOptions>;
  /** Nicknames given in HOMESMART, by entity id; Home Assistant keeps its own names. */
  names?: Record<string, string>;
  /** Tiles show the entity's own icon from Home Assistant when it has one (off by default). */
  ha_icons?: boolean;
  /** Rooms use the icon of their area in Home Assistant, when it has one. */
  ha_room_icons?: boolean;
  /** Each room shows its scenes in a strip at the top (like Home's) instead of among its cards. */
  room_scenes?: boolean;
  /** Each room shows its environment sensors (temperature, humidity, CO2...) as pills at the top, out of its cards. */
  room_sensors?: boolean;
  /** The rooms list of the Rooms tab grouped under Home Assistant's floors (off by default). */
  rooms_by_floor?: boolean;
  /** The Photo layout: a picture per room id ("__home__" for Home), sent from the panel. */
  room_photos?: Record<string, HOMESMARTRoomPhoto>;
  /** Per device, set in its details: its icon ("ha" or a HOMESMART icon) and whether a tap asks to confirm. */
  entity_options?: Record<string, HomeSmartEntityOptions>;
  /** Extra devices shown inside double and large cards, by card key ("entity:…", "room:…"). */
  card_links?: Record<string, string[]>;
  /** The name each of those devices shows inside that card; none means its own name. */
  card_link_names?: Record<string, Record<string, string>>;
  /** A device's name in one room only (Edit → details → rename, "Only in this room"): room screen to entity id to name. */
  room_names?: Record<string, Record<string, string>>;
  /** Pro floor plan: rooms on a 24 x 16 grid (whole units), device spots inside their room (0–1), devices left off. */
  floorplan?: HOMESMARTFloorplan;
  /** Who a card or room is not shown to: card key to Home Assistant user ids. */
  hidden_for?: Record<string, string[]>;
  /** The waste collection card: a sensor, a name and a color for each bin. */
  bins?: HomeSmartBin[];
  dashboard: Record<string, unknown>;
  favorites: string[];
  /** Free plan: the controllable devices chosen to appear (empty = all of the selected rooms, when they fit). */
  free_devices: string[];
  /** Free plan: the rooms chosen to appear (empty = the selection, when it fits). The full selection stays for Pro. */
  free_rooms: string[];
  /** How Home and rooms are laid out. */
  view_mode: HomeSmartViewMode;
  /** Background of the Kids layout (Pro). */
  kids_background?: HOMESMARTKidsScene;
  preferences: {
    temperature_unit: string;
    clock: string;
  };
  home: {
    show_clock: boolean;
    show_weather: boolean;
    show_presence: boolean;
    /** A bell in the header with Home Assistant's own notifications (off by default). */
    ha_notifications?: boolean;
    /** A sensor of the person's own for the home status (how many devices are on); empty for the light count. */
    status_sensor?: string;
    /** The people shown in the header (person entities); everyone when empty. */
    presence_people?: string[];
    /** Entities shown as small notices beside the presence avatars, only when there is something to notice. */
    badges?: string[];
    /** How each notice looks; icon and text when not set. */
    badge_styles?: Record<string, "icon" | "text">;
    /** The text to show instead of the entity's name, per entity. */
    badge_texts?: Record<string, string>;
    /** When each notice can show, per entity (Pro). */
    badge_rules?: Record<string, HomeSmartCondition>;
    /** What a tap on each notice does; opens the details when not set. Holding always opens them. */
    badge_taps?: Record<string, HomeSmartNoticeTap>;
  };
  global_actions: {
    lights_on: boolean;
    lights_off: boolean;
  };
  navigation: {
    rooms: boolean;
    scenes: boolean;
    media: boolean;
    security: boolean;
    cameras?: boolean;
    system?: boolean;
    /** Dedicated Robot Vacuum control screen (auto-shown when vacuum entities exist). */
    vacuum?: boolean;
    /** Pro: the floor plan page. */
    plan?: boolean;
    /** The floor plan's name, on its tab and its card (default: "Floor plan" / "Home floor plan"). */
    plan_title?: string;
    /** The screen the panel opens on and goes back to after a minute idle: a tab or a page id (empty: Home). */
    start?: string;
    /** Tab ids of the bottom bar in the order arranged in Edit mode (Home always comes first). */
    order?: string[];
  };
  layout: {
    density: HOMESMARTDensity;
    featured_room: string | null;
  };
  background: {
    preset: HomeSmartBackgroundPreset;
    animated: boolean;
    include_devices: boolean;
  };
  visibility: {
    hidden_home_rooms: string[];
    hidden_home_entities: string[];
    visible_home_entities: string[];
    hidden_room_entities: string[];
    home_cards: {
      status: boolean;
      priority: boolean;
      rooms: boolean;
      shortcuts: boolean;
      scenes: boolean;
    };
  };
  priority_cards: {
    security: boolean;
    climate: boolean;
    media: boolean;
    featured_entity_ids: string[];
  };
  weather: {
    entity_id: string;
    forecast_type: "daily" | "hourly";
    /** An outdoor sensor that replaces the weather's temperature (header, card, screensaver); none by default. */
    outdoor_temperature?: string;
    /** The same for the humidity. */
    outdoor_humidity?: string;
    /** The next days shown beside the weather in the header: 0 (none, the default), 3 or 5. */
    header_days?: number;
  };
  pages: HomeSmartPageConfig[];
  layouts: Record<string, ScreenLayout>;
  /** Calendar and to-do buttons beside the clock. Empty calendars: all; empty todo_entity: the first list. */
  agenda: {
    show_calendar: boolean;
    calendars: string[];
    show_todo: boolean;
    todo_entity: string;
    todo_no_date: boolean;
    /** A Today card on Home with the day's events and the reminders due. */
    today_card: boolean;
  };
  screensaver: {
    enabled: boolean;
    delay: number;
    /** Under the clock: today's events and the reminders due (same calendars and list as the agenda). */
    show_events?: boolean;
    /** Tomorrow's events too, below today's (off by default). */
    show_tomorrow?: boolean;
    show_todo?: boolean;
    /** Up to eight temperature sensors under the clock, each named by its room. */
    sensors?: string[];
    /** "large" makes the date, weather and temperatures bigger, to read from across the room. */
    size?: "normal" | "large";
  };
  /** Optional cards on Home: the bigger weather card, the sun, insights and (Pro) energy. */
  widgets: {
    weather: boolean;
    sun: boolean;
    energy: boolean;
    bins?: boolean;
    /** Pro: a small floor plan on Home that opens the Floor plan page. */
    plan?: boolean;
    /** Pro: covers of the media recently added to a library. */
    recent?: boolean;
    /** Smart local home insight & anomaly card. */
    insights?: boolean;
    /** Room-by-room presence & occupancy overview card. */
    presence?: boolean;
  };
  /** The "recently added" sensors of that card (Plex Recently Added, Jellyfin, Sonarr, Radarr...). */
  recent_media?: string[];
  /** Sensors of the energy card; empty fields are left out. */
  energy: HOMESMARTEnergy;
  /** Pro: special dates (holidays by the home's country, birthdays from the calendar, own dates). */
  seasons?: { enabled: boolean; off: string[]; custom: Array<{ name: string; date: string; effect: string }> };
  /** Camera cards play their live video while on screen (on by default); off shows a still every 10 s. */
  live_cameras: boolean;
  /** Camera cards show the whole picture instead of filling the card. */
  camera_whole?: boolean;
  camera_columns?: number;
  /** Pro: when the trigger (a doorbell event, or a sensor turning on) fires, the camera pops up. */
  doorbell: {
    enabled: boolean;
    trigger: string;
    camera: string;
    seconds: number;
    /** Quick unlock lock/gate from the popup. */
    lock?: string;
    /** Quick light toggle from the popup. */
    light?: string;
    /** Quick response message. */
    message?: string;
    speaker?: string;
  };
  /** Circadian UI: shift the dashboard color palette based on sun position (on by default). */
  circadian_ui?: boolean;
  /** Popup-centric room cards: compact overview on Home, tap for popup detail (off by default). */
  room_popup_mode?: boolean;
  /** System Monitor sensor assignments and display styles (Settings → System or in System Monitor). */
  system_monitor?: {
    cpu?: string;
    memory?: string;
    disk?: string;
    temperature?: string;
    network_in?: string;
    network_out?: string;
    uptime?: string;
    /** Per-card visual customization for built-in system metrics ("sys:cpu", "sys:ram", etc.). */
    styles?: Record<string, SensorDisplayOptions>;
  };
  /** Pro: how cards look. corners 0-150 (% of the default roundness), glass 0 (solid) to 100 (see-through). */
  cards: HomeSmartCardStyle;
}

export type SensorStyleMode = "default" | "gauge" | "line" | "bar" | "gradient";

export interface SensorDisplayOptions {
  style?: SensorStyleMode;
  color?: string;
  min?: number;
  max?: number;
}

export interface HOMESMARTRoomOptions {
  /** Name shown in HOMESMART (Settings → Rooms); the area keeps its name in Home Assistant. */
  name?: string;
  icon?: string;
  temperature?: string;
  /** A humidity sensor shown beside the temperature on the room card (none by default). */
  humidity?: string;
  /** Custom room theme swatch accent hex color. */
  accent?: string;
}

export interface HomeSmartEntityOptions {
  icon?: string;
  confirm?: boolean;
  /** Does nothing while the child lock is on (on the devices that use it). */
  child_lock?: boolean;
  /** While on, the card's highlight takes the color of the light. */
  light_accent?: boolean;
  /** Outside Edit mode, the card only shows while these rules are met. */
  visible_when?: HomeSmartCondition;
  /** Left out of Security: its card, its alerts and its screen. */
  not_security?: boolean;
  /** Covers: a tap on the card body or icon does nothing; only the up, stop and down buttons act. */
  cover_no_tap?: boolean;
  /** Covers that report their position the other way round: the position bar is reversed. */
  cover_invert_position?: boolean;
  /** Covers whose open/closed caption comes the other way round: the caption is reversed. */
  cover_invert_state?: boolean;
  /** Small cover tiles: the up, stop and down buttons stacked on the right, so the tile keeps the height of the others. */
  cover_side_buttons?: boolean;
  /** Covers wired the other way round: the up and down buttons are swapped. */
  cover_swap_buttons?: boolean;
  /** A binary sensor outside the security classes, added to Security. */
  security_item?: boolean;
  /** Covers: the card never takes the highlighted look. */
  cover_no_highlight?: boolean;
  /** Covers: "buttons" only or the position "slider" only; both when not set. */
  cover_control?: "buttons" | "slider";
  /** Alarm panels: arm and disarm buttons on the card and on Home's Security card. */
  alarm_buttons?: boolean;
  /** Cameras: MJPEG first, even when the camera offers WebRTC. */
  camera_mjpeg?: boolean;
  /** Sensors: custom visual presentation (Cyber Gauge, Smooth Line, Bar Chart, Trend Area). */
  sensor_style?: SensorStyleMode;
  /** Sensors: custom accent color hex. */
  sensor_color?: string;
  /** Sensors: optional gauge minimum value. */
  sensor_min?: number;
  /** Sensors: optional gauge maximum value. */
  sensor_max?: number;
  /** Climate: color the card and controls based on current HVAC mode (cool, heat, auto, dry, fan_only). */
  climate_color_mode?: boolean;
}

/** A tap that dismisses the notice until it changes, turns its entity off or runs a script, button, automation or scene. */
export interface HomeSmartNoticeTap {
  action: "dismiss" | "off" | "run";
  target?: string;
}

/** One check on an entity: on or off, equal or not to a state, above or below a number. */
export interface HomeSmartEntityRule {
  entity: string;
  is: "on" | "off" | "eq" | "neq" | "above" | "below";
  value?: string;
}

/** When a card or notice shows. Every kind of rule that is set must be met. */
export interface HomeSmartCondition {
  /** Checks on entities; with "any", one of them is enough. */
  rules?: HomeSmartEntityRule[];
  match?: "all" | "any";
  /** Someone home, or nobody home (from the people in Home Assistant). */
  people?: "home" | "away";
  /** The first version: one entity on or off. Still read, written as a rule from now on. */
  entity?: string;
  state?: "on" | "off";
  /** A time window as "HH:MM"; when it ends before it starts, it runs overnight. */
  from?: string;
  to?: string;
  /** Weekdays, 0 is Sunday; none means every day. An overnight window belongs to the day it started. */
  days?: number[];
}

export interface HomeSmartCardStyle {
  corners: number;
  frame: boolean;
  /** Real glass on the cards: a shining top edge, a soft sheen, richer color behind and a light shadow. Off by default. */
  shine?: boolean;
  glass: number;
  /** Lit fans spin, lights glow and washing machines shake while they run. */
  animations?: boolean;
  /** Double and large sensor cards show a small chart of the last 24 hours. */
  sparklines?: boolean;
  /** Every media player (not just Spotify) uses the player card and the full-screen player. On by default. */
  players?: boolean;
  /** Sensor cards at 1x and ½x also show how long ago they changed. */
  sensor_since?: boolean;
  /** The lights button on room cards; on unless set to false. */
  room_power?: boolean;
  /** Liquid Glass 2.0 frosting intensity & edge highlights. */
  glass_depth?: GlassDepth;
  /** Tactile vibration & spring gesture feedback on touch devices. */
  haptics?: boolean;
}

export type HomeSmartBinColor = "black" | "brown" | "green" | "blue" | "yellow" | "grey" | "red";

export interface HomeSmartBin {
  entity: string;
  name: string;
  color: HomeSmartBinColor;
  /** The sensor attribute that tells the day; none means the sensor's state (or its daysTo attribute). */
  attribute?: string;
  /** Calendars: only events whose title has this text ("Paper"); none means the next event. */
  match?: string;
}

export interface EnergyTier {
  id?: string;
  name?: string;
  max: number | null; // null or Infinity for final tier
  rate: number;
}

export interface EnergyTariffConfig {
  mode: "tiered" | "flat";
  flat_rate?: number;
  tiers: EnergyTier[];
  currency: string;
  currency_position: "prefix" | "suffix";
  vat_percent?: number;
  include_vat?: boolean;
  fixed_monthly_fee?: number;
  preset?: string;
}

export interface HOMESMARTEnergy {
  /** Power the home is using now (W or kW). */
  consumption: string;
  /** Power drawn from the grid; when there is no export sensor, negative means exporting. */
  grid_import: string;
  grid_export: string;
  /** Power the solar panels (inverter) produce now. */
  solar: string;
  /** Home battery charge (%). */
  battery: string;
  /** Energy produced today (kWh). */
  solar_today: string;
  /** Energy imported from the grid since the start of this billing period. */
  grid_import_period: string;
  /** Customizable electricity tariff settings (rates, tiers, currency, VAT). */
  tariff?: EnergyTariffConfig;
}


export interface HOMESMARTRoomPhoto {
  src: string;
  /** Horizontal focus, 0 (left) to 100 (right); 50 when unset. */
  x?: number;
  /** Darkens while the room's lights are off (on unless false). */
  dim?: boolean;
  /** Where the lamp is, 0 to 1 across and down: a warm glow there while a light is on. */
  glow?: { x: number; y: number };
}

export interface HOMESMARTFloorplanRect { x: number; y: number; w: number; h: number }
export interface HOMESMARTFloorplan {
  rooms: Record<string, HOMESMARTFloorplanRect>;
  devices: Record<string, { x: number; y: number }>;
  hidden: string[];
  /** A background image per floor (the real plan), and how visible it is (0–1). */
  images?: Record<string, { src: string; opacity?: number }>;
  /** Extra rectangles joined to a room, for rooms that are not a rectangle (an L or a U), by room id. */
  parts?: Record<string, HOMESMARTFloorplanRect[]>;
  /** Where each room's name sits (0–1 across and down the room), by room id. */
  labels?: Record<string, { x: number; y: number }>;
  /** Room names on the plan outside Edit mode (off by default). */
  show_names?: boolean;
  /** The floor the plan (and its Home card) opens on; the lowest when unset. */
  first_floor?: string;
  /** The background image on the Home card too (on unless false); without it, the card draws the rooms. */
  card_image?: boolean;
}
