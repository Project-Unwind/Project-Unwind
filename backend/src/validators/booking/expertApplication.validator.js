import { z } from "zod";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";


// ============================================
// REUSABLE SCHEMAS
// ============================================

const uuidSchema = z.uuid();

const safeText = (max, min = 1) =>
    z.string()
        .trim()
        .min(min)
        .max(max)
        .refine(
            (value) => !value.includes("\u0000"),
            "Invalid text content"
        );

const optionalText = (max) =>
    safeText(max).nullable().optional();


// ============================================
// PROFESSIONAL CATEGORIES
// ============================================

export const professionalCategorySchema = z.enum([
    "psychiatrist",
    "clinical_psychologist",
    "counselling_psychologist",
    "mental_health_counsellor",
    "psychotherapist",
    "wellness_coach",
    "other"
]);


// ============================================
// APPLICATION PARAMETERS
// ============================================

export const applicationIdParamSchema =
    secureInputSchema(
        z.strictObject({
            applicationId: uuidSchema
        })
    );

export const applicationRevisionParamSchema =
    secureInputSchema(
        z.strictObject({
            applicationId: uuidSchema,
            revisionId: uuidSchema
        })
    );


// ============================================
// PERSONAL INFORMATION
// ============================================

export const personalInformationSchema =
    secureInputSchema(
        z.strictObject({
            fullName: safeText(150, 2),

            contactPhone: z.string()
                .trim()
                .regex(
                    /^\+[1-9]\d{7,14}$/,
                    "Use international phone number format"
                )
                .nullable()
                .optional(),

            country: safeText(100),

            state: optionalText(100),

            city: safeText(100),

            languages: z.array(
                safeText(60)
            )
                .min(1)
                .max(15)
                .refine(
                    (values) =>
                        new Set(
                            values.map(
                                (value) => value.toLowerCase()
                            )
                        ).size === values.length,
                    "Duplicate languages are not allowed"
                )
        })
    );


// ============================================
// PROFESSIONAL INFORMATION
// ============================================

export const professionalInformationSchema =
    secureInputSchema(
        z.strictObject({
            professionalCategory:
                professionalCategorySchema,

            professionalTitle:
                safeText(150, 2),

            specialization:
                optionalText(500),

            yearsOfExperience:
                z.number()
                    .int()
                    .min(0)
                    .max(80),

            professionalSummary:
                safeText(3000, 20),

            motivation:
                safeText(3000, 20),

            professionalDetails:
                z.strictObject({
                    areasOfPractice:
                        z.array(safeText(100))
                            .max(20)
                            .optional(),

                    professionalMemberships:
                        z.array(safeText(200))
                            .max(15)
                            .optional(),

                    additionalInformation:
                        optionalText(2000)
                }).optional()
        })
    );


// ============================================
// QUALIFICATION TYPES
// ============================================

export const qualificationTypeSchema = z.enum([
    "degree",
    "diploma",
    "certification",
    "professional_registration",
    "professional_license",
    "training",
    "other"
]);


// ============================================
// QUALIFICATION INPUT
// ============================================

export const qualificationInputSchema =
    secureInputSchema(
        z.strictObject({
            qualificationType:
                qualificationTypeSchema,

            qualificationName:
                safeText(200, 2),

            institutionName:
                safeText(250, 2),

            specialization:
                optionalText(200),

            completionYear:
                z.number()
                    .int()
                    .min(1900)
                    .max(new Date().getUTCFullYear())
                    .nullable()
                    .optional(),

            registrationNumber:
                optionalText(150),

            issuingAuthority:
                optionalText(250),

            issuedOn:
                z.iso.date()
                    .nullable()
                    .optional(),

            expiresOn:
                z.iso.date()
                    .nullable()
                    .optional(),

            additionalDetails:
                z.strictObject({
                    description:
                        optionalText(2000)
                }).optional()
        }).superRefine((data, ctx) => {
            if (
                data.issuedOn &&
                data.expiresOn &&
                data.expiresOn < data.issuedOn
            ) {
                ctx.addIssue({
                    code: "custom",
                    path: ["expiresOn"],
                    message:
                        "Expiry date cannot precede issue date"
                });
            }

            const requiresRegistration = [
                "professional_registration",
                "professional_license"
            ].includes(data.qualificationType);

            if (requiresRegistration) {
                if (!data.registrationNumber) {
                    ctx.addIssue({
                        code: "custom",
                        path: ["registrationNumber"],
                        message:
                            "Registration number is required"
                    });
                }

                if (!data.issuingAuthority) {
                    ctx.addIssue({
                        code: "custom",
                        path: ["issuingAuthority"],
                        message:
                            "Issuing authority is required"
                    });
                }
            }
        })
    );


// ============================================
// QUALIFICATION PARAMETERS
// ============================================

export const qualificationParamSchema =
    secureInputSchema(
        z.strictObject({
            applicationId: uuidSchema,
            revisionId: uuidSchema,
            qualificationId: uuidSchema
        })
    );


// ============================================
// APPLICATION DECLARATION
// ============================================

export const declarationSchema =
    secureInputSchema(
        z.strictObject({
            accepted: z.literal(true),

            declarationVersion:
                safeText(30)
        })
    );


// ============================================
// FINAL SUBMISSION
// ============================================

export const submitApplicationSchema =
    secureInputSchema(
        z.strictObject({
            revisionId: uuidSchema,

            confirmation: z.literal(true)
        })
    );


// ============================================
// APPLICATION WITHDRAWAL
// ============================================

export const withdrawApplicationSchema =
    secureInputSchema(
        z.strictObject({
            confirmation: z.literal(true),

            reason: optionalText(1000)
        })
    );

    export const resubmitApplicationSchema =
    secureInputSchema(
        z.strictObject({
            revisionId: uuidSchema,

            response: safeText(3000, 10),

            confirmation: z.literal(true)
        })
    );