import {
    LuaError,
    LuaThread,
    MAIN_THREAD,
    ThreadCancelled,
    currentThread,
    reportThreadError,
    resumeThread,
} from "./lua";

interface Job {
    due: number;
    seq: number;
    run: () => void;
    cancelled: boolean;
}

const FRAME = 1 / 60;
const startReal = performance.now();

type FrameListener = (dt: number, time: number) => void;

class Scheduler {
    private jobs: Job[] = [];
    private seq = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private timerDue = Infinity;
    private frameTimer: ReturnType<typeof setInterval> | undefined;
    private lastFrame = 0;
    private disposed = false;

    fake = false;
    private fakeNow = 0;
    /** Offset added to real-time clocks while fake timers are on, so os.clock/tick advance too. */
    private fakeOffset = 0;

    readonly frameListeners = new Set<FrameListener>();
    readonly deferred: (() => void)[] = [];
    private deferScheduled = false;

    /** Seconds since the runtime started (Roblox `time()` / `os.clock()` base). */
    now(): number {
        if (this.fake) return this.fakeNow;
        return (performance.now() - startReal) / 1000 + this.fakeOffset;
    }

    /** Offset in seconds that wall-clock functions (tick, os.time, DateTime) should add. */
    wallOffset(): number {
        return this.now() - (performance.now() - startReal) / 1000;
    }

    useFakeTimers() {
        if (this.fake) return;
        this.fakeNow = this.now();
        this.fake = true;
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        this.timerDue = Infinity;
        this.stopFrames();
    }

    useRealTimers() {
        if (!this.fake) return;
        const realNow = (performance.now() - startReal) / 1000;
        this.fakeOffset = this.fakeNow - realNow;
        this.fake = false;
        this.reschedule();
        this.updateFrames();
    }

    /** Advances fake time by `seconds`, running frames and jobs in chronological order. */
    advance(seconds: number) {
        if (!this.fake) throw new Error("advanceTimersByTime requires fake timers");
        const target = this.fakeNow + seconds;
        let nextFrame = this.lastFrame + FRAME;
        if (nextFrame < this.fakeNow) nextFrame = this.fakeNow + FRAME;
        while (true) {
            const nextJob = this.jobs.length > 0 ? this.jobs[0].due : Infinity;
            const nextFrameDue = this.frameListeners.size > 0 ? nextFrame : Infinity;
            const next = Math.min(nextJob, nextFrameDue);
            if (next > target) break;
            this.fakeNow = Math.max(this.fakeNow, next);
            if (nextFrameDue <= nextJob) {
                this.runFrame(FRAME);
                nextFrame += FRAME;
            } else {
                this.runDue();
            }
            this.flushDeferred();
        }
        this.fakeNow = target;
    }

    runAllTimers(limit = 10000) {
        for (let i = 0; i < limit && this.jobs.length > 0; i++) {
            const job = this.jobs[0];
            this.fakeNow = Math.max(this.fakeNow, job.due);
            this.runDue();
            this.flushDeferred();
        }
    }

    schedule(delay: number, run: () => void): Job {
        const job: Job = {
            due: this.now() + Math.max(0, delay),
            seq: this.seq++,
            run,
            cancelled: this.disposed,
        };
        if (job.cancelled) return job;
        // Insert sorted by due then seq.
        let lo = 0;
        let hi = this.jobs.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            const m = this.jobs[mid];
            if (m.due < job.due || (m.due === job.due && m.seq < job.seq)) lo = mid + 1;
            else hi = mid;
        }
        this.jobs.splice(lo, 0, job);
        this.reschedule();
        return job;
    }

    cancel(job: Job) {
        job.cancelled = true;
        const idx = this.jobs.indexOf(job);
        if (idx !== -1) this.jobs.splice(idx, 1);
    }

    defer(run: () => void) {
        if (this.disposed) return;
        this.deferred.push(run);
        if (!this.deferScheduled) {
            this.deferScheduled = true;
            queueMicrotask(() => {
                this.deferScheduled = false;
                this.flushDeferred();
            });
        }
    }

    flushDeferred() {
        let guard = 0;
        while (this.deferred.length > 0 && guard++ < 100000) {
            const run = this.deferred.shift()!;
            try {
                run();
            } catch (err) {
                reportThreadError(err);
            }
        }
    }

    private runDue() {
        const now = this.now();
        while (this.jobs.length > 0 && this.jobs[0].due <= now) {
            const job = this.jobs.shift()!;
            if (job.cancelled) continue;
            try {
                job.run();
            } catch (err) {
                if (!(err instanceof ThreadCancelled)) reportThreadError(err);
            }
        }
    }

    private reschedule() {
        if (this.fake) return;
        const next = this.jobs.length > 0 ? this.jobs[0].due : Infinity;
        if (next === this.timerDue && this.timer !== undefined) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        this.timerDue = next;
        if (next === Infinity) return;
        const ms = Math.max(0, (next - this.now()) * 1000);
        this.timer = setTimeout(() => {
            this.timer = undefined;
            this.timerDue = Infinity;
            this.runDue();
            this.flushDeferred();
            this.reschedule();
        }, ms);
        (this.timer as { unref?: () => void }).unref?.();
    }

    private runFrame(dt: number) {
        this.lastFrame = this.now();
        for (const listener of [...this.frameListeners]) {
            try {
                listener(dt, this.lastFrame);
            } catch (err) {
                reportThreadError(err);
            }
        }
    }

    addFrameListener(listener: FrameListener) {
        if (this.disposed) return () => {};
        this.frameListeners.add(listener);
        this.updateFrames();
        return () => {
            this.frameListeners.delete(listener);
            this.updateFrames();
        };
    }

    private updateFrames() {
        if (this.fake || this.frameListeners.size === 0) {
            this.stopFrames();
            return;
        }
        if (this.frameTimer !== undefined) return;
        this.lastFrame = this.now();
        this.frameTimer = setInterval(() => {
            const now = this.now();
            const dt = now - this.lastFrame;
            this.runFrame(dt);
            this.flushDeferred();
        }, FRAME * 1000);
        (this.frameTimer as { unref?: () => void }).unref?.();
    }

    private stopFrames() {
        if (this.frameTimer !== undefined) clearInterval(this.frameTimer);
        this.frameTimer = undefined;
    }

    /** Stops frame events and discards all work from the outgoing sandbox. */
    dispose() {
        this.disposed = true;
        this.jobs.length = 0;
        this.deferred.length = 0;
        this.frameListeners.clear();
        this.stopFrames();
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        this.timerDue = Infinity;
    }
}

export const scheduler = new Scheduler();

// task library

type Callback = (...args: unknown[]) => unknown;

function toThread(fnOrThread: Callback | LuaThread): LuaThread {
    if (fnOrThread instanceof LuaThread) return fnOrThread;
    if (typeof fnOrThread !== "function") {
        throw new LuaError(`invalid argument #1 to 'spawn' (function or thread expected)`);
    }
    return new LuaThread(fnOrThread);
}

const threadJobs = new WeakMap<LuaThread, Job>();

/** Number of synchronous (non-awaited) yields since control last returned to the event loop. */
let syncYields = 0;
let syncYieldResetScheduled = false;
function countSyncYield() {
    syncYields++;
    if (!syncYieldResetScheduled) {
        syncYieldResetScheduled = true;
        setImmediate(() => {
            syncYields = 0;
            syncYieldResetScheduled = false;
        });
    }
    if (syncYields > 100000) {
        syncYields = 0;
        throw new LuaError(
            "Too many synchronous yields: a loop is waiting on task.wait() in a context the Bun runtime " +
                "could not make asynchronous, so it can never observe other threads making progress.",
        );
    }
}

function runInThread(thread: LuaThread, args: unknown[]) {
    const [ok, err, raw] = resumeThread(thread, args);
    if (!ok) reportThreadError(raw ?? err);
}

export const task = {
    spawn(fnOrThread: Callback | LuaThread, ...args: unknown[]) {
        const thread = toThread(fnOrThread);
        runInThread(thread, args);
        return thread;
    },
    defer(fnOrThread: Callback | LuaThread, ...args: unknown[]) {
        const thread = toThread(fnOrThread);
        scheduler.defer(() => {
            if (!thread.cancelled) runInThread(thread, args);
        });
        return thread;
    },
    delay(duration: number | undefined, fnOrThread: Callback | LuaThread, ...args: unknown[]) {
        const thread = toThread(fnOrThread);
        const job = scheduler.schedule(duration ?? 0, () => {
            threadJobs.delete(thread);
            if (!thread.cancelled) runInThread(thread, args);
        });
        threadJobs.set(thread, job);
        return thread;
    },
    cancel(thread: LuaThread) {
        thread.cancelled = true;
        const job = threadJobs.get(thread);
        if (job) scheduler.cancel(job);
        if (thread.pendingResume) {
            const resume = thread.pendingResume;
            thread.pendingResume = undefined;
            resume([]);
        }
        thread.status = "dead";
    },
    /**
     * Synchronous fallback for `task.wait` used when the compiler could not turn the caller async.
     * Time cannot actually pass, so this returns immediately.
     */
    wait(duration?: number) {
        countSyncYield();
        return duration ?? FRAME;
    },
    synchronize() {},
    desynchronize() {},
};

/** Awaitable `task.wait` emitted by the compiler inside async-transformed functions. */
export function waitAsync(duration?: number): Promise<number> {
    const thread = currentThread();
    const start = scheduler.now();
    return new Promise((resolve, reject) => {
        const job = scheduler.schedule(Math.max(duration ?? 0, FRAME / 2), () => {
            threadJobs.delete(thread);
            if (thread.cancelled) reject(new ThreadCancelled());
            else resolve(scheduler.now() - start);
        });
        if (thread !== MAIN_THREAD) threadJobs.set(thread, job);
    });
}

/** Legacy global `wait`, `delay` and `spawn`. */
export function legacyWait(duration?: number) {
    return [task.wait(duration), scheduler.now()];
}
export async function legacyWaitAsync(duration?: number) {
    const elapsed = await waitAsync(duration ?? 0.03);
    return [elapsed, scheduler.now()];
}
export function legacyDelay(duration: number, fn: Callback) {
    task.delay(duration, fn);
}
export function legacySpawn(fn: Callback) {
    task.defer(fn);
}
