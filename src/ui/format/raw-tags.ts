import { Tag } from "@lezer/highlight";

/** Response status classes; the editor theme colours them with the status tokens. */
export const status2xx = Tag.define("status2xx");
export const status3xx = Tag.define("status3xx");
export const status4xx = Tag.define("status4xx");
export const status5xx = Tag.define("status5xx");

export const statusTags = { status2xx, status3xx, status4xx, status5xx };
