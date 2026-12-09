import { z } from "zod";


// ============================================
// SHARED VALIDATION
// ============================================

const usernameSchema = z
    .string()
    .trim()
    .regex(
        /^[A-Za-z][A-Za-z0-9_]{2,79}$/,
        "Invalid expert username"
    );

const passwordSchema = z
    .string()
    .min(1)
    .refine(
        (value) =>
            Buffer.byteLength(value, "utf8") <= 72,
        "Invalid password"
    );

const deviceNameSchema = z
    .string()
    .trim()
    .min(1)
    .max(150)
    .refine(
        (value) =>
            !/[\u0000-\u001F\u007F]/.test(value),
        "Invalid device name"
    );

const base64UrlSchema = (maxLength) =>
    z.string()
        .min(1)
        .max(maxLength)
        .regex(/^[A-Za-z0-9_-]+$/)
        .refine(
            (value) =>
                Buffer.from(
                    value,
                    "base64url"
                ).toString("base64url") === value,
            "Invalid Base64URL encoding"
        );

const credentialIdSchema =
    base64UrlSchema(2048);

const transportsSchema = z.array(
    z.enum([
        "usb",
        "nfc",
        "ble",
        "internal",
        "hybrid",
        "smart-card",
        "cable"
    ])
).max(10);

const authenticatorAttachmentSchema = z.enum([
    "platform",
    "cross-platform"
]).optional();


// No WebAuthn extensions are currently requested.
// Reject unexpected extension results.

const extensionResultsSchema =
    z.object({}).strict();


// ============================================
// REGISTRATION RESPONSE
// ============================================

const registrationResponseSchema = z.object({

    id: credentialIdSchema,

    rawId: credentialIdSchema,

    type: z.literal("public-key"),

    authenticatorAttachment:
        authenticatorAttachmentSchema,

    clientExtensionResults:
        extensionResultsSchema,

    response: z.object({

        clientDataJSON:
            base64UrlSchema(16384),

        attestationObject:
            base64UrlSchema(65536),

        authenticatorData:
            base64UrlSchema(16384).optional(),

        publicKey:
            base64UrlSchema(16384).optional(),

        publicKeyAlgorithm:
            z.number().int().optional(),

        transports:
            transportsSchema.optional()

    }).strict()

}).strict().refine(
    (value) => value.id === value.rawId,
    {
        message: "Credential identifier mismatch",
        path: ["rawId"]
    }
);


// ============================================
// AUTHENTICATION RESPONSE
// ============================================

const authenticationResponseSchema = z.object({

    id: credentialIdSchema,

    rawId: credentialIdSchema,

    type: z.literal("public-key"),

    authenticatorAttachment:
        authenticatorAttachmentSchema,

    clientExtensionResults:
        extensionResultsSchema,

    response: z.object({

        clientDataJSON:
            base64UrlSchema(16384),

        authenticatorData:
            base64UrlSchema(16384),

        signature:
            base64UrlSchema(16384),

        userHandle:
            base64UrlSchema(128)
                .nullable()
                .optional()

    }).strict()

}).strict().refine(
    (value) => value.id === value.rawId,
    {
        message: "Credential identifier mismatch",
        path: ["rawId"]
    }
);


// ============================================
// REGISTRATION ENDPOINTS
// ============================================

export const expertPasskeyRegistrationOptionsSchema =
    z.object({
        password: passwordSchema
    }).strict();


export const expertPasskeyRegistrationVerifySchema =
    z.object({

        response:
            registrationResponseSchema,

        deviceName:
            deviceNameSchema.optional()

    }).strict();


// ============================================
// AUTHENTICATION ENDPOINTS
// ============================================

export const expertPasskeyAuthenticationOptionsSchema =
    z.object({
        username: usernameSchema
    }).strict();


export const expertPasskeyAuthenticationVerifySchema =
    z.object({

        response:
            authenticationResponseSchema,

        deviceName:
            deviceNameSchema.optional(),

        browser:
            z.string()
                .trim()
                .max(100)
                .optional(),

        operatingSystem:
            z.string()
                .trim()
                .max(100)
                .optional()

    }).strict();


// ============================================
// CREDENTIAL MANAGEMENT
// ============================================

export const expertPasskeyParamsSchema =
    z.object({
        passkeyId: z.string().uuid()
    }).strict();


export const expertPasskeyRenameSchema =
    z.object({
        deviceName: deviceNameSchema
    }).strict();


export const expertPasskeyRevokeSchema =
    z.object({
        password: passwordSchema
    }).strict();