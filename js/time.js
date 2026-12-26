// Times the way a person says them.

import { T } from "./texts.js";

export function clock(at) {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// "Sunday 14:02", for a time that is still to come.
export function dayAndClock(at) {
  return new Date(at).toLocaleString([], { weekday: "long", hour: "numeric", minute: "2-digit" });
}

const day = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

// "14:02", "yesterday at 14:02", "Dec 24 at 14:02", and with the year when it was another one
export function when(at, now) {
  const [then, today] = [new Date(at), new Date(now)];
  const days = Math.round((day(today) - day(then)) / 86_400_000);
  if (days <= 0) return clock(at);
  if (days === 1) return T.time.yesterday(clock(at));
  const year = then.getFullYear() === today.getFullYear() ? {} : { year: "numeric" };
  return T.time.date(then.toLocaleDateString([], { month: "short", day: "numeric", ...year }), clock(at));
}

export function ago(at, now) {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return T.time.justNow;
  if (minutes < 60) return T.time.minutes(minutes);
  if (minutes < 48 * 60) return T.time.hours(Math.floor(minutes / 60));
  return T.time.days(Math.floor(minutes / 1440));
}
