// Binary min-heap keyed by number priority, FIFO among equal priorities.
export class MinHeap<T> {
  private keys: number[] = [];
  private ties: number[] = [];
  private vals: T[] = [];
  private counter = 0;

  get size() { return this.vals.length; }

  push(key: number, val: T) {
    this.keys.push(key); this.ties.push(this.counter++); this.vals.push(val);
    let i = this.vals.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(i, p)) { this.swap(i, p); i = p; } else break;
    }
  }

  pop(): [number, T] | undefined {
    const n = this.vals.length;
    if (!n) return undefined;
    const out: [number, T] = [this.keys[0], this.vals[0]];
    this.swap(0, n - 1);
    this.keys.pop(); this.ties.pop(); this.vals.pop();
    let i = 0;
    const m = this.vals.length;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let s = i;
      if (l < m && this.less(l, s)) s = l;
      if (r < m && this.less(r, s)) s = r;
      if (s === i) break;
      this.swap(i, s); i = s;
    }
    return out;
  }

  private less(a: number, b: number) {
    return this.keys[a] < this.keys[b] || (this.keys[a] === this.keys[b] && this.ties[a] < this.ties[b]);
  }
  private swap(a: number, b: number) {
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
    [this.ties[a], this.ties[b]] = [this.ties[b], this.ties[a]];
    [this.vals[a], this.vals[b]] = [this.vals[b], this.vals[a]];
  }
}

// Deterministic PRNG so every run with the same seed is reproducible.
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
