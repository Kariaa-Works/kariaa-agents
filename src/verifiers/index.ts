import type { Verifier } from "../core/verifier.js";
import { duplicates } from "./duplicates/index.js";
import { media } from "./media/index.js";
import { requirements } from "./requirements/index.js";
import { text } from "./text/index.js";
import { worksheetKey } from "./worksheet-key/index.js";

/** Every verifier that ships with the package. All deterministic. */
export const builtInVerifiers: Verifier[] = [requirements, media, duplicates, text, worksheetKey];

export { duplicates, media, requirements, text, worksheetKey };
