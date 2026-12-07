
import {
    BOOKING_OTP_CONFIG
} from "../../utils/booking/otp.util.js";


// ============================================
// BRAND CONFIGURATION
// ============================================

const BRAND = Object.freeze({
    NAME: "Unwind",
    PRIMARY: "#163D32",
    SECONDARY: "#A8BFA3",
    BACKGROUND: "#F7F8F2",
    SURFACE: "#FFFFFF",
    TEXT: "#172421",
    MUTED: "#64756B",
    BORDER: "#DCE5DB",
    HIGHLIGHT: "#E5EDE3"
});


// ============================================
// ESCAPE DYNAMIC HTML CONTENT
// ============================================

const escapeHtml = (value = "") => {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
};


// ============================================
// VALIDATE EMAIL ACTION URL
// ============================================

const validateActionUrl = (value) => {
    if (typeof value !== "string" || !value.trim()) {
        throw new Error("Email action URL is required");
    }

    let url;

    try {
        url = new URL(value);
    } catch {
        throw new Error("Invalid email action URL");
    }

    const isLocalDevelopment =
        process.env.NODE_ENV !== "production" &&
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname);

    if (
        url.protocol !== "https:" &&
        !isLocalDevelopment
    ) {
        throw new Error("Unsafe email action URL");
    }

    if (url.username || url.password) {
        throw new Error("URL credentials are not allowed");
    }

    return escapeHtml(url.toString());
};


// ============================================
// VALIDATE DISPLAY NAME
// ============================================

const getSafeDisplayName = (displayName) => {
    if (
        typeof displayName !== "string" ||
        !displayName.trim()
    ) {
        return "Expert";
    }

    return escapeHtml(displayName.trim());
};


// ============================================
// REUSABLE EMAIL BUTTON
// ============================================

const createButton = (label, url) => {
    return `
        <table
            role="presentation"
            width="100%"
            cellspacing="0"
            cellpadding="0"
            border="0"
            style="margin:28px 0;"
        >
            <tr>
                <td
                    align="center"
                    bgcolor="${BRAND.PRIMARY}"
                    style="border-radius:10px;"
                >
                    <a
                        href="${validateActionUrl(url)}"
                        style="
                            display:block;
                            padding:16px 24px;
                            color:#FFFFFF;
                            font-size:15px;
                            font-weight:600;
                            text-decoration:none;
                            border-radius:10px;
                        "
                    >
                        ${escapeHtml(label)}
                    </a>
                </td>
            </tr>
        </table>
    `;
};


// ============================================
// REUSABLE HIGHLIGHT CARD
// ============================================

const createHighlightCard = ({
    label,
    value,
    description
}) => {
    return `
        <table
            role="presentation"
            width="100%"
            cellspacing="0"
            cellpadding="0"
            border="0"
            style="margin:24px 0;"
        >
            <tr>
                <td
                    align="center"
                    bgcolor="${BRAND.HIGHLIGHT}"
                    style="
                        padding:28px 16px;
                        border-radius:12px;
                        border:1px solid ${BRAND.BORDER};
                    "
                >
                    <p style="
                        margin:0 0 12px;
                        color:${BRAND.MUTED};
                        font-size:11px;
                        font-weight:600;
                        letter-spacing:2px;
                    ">
                        ${escapeHtml(label)}
                    </p>

                    <p style="
                        margin:0;
                        color:${BRAND.PRIMARY};
                        font-size:30px;
                        font-weight:700;
                        letter-spacing:2px;
                        overflow-wrap:anywhere;
                        word-break:break-word;
                    ">
                        ${escapeHtml(value)}
                    </p>

                    <p style="
                        margin:12px 0 0;
                        color:${BRAND.MUTED};
                        font-size:13px;
                    ">
                        ${escapeHtml(description)}
                    </p>
                </td>
            </tr>
        </table>
    `;
};


// ============================================
// REUSABLE SECURITY NOTICE
// ============================================

const createSecurityNotice = (message) => {
    return `
        <table
            role="presentation"
            width="100%"
            cellspacing="0"
            cellpadding="0"
            border="0"
            style="margin:24px 0;"
        >
            <tr>
                <td style="
                    background-color:#F3F5F1;
                    border-left:3px solid ${BRAND.SECONDARY};
                    padding:16px;
                    border-radius:4px;
                ">
                    <p style="
                        margin:0 0 6px;
                        font-size:13px;
                        font-weight:600;
                        color:${BRAND.PRIMARY};
                    ">
                        Security reminder
                    </p>

                    <p style="
                        margin:0;
                        font-size:13px;
                        line-height:1.7;
                        color:${BRAND.MUTED};
                    ">
                        ${escapeHtml(message)}
                    </p>
                </td>
            </tr>
        </table>
    `;
};


// ============================================
// REUSABLE FALLBACK LINK
// ============================================

const createFallbackLink = (url) => {
    const safeUrl = validateActionUrl(url);

    return `
        <p style="
            font-size:12px;
            line-height:1.7;
            color:${BRAND.MUTED};
            margin:20px 0;
        ">
            If the button does not work, copy and paste
            the following link into your browser:
        </p>

        <p style="
            font-size:12px;
            line-height:1.6;
            word-break:break-all;
        ">
            <a
                href="${safeUrl}"
                style="color:${BRAND.PRIMARY};"
            >
                ${safeUrl}
            </a>
        </p>
    `;
};


// ============================================
// REUSABLE BASE EMAIL LAYOUT
// ============================================

const createBaseEmail = ({
    title,
    preheader,
    content
}) => {
    const year = new Date().getUTCFullYear();

    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">

    <meta
        name="viewport"
        content="width=device-width, initial-scale=1.0"
    >

    <meta
        name="color-scheme"
        content="light"
    >

    <title>${escapeHtml(title)}</title>
</head>

<body style="
    margin:0;
    padding:0;
    background-color:${BRAND.BACKGROUND};
    font-family:Arial,Helvetica,sans-serif;
    color:${BRAND.TEXT};
    -webkit-text-size-adjust:100%;
">

    <div style="
        display:none;
        max-height:0;
        overflow:hidden;
        opacity:0;
        mso-hide:all;
    ">
        ${escapeHtml(preheader)}
    </div>

    <table
        role="presentation"
        width="100%"
        cellspacing="0"
        cellpadding="0"
        border="0"
        bgcolor="${BRAND.BACKGROUND}"
    >
        <tr>
            <td align="center" style="padding:32px 12px;">

                <table
                    role="presentation"
                    width="100%"
                    cellspacing="0"
                    cellpadding="0"
                    border="0"
                    style="
                        max-width:600px;
                        background-color:${BRAND.SURFACE};
                        border:1px solid ${BRAND.BORDER};
                        border-radius:16px;
                        overflow:hidden;
                    "
                >

                    <!-- BRAND HEADER -->

                    <tr>
                        <td
                            align="center"
                            bgcolor="${BRAND.PRIMARY}"
                            style="
                                padding:36px 24px;
                                border-radius:16px 16px 0 0;
                            "
                        >
                            <h1 style="
                                margin:0;
                                font-size:38px;
                                font-weight:700;
                                letter-spacing:-2px;
                                color:#FFFFFF;
                            ">
                                unwind.
                            </h1>

                            <p style="
                                margin:12px 0 0;
                                font-size:11px;
                                letter-spacing:3px;
                                color:#D1E2D5;
                            ">
                                EXPERT NETWORK
                            </p>
                        </td>
                    </tr>

                    <!-- EMAIL CONTENT -->

                    <tr>
                        <td style="
                            padding:32px 28px;
                            font-size:15px;
                            line-height:1.8;
                            color:${BRAND.TEXT};
                        ">
                            ${content}
                        </td>
                    </tr>

                    <!-- EMAIL FOOTER -->

                    <tr>
                        <td style="
                            padding:24px;
                            text-align:center;
                            background-color:#F3F5F1;
                            border-top:1px solid ${BRAND.BORDER};
                        ">
                            <p style="
                                margin:0 0 8px;
                                font-size:14px;
                                font-weight:600;
                                color:${BRAND.PRIMARY};
                            ">
                                Unwind Expert Network
                            </p>

                            <p style="
                                margin:0 0 12px;
                                font-size:12px;
                                line-height:1.7;
                                color:${BRAND.MUTED};
                            ">
                                Making emotional wellness
                                more accessible, together.
                            </p>

                            <p style="
                                margin:0;
                                font-size:11px;
                                color:${BRAND.MUTED};
                            ">
                                This is an automated
                                account-related email.
                            </p>

                            <p style="
                                margin:10px 0 0;
                                font-size:11px;
                                color:${BRAND.MUTED};
                            ">
                                &copy; ${year} Unwind.
                                All rights reserved.
                            </p>
                        </td>
                    </tr>

                </table>

            </td>
        </tr>
    </table>

</body>
</html>
    `.trim();
};


// ============================================
// EMAIL 01: EXPERT INVITATION
// ============================================

export const createExpertInvitationEmail = ({
    displayName,
    otp,
    verificationUrl
}) => {
    if (
        typeof otp !== "string" ||
        !/^[0-9]{6}$/.test(otp)
    ) {
        throw new Error("Invalid invitation OTP");
    }

    validateActionUrl(verificationUrl);

    const safeName =
        getSafeDisplayName(displayName);

    const expiry =
        BOOKING_OTP_CONFIG.EXPIRY_MINUTES;

    const subject =
        "You're invited to join the Unwind Expert Network";

    const content = `
        <h2 style="
            margin:0 0 20px;
            color:${BRAND.PRIMARY};
            font-size:28px;
            line-height:1.3;
        ">
            You're invited.
        </h2>

        <p>Hi ${safeName},</p>

        <p>
            You've been invited to join the
            <strong>Unwind Expert Network</strong>,
            a space where professionals can help make
            emotional wellness more accessible.
        </p>

        <p>
            Through Unwind's Book a Session platform,
            you'll be able to manage session requests,
            availability, bookings and earnings.
        </p>

        <p>
            To accept your invitation, verify your
            identity using the one-time code below.
        </p>

        ${createHighlightCard({
            label: "YOUR VERIFICATION CODE",
            value: otp,
            description: `Valid for ${expiry} minutes`
        })}

        ${createButton(
            "Verify invitation",
            verificationUrl
        )}

        ${createSecurityNotice(
            "Never share this verification code with anyone. " +
            "Unwind will never ask you to disclose your OTP."
        )}

        <p>
            After successful verification, you'll receive
            a separate email containing your Expert User ID
            and a secure password setup link.
        </p>

        ${createFallbackLink(verificationUrl)}

        <p>
            If you were not expecting this invitation,
            you can safely ignore this email.
        </p>

        <p style="margin-top:28px;">
            Regards,<br>
            <strong>The Unwind Team</strong>
        </p>
    `;

    const htmlContent = createBaseEmail({
        title: subject,
        preheader:
            "You've been invited to join the Unwind Expert Network.",
        content
    });

    const textContent = [
        `Hi ${displayName || "Expert"},`,
        "",
        "You've been invited to join the Unwind Expert Network.",
        "",
        `Your verification code: ${otp}`,
        `Valid for ${expiry} minutes.`,
        "",
        `Verify invitation: ${verificationUrl}`,
        "",
        "Never share your verification code with anyone.",
        "",
        "After verification, you will receive your Expert User ID",
        "and a secure password setup link.",
        "",
        "If you were not expecting this invitation, ignore this email.",
        "",
        "Regards,",
        "The Unwind Team"
    ].join("\n");

    return {
        subject,
        htmlContent,
        textContent
    };
};


// ============================================
// EMAIL 02: EXPERT ACCOUNT SETUP
// ============================================

export const createExpertAccountSetupEmail = ({
    displayName,
    expertUsername,
    setupUrl
}) => {
    if (
        typeof expertUsername !== "string" ||
        !/^[A-Za-z][A-Za-z0-9_]{2,79}$/.test(
            expertUsername
        )
    ) {
        throw new Error("Invalid Expert User ID");
    }

    validateActionUrl(setupUrl);

    const safeName =
        getSafeDisplayName(displayName);

    const expiry =
        BOOKING_OTP_CONFIG.SETUP_TOKEN_EXPIRY_MINUTES;

    const subject =
        "Your Unwind Expert User ID is ready";

    const content = `
        <h2 style="
            margin:0 0 20px;
            color:${BRAND.PRIMARY};
            font-size:28px;
            line-height:1.3;
        ">
            Welcome aboard.
        </h2>

        <p>Hi ${safeName},</p>

        <p>
            Your invitation has been successfully verified.
            You're one step away from accessing your
            Unwind expert account.
        </p>

        ${createHighlightCard({
            label: "YOUR EXPERT USER ID",
            value: expertUsername,
            description:
                "You can change your User ID later in settings."
        })}

        <p>
            Use the secure link below to create your
            password and activate your expert account.
        </p>

        ${createButton(
            "Set your password",
            setupUrl
        )}

        <p style="
            text-align:center;
            color:${BRAND.MUTED};
            font-size:13px;
        ">
            This setup link expires in ${expiry} minutes
            and can only be used once.
        </p>

        ${createSecurityNotice(
            "Never share your password or password setup link. " +
            "If you did not verify this invitation, " +
            "do not use the setup link."
        )}

        <h3 style="
            color:${BRAND.PRIMARY};
            font-size:18px;
            margin:28px 0 12px;
        ">
            What's next?
        </h3>

        <ol style="
            padding-left:20px;
            line-height:1.9;
        ">
            <li>Create your secure password.</li>
            <li>Sign in to your expert account.</li>
            <li>Complete your professional profile.</li>
            <li>Configure your session availability.</li>
        </ol>

        ${createFallbackLink(setupUrl)}

        <p style="margin-top:28px;">
            We're looking forward to having you
            as part of the Unwind Expert Network.
        </p>

        <p>
            Regards,<br>
            <strong>The Unwind Team</strong>
        </p>
    `;

    const htmlContent = createBaseEmail({
        title: subject,
        preheader:
            "Your Expert User ID is ready. Complete your account setup.",
        content
    });

    const textContent = [
        `Hi ${displayName || "Expert"},`,
        "",
        "Your Unwind expert invitation has been verified.",
        "",
        `Your Expert User ID: ${expertUsername}`,
        "",
        "You can change your User ID later in settings.",
        "",
        `Set your password: ${setupUrl}`,
        "",
        `This link expires in ${expiry} minutes`,
        "and can only be used once.",
        "",
        "Never share your password or setup link.",
        "",
        "Next steps:",
        "1. Create your password.",
        "2. Sign in to your expert account.",
        "3. Complete your professional profile.",
        "4. Configure your session availability.",
        "",
        "Regards,",
        "The Unwind Team"
    ].join("\n");

    return {
        subject,
        htmlContent,
        textContent
    };
};
