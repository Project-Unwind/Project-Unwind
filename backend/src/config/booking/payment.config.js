// ============================================
// BOOKING PAYMENT CONFIGURATION — M11
// ============================================

export const BOOKING_PAYMENT_CONFIG = Object.freeze({

    currency: "INR",

    paymentMode: "manual",

    advancePercent: 30,

    balancePercent: 70,

    expertSharePercent: 80,

    unwindSharePercent: 20,

    expertSettlementPercent: 10,

    refundBusinessDays: 5,

    settlementBusinessDays: 5,

    proof: Object.freeze({

        maxSizeBytes: 5 * 1024 * 1024,

        allowedMimeTypes: Object.freeze([
            "image/jpeg",
            "image/png"
        ]),

        allowedFormats: Object.freeze([
            "jpg",
            "png"
        ]),

        storageProvider: "cloudinary",

        storageType: "authenticated",

        storageFolder: "unwind/booking/payment-proofs"

    }),

    receipt: Object.freeze({

        prefix: "UW-RC",

        documentTitle: "Advance Payment Receipt"

    })

});


export const BOOKING_PAYMENT_STATUSES =
    Object.freeze([
        "pending",
        "submitted",
        "verified",
        "failed",
        "rejected",
        "cancelled"
    ]);


export const BOOKING_PAYMENT_TYPES =
    Object.freeze([
        "advance",
        "balance"
    ]);


export const BOOKING_REFUND_STATUSES =
    Object.freeze([
        "pending",
        "processing",
        "completed",
        "failed"
    ]);


export const BOOKING_SETTLEMENT_STATUSES =
    Object.freeze([
        "pending",
        "approved",
        "processing",
        "paid",
        "failed",
        "cancelled"
    ]);