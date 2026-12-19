import { z } from "zod";

const usernameSchema = z
    .string()
    .trim()
    .regex(
        /^[A-Za-z][A-Za-z0-9_]{2,79}$/,
        "Invalid expert username"
    );

const passwordSchema = z
    .string()
    .min(12, "Password must contain at least 12 characters")
    .regex(/[A-Z]/, "An uppercase letter is required")
    .regex(/[a-z]/, "A lowercase letter is required")
    .regex(/[0-9]/, "A number is required")
    .regex(
        /[^A-Za-z0-9\s]/,
        "A special character is required"
    )
    .refine(
        value => Buffer.byteLength(value, "utf8") <= 72,
        "Password must not exceed 72 UTF-8 bytes"
    );

export const expertLoginSchema = z.object({
    username: usernameSchema,

    password: z
        .string()
        .min(1)
        .refine(
            (value) => Buffer.byteLength(value, "utf8") <= 72,
            "Invalid password"
        ),

    deviceName: z.string().trim().max(150).optional(),
    browser: z.string().trim().max(100).optional(),
    operatingSystem: z.string().trim().max(100).optional()
}).strict();


export const expertForgotPasswordSchema = z.object({
    username: usernameSchema
}).strict();


export const expertResetPasswordSchema = z.object({
    token: z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/),

    newPassword: passwordSchema
}).strict();


export const expertSessionParamsSchema = z.object({
    sessionId: z.string().uuid()
}).strict();

const currentPasswordSchema = z
    .string()
    .min(1, "Current password is required")
    .refine(
        value => Buffer.byteLength(value, "utf8") <= 72,
        "Invalid password length"
    );

const passkeyResponseSchema = z
    .object({
        id: z.string().min(1).max(2048),
        rawId: z.string().min(1).max(2048),
        type: z.literal("public-key"),

        response: z.object({
            clientDataJSON: z.string().min(1).max(16384),
            authenticatorData: z.string().min(1).max(16384),
            signature: z.string().min(1).max(16384),
            userHandle: z.string().max(2048)
                .nullable().optional()
        }).strict(),

        clientExtensionResults: z.object({}).passthrough(),

        authenticatorAttachment: z.enum([
            "platform",
            "cross-platform"
        ]).optional()
    })
    .strict();

export const expertUsernameAvailabilitySchema = z
    .object({
        username: usernameSchema
    })
    .strict();

export const expertCredentialVerificationSchema = z
    .object({
        purpose: z.enum([
            "username_change",
            "password_change"
        ]),
        currentPassword: currentPasswordSchema
    })
    .strict();

export const expertChangeUsernameSchema = z
    .object({
        newUsername: usernameSchema,
        currentPassword: currentPasswordSchema,
        passkeyResponse: passkeyResponseSchema.optional()
    })
    .strict();

export const expertChangePasswordSchema = z
    .object({
        currentPassword: currentPasswordSchema,
        newPassword: passwordSchema,
        confirmPassword: z.string().max(72),
        passkeyResponse: passkeyResponseSchema.optional()
    })
    .strict()
    .refine(
        data => data.newPassword === data.confirmPassword,
        {
            message: "Passwords do not match",
            path: ["confirmPassword"]
        }
    )
    .refine(
        data => data.currentPassword !== data.newPassword,
        {
            message: "Choose a different password",
            path: ["newPassword"]
        }
    );