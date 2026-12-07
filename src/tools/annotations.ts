import { ADDITIVE, annotate } from "@lidless-labs/effect-operator-kit";

export { DESTRUCTIVE, READ_ONLY } from "@lidless-labs/effect-operator-kit";

/** Creates new records; repeating the call creates another record. */
export const CREATE = ADDITIVE;

/** Adds data without overwriting; repeating the call has no further effect. */
export const ADDITIVE_IDEMPOTENT = annotate({ destructive: false, idempotent: true });

/** Overwrites or removes existing fields; repeating the call has no further effect. */
export const UPDATE = annotate({ destructive: true, idempotent: true });

/** Reads data through an external integration such as the Cortex connector. */
export const READ_ONLY_OPEN_WORLD = annotate({ readOnly: true, openWorld: true });

/** Submits work to an external integration that may disclose data or cause side effects. */
export const DESTRUCTIVE_OPEN_WORLD = annotate({ destructive: true, openWorld: true });
