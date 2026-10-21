/** Fixed-step mission clock. Time is derived from the tick count, so it never accumulates float error. */
export class SimClock {
  readonly dt: number;
  private tick = 0;

  constructor(readonly hz: number) {
    this.dt = 1 / hz;
  }

  get ticks(): number {
    return this.tick;
  }

  get t(): number {
    return this.tick / this.hz;
  }

  advance(): void {
    this.tick += 1;
  }
}
