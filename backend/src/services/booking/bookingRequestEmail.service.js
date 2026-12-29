import {
    sendTransactionalEmail
} from "../email.service.js";


function escapeHtml(value) {

    const characters = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    };

    return String(value ?? "").replace(
        /[&<>"']/g,
        character => characters[character]
    );

}


export async function sendNewBookingRequestEmail(
    recipient
) {

    const frontend = new URL(
        process.env.FRONTEND_URL
    );

    const localDevelopment =
        process.env.NODE_ENV !== "production" &&
        frontend.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(
            frontend.hostname
        );

   if (
    (
        frontend.protocol !== "https:" &&
        !localDevelopment
    ) ||
    frontend.username ||
    frontend.password ||
    frontend.pathname !== "/" ||
    frontend.search ||
    frontend.hash
) {

    throw new Error(
        "Invalid booking email frontend URL"
    );

} 

   const dashboardUrl = new URL(
    `/expert/workspace/bookings/${encodeURIComponent(
        recipient.booking_reference
    )}`,
    frontend.origin
).href;

    const name = escapeHtml(
        recipient.display_name || "Expert"
    );

    const reference = escapeHtml(
        recipient.booking_reference
    );

    const organization = escapeHtml(
        recipient.organization_name
    );
const dateFormatter = new Intl.DateTimeFormat(
    "en-IN",
    {
        dateStyle: "full",
        timeZone: "Asia/Kolkata"
    }
);

const timeFormatter = new Intl.DateTimeFormat(
    "en-IN",
    {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata"
    }
);

const start = new Date(recipient.starts_at);

const end = new Date(recipient.ends_at);

const duration = Math.round(
    (end.getTime() - start.getTime()) / 60000
);

const workshopSummary = [

    ["Organization type", recipient.organization_type],

    ["Workshop topic", recipient.workshop_topic],

    ["Preferred date", dateFormatter.format(start)],

    [
        "Preferred time",
        `${timeFormatter.format(start)} – ` +
        `${timeFormatter.format(end)} IST`
    ],

    ["Duration", `${duration} minutes`],

    ["Participants", recipient.participant_count],

    [
        "Location",
        `${recipient.venue_city}, ${recipient.venue_state}`
    ]

];
    const htmlContent = `
        <!DOCTYPE html>
        <html lang="en">
        <body style="
            margin:0;
            padding:32px 16px;
            background:#f3f7f5;
            font-family:Arial,sans-serif;
            color:#173d36;
        ">

            <div style="
                max-width:580px;
                margin:auto;
                background:#ffffff;
                border-radius:18px;
                overflow:hidden;
                border:1px solid #dce8e3;
            ">

                <div style="
                    padding:32px;
                    background:#104b41;
                    color:#ffffff;
                ">

                    <div style="
                        font-size:13px;
                        letter-spacing:4px;
                    ">
                        UNWIND
                    </div>

                    <h1 style="
                        font-size:26px;
                        margin:18px 0 0;
                    ">
                        New workshop request
                    </h1>

                </div>

                <div style="padding:32px;">

                    <p>Hello ${name},</p>

                    <p style="line-height:1.7;">
                        ${organization} has submitted
                        a workshop request and selected
                        you as their preferred expert.
                    </p>

                    <div style="
                        padding:20px;
                        background:#eef5f3;
                        border-radius:12px;
                        margin:24px 0;
                    ">

                        <div style="
                            font-size:12px;
                            color:#687d78;
                        ">
                            BOOKING REFERENCE
                        </div>

                        <strong style="
                            display:block;
                            margin-top:8px;
                            font-size:18px;
                        ">
                            ${reference}
                        </strong>

                    </div>
<table style="
    width:100%;
    border-collapse:collapse;
    margin:24px 0;
">

    ${workshopSummary.map(([label, value]) => `
        <tr>

            <td style="
                padding:12px 8px;
                border-bottom:1px solid #e5ece9;
                font-size:13px;
                color:#687d78;
            ">
                ${escapeHtml(label)}
            </td>

            <td style="
                padding:12px 8px;
                border-bottom:1px solid #e5ece9;
                font-size:14px;
                color:#173d36;
                font-weight:bold;
            ">
                ${escapeHtml(value)}
            </td>

        </tr>
    `).join("")}

</table>
                    <p style="line-height:1.7;">
                        Sign in to your expert workspace
                        to review the workshop requirements
                        and proposed schedules.
                    </p>

                    <div style="
                        text-align:center;
                        margin:30px 0;
                    ">

                        <a
                            href="${escapeHtml(dashboardUrl)}"
                            style="
                                display:inline-block;
                                padding:15px 26px;
                                background:#1f6f61;
                                color:#ffffff;
                                text-decoration:none;
                                border-radius:10px;
                                font-weight:bold;
                            "
                        >
                            Open Expert Dashboard
                        </a>

                    </div>

                    <p style="
                        font-size:13px;
                        color:#687d78;
                        line-height:1.7;
                    ">
                        This is a booking request, not
                        a confirmed reservation.
                        No workshop date has been reserved.
                    </p>

                </div>

                <div style="
                    padding:20px;
                    text-align:center;
                    background:#f7faf9;
                    font-size:12px;
                    color:#687d78;
                ">
                    Unwind · Professional Wellness Services
                </div>

            </div>

        </body>
        </html>
    `;

    const textContent = `
Hello ${recipient.display_name || "Expert"},

${recipient.organization_name} has submitted a workshop request.

Booking reference: ${recipient.booking_reference}
${workshopSummary.map(
    ([label, value]) => `${label}: ${value}`
).join("\n")}
Review the request in your expert dashboard:
${dashboardUrl}

This request is not a confirmed reservation.

Unwind
    `.trim();

    return sendTransactionalEmail({

        userId: recipient.user_id,

        recipientEmail: recipient.email,

        recipientName: recipient.display_name,

        emailType: "booking_expert_new_request",

        subject: "New workshop request | Unwind",

        htmlContent,

        textContent

    });

}

export async function sendClientAcceptanceEmail(
    recipient
) {

    const frontend = new URL(
        process.env.FRONTEND_URL
    );

    const localDevelopment =
        process.env.NODE_ENV !== "production" &&
        frontend.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(
            frontend.hostname
        );

    if (
        (
            frontend.protocol !== "https:" &&
            !localDevelopment
        ) ||
        frontend.username ||
        frontend.password ||
        frontend.pathname !== "/" ||
        frontend.search ||
        frontend.hash
    ) {

        throw new Error(
            "Invalid booking email frontend URL"
        );

    }

    const reviewUrl = new URL(

        `/book-a-session/my-bookings/${
            encodeURIComponent(
                recipient.booking_reference
            )
        }`,

        frontend.origin

    ).href;

    const price = Number(
        recipient.final_price_paise
    );

    if (
        ![10000, 50000].includes(price) ||
        Number(recipient.advance_percent) !== 30
    ) {

        throw new Error(
            "Invalid fixed workshop price"
        );

    }

    const advance = Math.round(
        price * 30 / 100
    );

    const balance = price - advance;

    const formatMoney = paise =>
        new Intl.NumberFormat("en-IN", {
            style: "currency",
            currency: "INR",
            maximumFractionDigits: 2
        }).format(paise / 100);

    const formatDate = value =>
        new Intl.DateTimeFormat("en-IN", {

            dateStyle: "full",

            timeStyle: "short",

            timeZone: "Asia/Kolkata"

        }).format(new Date(value)) + " IST";

    const details = [

        [
            "Booking reference",
            recipient.booking_reference
        ],

        [
            "Expert",
            recipient.expert_name
        ],

        [
            "Organization",
            recipient.organization_name
        ],

        [
            "Workshop",
            recipient.workshop_topic
        ],

        [
            "Workshop starts",
            formatDate(recipient.starts_at)
        ],

        [
            "Total workshop fee",
            formatMoney(price)
        ],

        [
            "Advance payable to Unwind",
            formatMoney(advance)
        ],

        [
            "Balance payable to expert",
            formatMoney(balance)
        ],

        [
            "Advance payment deadline",
            formatDate(
                recipient.payment_deadline_at
            )
        ]

    ];

    const htmlContent = `

        <!DOCTYPE html>

        <html lang="en">

        <body style="
            margin:0;
            padding:32px 16px;
            background:#f3f7f5;
            font-family:Arial,sans-serif;
            color:#173d36;
        ">

            <div style="
                max-width:580px;
                margin:auto;
                background:#ffffff;
                border:1px solid #dce8e3;
                border-radius:18px;
                overflow:hidden;
            ">

                <div style="
                    background:#104b41;
                    padding:32px;
                    color:#ffffff;
                ">

                    <div style="
                        font-size:13px;
                        letter-spacing:4px;
                    ">
                        UNWIND
                    </div>

                    <h1 style="
                        font-size:26px;
                        margin:18px 0 0;
                    ">
                        Your expert has accepted!
                    </h1>

                </div>

                <div style="padding:32px;">

                    <p>
                        Hello ${
                            escapeHtml(
                                recipient.contact_name
                            )
                        },
                    </p>

                    <p style="line-height:1.7;">
                        Your selected expert has accepted
                        your workshop request.
                        Your requested date is temporarily
                        reserved.
                    </p>

                    <table style="
                        width:100%;
                        border-collapse:collapse;
                        margin:24px 0;
                    ">

                        ${details.map(([label, value]) => `

                            <tr>

                                <td style="
                                    padding:12px 8px;
                                    border-bottom:
                                        1px solid #e5ece9;
                                    color:#687d78;
                                    font-size:13px;
                                ">
                                    ${escapeHtml(label)}
                                </td>

                                <td style="
                                    padding:12px 8px;
                                    border-bottom:
                                        1px solid #e5ece9;
                                    font-weight:bold;
                                    font-size:14px;
                                ">
                                    ${escapeHtml(value)}
                                </td>

                            </tr>

                        `).join("")}

                    </table>

                    <p style="line-height:1.7;">
                        Sign in to Unwind to review your
                        booking and the applicable
                        confirmation requirements.
                    </p>

                    <div style="
                        text-align:center;
                        margin:30px 0;
                    ">

                        <a href="${escapeHtml(reviewUrl)}"
                            style="
                                display:inline-block;
                                padding:15px 26px;
                                background:#1f6f61;
                                color:#ffffff;
                                text-decoration:none;
                                border-radius:10px;
                                font-weight:bold;
                            "
                        >
                            Review &amp; Confirm
                        </a>

                    </div>

                    <div style="
                        padding:18px;
                        background:#eef5f3;
                        border-radius:10px;
                        font-size:13px;
                        line-height:1.7;
                    ">

                        Your booking is not yet confirmed.
                        Final confirmation requires
                        administrative verification of
                        the advance payment.

                        Only use payment instructions
                        displayed inside your authenticated
                        Unwind booking workspace.

                    </div>

                </div>

                <div style="
                    padding:20px;
                    background:#f7faf9;
                    text-align:center;
                    font-size:12px;
                    color:#687d78;
                ">
                    Unwind | Professional Wellness Services
                </div>

            </div>

        </body>

        </html>

    `;

    const textContent = `

Hello ${recipient.contact_name},

Your selected expert has accepted your workshop request.

${details.map(
    ([label, value]) => `${label}: ${value}`
).join("\n")}

Review & Confirm:
${reviewUrl}

Your workshop date is temporarily reserved.
Final confirmation requires administrative verification
of the advance payment.

Only follow payment instructions displayed inside
your authenticated Unwind booking workspace.

Unwind

    `.trim();

    return sendTransactionalEmail({

        userId: recipient.user_id,

        recipientEmail: recipient.email,

        recipientName: recipient.contact_name,

        emailType: "booking_client_expert_accepted",

        subject: "Workshop accepted | Review & Confirm | Unwind",

        htmlContent,

        textContent

    });

}