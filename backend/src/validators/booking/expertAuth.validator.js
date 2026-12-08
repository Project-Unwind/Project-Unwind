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
    .refine(
        (value) => Buffer.byteLength(value, "utf8") <= 72,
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