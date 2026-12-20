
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
    EXPERT_ACCOUNT_SETUP: "booking_expert_account_setup",
    EXPERT_PASSWORD_RESET: "booking_expert_password_reset",
    EXPERT_CONFIRMATION: "booking_expert_confirmation",
    EXPERT_WELCOME: "booking_expert_welcome"
});

export const EXPERT_EMAIL_ROUTES = Object.freeze({
    VERIFY_INVITATION: "/expert/verify-invitation",
    SETUP_PASSWORD: "/expert/setup-password",
    RESET_PASSWORD: "/expert/reset-password",
    CONFIRM_PARTICIPATION: "/expert/confirm-participation"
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
    expertUsername,
    invitationId,
    otp
}) => {

    const verificationUrl =
        buildExpertVerificationUrl(invitationId);

    const template =
        createExpertInvitationEmail({
            displayName,
            expertUsername,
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
// NORMALIZE EXPERT EMAIL DELIVERY RESULT
// ============================================

const normalizeExpertEmailDelivery = (result) => {

    const success =
        result?.success === true;

    return {

        success,

        messageId:
            result?.messageId || null,

        emailLogId:
            result?.emailLogId || null,

        deliveryStatus:
            result?.deliveryStatus ||
            (success ? "sent" : "unknown"),

        trackingPersisted:
            typeof result?.trackingPersisted === "boolean"
                ? result.trackingPersisted
                : null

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

   return normalizeExpertEmailDelivery(result);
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

    return normalizeExpertEmailDelivery(result);
};
// ============================================
// BUILD EXPERT PASSWORD RESET URL
// ============================================

export const buildExpertPasswordResetUrl = (
    resetToken
) => {
    if (
        typeof resetToken !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(resetToken)
    ) {
        throw new Error("Invalid password reset token");
    }

    const url = new URL(
        EXPERT_EMAIL_ROUTES.RESET_PASSWORD,
        getFrontendOrigin()
    );

    url.hash = new URLSearchParams({
        token: resetToken
    }).toString();

    return url.toString();
};


// ============================================
// SEND EXPERT PASSWORD RESET EMAIL
// ============================================

export const sendExpertPasswordResetEmail = async (
    {
        userId,
        recipientEmail,
        displayName,
        resetToken
    },
    sendEmail = sendTransactionalEmail
) => {
    const resetUrl =
        buildExpertPasswordResetUrl(resetToken);

    const safeUrl = resetUrl
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const result = await sendEmail({
        userId,
        recipientEmail,
        recipientName: displayName || null,

        emailType:
            BOOKING_EMAIL_TYPES.EXPERT_PASSWORD_RESET,

        subject: "Reset your Unwind Expert password",

        htmlContent: `
            <div style="
                max-width:560px;
                margin:auto;
                padding:32px;
                font-family:Arial,sans-serif;
                color:#172033;
            ">
                <h2>Unwind Expert</h2>

                <h3>Password reset request</h3>

                <p>
                    We received a request to reset
                    your expert account password.
                </p>

                <p>
                    Use the link below to create
                    a new password.
                </p>

                <a href="${safeUrl}"
                   style="
                       display:inline-block;
                       padding:14px 24px;
                       background:#1558C9;
                       color:#ffffff;
                       border-radius:8px;
                       text-decoration:none;
                   ">
                    Reset password
                </a>

                <p>
                    This link expires in 15 minutes
                    and can only be used once.
                </p>

                <p>
                    If you did not request this,
                    you can ignore this email.
                </p>

                <hr />

                <p>
                    Project Unwind — Expert Services
                </p>
            </div>
        `,

        textContent: [
            "Reset your Unwind Expert password.",
            "",
            resetUrl,
            "",
            "This link expires in 15 minutes.",
            "If you did not request this, ignore this email."
        ].join("\n")
    });

 return normalizeExpertEmailDelivery(result);
};

// ============================================
// EXPERT PARTICIPATION CONFIRMATION
// ============================================

export const buildExpertConfirmationUrl = (
    confirmationToken
) => {

    if (
        typeof confirmationToken !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(
            confirmationToken
        )
    ) {
        throw new Error(
            "Invalid expert confirmation token"
        );
    }

    const url = new URL(
        EXPERT_EMAIL_ROUTES.CONFIRM_PARTICIPATION,
        getFrontendOrigin()
    );

    url.hash = new URLSearchParams({
        token: confirmationToken
    }).toString();

    return url.toString();
};


const escapeExpertEmailHtml = (value) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");


export const sendExpertConfirmationEmail = async (
    {
        userId,
        recipientEmail,
        displayName,
        confirmationToken
    },
    sendEmail = sendTransactionalEmail
) => {

    const confirmationUrl =
        buildExpertConfirmationUrl(
            confirmationToken
        );

    const safeName =
        escapeExpertEmailHtml(
            displayName || "Expert"
        );

    const safeUrl =
        escapeExpertEmailHtml(
            confirmationUrl
        );

    const result = await sendEmail({

        userId,

        recipientEmail,

        recipientName: displayName || null,

        emailType:
            BOOKING_EMAIL_TYPES.EXPERT_CONFIRMATION,

        subject:
            "Congratulations! Your Unwind Expert application is approved",

        htmlContent: `
            <div style="
                max-width:600px;
                margin:auto;
                padding:32px;
                font-family:Arial,sans-serif;
                color:#172033;
                line-height:1.7;
            ">

                <h2 style="color:#1558C9;">
                    Project Unwind
                </h2>

                <h1>
                    Congratulations, ${safeName}!
                </h1>

                <p>
                    Your application to become an
                    Unwind Expert has been approved
                    by our verification team.
                </p>

                <p>
                    We are pleased to welcome you
                    to our professional community.
                </p>

                <p>
                    Confirm your participation
                    using the button below.
                </p>

                <a href="${safeUrl}"
                   style="
                       display:inline-block;
                       padding:14px 24px;
                       background:#1558C9;
                       color:#ffffff;
                       border-radius:8px;
                       text-decoration:none;
                   ">
                    Confirm participation
                </a>

                <h3>What happens next?</h3>

                <ol>
                    <li>
                        Confirm your participation.
                    </li>

                  <li>
    Receive your expert username and
    one-time verification code.
</li>

<li>
    Enter the verification code to
    verify your email address.
</li>

<li>
    Create your expert account password
    and access your professional workspace.
</li>
                    <li>
                        Complete your professional profile.
                    </li>
                </ol>

                <p>
                    Your confirmation link is valid
                    for seven days.
                </p>

                <p>
                    Your professional profile will
                    require separate approval before
                    becoming publicly available.
                </p>

                <hr />

                <p>
                    Project Unwind — Expert Services
                </p>

            </div>
        `,

        textContent: [
            `Congratulations, ${displayName || "Expert"}!`,
            "",
            "Your Unwind Expert application has been approved.",
            "",
            "Confirm your participation:",
            confirmationUrl,
            "",
           "Confirm your participation to receive your expert username and OTP.",
"Verify your OTP and create your password directly on Unwind.",
            "",
            "This confirmation link expires in seven days.",
            "",
            "Project Unwind — Expert Services"
        ].join("\n")

    });

    return normalizeExpertEmailDelivery(result);
};


// ============================================
// EXPERT ACTIVATION WELCOME EMAIL
// ============================================

export const sendExpertWelcomeEmail = async (
    {
        userId,
        recipientEmail,
        displayName,
        expertUsername
    },
    sendEmail = sendTransactionalEmail
) => {

    const dashboardUrl = new URL(
        "/dashboard/expert-dashboard",
        getFrontendOrigin()
    ).toString();

    const safeName =
        escapeExpertEmailHtml(displayName);

    const safeUsername =
        escapeExpertEmailHtml(expertUsername);

    const result = await sendEmail({

        userId,

        recipientEmail,

        recipientName: displayName || null,

        emailType:
            BOOKING_EMAIL_TYPES.EXPERT_WELCOME,

        subject:
            "Welcome to Unwind Expert Services",

        htmlContent: `
            <div style="
                max-width:600px;
                margin:auto;
                padding:32px;
                font-family:Arial,sans-serif;
                color:#172033;
                line-height:1.7;
            ">

                <h2>Project Unwind</h2>

                <h1>Welcome, ${safeName}!</h1>

                <p>
                    Your expert account has been
                    successfully activated.
                </p>

                <p>
                    Your Expert User ID:
                    <strong>${safeUsername}</strong>
                </p>

                <p>
                    Visit your Expert Dashboard
                    to complete your professional
                    profile and configure your
                    account security.
                </p>

                <a href="${escapeExpertEmailHtml(dashboardUrl)}"
                   style="
                       display:inline-block;
                       padding:14px 24px;
                       background:#1558C9;
                       color:#ffffff;
                       border-radius:8px;
                       text-decoration:none;
                   ">
                    Open Expert Dashboard
                </a>

                <p>
                    Your profile will become public
                    only after separate verification
                    and approval.
                </p>

                <hr />

                <p>
                    Project Unwind — Expert Services
                </p>

            </div>
        `,

        textContent: [
            `Welcome, ${displayName}!`,
            "",
            "Your expert account is now active.",
            `Expert User ID: ${expertUsername}`,
            "",
            dashboardUrl,
            "",
            "Complete your professional profile and account security.",
            "",
            "Project Unwind — Expert Services"
        ].join("\n")

    });

    return normalizeExpertEmailDelivery(result);
};