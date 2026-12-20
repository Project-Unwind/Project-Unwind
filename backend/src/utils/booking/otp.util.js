
import {
    randomInt,
    randomBytes,
    createHmac,
    createHash,
    timingSafeEqual
} from "node:crypto";


// ============================================
// SECURITY CONFIGURATION
// ============================================

export const BOOKING_OTP_CONFIG = Object.freeze({
    LENGTH: 6,
    EXPIRY_MINUTES: 10,
    MAX_ATTEMPTS: 5,
    RESEND_COOLDOWN_SECONDS: 60,
    SETUP_TOKEN_EXPIRY_MINUTES: 15,
    SETUP_TOKEN_BYTES: 32
});


// ============================================
// GET OTP HASHING SECRET
// ============================================

const getOtpSecret = () => {
    const secret = process.env.BOOKING_OTP_SECRET;

    if (
        !secret ||
        !/^[a-fA-F0-9]{64}$/.test(secret)
    ) {
        throw new Error(
            "BOOKING_OTP_SECRET must contain exactly 64 hexadecimal characters"
        );
    }

    return Buffer.from(secret, "hex");
};


// ============================================
// VALIDATE OTP FORMAT
// ============================================

export const isValidOtpFormat = (otp) => {
    return (
        typeof otp === "string" &&
        /^[0-9]{6}$/.test(otp)
    );
};


// ============================================
// GENERATE SECURE OTP
// ============================================

export const generateBookingOtp = () => {
    return randomInt(
        0,
        10 ** BOOKING_OTP_CONFIG.LENGTH
    )
        .toString()
        .padStart(
            BOOKING_OTP_CONFIG.LENGTH,
            "0"
        );
};


// ============================================
// HASH OTP
// BOUND TO A SPECIFIC EXPERT ACCOUNT
// ============================================

export const hashBookingOtp = (
    otp,
    expertId
) => {
    if (!isValidOtpFormat(otp)) {
        throw new Error("Invalid OTP format");
    }

    if (
        typeof expertId !== "string" ||
        !expertId.trim()
    ) {
        throw new Error("Expert ID is required");
    }

    return createHmac(
        "sha256",
        getOtpSecret()
    )
        .update(
            JSON.stringify([
                "booking-expert-invitation",
                expertId,
                otp
            ])
        )
        .digest("hex");
};


// ============================================
// VERIFY OTP USING CONSTANT-TIME COMPARISON
// ============================================

export const verifyBookingOtp = (
    otp,
    storedHash,
    expertId
) => {
    if (!isValidOtpFormat(otp)) {
        return false;
    }

    if (
        typeof storedHash !== "string" ||
        !/^[a-fA-F0-9]{64}$/.test(storedHash)
    ) {
        return false;
    }

    const computedHash = hashBookingOtp(
        otp,
        expertId
    );

    return timingSafeEqual(
        Buffer.from(computedHash, "hex"),
        Buffer.from(storedHash, "hex")
    );
};


// ============================================
// GENERATE OTP EXPIRATION
// ============================================

export const getOtpExpiry = () => {
    return new Date(
        Date.now() +
        BOOKING_OTP_CONFIG.EXPIRY_MINUTES *
        60 *
        1000
    );
};


// ============================================
// CHECK EXPIRATION
// ============================================

export const isExpired = (expiresAt) => {
    if (!expiresAt) {
        return true;
    }

    const expiry = new Date(expiresAt).getTime();

    if (!Number.isFinite(expiry)) {
        return true;
    }

    return expiry <= Date.now();
};


// ============================================
// CHECK OTP RESEND COOLDOWN
// ============================================

export const getOtpResendCooldown = (
    lastSentAt
) => {
    if (!lastSentAt) {
        return 0;
    }

    const lastSentTime =
        new Date(lastSentAt).getTime();

    if (!Number.isFinite(lastSentTime)) {
        throw new Error("Invalid OTP timestamp");
    }

    const cooldownEndsAt =
        lastSentTime +
        BOOKING_OTP_CONFIG.RESEND_COOLDOWN_SECONDS *
        1000;

    return Math.max(
        0,
        Math.ceil(
            (cooldownEndsAt - Date.now()) / 1000
        )
    );
};


// ============================================
// GENERATE PASSWORD SETUP TOKEN
// ============================================

export const generatePasswordSetupToken = () => {
    return randomBytes(
        BOOKING_OTP_CONFIG.SETUP_TOKEN_BYTES
    ).toString("base64url");
};


// ============================================
// HASH PASSWORD SETUP TOKEN
// ============================================

export const hashPasswordSetupToken = (token) => {
    if (
        typeof token !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(token)
    ) {
        throw new Error("Invalid setup token");
    }

    return createHash("sha256")
        .update("booking-password-setup:")
        .update(token)
        .digest("hex");
};


// ============================================
// GENERATE PASSWORD SETUP TOKEN EXPIRATION
// ============================================

export const getPasswordSetupExpiry = () => {
    return new Date(
        Date.now() +
        BOOKING_OTP_CONFIG.SETUP_TOKEN_EXPIRY_MINUTES *
        60 *
        1000
    );
};


// ============================================
// CREATE COMPLETE OTP CHALLENGE
// ============================================

export const createOtpChallenge = (expertId) => {
    const otp = generateBookingOtp();

    return {
        otp,
        otpHash: hashBookingOtp(otp, expertId),
        expiresAt: getOtpExpiry(),
        maxAttempts: BOOKING_OTP_CONFIG.MAX_ATTEMPTS
    };
};


// ============================================
// CREATE COMPLETE PASSWORD SETUP CHALLENGE
// ============================================

export const createPasswordSetupChallenge = () => {
    const token = generatePasswordSetupToken();

    return {
        token,
        tokenHash: hashPasswordSetupToken(token),
        expiresAt: getPasswordSetupExpiry()
    };
};
