import PDFDocument from "pdfkit";

import { fileURLToPath } from "node:url";

const LOGO_PATH = fileURLToPath(
    new URL(
        "../../assets/brand/unwind-dark-full.png",
        import.meta.url
    )
);

const COLORS = {
    primary: "#183D35",
    text: "#172B26",
    muted: "#64748B",
    border: "#DDE5E1",
    surface: "#F3F7F5",
    success: "#166534"
};


function formatMoney(paise) {

    return "INR " + (
        Number(paise) / 100
    ).toFixed(2);

}


function formatDate(value) {

    return new Intl.DateTimeFormat("en-IN", {

        timeZone: "Asia/Kolkata",

        day: "2-digit",

        month: "short",

        year: "numeric",

        hour: "2-digit",

        minute: "2-digit",

        hour12: true

    }).format(new Date(value)) + " IST";

}


function drawField(doc, label, value, x, y, width) {

    doc.font("Helvetica")
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text(label, x, y, { width });

    doc.font("Helvetica-Bold")
        .fontSize(11)
        .fillColor(COLORS.text)
        .text(String(value ?? "—"), x, y + 15, {
            width
        });

    return doc.y + 14;

}


export async function generateBookingReceipt(receipt) {

    if (
        receipt.payment_status !== "verified" ||

        !receipt.receipt_reference ||

        !receipt.receipt_issued_at
    ) {

        throw new Error(
            "Verified advance payment required"
        );

    }

    const total = Number(
        receipt.final_price_paise
    );

    const advance = Number(
        receipt.amount_paise
    );

    if (
        ![10000, 50000].includes(total) ||

        advance !== Math.round(total * 0.30)
    ) {

        throw new Error(
            "Invalid receipt payment amounts"
        );

    }

    const balance = total - advance;

    return new Promise((resolve, reject) => {

        const doc = new PDFDocument({

            size: "A4",

            margin: 45,

            bufferPages: true,

            info: {

                Title: "Unwind Advance Payment Receipt",

                Author: "Project Unwind",

                Subject: receipt.receipt_reference

            }

        });

        const chunks = [];

        doc.on("data", chunk => {
            chunks.push(chunk);
        });

        doc.on("end", () => {
            resolve(Buffer.concat(chunks));
        });

        doc.on("error", reject);

        try {

            const left = 45;

            const width = doc.page.width - 90;

            const half = (width - 20) / 2;

            const right = left + half + 20;


            // Header

            doc.image(LOGO_PATH, left, 35, {

                fit: [155, 55],

                align: "left",

                valign: "center"

            });

            doc.font("Helvetica-Bold")
                .fontSize(10)
                .fillColor(COLORS.primary)
                .text(
                    "BOOK A SESSION",
                    340,
                    48,
                    {
                        width: 210,
                        align: "right"
                    }
                );

            doc.moveTo(left, 105)
                .lineTo(left + width, 105)
                .strokeColor(COLORS.border)
                .stroke();


            // Receipt title

            doc.font("Helvetica-Bold")
                .fontSize(23)
                .fillColor(COLORS.primary)
                .text(
                    "Advance Payment Receipt",
                    left,
                    125,
                    { width }
                );

            doc.font("Helvetica-Bold")
                .fontSize(10)
                .fillColor(COLORS.success)
                .text(
                    "ADVANCE PAYMENT VERIFIED",
                    left,
                    158
                );


            // Receipt identifiers

            let y = 190;

            y = Math.max(

                drawField(
                    doc,
                    "Receipt reference",
                    receipt.receipt_reference,
                    left,
                    y,
                    half
                ),

                drawField(
                    doc,
                    "Booking reference",
                    receipt.booking_reference,
                    right,
                    y,
                    half
                )

            );

            y = Math.max(

                drawField(
                    doc,
                    "Receipt issued",
                    formatDate(
                        receipt.receipt_issued_at
                    ),
                    left,
                    y,
                    half
                ),

                drawField(
                    doc,
                    "Payment reference",
                    receipt.payment_reference,
                    right,
                    y,
                    half
                )

            );


            // Workshop information

            doc.font("Helvetica-Bold")
                .fontSize(14)
                .fillColor(COLORS.primary)
                .text("Workshop information", left, y);

            y = doc.y + 15;

            y = drawField(
                doc,
                "Organization",
                receipt.organization_name,
                left,
                y,
                width
            );

            y = drawField(
                doc,
                "Workshop topic",
                receipt.workshop_topic,
                left,
                y,
                width
            );

            y = drawField(
                doc,
                "Expert",
                receipt.expert_name,
                left,
                y,
                width
            );

            y = drawField(
                doc,
                "Workshop starts",
                formatDate(receipt.starts_at),
                left,
                y,
                width
            );

            y = drawField(
                doc,
                "Workshop ends",
                formatDate(receipt.ends_at),
                left,
                y,
                width
            );

            y = drawField(
                doc,
                "Venue",
                receipt.venue_name,
                left,
                y,
                width
            );


            // Payment summary

            if (y + 240 > doc.page.height - 45) {

                doc.addPage();

                y = 45;

            }

            doc.font("Helvetica-Bold")
                .fontSize(14)
                .fillColor(COLORS.primary)
                .text("Payment summary", left, y);

            y = doc.y + 12;

            const paymentRows = [

                [
                    "Total workshop fee",
                    formatMoney(total)
                ],

                [
                    "Advance paid to Unwind (30%)",
                    formatMoney(advance)
                ],

                [
                    "Balance payable to expert (70%)",
                    formatMoney(balance)
                ]

            ];

            paymentRows.forEach(([label, amount], index) => {

                const rowY = y + index * 34;

                if (index === 1) {

                    doc.rect(left, rowY, width, 34)
                        .fill(COLORS.surface);

                }

                doc.font(
                    index === 1
                        ? "Helvetica-Bold"
                        : "Helvetica"
                )
                    .fontSize(11)
                    .fillColor(COLORS.text)
                    .text(
                        label,
                        left + 10,
                        rowY + 11,
                        { width: width - 145 }
                    );

                doc.font("Helvetica-Bold")
                    .text(
                        amount,
                        left + width - 135,
                        rowY + 11,
                        {
                            width: 125,
                            align: "right"
                        }
                    );

                doc.moveTo(left, rowY + 34)
                    .lineTo(left + width, rowY + 34)
                    .strokeColor(COLORS.border)
                    .stroke();

            });

            y += 118;

            y = drawField(
                doc,
                "Payment received",
                formatDate(receipt.paid_at),
                left,
                y,
                width
            );

            y = drawField(
                doc,
                "Payment verified",
                formatDate(receipt.verified_at),
                left,
                y,
                width
            );


            // Receipt conditions

            doc.font("Helvetica")
                .fontSize(9)
                .fillColor(COLORS.muted)
                .text(

                    "This receipt acknowledges only the " +
                    "verified advance payment received by " +
                    "Unwind. The remaining balance must be " +
                    "paid directly to the expert before " +
                    "the workshop begins. Cancellation " +
                    "and refund terms apply.",

                    left,
                    y,
                    {
                        width,
                        lineGap: 3
                    }

                );

            doc.moveDown();
if (receipt.policy_version) {

    doc.text(

        `Policy version: ${receipt.policy_version}`,

        { width }

    );

    doc.moveDown(0.5);

}
            doc.text(
                "This is a system-generated payment receipt.",
                { width }
            );


            // Page numbering

            const pages = doc.bufferedPageRange();

            for (
                let index = pages.start;
                index < pages.start + pages.count;
                index++
            ) {

                doc.switchToPage(index);

                doc.font("Helvetica")
                    .fontSize(8)
                    .fillColor(COLORS.muted)
                    .text(

                        `Project Unwind | Page ${index + 1} of ${pages.count}`,

                        left,

                        doc.page.height - 35,

                        {
                            width,
                            align: "center",
                            lineBreak: false
                        }

                    );

            }

            doc.end();

        } catch (error) {

            doc.destroy();

            reject(error);

        }

    });

}