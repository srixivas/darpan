/** Turns a secret value into the text that replaces it. */
export type Mask = (value: string) => string;

export const defaultMask: Mask = () => "<redacted>";
