
import { z } from "zod";

// ============================================
// REUSABLE VALIDATION SCHEMAS
// ============================================

const uuidSchema = z
    .string()
    .uuid("Invalid ID format");



const expertUsernameSchema = z
    .string()
    .trim()
    .min(3, "Expert User ID must contain at least 3 characters")
    .max(80, "Expert User ID cannot exceed 80 characters")
    .regex(
        /^[A-Za-z][A-Za-z0-9_]*$/,
        "Expert User ID must start with a letter and contain only letters, numbers and underscores"
    );

const otpSchema = z
    .string()
    .trim()
    .regex(
        /^[0-9]{6}$/,
        "OTP must contain exactly 6 digits"
    );

const passwordSchema = z
    .string()
    .min(
        12,
        "Password must contain at least 12 characters"
    )
    .max(
        72,
        "Password is too long"
    )
    .regex(
        /[A-Z]/,
        "Include at least one uppercase letter"
    )
    .regex(
        /[a-z]/,
        "Include at least one lowercase letter"
    )
    .regex(
        /[0-9]/,
        "Include at least one number"
    )
    .regex(
        /[^A-Za-z0-9\s]/,
        "Include at least one special character"
    )
    .superRefine((password, ctx) => {

        if (
            Buffer.byteLength(
                password,
                "utf8"
            ) > 72
        ) {
            ctx.addIssue({
                code: "custom",
                message:
                    "Password cannot exceed 72 UTF-8 bytes"
            });
        }
    });

const setupTokenSchema = z
    .string()
    .min(32, "Invalid setup token")
    .max(512, "Invalid setup token")
    .regex(
        /^[A-Za-z0-9_-]+$/,
        "Invalid setup token format"
    );





// ============================================
// 2. EXPERT INVITATION OTP VERIFICATION
// ============================================

export const verifyExpertInvitationSchema = z
    .object({
        invitationId: uuidSchema,

        otp: otpSchema
    })
    .strict();


// ============================================
// 3. ADMIN REISSUE EXPERT INVITATION
// ============================================

export const resendExpertInvitationSchema = z
    .object({
        expertId: uuidSchema
    })
    .strict();


// ============================================
// 4. ADMIN REVOKE EXPERT INVITATION
// ============================================

export const revokeExpertInvitationSchema = z
    .object({
        invitationId: uuidSchema
    })
    .strict();


// ============================================
// 5. EXPERT PASSWORD SETUP
// ============================================

export const setupExpertPasswordSchema = z
    .object({
        setupToken: setupTokenSchema,

        password: passwordSchema,

        confirmPassword: z
            .string()
            .max(72)
    })
    .strict()
    .refine(
        (data) => data.password === data.confirmPassword,
        {
            message: "Passwords do not match",
            path: ["confirmPassword"]
        }
    );


// ============================================
// 6. CHANGE EXPERT USERNAME
// ============================================

export const changeExpertUsernameSchema = z
    .object({
        newUsername: expertUsernameSchema,

        currentPassword: z
            .string()
            .min(1, "Current password is required")
            .max(72)
            .refine(
                (password) =>
                    Buffer.byteLength(password, "utf8") <= 72,
                "Invalid password length"
            )
    })
    .strict();


// ============================================
// 7. EXPERT USERNAME AVAILABILITY
// ============================================

export const checkExpertUsernameSchema = z
    .object({
        username: expertUsernameSchema
    })
    .strict();


// ============================================
// 8. EXPERT ID PARAMETER
// ============================================

export const expertIdParamSchema = z
    .object({
        expertId: uuidSchema
    })
    .strict();


// ============================================
// 9. INVITATION ID PARAMETER
// ============================================

export const invitationIdParamSchema = z
    .object({
        invitationId: uuidSchema
    })
    .strict();


// ============================================
// 10. INVITATION HISTORY PAGINATION
// ============================================

export const invitationHistoryQuerySchema = z
    .object({
        limit: z.preprocess(
            (value) => value === undefined ? "20" : value,
            z.string()
                .regex(/^[0-9]{1,3}$/)
                .transform(Number)
                .pipe(z.number().int().min(1).max(100))
        ),

        offset: z.preprocess(
            (value) => value === undefined ? "0" : value,
            z.string()
                .regex(/^[0-9]{1,7}$/)
                .transform(Number)
                .pipe(z.number().int().min(0).max(1000000))
        )
    })
    .strict();

    export const confirmExpertParticipationSchema = z
    .object({
        token: z
            .string()
            .regex(
                /^[A-Za-z0-9_-]{43}$/,
                "Invalid confirmation token"
            )
    })
    .strict();