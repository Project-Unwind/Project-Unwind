import { z } from "zod";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";


// ============================================
// PROFILE CONFIGURATION
// ============================================

export const EXPERT_PROFILE_LIMITS = Object.freeze({
    MAX_LANGUAGES: 15,
    MAX_QUALIFICATIONS: 30,
    MAX_CREDENTIALS: 30,
    MAX_DOCUMENTS: 50,
    MAX_EXPERIENCE_YEARS: 80,
    MAX_SUMMARY_LENGTH: 3000,
    MAX_BIOGRAPHY_LENGTH: 10000
});

export const PROFESSIONAL_CATEGORIES = Object.freeze([
    "psychiatrist",
    "clinical_psychologist",
    "counselling_psychologist",
    "mental_health_counsellor",
    "psychotherapist",
    "wellness_coach",
    "other"
]);

export const PROFILE_QUALIFICATION_TYPES = Object.freeze([
    "degree",
    "diploma",
    "certification",
    "training",
    "other"
]);

export const PROFILE_CREDENTIAL_TYPES = Object.freeze([
    "professional_registration",
    "professional_license",
    "certification",
    "other"
]);


// ============================================
// REUSABLE FIELD VALIDATORS
// ============================================

const uuidSchema = z.uuid();

const safeText = (min, max) =>
    z.string()
        .trim()
        .min(min)
        .max(max)
        .refine(
            value =>
                !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value),
            "Unsupported control characters"
        );

const optionalText = (max) =>
    safeText(1, max)
        .nullable()
        .optional();

const languageSchema =
    safeText(1, 60);

const languagesSchema = z.array(languageSchema)
    .min(1)
    .max(EXPERT_PROFILE_LIMITS.MAX_LANGUAGES)
    .refine(
        languages =>
            new Set(
                languages.map(
                    language => language.toLowerCase()
                )
            ).size === languages.length,
        "Duplicate languages are not allowed"
    );

const dateSchema = z.iso.date();

const confirmationSchema = z.literal(true);


// ============================================
// ROUTE PARAMETER SCHEMAS
// ============================================

const profileParamsSchema = z.object({
    profileId: uuidSchema
}).strict();

const revisionParamsSchema = z.object({
    profileId: uuidSchema,
    revisionId: uuidSchema
}).strict();

const qualificationParamsSchema = z.object({
    profileId: uuidSchema,
    revisionId: uuidSchema,
    qualificationId: uuidSchema
}).strict();

const credentialParamsSchema = z.object({
    profileId: uuidSchema,
    revisionId: uuidSchema,
    credentialId: uuidSchema
}).strict();

const documentParamsSchema = z.object({
    profileId: uuidSchema,
    revisionId: uuidSchema,
    documentId: uuidSchema
}).strict();

const emptySchema = z.object({}).strict();


// ============================================
// PROFESSIONAL DETAILS
// ============================================

const professionalDetailsSchema = z.object({

    therapeuticApproaches:
        z.array(safeText(1, 100))
            .max(20)
            .optional(),

    areasOfFocus:
        z.array(safeText(1, 100))
            .max(20)
            .optional(),

    professionalMemberships:
        z.array(safeText(1, 200))
            .max(20)
            .optional(),

    awardsAndRecognitions:
        z.array(safeText(1, 250))
            .max(20)
            .optional(),

    professionalPhilosophy:
        optionalText(3000)

}).strict();


// ============================================
// PROFILE INFORMATION
// ============================================

export const expertProfileInformationBodySchema =
    z.object({

        displayName:
            safeText(2, 150),

        professionalCategory:
            z.enum(PROFESSIONAL_CATEGORIES),

        professionalTitle:
            safeText(2, 150),

        specialization:
            optionalText(2000),

        professionalSummary:
            safeText(
                20,
                EXPERT_PROFILE_LIMITS.MAX_SUMMARY_LENGTH
            ),

        biography:
            optionalText(
                EXPERT_PROFILE_LIMITS.MAX_BIOGRAPHY_LENGTH
            ),

        yearsOfExperience:
            z.number()
                .int()
                .min(0)
                .max(
                    EXPERT_PROFILE_LIMITS.MAX_EXPERIENCE_YEARS
                ),

        country:
            safeText(1, 100),

        state:
            optionalText(100),

        city:
            safeText(1, 100),

        languages:
            languagesSchema,

        professionalDetails:
            professionalDetailsSchema.optional()

    }).strict();


// ============================================
// QUALIFICATION VALIDATION
// ============================================

export const expertProfileQualificationBodySchema =
    z.object({

        qualificationType:
            z.enum(PROFILE_QUALIFICATION_TYPES),

        qualificationName:
            safeText(2, 200),

        institutionName:
            safeText(2, 250),

        specialization:
            optionalText(200),

        completionYear:
            z.number()
                .int()
                .min(1900)
                .max(new Date().getUTCFullYear())
                .nullable()
                .optional()

    }).strict();


// ============================================
// CREDENTIAL VALIDATION
// ============================================

export const expertProfileCredentialBodySchema =
    z.object({

        credentialType:
            z.enum(PROFILE_CREDENTIAL_TYPES),

        credentialName:
            safeText(2, 200),

        issuingAuthority:
            safeText(2, 250),

        registrationNumber:
            optionalText(150),

        issuedOn:
            dateSchema.nullable().optional(),

        expiresOn:
            dateSchema.nullable().optional()

    })
    .strict()
    .superRefine((data, ctx) => {

        const requiresRegistrationNumber =
            [
                "professional_registration",
                "professional_license"
            ].includes(data.credentialType);

        if (
            requiresRegistrationNumber &&
            !data.registrationNumber
        ) {
            ctx.addIssue({
                code: "custom",
                path: ["registrationNumber"],
                message:
                    "Registration or license number is required"
            });
        }

        if (
            data.issuedOn &&
            data.expiresOn &&
            data.expiresOn < data.issuedOn
        ) {
            ctx.addIssue({
                code: "custom",
                path: ["expiresOn"],
                message:
                    "Expiry date cannot precede the issue date"
            });
        }

        const today =
            new Date().toISOString().slice(0, 10);

        if (
            data.issuedOn &&
            data.issuedOn > today
        ) {
            ctx.addIssue({
                code: "custom",
                path: ["issuedOn"],
                message:
                    "Issue date cannot be in the future"
            });
        }

    });


// ============================================
// DOCUMENT METADATA
// ============================================

export const expertProfileDocumentBodySchema =
    z.object({

        qualificationId:
            uuidSchema.nullable().optional(),

        credentialId:
            uuidSchema.nullable().optional(),

        documentType:
            z.enum([
                "degree_certificate",
                "diploma_certificate",
                "professional_license",
                "registration_certificate",
                "experience_certificate",
                "training_certificate",
                "other"
            ])

    })
    .strict()
    .refine(
        data =>
            Number(Boolean(data.qualificationId)) +
            Number(Boolean(data.credentialId)) === 1,
        {
            message:
                "A document must belong to exactly one qualification or credential"
        }
    );


// ============================================
// PROFILE SUBMISSION
// ============================================

const submissionBodySchema = z.object({

    confirmation:
        confirmationSchema,

    informationAccurate:
        confirmationSchema,

    credentialsAuthentic:
        confirmationSchema,

    publicationConsent:
        confirmationSchema

}).strict();


// ============================================
// REVISION HISTORY PAGINATION
// ============================================

const historyQuerySchema = z.object({

    page:
        z.coerce.number()
            .int()
            .min(1)
            .max(10000)
            .default(1),

    limit:
        z.coerce.number()
            .int()
            .min(1)
            .max(50)
            .default(20)

}).strict();


// ============================================
// COMPLETE REQUEST SCHEMA BUILDER
// ============================================

const requestSchema = ({
    body = emptySchema,
    params = emptySchema,
    query = emptySchema
} = {}) => secureInputSchema(

    z.object({

        body:
            body.default({}),

        params:
            params.default({}),

        query:
            query.default({})

    }).strict()

);


// ============================================
// PROFILE READ ENDPOINTS
// ============================================

export const getCurrentExpertProfileSchema =
    requestSchema();

export const getExpertProfileSchema =
    requestSchema({
        params: profileParamsSchema
    });

export const getExpertProfileRevisionSchema =
    requestSchema({
        params: revisionParamsSchema
    });

export const getExpertProfileHistorySchema =
    requestSchema({
        params: profileParamsSchema,
        query: historyQuerySchema
    });


// ============================================
// PROFILE EDITING ENDPOINTS
// ============================================

export const createExpertProfileRevisionSchema =
    requestSchema({
        params: profileParamsSchema,
        body: z.object({
            confirmation: confirmationSchema
        }).strict()
    });

export const updateExpertProfileInformationSchema =
    requestSchema({
        params: revisionParamsSchema,
        body: expertProfileInformationBodySchema
    });


// ============================================
// QUALIFICATION ENDPOINTS
// ============================================

export const addExpertProfileQualificationSchema =
    requestSchema({
        params: revisionParamsSchema,
        body: expertProfileQualificationBodySchema
    });

export const updateExpertProfileQualificationSchema =
    requestSchema({
        params: qualificationParamsSchema,
        body: expertProfileQualificationBodySchema
    });

export const deleteExpertProfileQualificationSchema =
    requestSchema({
        params: qualificationParamsSchema
    });


// ============================================
// CREDENTIAL ENDPOINTS
// ============================================

export const addExpertProfileCredentialSchema =
    requestSchema({
        params: revisionParamsSchema,
        body: expertProfileCredentialBodySchema
    });

export const updateExpertProfileCredentialSchema =
    requestSchema({
        params: credentialParamsSchema,
        body: expertProfileCredentialBodySchema
    });

export const deleteExpertProfileCredentialSchema =
    requestSchema({
        params: credentialParamsSchema
    });


// ============================================
// DOCUMENT ENDPOINTS
// ============================================

export const uploadExpertProfileDocumentSchema =
    requestSchema({
        params: revisionParamsSchema,
        body: expertProfileDocumentBodySchema
    });

export const getExpertProfileDocumentSchema =
    requestSchema({
        params: documentParamsSchema
    });

export const deleteExpertProfileDocumentSchema =
    requestSchema({
        params: documentParamsSchema
    });


// ============================================
// READINESS AND SUBMISSION
// ============================================

export const getExpertProfileReadinessSchema =
    requestSchema({
        params: revisionParamsSchema
    });

export const submitExpertProfileSchema =
    requestSchema({
        params: revisionParamsSchema,
        body: submissionBodySchema
    });