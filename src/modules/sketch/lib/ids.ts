const SKETCH_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A drawing's id: a lowercase UUID, which also names its store file. */
export function isSketchId(value: unknown): value is string {
  return typeof value === "string" && SKETCH_ID.test(value);
}

export function newSketchId(): string {
  return crypto.randomUUID();
}
