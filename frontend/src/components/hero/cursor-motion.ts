/** Raycast coordinates can move during orbit; only screen coordinates count. */
export class CursorMotionTracker {
  private previous: { x: number; y: number } | null = null;
  private pending = false;

  reset(): void { this.previous = null; this.pending = false; }

  sample(x: number, y: number, enabled = true): boolean {
    const previous = this.previous;
    this.previous = { x, y };
    const moved = enabled && previous !== null && (x !== previous.x || y !== previous.y);
    this.pending ||= moved;
    return moved;
  }

  hasPendingMovement(): boolean { return this.pending; }

  /** A frame can consume movement once; a clock tick alone never emits. */
  consume(): boolean {
    const moved = this.pending;
    this.pending = false;
    return moved;
  }
}
