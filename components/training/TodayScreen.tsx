"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { RunScreen } from "@/components/RunScreen";
import { announcer } from "@/lib/audio";
import { flushPendingLogs, type ApiFailure } from "@/lib/client";
import {
  clearActiveWorkout,
  fetchTraining,
  finishWorkout,
  flushPendingWorkouts,
  loadActiveWorkout,
  pendingWorkoutCount,
  saveActiveWorkout,
  type TrainingLoad,
} from "@/lib/training/client";
import { ladderFor, loadingFor, trimNumber } from "@/lib/training/equipment";
import { getExercise, type ExerciseDef } from "@/lib/training/exercises";
import { formatNextStep, formatPlates, formatTarget } from "@/lib/training/format";
import { BACK_CARE_MINUTES, formatStreak, weeklyStreak } from "@/lib/training/nudge";
import { nextStep } from "@/lib/training/progression";
import { BACK_CARE, BACK_CARE_ROUTINE } from "@/lib/training/routines";
import { reviewDue } from "@/lib/training/review";
import { buildToday, inDeload, localDate, rotationFor } from "@/lib/training/schedule";
import { estimateMinutes, slotsFor, workoutInitials, workoutName, workoutTitle } from "@/lib/training/template";
import type { Equipment, Slot, TrainingData, WorkoutKey } from "@/lib/training/types";
import { createWorkout, plannedLoad, QUICK_EXERCISES, quickSlots, type WorkoutState } from "@/lib/training/workout";

import { ExerciseThumb } from "./ExerciseImages";
import { GuideSheet } from "./GuideSheet";
import { WeekStrip } from "./WeekStrip";

function newSessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function TodayScreen() {
  const router = useRouter();
  const [load, setLoad] = useState<TrainingLoad | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [active, setActive] = useState<WorkoutState | null>(null);
  const [pending, setPending] = useState(0);
  const [runningBackCare, setRunningBackCare] = useState(false);
  const [guide, setGuide] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    // Anything finished offline goes up before we read.
    await Promise.all([flushPendingLogs(), flushPendingWorkouts()]);
    setLoad(await fetchTraining());
    setPending(pendingWorkoutCount());
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = loadActiveWorkout();
      if (saved?.phase === "done") {
        // Finished but never handed over (closed on the summary screen): do it now.
        if (!saved.submittedAt) await finishWorkout(saved);
        clearActiveWorkout();
      } else if (!cancelled) {
        setActive(saved);
      }
      if (cancelled) return;
      setToday(localDate());
      await refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  if (runningBackCare) {
    return (
      <RunScreen
        routine={BACK_CARE_ROUTINE}
        onExit={() => {
          setRunningBackCare(false);
          void refresh();
        }}
      />
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold tracking-tight text-white">
            {today ? formatLongDate(today) : "Today"}
          </h1>
        </div>
        <nav className="flex shrink-0 gap-2">
          <HeaderLink href="/progress">Progress</HeaderLink>
          <HeaderLink href="/timer">Timer</HeaderLink>
        </nav>
      </header>

      {load === null || today === null ? (
        <Centered>
          <div className="h-14 w-14 animate-spin rounded-full border-2 border-[var(--color-line)] border-t-[var(--color-work)]" />
        </Centered>
      ) : load.kind === "error" ? (
        <LoadError failure={load.failure} onRetry={() => void refresh()} />
      ) : load.kind === "setup" ? (
        <SetupCard reason={load.reason} />
      ) : (
        <Plan
          data={load.data}
          stale={load.stale}
          today={today}
          active={active}
          pending={pending}
          onGuide={setGuide}
          onStartBackCare={() => {
            announcer.unlock();
            setRunningBackCare(true);
          }}
          onStartWorkout={(workout, week, quick) => {
            announcer.unlock();
            if (!(active && active.phase !== "done" && active.workout === workout)) {
              saveActiveWorkout(
                createWorkout({ data: load.data, workout, date: today, week, id: newSessionId(), now: Date.now(), quick }),
              );
            }
            router.push("/workout");
          }}
        />
      )}

      <GuideSheet exerciseId={guide} onClose={() => setGuide(null)} />
    </main>
  );
}

/* ------------------------------------------------------------------ *
 * The plan for today
 * ------------------------------------------------------------------ */

function Plan({
  data,
  stale,
  today,
  active,
  pending,
  onGuide,
  onStartWorkout,
  onStartBackCare,
}: {
  data: TrainingData;
  stale: boolean;
  today: string;
  active: WorkoutState | null;
  pending: number;
  onGuide: (exerciseId: string) => void;
  onStartWorkout: (workout: WorkoutKey, week: number, quick?: boolean) => void;
  onStartBackCare: () => void;
}) {
  const rotation = rotationFor(data.slots);
  const streak = weeklyStreak(data.programme, data.history, today, data.liftsFrom ?? null);
  const plan = buildToday(data.programme, data.history, today, rotation);
  const { programme } = data;
  const title = (workout: WorkoutKey) => workoutTitle(programme, workout);
  const deload = inDeload(programme, today);
  const reviewBlock = reviewDue(programme, today);
  const dayLabel =
    plan.plan === "strength" ? "Strength day" : plan.plan === "backcare" ? "Back care day" : "Rest day";
  const resumable = active && active.phase !== "done" ? active : null;

  const workoutCard = (
    workout: WorkoutKey,
    heading: string,
    action?: string,
    options: { early?: string; quick?: boolean } = {},
  ) => (
    <WorkoutCard
      data={data}
      workout={workout}
      week={plan.week}
      deload={deload}
      heading={heading}
      onGuide={onGuide}
      action={
        action ? { label: action, onClick: () => onStartWorkout(workout, plan.week), early: options.early } : undefined
      }
      onQuick={options.quick ? () => onStartWorkout(workout, plan.week, true) : undefined}
    />
  );
  // On a day off, the next workout can be done now instead. Not after one today (one a day is
  // plenty), and not when the missed-workout card above already offers this same workout.
  const canDoNextNow = !plan.doneStrength && !plan.catchUp;

  return (
    <div className="mt-1 flex flex-1 flex-col">
      <p className="text-sm text-white/45">
        Week {plan.week} · {dayLabel}
      </p>

      <div className="mt-4 space-y-3">
        {stale && <Notice tone="prep">Offline — showing your last synced plan.</Notice>}
        {pending > 0 && (
          <Notice tone="prep">
            {pending === 1 ? "1 workout is" : `${pending} workouts are`} saved on this phone and will
            upload when you're back online.
          </Notice>
        )}
        {reviewBlock !== null && (
          <Link
            href="/review"
            className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--color-rest)]/40 bg-[var(--color-rest)]/10 px-4 py-3"
          >
            <span>
              <span className="block text-sm font-semibold text-[var(--color-rest)]">Your 4-week review is ready</span>
              <span className="block text-xs text-white/50">See how weeks {reviewBlock * 4 - 3}–{reviewBlock * 4} went and choose what changes.</span>
            </span>
            <span className="shrink-0 text-sm font-semibold text-[var(--color-rest)]">Open →</span>
          </Link>
        )}
        {deload && programme.deloadUntil && (
          <p className="rounded-2xl border border-[var(--color-rest)]/30 bg-[var(--color-rest)]/5 px-4 py-3 text-sm text-white/70">
            <span className="font-semibold text-[var(--color-rest)]">Lighter week</span> until{" "}
            {formatLongDate(programme.deloadUntil)}: one set fewer and a little lighter. Weights
            don&apos;t change this week — your normal targets come back after.
          </p>
        )}
        {resumable && (
          <button
            onClick={() => onStartWorkout(resumable.workout, resumable.week)}
            className="flex w-full items-center justify-between rounded-2xl border border-[var(--color-work)]/40 bg-[var(--color-work)]/10 px-4 py-3 text-left"
          >
            <span>
              <span className="block text-sm font-semibold text-[var(--color-work)]">
                {title(resumable.workout)} in progress
              </span>
              <span className="block text-xs text-white/50">
                Exercise {Math.min(resumable.index + 1, resumable.exercises.length)} of {resumable.exercises.length}
              </span>
            </span>
            <span className="text-sm font-semibold text-[var(--color-work)]">Resume →</span>
          </button>
        )}
      </div>

      <div className="mt-4 space-y-4">
        {plan.plan === "strength" &&
          (plan.doneStrength ? (
            <DoneCard title={`${title(plan.doneWorkout ?? plan.workout)} done`} next={plan.next} nextTitle={plan.next ? title(plan.next.workout) : null} />
          ) : (
            workoutCard(
              plan.workout,
              "Today",
              resumable?.workout === plan.workout ? "Resume workout" : "Start workout",
              { quick: resumable?.workout !== plan.workout },
            )
          ))}

        {plan.plan !== "strength" && plan.catchUp && !plan.doneStrength && (
          <section className="rounded-2xl border border-[var(--color-prep)]/30 bg-[var(--color-prep)]/5 p-4">
            <p className="text-sm font-semibold text-[var(--color-prep)]">
              You missed {fullDay(plan.catchUp.day)}&apos;s workout
            </p>
            <p className="mt-1 text-sm text-white/60">
              Nothing is skipped — {title(plan.workout)} is next whenever you do it. Do it today, or
              {plan.next ? ` on ${fullDay(plan.next.day)}` : " next time"}.
            </p>
            <button
              onClick={() => onStartWorkout(plan.workout, plan.week)}
              className="mt-3 w-full rounded-xl bg-[var(--color-prep)] py-3 font-semibold text-[var(--color-ink)] transition active:scale-95"
            >
              Do {title(plan.workout)} today
            </button>
          </section>
        )}

        {/* A workout done early, on a day off. */}
        {plan.plan !== "strength" && plan.doneStrength && (
          <DoneCard
            title={`${title(plan.doneWorkout ?? plan.workout)} done`}
            next={plan.next}
            nextTitle={plan.next ? title(plan.next.workout) : null}
          />
        )}

        {plan.plan === "backcare" &&
          (plan.doneBackCare ? (
            <DoneCard title="Back care done" next={plan.next} nextTitle={plan.next ? title(plan.next.workout) : null} />
          ) : (
            <BackCareCard onGuide={onGuide} onStart={onStartBackCare} heading="Today" />
          ))}

        {plan.plan === "rest" && (
          <section className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4">
            <h2 className="text-xl font-semibold text-white">Rest day</h2>
            <p className="mt-1 text-sm text-white/55">
              Recovery is when you get stronger. A relaxed walk is great for your back.
            </p>
            <button
              onClick={onStartBackCare}
              className="mt-3 w-full rounded-xl border border-[var(--color-rest)]/40 py-3 text-sm font-medium text-[var(--color-rest)] transition hover:bg-[var(--color-rest)]/10"
            >
              Do back care anyway ({BACK_CARE_MINUTES} min)
            </button>
          </section>
        )}

        {plan.plan === "backcare" && (
          <p className="px-1 text-sm text-white/45">
            Bonus: a 20–30 minute walk today helps your back recover.
          </p>
        )}

        {plan.next && (plan.plan !== "strength" || plan.doneStrength) && (
          workoutCard(
            plan.next.workout,
            `Next · ${fullDay(plan.next.day)}`,
            canDoNextNow ? (resumable?.workout === plan.next.workout ? "Resume workout" : "Do it now") : undefined,
            { early: fullDay(plan.next.day) },
          )
        )}
      </div>

      <section className="mt-6">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <p className="text-xs tracking-[0.15em] text-white/35 uppercase">This week</p>
          {streak.thisWeek.goal > 0 && <p className="text-xs text-white/55">{formatStreak(streak, { inWeek: true })}</p>}
        </div>
        <WeekStrip
          strip={plan.strip}
          initials={workoutInitials(programme, rotation)}
          titles={Object.fromEntries(rotation.map((key) => [key, title(key)]))}
        />
      </section>

      {programme.backPain && (
        <p className="mt-6 text-xs leading-relaxed text-white/35">
          Stop any exercise that causes sharp pain. If back pain spreads down a leg, comes with
          numbness or weakness, or keeps getting worse, see a doctor or physiotherapist.
        </p>
      )}

      <nav className="mt-auto flex flex-wrap justify-center gap-x-6 gap-y-2 pt-8 text-sm text-white/45">
        <Link href="/setup" className="transition hover:text-white">
          Plan settings
        </Link>
        <Link href="/workouts" className="transition hover:text-white">
          Edit workouts
        </Link>
        <Link href="/plans" className="transition hover:text-white">
          Plans
        </Link>
        <Link href="/exercises" className="transition hover:text-white">
          Exercise guides
        </Link>
      </nav>
    </div>
  );
}

function WorkoutCard({
  data,
  workout,
  week,
  deload,
  heading,
  onGuide,
  action,
  onQuick,
}: {
  data: TrainingData;
  workout: WorkoutKey;
  week: number;
  deload: boolean;
  heading: string;
  onGuide: (exerciseId: string) => void;
  /** `early`: the day this workout is planned for, when it's offered ahead of time. */
  action?: { label: string; onClick: () => void; early?: string };
  /** Offers the quick version (the first few exercises) for a short day. */
  onQuick?: () => void;
}) {
  const slots = slotsFor(data.slots, workout);
  const minutes = estimateMinutes(slots, week, data.programme.level, deload);
  // A workout brought forward is offered, not pushed: its card stays quiet.
  const highlighted = Boolean(action) && !action?.early;
  const finding = slots.some((slot) => slot.weight === null && getExercise(slot.exerciseId).load !== "none");

  return (
    <section
      className={`rounded-3xl border p-4 ${
        highlighted
          ? "border-[var(--color-work)]/30 bg-[var(--color-surface)]"
          : "border-[var(--color-line)] bg-[var(--color-surface)]/60"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <p
          className={`text-xs font-semibold tracking-[0.15em] uppercase ${
            highlighted ? "text-[var(--color-work)]" : "text-white/40"
          }`}
        >
          {heading}
        </p>
        <Link
          href={`/workouts?w=${workout}`}
          className="-mt-1 shrink-0 rounded-full border border-[var(--color-line)] px-3 py-1 text-xs text-white/60 transition hover:bg-white/5"
        >
          Edit
        </Link>
      </div>
      <h2 className="mt-1 text-2xl font-semibold text-white">{workoutTitle(data.programme, workout)}</h2>
      <p className="text-sm text-white/45">
        {/* "Squat · Press · Row" — unless the name already says it ("Core"). */}
        {workoutName(slots).toLowerCase() === workoutTitle(data.programme, workout).toLowerCase() ? "" : `${workoutName(slots)} · `}
        about {minutes} min
      </p>

      {finding && (
        <p className="mt-3 rounded-xl bg-[var(--color-prep)]/10 px-3 py-2 text-xs leading-relaxed text-[var(--color-prep)]">
          &ldquo;First try&rdquo; weights are a starting guess — adjust them during the workout. The app sets
          your weights from what you log, then moves them up as you get stronger.
        </p>
      )}

      <ul className="mt-3 divide-y divide-[var(--color-line)]">
        {slots.map((slot) => (
          <SlotRow key={slot.id} slot={slot} data={data} week={week} deload={deload} onGuide={onGuide} />
        ))}
      </ul>

      {action && !action.early && (
        <button
          onClick={action.onClick}
          className="mt-4 w-full rounded-2xl bg-[var(--color-work)] py-4 text-lg font-bold tracking-tight text-[var(--color-ink)] shadow-[0_0_60px_-20px_var(--color-work)] transition active:scale-95"
        >
          {action.label}
        </button>
      )}
      {action?.early && (
        <>
          <button
            onClick={action.onClick}
            className="mt-4 w-full rounded-2xl border border-[var(--color-work)]/50 py-3 text-base font-semibold text-[var(--color-work)] transition hover:bg-[var(--color-work)]/10 active:scale-95"
          >
            {action.label}
          </button>
          <p className="mt-2 text-center text-xs text-white/40">
            Doing it today moves the rest along: {action.early} gets the workout after this one.
          </p>
        </>
      )}
      {onQuick && slots.length > QUICK_EXERCISES && (
        <button
          onClick={onQuick}
          className="mt-2 w-full rounded-2xl border border-[var(--color-line)] py-3 text-sm text-white/70 transition hover:bg-white/5"
        >
          Short on time? Quick version · {QUICK_EXERCISES} exercises, about{" "}
          {estimateMinutes(quickSlots(slots), week, data.programme.level, deload)} min
        </button>
      )}
    </section>
  );
}

function SlotRow({
  slot,
  data,
  week,
  deload,
  onGuide,
}: {
  slot: Slot;
  data: TrainingData;
  week: number;
  deload: boolean;
  onGuide: (exerciseId: string) => void;
}) {
  const exercise = getExercise(slot.exerciseId);
  const planned = plannedLoad(slot, data.programme, week, deload);
  const last = data.last[slot.exerciseId];
  const load = describeLoad(exercise, planned, data.programme.equipment);
  // A lighter week doesn't move anything up, so there's no goal to show.
  const step = deload ? null : nextStep(slot, exercise, ladderFor(exercise, data.programme.equipment), planned);

  return (
    <li>
      <button onClick={() => onGuide(slot.exerciseId)} className="flex w-full items-center gap-3 py-2.5 text-left">
        <ExerciseThumb images={exercise.images} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-3">
            <span className="min-w-0 flex-1">
              <span className="block leading-snug font-medium text-white">{exercise.name}</span>
              <span className="block truncate text-xs text-white/45">
                {planned.sets} × {formatTarget(exercise, slot)}
                {last && last.values.length > 0 && ` · last ${last.values.join(", ")}`}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className={`block text-sm font-semibold ${load.highlight ? "text-[var(--color-prep)]" : "text-white"}`}>
                {load.weight}
              </span>
              {load.detail && <span className="block text-[11px] text-white/40">{load.detail}</span>}
            </span>
          </span>
          {/* Under both columns, so the weight it leads to is never cut off. */}
          {step && (
            <span className="mt-0.5 block text-xs text-[var(--color-work)]/85">
              <span aria-hidden="true">↑ </span>
              {formatNextStep(step, exercise)}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** The dumbbell for a row: every loaded move shows a weight, carries included. */
function describeLoad(
  exercise: ExerciseDef,
  planned: { weight: number; finding: boolean },
  equipment: Equipment,
): { weight: string; detail?: string; highlight?: boolean } {
  if (exercise.load === "none") return { weight: "" };
  if (planned.weight === 0) return { weight: "Bodyweight" };
  const weight = `${trimNumber(planned.weight)} kg${exercise.load === "pair" ? " each" : ""}`;
  if (planned.finding) return { weight, detail: "first try", highlight: true };
  const loading = loadingFor(equipment, exercise.load, planned.weight);
  return {
    weight,
    detail: loading ? (loading.perSide.length ? `${formatPlates(loading.perSide)} per end` : "empty handle") : undefined,
  };
}

function BackCareCard({
  heading,
  onGuide,
  onStart,
}: {
  heading: string;
  onGuide: (exerciseId: string) => void;
  onStart: () => void;
}) {
  const moves = BACK_CARE.moves.filter(
    (move, index, all) => all.findIndex((other) => other.exerciseId === move.exerciseId) === index,
  );

  return (
    <section className="rounded-3xl border border-[var(--color-rest)]/30 bg-[var(--color-surface)] p-4">
      <p className="text-xs font-semibold tracking-[0.15em] text-[var(--color-rest)] uppercase">{heading}</p>
      <h2 className="mt-1 text-2xl font-semibold text-white">Back care</h2>
      <p className="text-sm text-white/45">
        {BACK_CARE.moves.length} gentle moves · about {BACK_CARE_MINUTES} min, guided by voice
      </p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {moves.map((move) => (
          <li key={move.exerciseId}>
            <button
              onClick={() => onGuide(move.exerciseId)}
              className="rounded-full border border-[var(--color-line)] px-3 py-1.5 text-xs text-white/70 transition hover:bg-white/5"
            >
              {getExercise(move.exerciseId).name}
            </button>
          </li>
        ))}
      </ul>
      <button
        onClick={onStart}
        className="mt-4 w-full rounded-2xl bg-[var(--color-rest)] py-4 text-lg font-bold tracking-tight text-[var(--color-ink)] transition active:scale-95"
      >
        Start back care
      </button>
    </section>
  );
}

function DoneCard({
  title,
  next,
  nextTitle,
}: {
  title: string;
  next: { day: string; workout: WorkoutKey } | null;
  /** "Upper body", or "Workout A". */
  nextTitle: string | null;
}) {
  return (
    <section className="rounded-3xl border border-[var(--color-work)]/30 bg-[var(--color-work)]/10 p-5 text-center">
      <p className="text-3xl" aria-hidden="true">
        ✓
      </p>
      <h2 className="mt-1 text-xl font-semibold text-white">{title}</h2>
      <p className="mt-1 text-sm text-white/55">
        Nice work.{next ? ` Next strength session: ${fullDay(next.day)}, ${nextTitle ?? `Workout ${next.workout}`}.` : ""}
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * Other states
 * ------------------------------------------------------------------ */

function SetupCard({ reason }: { reason: "databases" | "programme" }) {
  return (
    <Centered>
      <div className="w-full rounded-3xl border border-[var(--color-work)]/30 bg-[var(--color-surface)] p-5">
        <h2 className="text-xl font-semibold text-white">Let&apos;s set up your training plan</h2>
        <p className="mt-2 text-sm text-white/60">
          Pick your training days and tell the app about your dumbbells. It builds a beginner,
          back-friendly home plan that moves your weights up as you get stronger.
        </p>
        {reason === "databases" && (
          <p className="mt-3 text-xs text-white/40">
            Three databases will be added to your Notion Health Tracker page: Training Programme,
            Programme Exercises and Lift Log. Nothing that&apos;s already there is changed.
          </p>
        )}
        <Link
          href="/setup"
          className="mt-5 block rounded-2xl bg-[var(--color-work)] py-4 text-center text-lg font-semibold text-[var(--color-ink)] transition active:scale-95"
        >
          Set up my plan
        </Link>
        <Link href="/timer" className="mt-3 block text-center text-sm text-white/45 hover:text-white">
          Just use the timer
        </Link>
      </div>
    </Centered>
  );
}

function LoadError({ failure, onRetry }: { failure: ApiFailure; onRetry: () => void }) {
  const config = failure.kind === "config";
  return (
    <Centered>
      <div className="w-full rounded-2xl border border-[var(--color-prep)]/30 bg-[var(--color-prep)]/5 p-5">
        <h2 className="font-semibold text-[var(--color-prep)]">
          {config ? "Notion isn't connected yet" : "Couldn't load your plan"}
        </h2>
        <p className="mt-2 text-sm text-white/60">{failure.message}</p>
        {config ? (
          <p className="mt-3 text-sm text-white/45">
            See <code className="text-white/70">README.md</code> for the Notion setup.
          </p>
        ) : (
          <button
            onClick={onRetry}
            className="mt-4 rounded-xl border border-[var(--color-line)] px-4 py-2 text-sm text-white/75 hover:bg-white/5"
          >
            Try again
          </button>
        )}
      </div>
    </Centered>
  );
}

function Notice({ tone, children }: { tone: "prep"; children: React.ReactNode }) {
  return (
    <p
      className={`rounded-xl border px-4 py-2 text-xs ${
        tone === "prep" ? "border-[var(--color-prep)]/30 bg-[var(--color-prep)]/10 text-[var(--color-prep)]" : ""
      }`}
    >
      {children}
    </p>
  );
}

function HeaderLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="rounded-full border border-[var(--color-line)] px-3.5 py-2 text-sm text-white/70 transition hover:bg-white/5"
    >
      {children}
    </Link>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center py-10">{children}</div>;
}

const FULL_DAYS: Record<string, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

function fullDay(day: string): string {
  return FULL_DAYS[day] ?? day;
}

function formatLongDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  // Short month so it fits beside the header buttons on a narrow phone.
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
  });
}
