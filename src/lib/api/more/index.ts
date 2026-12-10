// API operations beyond the core set in ../ops.ts, one file per feature.
// The order here is the order they are listed in.

import type { Op } from "../common";
import { ANALYTICS_OPS } from "./analytics";
import { PROMPTS_OPS } from "./prompts";
import { CONTENT_OPS } from "./content";
import { DELIVERY_OPS } from "./delivery";
import { OUTREACH_OPS } from "./outreach";
import { AUTOMATION_OPS } from "./automation";

export const MORE_OPS: Op[] = [...ANALYTICS_OPS, ...PROMPTS_OPS, ...CONTENT_OPS, ...DELIVERY_OPS, ...OUTREACH_OPS, ...AUTOMATION_OPS];
