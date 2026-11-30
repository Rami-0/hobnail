import assert from "node:assert/strict";
import { test } from "node:test";
import { localZone, offsetLabel, resolveZone, zoneCity, zoneLabel, zoneOffset } from "./clockZones.ts";

test("local is the browser's zone and labels default to the zone's city", () => {
  assert.equal(resolveZone("local"), localZone());
  assert.equal(resolveZone("Europe/Paris"), "Europe/Paris");
  assert.equal(zoneCity("America/New_York"), "New York");
  assert.equal(zoneCity("Etc/GMT+1"), "GMT+1");
  assert.equal(zoneCity("UTC"), "UTC");
  assert.equal(zoneLabel("Europe/Paris", "Europe/Paris"), "Paris");
  assert.equal(zoneLabel("Europe/Paris", "Office"), "Office");
  assert.equal(zoneLabel("local", "local"), zoneCity(localZone()));
});

test("offsets between zones in words", () => {
  const winter = Date.UTC(2026, 0, 15, 12, 0);
  assert.equal(zoneOffset("UTC", winter), 0);
  assert.equal(zoneOffset("Asia/Kolkata", winter), 330);
  assert.equal(zoneOffset("America/New_York", winter), -300);
  assert.equal(zoneOffset("Not/AZone", winter), null);
  assert.equal(offsetLabel(180), "+3 h");
  assert.equal(offsetLabel(-330), "−5 h 30 m");
  assert.equal(offsetLabel(45), "+45 m");
  assert.equal(offsetLabel(0), "same time");
});
