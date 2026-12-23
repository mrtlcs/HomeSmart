import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
});
after(() => server.close());
const { calculateElectricityCost, energyKwh, validTariff } = await server.ssrLoadModule("/src/components/ExtraWidgets.tsx");
const { discoverVacuumDevice } = await server.ssrLoadModule("/src/components/DreameVacuum.tsx");
const { computeHomeInsights } = await server.ssrLoadModule("/src/components/AIInsightsCard.tsx");

const { isQuietHour, resolveScreenProfile, screenOptions } = await server.ssrLoadModule("/src/screenProfiles.ts");
const { nextDirectionalItem } = await server.ssrLoadModule("/src/dashboardNavigation.ts");
const { captureLayout, layoutChanged } = await server.ssrLoadModule("/src/layoutHistory.ts");
const { discoverMediaTargets, discoverNotifyTargets, discoverTtsEngines, resolveAwayNotifyTargets } = await server.ssrLoadModule("/src/components/IntercomCard.tsx");
const { evaluateSafetyChecklist } = await server.ssrLoadModule("/src/components/SafetyChecklistCard.tsx");
const { computeRoomPresence } = await server.ssrLoadModule("/src/components/PresenceCard.tsx");


const { nextConfirmation, commandResult } = await server.ssrLoadModule("/src/adaptiveActions.ts");
const { guardHass } = await server.ssrLoadModule("/src/childLock.ts");
const { securityOverview } = await server.ssrLoadModule("/src/security.ts");

const flat = { mode: "flat", flat_rate: 0.16, currency: "$", fixed_monthly_fee: 10, include_vat: false };
const tiered = { ...flat, mode: "tiered", fixed_monthly_fee: 0, tiers: [{ max: 100, rate: 1 }, { max: null, rate: 2 }] };

test("flat-rate bills retain cents and include the fixed charge at zero usage", () => {
  assert.equal(calculateElectricityCost(12, flat).totalCost, 11.92);
  assert.equal(calculateElectricityCost(0, flat).totalCost, 10);
});

test("tiered bills charge the correct amounts at and beyond a tier limit", () => {
  assert.equal(calculateElectricityCost(100, tiered).totalCost, 100);
  assert.equal(calculateElectricityCost(120, tiered).totalCost, 140);
  assert.deepEqual(calculateElectricityCost(120, tiered).breakdown.map((row) => row.kwhUsed), [100, 20]);
});

test("malformed tiers are rejected and legacy invalid data cannot produce negative usage", () => {
  const invalid = { ...tiered, tiers: [{ max: 100, rate: 1 }, { max: 50, rate: 2 }, { max: null, rate: 3 }] };
  assert.equal(validTariff(invalid), false);
  assert.equal(validTariff({ ...tiered, tiers: [{ max: 100, rate: 1 }] }), false);
  const breakdown = calculateElectricityCost(120, invalid).breakdown;
  assert.ok(breakdown.every((row) => row.kwhUsed >= 0));
  assert.equal(breakdown.reduce((total, row) => total + row.kwhUsed, 0), 120);
});

test("the billing meter uses energy units and rejects unavailable or power readings", () => {
  assert.equal(energyKwh({ state: "12000", attributes: { unit_of_measurement: "Wh" } }), 12);
  assert.equal(energyKwh({ state: "0", attributes: { unit_of_measurement: "kWh" } }), 0);
  assert.equal(energyKwh({ state: "1.5", attributes: { unit_of_measurement: "MWh" } }), 1500);
  assert.equal(energyKwh({ state: "unavailable", attributes: { unit_of_measurement: "kWh" } }), null);
  assert.equal(energyKwh({ state: "120", attributes: { unit_of_measurement: "W" } }), null);
});

test("similar robot names do not override verified device associations", () => {
  const states = {
    "vacuum.robot": { attributes: {} },
    "sensor.robot_pro_battery": { state: "12" },
    "sensor.robot_battery": { state: "95" },
  };
  const entities = {
    "vacuum.robot": { device_id: "robot" },
    "sensor.robot_pro_battery": { device_id: "robot-pro" },
    "sensor.robot_battery": { device_id: "robot" },
  };
  assert.equal(discoverVacuumDevice({ states, entities }, "vacuum.robot").batteryId, "sensor.robot_battery");
});

test("an open window alerts only while the HVAC is actively conditioning", () => {
  const home = { rooms: [{ id: "living", name: "Living", entities: [
    { domain: "climate", entity_id: "climate.living" },
    { domain: "binary_sensor", entity_id: "binary_sensor.window" },
  ] }] };
  const states = {
    "climate.living": { state: "cool", attributes: { hvac_action: "idle" } },
    "binary_sensor.window": { state: "on", attributes: { device_class: "window" } },
  };
  assert.equal(computeHomeInsights({}, home, { states }, "en", (key) => key).length, 0);
  states["climate.living"].attributes.hvac_action = "cooling";
  assert.equal(computeHomeInsights({}, home, { states }, "en", (key) => key).length, 1);
});


test("the active profile follows device, account and home precedence and preserves legacy layouts", () => {
  const shared = { default: "auto", users: { a: "tv" }, options: {} };
  assert.equal(resolveScreenProfile("", "a", undefined, 390, true), "classic");
  assert.equal(resolveScreenProfile("wall", "a", shared, 390, true), "wall");
  assert.equal(resolveScreenProfile("", "a", shared, 390, true), "tv");
  assert.equal(resolveScreenProfile("", "b", shared, 390, true), "phone");
  assert.equal(resolveScreenProfile("", "b", shared, 900, true), "wall");
  assert.equal(resolveScreenProfile("", "b", shared, 900, false), "desktop");
});

test("wall standby defaults are independent and quiet hours work across midnight", () => {
  assert.equal(screenOptions("phone").idle, 0);
  assert.equal(screenOptions("wall").idle, 90);
  assert.equal(isQuietHour(23, 22, 7), true);
  assert.equal(isQuietHour(6, 22, 7), true);
  assert.equal(isQuietHour(7, 22, 7), false);
  assert.equal(isQuietHour(18, 0, 0), false);
});

test("remote navigation follows the nearest target in the requested direction", () => {
  const options = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 80, y: 90 }, { x: 0, y: 104 }];
  assert.equal(nextDirectionalItem(options[0], options, "ArrowRight"), 1);
  assert.equal(nextDirectionalItem(options[0], options, "ArrowDown"), 3);
  assert.equal(nextDirectionalItem(options[1], options, "ArrowRight"), -1);
  assert.equal(nextDirectionalItem(options[1], options, "ArrowLeft"), 0);
});

test("layout snapshots preserve tabs and navigation without restoring unrelated system settings", () => {
  const original = { pages: [{ id: "energy" }], layouts: { "page:energy": { order: ["widget:energy"] } }, navigation: { order: ["energy"] }, accent_color: "#fff" };
  assert.equal(layoutChanged(original, { ...original, accent_color: "#000" }), false);
  assert.equal(layoutChanged(original, { ...original, pages: [] }), true);
  assert.deepEqual(Object.keys(captureLayout(original)).sort(), ["layouts", "navigation", "pages"]);
});

test("only the same protected action requested again within three seconds is confirmed", () => {
  const lamp = { entity_id: "light.desk", domain: "light", confirm: true };
  const ask = (previous, entity = lamp, service = "turn_on", time = 1000) =>
    nextConfirmation(previous, entity, service, undefined, time);
  const first = ask(undefined);
  assert.equal(first.label, "confirmTurnOn");
  assert.equal(ask(first, lamp, "turn_on", 3999), undefined);
  assert.equal(ask(first, lamp, "turn_on", 4000).expiresAt, 7000);
  assert.equal(ask(first, lamp, "turn_off").label, "confirmTurnOff");
  assert.equal(ask(first, { ...lamp, entity_id: "light.hall" }).id, "light.hall");
  assert.equal(ask(undefined, { ...lamp, confirm: false }), undefined);
  const climate = { entity_id: "climate.room", domain: "climate", confirm: true };
  const warmer = nextConfirmation(undefined, climate, "set_temperature", { temperature: 25 }, 1000);
  assert.ok(nextConfirmation(warmer, climate, "set_temperature", { temperature: 23 }, 1100));
  assert.equal(nextConfirmation(warmer, climate, "set_temperature", { temperature: 25 }, 1100), undefined);
});

test("a blocked single-device call is distinct from an accepted call without a response body", async (t) => {
  const calls = [];
  const events = new EventTarget();
  const notices = [];
  events.addEventListener("homesmart-child-note", (event) => notices.push(event.detail));
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: events });
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else delete globalThis.window;
  });
  const lock = { current: { locked: true, ids: new Set(["light.desk"]) } };
  const guarded = guardHass({ callService: async (...args) => { calls.push(args); } }, lock);
  const run = (id) => guarded.callService("light", "turn_on", { entity_id: id }).then(commandResult);
  assert.equal(await run("light.desk"), "blocked");
  assert.equal(calls.length, 0);
  assert.deepEqual(notices, ["blocked"]);
  assert.equal(await run(["light.desk", "light.hall"]), "accepted");
  assert.deepEqual(calls[0][2].entity_id, ["light.hall"]);
  lock.current.locked = false;
  assert.equal(await run("light.desk"), "accepted");
  assert.equal(calls.length, 2);
});

test("an offline, unknown or missing security sensor never counts as checked", () => {
  const windowSensor = { entity_id: "binary_sensor.window", domain: "binary_sensor", device_class: "window" };
  const door = { ...windowSensor, entity_id: "binary_sensor.door", device_class: "door" };
  const light = { entity_id: "light.desk", domain: "light" };
  const state = (item, value) => ({ entity_id: item.entity_id, state: value, attributes: {} });
  for (const missing of [undefined, "unknown", "unavailable"]) {
    const states = { [door.entity_id]: state(door, "on") };
    if (missing) states[windowSensor.entity_id] = state(windowSensor, missing);
    assert.deepEqual(securityOverview([door, windowSensor], states), { alerts: [door], incomplete: true });
    assert.deepEqual(securityOverview([windowSensor], states), { alerts: [], incomplete: true });
  }
  assert.deepEqual(securityOverview([door, light], { [door.entity_id]: state(door, "off") }),
    { alerts: [], incomplete: false });
});

test("intercom dynamically discovers all speakers, TVs, TTS engines, and away phones without hardcoding", () => {
  const hass = {
    states: {
      "media_player.google_mini_living": { state: "idle", attributes: { friendly_name: "Google Mini" } },
      "media_player.samsung_tv": { state: "playing", attributes: { friendly_name: "Samsung TV", device_class: "tv" } },
      "assist_satellite.hallway": { state: "idle", attributes: { friendly_name: "Hallway Voice" } },
      "tts.google_translate_vi_com_vn": { state: "unknown", attributes: { friendly_name: "Google Translate VI" } },
      "tts.wyoming_vietnamese": { state: "unknown", attributes: { friendly_name: "Wyoming Vietnamese" } },
      "person.alex": { state: "not_home", attributes: { friendly_name: "Alex" } },
      "person.sam": { state: "home", attributes: { friendly_name: "Sam" } },
    },
    services: {
      tts: { speak: {}, google_ai_say: { name: "Google AI TTS" } },
      chime_tts: { say: {} },
      notify: { mobile_app_alex_phone: { name: "Alex Phone" }, mobile_app_sam_phone: { name: "Sam Phone" }, samsung_tv: { name: "Samsung TV Banner" } },
    },
  };
  const targets = discoverMediaTargets(hass);
  assert.equal(targets.length, 3);
  assert.equal(targets.find((x) => x.id === "media_player.samsung_tv").kind, "tv");
  assert.equal(targets.find((x) => x.id === "assist_satellite.hallway").kind, "satellite");

  const engines = discoverTtsEngines(hass);
  assert.ok(engines.some((e) => e.value === "tts.google_translate_vi_com_vn"));
  assert.ok(engines.some((e) => e.value === "tts.wyoming_vietnamese"));
  assert.ok(engines.some((e) => e.value === "service:chime_tts.say"));
  assert.ok(engines.some((e) => e.value === "service:tts.google_ai_say"));

  const notifies = discoverNotifyTargets(hass);
  assert.deepEqual(resolveAwayNotifyTargets(hass, notifies), ["notify.mobile_app_alex_phone"]);
});

test("safety checklist reports open doors, unlocked locks, lights, and respects exclusions", () => {
  const rooms = [{
    id: "living",
    name: "Living",
    entities: [
      { entity_id: "binary_sensor.front_door", domain: "binary_sensor", name: "Front Door", device_class: "door" },
      { entity_id: "lock.main", domain: "lock", name: "Main Lock" },
      { entity_id: "light.ceiling", domain: "light", name: "Ceiling Light" },
      { entity_id: "light.night_lamp", domain: "light", name: "Night Lamp" },
      { entity_id: "switch.iron", domain: "switch", name: "Iron" },
    ],
  }];
  const hass = {
    states: {
      "binary_sensor.front_door": { state: "on", attributes: { device_class: "door" } },
      "lock.main": { state: "unlocked", attributes: {} },
      "light.ceiling": { state: "on", attributes: {} },
      "light.night_lamp": { state: "on", attributes: {} },
      "switch.iron": { state: "on", attributes: {} },
    },
  };
  const res = evaluateSafetyChecklist(hass, rooms, {
    title: "Leave",
    categories: ["doors", "locks", "lights", "switches"],
    tracked_switches: ["switch.iron"],
    excluded: ["light.night_lamp"],
  });
  assert.equal(res.allSafe, false);
  assert.deepEqual(res.issues.map((i) => i.entityId).sort(), [
    "binary_sensor.front_door",
    "light.ceiling",
    "lock.main",
    "switch.iron",
  ]);
});

test("room presence radar prioritizes occupied rooms and tracks people home", () => {
  const rooms = [
    { id: "bed", name: "Bedroom", entities: [{ entity_id: "binary_sensor.bed_motion", domain: "binary_sensor", name: "Bed Motion", device_class: "motion" }] },
    { id: "office", name: "Office", entities: [{ entity_id: "binary_sensor.fp2_presence", domain: "binary_sensor", name: "FP2 Presence", device_class: "occupancy" }] },
  ];
  const hass = {
    states: {
      "person.alex": { state: "home", attributes: { friendly_name: "Alex" } },
      "person.sam": { state: "not_home", attributes: { friendly_name: "Sam" } },
      "binary_sensor.bed_motion": { state: "off", attributes: { device_class: "motion" }, last_changed: "2026-12-23T01:00:00Z" },
      "binary_sensor.fp2_presence": { state: "on", attributes: { device_class: "occupancy" }, last_changed: "2026-12-23T02:00:00Z" },
    },
  };
  const res = computeRoomPresence(hass, rooms);
  assert.equal(res.occupiedCount, 1);
  assert.equal(res.rooms[0].room.id, "office");
  assert.equal(res.rooms[0].occupied, true);
  assert.equal(res.people[0].home, true);
});
