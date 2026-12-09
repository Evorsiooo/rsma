import assert from "node:assert/strict";
import { test } from "node:test";
import { eventStatus } from "../shared/event-status.ts";

const H = 3600_000;
const now = 1_000 * H;
const s = (from: number, to: number) => ({ startsAt: now + from * H, endsAt: now + to * H });
const open = { opensAt: now - H, deadline: now + 5 * H };
const closed = { opensAt: now - 5 * H, deadline: now - H };
const later = { opensAt: now + H, deadline: now + 5 * H };

test("event status words", () => {
  assert.equal(eventStatus({ ended: false, sessions: [] }, [], now).text, "Draft");
  assert.equal(eventStatus({ ended: true, sessions: [s(1, 2)] }, [open], now).text, "Ended");
  assert.equal(eventStatus({ ended: false, sessions: [s(-3, -1)] }, [], now).text, "Ended");
  assert.equal(eventStatus({ ended: false, sessions: [s(-1, 1)] }, [open], now).text, "Live");
  assert.equal(eventStatus({ ended: false, sessions: [s(10, 11)] }, [open], now).text, "Registration open");
  assert.equal(eventStatus({ ended: false, sessions: [s(10, 11)] }, [closed], now).text, "Registration closed");
  assert.equal(eventStatus({ ended: false, sessions: [s(10, 11)] }, [later], now).text, "Upcoming");
  assert.equal(eventStatus({ ended: false, sessions: [s(10, 11)] }, [], now).text, "Upcoming");
  assert.equal(eventStatus({ ended: false, sessions: [s(10, 11)] }, [closed, open], now).tone, "green");
});
