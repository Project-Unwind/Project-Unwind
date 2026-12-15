import { z } from "zod";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";


const safeText = (max) =>
    z.string()
        .trim()
        .min(1)
        .max(max)
        .refine(
            value => !value.includes("\0"),
            "Invalid text"
        );


export const applicationVotingParamsSchema =
    secureInputSchema(
        z.strictObject({
            applicationId: z.uuid(),
            roundId: z.uuid()
        })
    );


export const applicationVoteSchema =
    secureInputSchema(
        z.strictObject({
            decision: z.enum([
                "approve",
                "reject",
                "information_requested"
            ]),

            revisionHash: z.string()
                .regex(/^[a-f0-9]{64}$/),

            identityVerified: z.boolean(),

            qualificationsVerified: z.boolean(),

            credentialsVerified: z.boolean(),

            experienceVerified: z.boolean(),

            verificationDetails: z.strictObject({
                identityNotes:
                    safeText(1000).optional(),

                qualificationNotes:
                    safeText(1000).optional(),

                credentialNotes:
                    safeText(1000).optional(),

                experienceNotes:
                    safeText(1000).optional()
            }).default({}),

            internalNotes:
                safeText(5000).optional(),

            applicantFeedback:
                safeText(5000).optional(),

            confirmation: z.literal(true)

        }).superRefine((data, ctx) => {

            if (data.decision === "approve") {

                const requiredFields = [
                    "identityVerified",
                    "qualificationsVerified",
                    "credentialsVerified"
                ];

                for (const field of requiredFields) {
                    if (!data[field]) {
                        ctx.addIssue({
                            code: "custom",
                            path: [field],
                            message:
                                "Verification is required for approval"
                        });
                    }
                }

            } else if (!data.applicantFeedback) {

                ctx.addIssue({
                    code: "custom",
                    path: ["applicantFeedback"],
                    message:
                        "Applicant feedback is required"
                });

            }
        })
    );