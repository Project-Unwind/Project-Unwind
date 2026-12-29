import { z } from "zod";


export const clientCancellationSchema = z.object({

    confirmCancellation: z.literal(true),

    reasonCode: z.enum([

        "schedule_conflict",

        "organization_decision",

        "venue_unavailable",

        "budget_constraints",

        "personal_emergency",

        "other"

    ])

}).strict();


export const expertCancellationSchema = z.object({

    confirmCancellation: z.literal(true),

    reasonCode: z.enum([

        "schedule_conflict",

        "health_emergency",

        "personal_emergency",

        "travel_issue",

        "venue_safety_concern",

        "other"

    ])

}).strict();