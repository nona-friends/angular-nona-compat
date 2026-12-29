import type {AnimationPlayer} from '@angular/animations';

type Curve = (progress: number) => number;
type Frame = {offset: number; opacity: number; ease: Curve};
type Callback = () => void;
const now = () => typeof performance !== 'undefined' && typeof performance.now === 'function' ?
  performance.now() : Date.now();

function unit(value: unknown, name: string): number {
  if (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    value = Number(value);
  }
  if (typeof value !== 'number' || !(value >= 0 && value <= 1)) {
    throw Error('Expected animation ' + name + ' in [0, 1], got ' + String(value));
  }
  return value;
}

const curves = new Map<string,number[]>([
  ['ease', [.25,.1,.25,1]], ['ease-in', [.42,0,1,1]],
  ['ease-out', [0,0,.58,1]], ['ease-in-out', [.42,0,.58,1]],
]);

function parseEasing(value: string | number | null | undefined): Curve {
  const name = String(value ?? '').trim().toLowerCase();
  if (!name || name === 'linear') return t => t;
  const points = curves.get(name) ?? /^cubic-bezier\(([^()]*)\)$/.exec(name)?.[1]
    .split(',').map(part => unit(part, 'easing control point'));
  if (points?.length !== 4) throw Error('Unsupported animation easing: ' + name);
  const [x1,y1,x2,y2] = points;
  const cubic = (p:number, a:number, b:number) =>
    3 * (1-p) * p * ((1-p) * a + p * b) + p * p * p;
  return t => {
    if (t === 0 || t === 1) return t;
    // CSS timing curves parameterize both axes. Solve x(p) = t first.
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      const p = (lo + hi) / 2;
      if (cubic(p,x1,x2) < t) lo = p;
      else hi = p;
    }
    return cubic((lo + hi) / 2,y1,y2);
  };
}

function keyframes(frames: Array<Map<string,string|number>>): Frame[] {
  if (!frames.length) throw Error('Expected opacity keyframes');
  const points = frames.map((frame,i) => {
    for (const key of frame.keys()) {
      if (!['opacity','offset','easing'].includes(key)) throw Error('Unsupported animation property: ' + key);
    }
    const offset = frame.has('offset') ? unit(frame.get('offset'),'offset') :
      i === 0 ? 0 : i === frames.length - 1 ? 1 : -1;
    return {offset, opacity:unit(frame.get('opacity'),'opacity'), ease:parseEasing(frame.get('easing'))};
  });
  // Distribute missing offsets between the two adjacent explicit times.
  let previous = 0;
  for (let i = 1; i < points.length; i++) {
    const end = points[i].offset;
    if (end < 0) continue;
    const start = points[previous].offset;
    if (end < start) throw Error('Opacity animation offsets must be nondecreasing');
    for (let j = previous + 1; j < i; j++) {
      points[j].offset = start + (end-start) * (j-previous) / (i-previous);
    }
    previous = i;
  }
  return points;
}

export class OpacityPlayer implements AnimationPlayer {
  parentPlayer: AnimationPlayer | null = null;
  readonly totalTime: number;
  private readonly frames: Frame[];
  private readonly ease: Curve;
  private readonly starts: Callback[] = [];
  private readonly dones: Callback[] = [];
  private readonly destroys: Callback[] = [];
  private started = false;
  private finished = false;
  private destroyed = false;
  private origin: number | null = null;
  private elapsed = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(frames: Array<Map<string,string|number>>, private readonly duration: number,
      private readonly delay: number, easing: string | null | undefined,
      private readonly render: (value: number) => void) {
    this.totalTime = duration + delay;
    if (!Number.isFinite(this.totalTime) || duration < 0 || delay < 0) {
      throw Error('Expected finite nonnegative animation duration and delay');
    }
    this.frames = keyframes(frames);
    this.ease = parseEasing(easing);
  }

  onStart(fn: Callback) { if (!this.destroyed) this.starts.push(fn); }
  onDone(fn: Callback) { if (!this.destroyed) this.dones.push(fn); }
  onDestroy(fn: Callback) { if (!this.destroyed) this.destroys.push(fn); }
  hasStarted() { return this.started; }
  init() { if (!this.destroyed && !this.delay && !this.started && !this.finished) this.draw(); }

  private draw() {
    const t = this.ease(this.duration ? Math.min(1, Math.max(0, (this.elapsed-this.delay) / this.duration)) :
      Number(this.elapsed >= this.delay));
    const i = this.frames.findIndex(frame => frame.offset > t);
    if (i <= 0) return this.render(this.frames[i === 0 ? 0 : this.frames.length-1].opacity);
    const a = this.frames[i-1], b = this.frames[i];
    const fraction = a.ease((t-a.offset) / (b.offset-a.offset));
    this.render(a.opacity + (b.opacity-a.opacity) * fraction);
  }

  private currentTime() {
    return this.origin === null ? this.elapsed : Math.min(this.totalTime, Math.max(this.elapsed, now() - this.origin));
  }

  private step() {
    if (this.origin === null || this.timer !== undefined) return;
    if (this.elapsed >= this.totalTime) return this.finish();
    if (this.elapsed >= this.delay) this.draw();
    if (this.origin === null || this.timer !== undefined) return;
    const wait = this.elapsed < this.delay ? Math.min(2147483647, this.delay-this.elapsed) :
      Math.min(16, this.totalTime-this.elapsed);
    const timer = setTimeout(() => {
      if (this.origin === null || this.timer !== timer) return;
      this.timer = undefined;
      this.elapsed = this.currentTime();
      this.step();
    }, Math.ceil(wait));
    this.timer = timer;
  }

  play() {
    if (this.destroyed || this.finished || this.origin !== null) return;
    this.origin = now() - this.elapsed;
    if (!this.started) {
      this.started = true;
      this.starts.slice().forEach(fn => fn());
    }
    this.step();
  }

  private stop() {
    this.elapsed = this.currentTime();
    this.origin = null;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  pause() {
    if (this.origin === null) return;
    this.stop();
    if (this.elapsed >= this.delay) this.draw();
  }

  reset() {
    if (this.destroyed) return;
    this.stop();
    this.started = this.finished = false;
    this.elapsed = 0;
    this.render(this.frames[0].opacity);
  }

  restart() { this.reset(); this.play(); }
  getPosition() { return this.totalTime ? this.currentTime() / this.totalTime : Number(this.finished); }
  setPosition(position: number) {
    if (this.destroyed) return;
    const elapsed = unit(position,'position') * this.totalTime;
    const running = this.origin !== null;
    if (running) this.stop();
    this.elapsed = elapsed;
    if (running) this.origin = now() - elapsed;
    if (!running || elapsed < this.delay) this.draw();
    if (running) this.step();
  }

  finish() {
    if (this.destroyed || this.finished) return;
    this.stop();
    this.finished = true;
    this.elapsed = this.totalTime;
    this.render(this.frames[this.frames.length-1].opacity);
    this.dones.slice().forEach(fn => fn());
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stop();
    // An interrupted transition must not paint its endpoint over its successor.
    try {
      if (!this.finished) this.dones.slice().forEach(fn => fn());
    } finally {
      this.starts.length = this.dones.length = 0;
      this.destroys.splice(0).forEach(fn => fn());
    }
  }
}
