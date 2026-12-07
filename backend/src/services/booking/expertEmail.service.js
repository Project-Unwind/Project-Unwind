
import {
    sendTransactionalEmail
} from "../email.service.js";

import {
    createExpertInvitationEmail,
    createExpertAccountSetupEmail
} from "../../templates/booking/expertOnboarding.template.js";


// ============================================
// EMAIL TYPE CONFIGURATION
// ============================================

export const BOOKING_EMAIL_TYPES = Object.freeze({
    EXPERT_INVITATION: "booking_expert_invitation",
    EXPERT_ACCOUNT_SETUP: "booking_expert_account_setup"
});


// ============================================
// FRONTEND ROUTE CONFIGURATION
// ============================================

export const EXPERT_EMAIL_ROUTES = Object.freeze({
    VERIFY_INVITATION: "/expert/verify-invitation",
    SETUP_PASSWORD: "/expert/setup-password"
});


// ============================================
// VALIDATE CONFIGURED FRONTEND ORIGIN
// ============================================

const getFrontendOrigin = () => {
    const frontendUrl = process.env.FRONTEND_URL;

    if (!frontendUrl) {
        throw new Error("FRONTEND_URL is not configured");
    }

    let url;

    try {
        url = new URL(frontendUrl);
    } catch {
        throw new Error("Invalid FRONTEND_URL configuration");
    }

    const isLocalDevelopment =
        process.env.NODE_ENV !== "production" &&
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname);

    if (
        url.protocol !== "https:" &&
        !isLocalDevelopment
    ) {
        throw new Error("Unsafe FRONTEND_URL configuration");
    }

    if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== "/"
    ) {
        throw new Error(
            "FRONTEND_URL must be a valid frontend origin"
        );
    }

    return url.origin;
};


// ============================================
// VALIDATE UUID
// ============================================

const isValidUuid = (value) => {
    return (
        typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            value
        )
    );
};


// ============================================
// BUILD INVITATION VERIFICATION URL
// ============================================

export const buildExpertVerificationUrl = (
    invitationId
) => {
    if (!isValidUuid(invitationId)) {
        throw new Error("Invalid invitation ID");
    }

    const url = new URL(
        EXPERT_EMAIL_ROUTES.VERIFY_INVITATION,
        getFrontendOrigin()
    );

    url.searchParams.set(
        "invitationId",
        invitationId
    );

    return url.toString();
};


// ============================================
// BUILD PASSWORD SETUP URL
// ============================================

export const buildExpertPasswordSetupUrl = (
    setupToken
) => {
    if (
        typeof setupToken !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(setupToken)
    ) {
        throw new Error("Invalid password setup token");
    }

    const url = new URL(
        EXPERT_EMAIL_ROUTES.SETUP_PASSWORD,
        getFrontendOrigin()
    );

    // Keep the sensitive token out of the HTTP query string.
    url.hash = new URLSearchParams({
        token: setupToken
    }).toString();

    return url.toString();
};


// ============================================
// BUILD EXPERT INVITATION EMAIL PAYLOAD
// ============================================

export const buildExpertInvitationPayload = ({
    userId,
    recipientEmail,
    displayName,
    invitationId,
    otp
}) => {
    const verificationUrl =
        buildExpertVerificationUrl(invitationId);

    const template =
        createExpertInvitationEmail({
            displayName,
            otp,
            verificationUrl
        });

    return {
        userId,
        recipientEmail,
        recipientName: displayName || null,
        emailType:
            BOOKING_EMAIL_TYPES.EXPERT_INVITATION,
        ...template
    };
};


// ============================================
// BUILD EXPERT ACCOUNT SETUP EMAIL PAYLOAD
// ============================================

export const buildExpertAccountSetupPayload = ({
    userId,
    recipientEmail,
    displayName,
    expertUsername,
    setupToken
}) => {
    const setupUrl =
        buildExpertPasswordSetupUrl(setupToken);

    const template =
        createExpertAccountSetupEmail({
            displayName,
            expertUsername,
            setupUrl
        });

    return {
        userId,
        recipientEmail,
        recipientName: displayName || null,
        emailType:
            BOOKING_EMAIL_TYPES.EXPERT_ACCOUNT_SETUP,
        ...template
    };
};


// ============================================
// SEND EXPERT INVITATION EMAIL
// ============================================

export const sendExpertInvitationEmail = async (
    data,
    sendEmail = sendTransactionalEmail
) => {
    const payload =
        buildExpertInvitationPayload(data);

    const result = await sendEmail(payload);

    return {
        success: result.success === true,
        messageId: result.messageId || null
    };
};


// ============================================
// SEND EXPERT ACCOUNT SETUP EMAIL
// ============================================

export const sendExpertAccountSetupEmail = async (
    data,
    sendEmail = sendTransactionalEmail
) => {
    const payload =
        buildExpertAccountSetupPayload(data);

    const result = await sendEmail(payload);

    return {
        success: result.success === true,
        messageId: result.messageId || null
    };
};
