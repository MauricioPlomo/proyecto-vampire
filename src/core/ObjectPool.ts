export interface ObjectPoolOptions<T> {
  initialCapacity: number;
  factory: () => T;
  onRelease?: (item: T) => void;
  onDestroy?: (item: T) => void;
  autoExpand?: boolean;
}

/**
 * Pre-allocated object pool with O(1) swap-and-pop release and zero
 * per-frame allocations during active iteration.
 */
export class ObjectPool<T> {
  private readonly free: T[] = [];
  private readonly activeItems: T[] = [];
  private readonly factory: () => T;
  private readonly onRelease?: (item: T) => void;
  private readonly onDestroy?: (item: T) => void;
  private readonly autoExpand: boolean;
  private totalAllocated = 0;

  constructor(options: ObjectPoolOptions<T>) {
    this.factory = options.factory;
    this.onRelease = options.onRelease;
    this.onDestroy = options.onDestroy;
    this.autoExpand = options.autoExpand ?? true;

    const capacity = Math.max(0, Math.floor(options.initialCapacity));
    for (let i = 0; i < capacity; i += 1) {
      const item = this.factory();
      this.onRelease?.(item);
      this.free.push(item);
      this.totalAllocated += 1;
    }
  }

  public get active(): readonly T[] {
    return this.activeItems;
  }

  public get activeCount(): number {
    return this.activeItems.length;
  }

  public get freeCount(): number {
    return this.free.length;
  }

  public get capacity(): number {
    return this.totalAllocated;
  }

  /** Acquires an inactive object from the pool, or expands if allowed. */
  public acquire(): T | null {
    let item = this.free.pop();
    if (!item) {
      if (!this.autoExpand) {
        return null;
      }
      item = this.factory();
      this.totalAllocated += 1;
    }
    this.activeItems.push(item);
    return item;
  }

  /**
   * Releases the active item at the given index in O(1) via swap-with-last.
   * Safe to call while iterating backwards over active items.
   */
  public releaseAt(index: number): void {
    const lastIndex = this.activeItems.length - 1;
    if (index < 0 || index > lastIndex) {
      return;
    }

    const item = this.activeItems[index];
    if (index !== lastIndex) {
      this.activeItems[index] = this.activeItems[lastIndex];
    }
    this.activeItems.pop();

    this.onRelease?.(item);
    this.free.push(item);
  }

  /** Releases a specific active item back into the pool. */
  public release(item: T): boolean {
    const index = this.activeItems.indexOf(item);
    if (index === -1) {
      return false;
    }
    this.releaseAt(index);
    return true;
  }

  /** Recycles all currently active items back into the free stack. */
  public releaseAll(): void {
    for (let i = this.activeItems.length - 1; i >= 0; i -= 1) {
      this.releaseAt(i);
    }
  }

  /** Releases and destroys all pooled instances on shutdown. */
  public destroy(): void {
    for (let i = 0; i < this.activeItems.length; i += 1) {
      this.onDestroy?.(this.activeItems[i]);
    }
    for (let i = 0; i < this.free.length; i += 1) {
      this.onDestroy?.(this.free[i]);
    }
    this.activeItems.length = 0;
    this.free.length = 0;
    this.totalAllocated = 0;
  }
}
