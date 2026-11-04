import { describe, expect, it } from "vitest";

import { DEFAULT_EQUIPMENT } from "./equipment";
import { formatStreak, homeNudge, localNow, weeklyStreak } from "./nudge";
import { buildSlots } from "./template";
import type { SessionMark, TrainingData } from "./types";
import { parseSessionLog } from "./validate";
import { applyWorkout, createWorkout, outcomes, reduce, toSessionLog } from "./workout";

// Mon, Wed and Fri from Monday 28 September 2026.
const programme = { startDate: "2026-09-28", trainingDays: ["Mon", "Wed", "Fri"] as TrainingData["programme"]["trainingDays"] };
const lifted = (...dates: string[]): SessionMark[] => dates.map((date) => ({ date, kind: "strength", workout: "A" }));

function data(history: SessionMark[] = []): TrainingData {
  return {
    programme: {
      id: "programme",
      name: "Home dumbbell plan",
      startDate: "2026-09-28",
      trainingDays: ["Mon", "Wed", "Fri"],
      backCareDays: ["Tue", "Thu", "Sat"],
      equipment: DEFAULT_EQUIPMENT,
      level: "beginner",
      backPain: true,
      deloadUntil: null,
      lastReview: 0,
      reminderTime: null,
      workoutNames: {},
      planSince: null,
    },
    slots: buildSlots(DEFAULT_EQUIPMENT).map((seed, index) => ({ ...seed, id: `slot-${index}`, lastSession: null, lastDone: null })),
    history,
    last: {},
  };
}

describe("weeklyStreak", () => {
  const twoFullWeeks = lifted("2026-09-28", "2026-09-30", "2026-10-02", "2026-10-05", "2026-10-07", "2026-10-09");

  it("counts complete weeks, and this week only once it's done", () => {
    const midWeek = weeklyStreak(programme, [...twoFullWeeks, ...lifted("2026-10-12")], "2026-10-14");
    expect(midWeek).toEqual({ weeks: 2, atLeast: false, thisWeek: { done: 1, goal: 3 } });
    const done = weeklyStreak(programme, [...twoFullWeeks, ...lifted("2026-10-12", "2026-10-14", "2026-10-16")], "2026-10-16");
    expect(done.weeks).toBe(3);
  });

  it("stops at a short week, and counts a catch-up on another day", () => {
    const history = lifted("2026-09-28", "2026-09-30", "2026-10-05", "2026-10-06", "2026-10-09");
    expect(weeklyStreak(programme, history, "2026-10-12").weeks).toBe(1);
  });

  it("asks less of a first week that starts midway", () => {
    const lateStart = { ...programme, startDate: "2026-09-30" };
    expect(weeklyStreak(lateStart, lifted("2026-09-30", "2026-10-02"), "2026-10-05").weeks).toBe(1);
  });

  it("says 'at least' when the streak runs into lifts that weren't read", () => {
    const history = lifted("2026-10-07", "2026-10-09", "2026-10-12", "2026-10-14", "2026-10-16");
    const streak = weeklyStreak(programme, history, "2026-10-19", "2026-10-07");
    expect(streak).toMatchObject({ weeks: 1, atLeast: true });
    expect(formatStreak(streak)).toBe("🔥 1+-week streak · this week 0 of 3");
    expect(formatStreak(weeklyStreak(programme, [], "2026-10-19"))).toBe("This week 0 of 3");
    expect(formatStreak(streak, { inWeek: true })).toBe("🔥 1+-week streak · 0 of 3 done");
  });
});

describe("homeNudge", () => {
  it("names the workout, its weights, the quick version and the streak", () => {
    const text = homeNudge(data(), "2026-09-28", 18);
    expect(text.split("\n")).toEqual([
      "Workout A today · about 24 min",
      "Goblet squat 6 kg, Floor press 5 kg each, One-arm row 6 kg + 2 more",
      expect.stringMatching(/^Short on time\? The quick version takes about \d+ min and still counts\.$/),
      "This week 0 of 3",
    ]);
  });

  it("stays quiet once you've trained, on rest days and late at night", () => {
    expect(homeNudge(data(lifted("2026-09-28")), "2026-09-28", 18)).toBe("");
    expect(homeNudge(data(lifted("2026-10-02")), "2026-10-04", 18)).toBe("");
    expect(homeNudge(data(), "2026-09-28", 22)).toBe("");
  });

  it("offers a missed workout, and back care on its days", () => {
    expect(homeNudge(data(lifted("2026-09-28")), "2026-10-01", 18)).toMatch(/^You missed Wednesday's workout\. Workout B is next/);
    expect(homeNudge(data(lifted("2026-09-28")), "2026-09-29", 18)).toMatch(/^Back care day · \d+ gentle minutes/);
  });
});

describe("localNow", () => {
  it("uses the phone's time zone, and the server's for an unknown one", () => {
    const now = new Date("2026-11-04T20:30:00Z");
    expect(localNow("Asia/Jakarta", now)).toEqual({ date: "2026-11-05", hour: 3 });
    expect(localNow("Not/AZone", now)).toEqual(localNow(null, now));
  });
});

describe("the quick version", () => {
  it("keeps the first three exercises and says so", () => {
    const state = createWorkout({ data: data(), workout: "A", date: "2026-09-28", week: 3, id: "s1", now: 0, quick: true });
    expect(state.quick).toBe(true);
    expect(state.exercises.map((exercise) => exercise.exerciseId)).toEqual(["goblet-squat", "floor-press", "one-arm-row"]);
    expect(createWorkout({ data: data(), workout: "A", date: "2026-09-28", week: 3, id: "s2", now: 0 }).quick).toBeUndefined();
  });

  it("is two sets each with short rests, and moves no targets but still counts", () => {
    const source = data();
    source.slots = source.slots.map((slot) => (slot.exerciseId === "goblet-squat" ? { ...slot, weight: 8 } : slot));
    let state = createWorkout({ data: source, workout: "A", date: "2026-09-28", week: 3, id: "session-quick1", now: 0, quick: true });
    expect(state.exercises.every((exercise) => exercise.plannedSets === 2 && exercise.rest <= 60)).toBe(true);
    // The real targets stay on the exercise, for what's next.
    expect(state.exercises[0].slot.sets).toBe(3);

    state = reduce(state, { type: "warmup-done" });
    for (let set = 0; set < 2; set += 1) {
      state = reduce(state, { type: "log-set", value: 15, now: 0 });
      state = reduce(state, { type: "rest-done" });
    }
    state = reduce(state, { type: "rate", effort: "easy", back: "none", now: 0 });
    state = reduce(state, { type: "finish", now: 0 });
    expect(outcomes(state)[0].decision).toMatchObject({ outcome: "hold", message: "Quick workout — same targets next time" });

    const after = applyWorkout(source, state);
    expect(after.slots.find((slot) => slot.exerciseId === "goblet-squat")?.weight).toBe(8);
    expect(after.history.at(-1)).toMatchObject({ kind: "strength", workout: "A" });
    expect(parseSessionLog(JSON.parse(JSON.stringify(toSessionLog(state)))).quick).toBe(true);
  });
});
