/** A Set that evicts its oldest entries beyond `max`, so keys that are never consumed can't pile up. */
export class BoundedSet<T> extends Set<T> {
  constructor(private readonly max: number) {
    super();
  }

  override add(value: T): this {
    this.delete(value);
    while (this.size >= this.max) this.delete(this.values().next().value as T);
    return super.add(value);
  }
}
