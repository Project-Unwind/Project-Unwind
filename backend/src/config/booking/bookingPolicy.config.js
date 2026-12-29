export const BOOKING_POLICY_VERSION = "2026-12-v2";

export const BOOKING_POLICIES = Object.freeze([

    Object.freeze({
        key: "workshop_details",
        title: "Workshop details",
        description:
            "I confirm that the workshop details, venue, schedule and participant information are correct."
    }),

    Object.freeze({
        key: "payment_terms",
        title: "Payment terms",
        description:
            "I accept the fixed workshop fee, the 30% advance payable to Unwind and the remaining 70% payable directly to the expert before the workshop begins."
    }),

    Object.freeze({
        key: "cancellation_policy",
        title: "Cancellation and refund policy",
        description:
            "I have read and accept the cancellation and refund policy."
    }),

    Object.freeze({
        key: "booking_terms",
        title: "Booking terms and conditions",
        description:
            "I agree to the booking terms and conditions and understand that final confirmation requires verification of the advance payment."
    }),

    Object.freeze({
        key: "wellness_consent",
        title: "Wellness workshop consent",
        description:
            "I understand that this workshop is educational and is not therapy, diagnosis, medical advice or clinical treatment."
    })

]);


export const BOOKING_TERMS = Object.freeze([

    "The workshop fee is fixed at ₹100 for NGOs and ₹500 for other organizations.",

    "The client must provide accurate workshop, venue and contact information.",

    "A 30% advance is payable directly to Unwind using its official payment instructions.",

    "The remaining 70% is payable directly to the expert before the workshop begins.",

    "Submitting payment evidence does not automatically confirm the booking.",

    "Final confirmation requires verification of the advance payment by Unwind.",

    "The client must provide a suitable and safe venue for the workshop.",

    "Workshops are educational wellness activities and are not clinical or therapeutic services.",

    "Refunds are processed within five business days of cancellation."

]);


export const CANCELLATION_POLICY = Object.freeze({

    refundBasis: "verified_advance",

    timezone: "Asia/Kolkata",

    calculationBasis: "calendar_days",

    refundProcessingBusinessDays: 5,

    expertCancellationRefundPercent: 100,

    expertAtVenueRefundPercent: 0,

    brackets: Object.freeze([

        Object.freeze({
            minimumDays: 4,
            refundPercent: 100,
            label: "4 or more calendar days before the workshop"
        }),

        Object.freeze({
            minimumDays: 2,
            refundPercent: 80,
            label: "2 to 3 calendar days before the workshop"
        }),

        Object.freeze({
            minimumDays: 1,
            refundPercent: 60,
            label: "1 calendar day before the workshop"
        }),

        Object.freeze({
            minimumDays: 0,
            minimumHours: 2,
            refundPercent: 40,
            label: "On the workshop day, at least 2 hours before"
        }),

        Object.freeze({
            minimumDays: 0,
            minimumHours: 0,
            refundPercent: 0,
            label: "Less than 2 hours before the workshop"
        })

    ])

});


export function getBookingPolicies() {

    return {

        version: BOOKING_POLICY_VERSION,

        consents: BOOKING_POLICIES,

        terms: BOOKING_TERMS,

        cancellation: CANCELLATION_POLICY

    };

}