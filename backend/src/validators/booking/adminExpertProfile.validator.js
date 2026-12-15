import { z } from "zod";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";


const uuid = z.string().uuid();

const empty = z.object({}).strict();

const safeNotes = z.string()
    .trim()
    .max(5000)
    .refine(
        value => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value),
        "Invalid control characters"
    )
    .nullable()
    .optional();


export const profileVoteSchema = secureInputSchema(

    z.object({

        decision: z.enum([
            "approve",
            "reject",
            "changes_requested"
        ]),

        revisionHash: z.string()
            .regex(/^[a-f0-9]{64}$/),

        qualificationsVerified: z.boolean(),

        credentialsVerified: z.boolean(),

        professionalDetailsVerified: z.boolean(),

        internalNotes: safeNotes,

        expertFeedback: safeNotes,

        confirmation: z.literal(true)

    })
    .strict()
    .superRefine((data, ctx) => {

        if (
            data.decision === "approve" &&
            (
                !data.qualificationsVerified ||
                !data.credentialsVerified ||
                !data.professionalDetailsVerified
            )
        ) {

            ctx.addIssue({

                code: "custom",

                path: ["decision"],

                message:
                    "All verification requirements must be satisfied before approval"

            });

        }

        if (
            data.decision !== "approve" &&
            !data.expertFeedback?.trim()
        ) {

            ctx.addIssue({

                code: "custom",

                path: ["expertFeedback"],

                message:
                    "Expert feedback is required for this decision"

            });

        }

    })

);


export const profileVotingParamsSchema = z.object({

    profileId: uuid,

    roundId: uuid

}).strict();


function requestSchema({
    body = empty,
    params = empty,
    query = empty
} = {}) {

    return secureInputSchema(

        z.object({

            body,

            params,

            query

        }).strict()

    );

}


// ============================================
// ADMIN PROFILE LIST
// ============================================

export const listAdminExpertProfilesSchema =
    requestSchema({

        query: z.object({

            page: z.coerce.number()
                .int()
                .min(1)
                .max(10000)
                .default(1),

            limit: z.coerce.number()
                .int()
                .min(1)
                .max(50)
                .default(20),

            status: z.enum([

                "all",
                "unpublished",
                "published",
                "suspended",
                "archived"

            ]).default("all"),

            reviewStatus: z.enum([

                "all",
                "draft",
                "pending_review",
                "voting",
                "approved",
                "rejected",
                "changes_requested",
                "inconclusive"

            ]).default("all"),

            search: z.string()
                .trim()
                .max(150)
                .optional()

        }).strict()

    });


// ============================================
// PROFILE DETAILS
// ============================================

export const getAdminExpertProfileSchema =
    requestSchema({

        params: z.object({

            profileId: uuid

        }).strict()

    });


// ============================================
// PROFILE REVISION DETAILS
// ============================================

export const getAdminExpertProfileRevisionSchema =
    requestSchema({

        params: z.object({

            profileId: uuid,

            revisionId: uuid

        }).strict()

    });


// ============================================
// START VOTING ROUND
// ============================================

export const startAdminProfileReviewSchema =
    requestSchema({

        params: z.object({

            profileId: uuid,

            revisionId: uuid

        }).strict(),

        body: z.object({

            confirmation: z.literal(true)

        }).strict()

    });


// ============================================
// VOTING ROUND DETAILS
// ============================================

export const getAdminProfileVotingSchema =
    requestSchema({

        params: profileVotingParamsSchema

    });


// ============================================
// SUBMIT VOTE
// ============================================

export const submitAdminProfileVoteSchema =
    requestSchema({

        params: profileVotingParamsSchema,

        body: profileVoteSchema

    });


// ============================================
// PRIVATE DOCUMENT ACCESS
// ============================================

export const getAdminProfileDocumentSchema =
    requestSchema({

        params: z.object({

            profileId: uuid,

            revisionId: uuid,

            documentId: uuid

        }).strict()

    });