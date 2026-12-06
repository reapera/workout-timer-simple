import { formatKg } from "./format";
import { getExercise } from "./exercises";
import { BACK_CARE } from "./routines";
import { addDays, buildToday, dayOf, inDeload, rotationFor, weekStart } from "./schedule";
import { estimateMinutes, slotsFor, workoutTitle } from "./template";
import type { DayName, Programme, SessionMark, TrainingData } from "./types";
import { plannedLoad, QUICK_EXERCISES, quickSlots } from "./workout";

/**
 * Keeping the habit going: the weekly streak, the quick version of a workout
 * for short days, and the "you're home" message iPhone Shortcuts shows.
 */

/** After this hour (local), coming home is no time to start a workout. */
export const QUIET_FROM_HOUR = 22;

export const BACK_CARE_MINUTES = Math.round(
  (BACK_CARE.moves.reduce((sum, move) => sum + move.seconds, 0) + BACK_CARE.moves.length * 10) / 60,
);

export type Streak = {
  /** Weeks in a row with every planned strength workout done (this week counts once it's complete). */
  weeks: number;
  /** The streak reaches back past the lifts that were read, so it may be longer. */
  atLeast: boolean;
  thisWeek: { done: number; goal: number };
};

const FULL_DAYS: Record<DayName, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

/**
 * Strength workouts done against the week's goal (its training days, from
 * the start date on). A catch-up on another day counts, and so does a quick
 * workout. The current week never breaks the streak while it's still going.
 */
export function weeklyStreak(
  programme: Pick<Programme, "trainingDays" | "startDate">,
  history: SessionMark[],
  today: string,
  liftsFrom: string | null = null,
): Streak {
  const strength = history.filter((mark) => mark.kind === "strength" && mark.date >= programme.startDate);
  const doneIn = (monday: string) => {
    const sunday = addDays(monday, 6);
    return strength.filter((mark) => mark.date >= monday && mark.date <= sunday).length;
  };
  const goalIn = (monday: string) =>
    Array.from({ length: 7 }, (_, index) => addDays(monday, index)).filter(
      (date) => date >= programme.startDate && programme.trainingDays.includes(dayOf(date)),
    ).length;

  const current = weekStart(today);
  const thisWeek = { done: doneIn(current), goal: goalIn(current) };
  if (!programme.trainingDays.length) return { weeks: 0, atLeast: false, thisWeek };

  let weeks = thisWeek.goal > 0 && thisWeek.done >= thisWeek.goal ? 1 : 0;
  let atLeast = false;
  for (let monday = addDays(current, -7); addDays(monday, 6) >= programme.startDate; monday = addDays(monday, -7)) {
    const goal = goalIn(monday);
    if (goal === 0) continue;
    if (doneIn(monday) >= goal) {
      weeks += 1;
      continue;
    }
    // Lifts before `liftsFrom` weren't read, so a week starting before it may well have been complete.
    atLeast = weeks > 0 && liftsFrom !== null && monday < liftsFrom;
    break;
  }
  return { weeks, atLeast, thisWeek };
}

/**
 * "🔥 3-week streak · this week 1 of 2", or just this week's count. Under a
 * "This week" heading, `inWeek` drops the repeat: "🔥 3-week streak · 1 of 2 done".
 */
export function formatStreak(streak: Streak, options: { inWeek?: boolean } = {}): string {
  const { done, goal } = streak.thisWeek;
  const week = options.inWeek ? `${done} of ${goal} done` : `this week ${done} of ${goal}`;
  if (!streak.weeks) return week.charAt(0).toUpperCase() + week.slice(1);
  return `🔥 ${streak.weeks}${streak.atLeast ? "+" : ""}-week streak · ${week}`;
}

/**
 * What to say when you get home, or "" when there's nothing to do: already
 * trained, a rest day, or too late in the evening.
 */
export function homeNudge(data: TrainingData, today: string, hour: number): string {
  if (hour >= QUIET_FROM_HOUR) return "";
  const { programme } = data;
  const rotation = rotationFor(data.slots);
  const plan = buildToday(programme, data.history, today, rotation);
  if (plan.doneStrength) return "";

  const streak = formatStreak(weeklyStreak(programme, data.history, today, data.liftsFrom ?? null));

  if (plan.plan === "strength" || plan.catchUp) {
    const deload = inDeload(programme, today);
    const slots = slotsFor(data.slots, plan.workout);
    const title = workoutTitle(programme, plan.workout);
    const minutes = estimateMinutes(slots, plan.week, programme.level, deload);
    const lines = [
      plan.plan === "strength"
        ? `${title} today · about ${minutes} min${deload ? " (lighter week)" : ""}`
        : `You missed ${FULL_DAYS[plan.catchUp!.day]}'s workout. ${title} is next · about ${minutes} min`,
    ];
    const listed = slots.slice(0, 3).map((slot) => {
      const exercise = getExercise(slot.exerciseId);
      const { weight } = plannedLoad(slot, programme, plan.week, deload);
      if (exercise.load === "none" || weight === 0) return exercise.name;
      return `${exercise.name} ${formatKg(weight)}${exercise.load === "pair" ? " each" : ""}`;
    });
    lines.push(listed.join(", ") + (slots.length > listed.length ? ` + ${slots.length - listed.length} more` : ""));
    if (slots.length > QUICK_EXERCISES) {
      const quick = estimateMinutes(quickSlots(slots), plan.week, programme.level, deload);
      lines.push(`Short on time? The quick version takes about ${quick} min and still counts.`);
    }
    lines.push(streak);
    return lines.join("\n");
  }

  if (plan.plan === "backcare" && !plan.doneBackCare) {
    return `Back care day · ${BACK_CARE_MINUTES} gentle minutes for your lower back.\nA walk today is a bonus.`;
  }
  return "";
}

/** Today's date and hour in a time zone (the phone's), falling back to the server's. */
export function localNow(timeZone: string | null, now: Date = new Date()): { date: string; hour: number } {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: timeZone || undefined,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(now)
        .map((part) => [part.type, part.value]),
    );
    return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
  } catch {
    return localNow(null, now);
  }
}
