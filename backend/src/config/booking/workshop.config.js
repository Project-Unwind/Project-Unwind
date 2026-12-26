// ============================================
// WORKSHOP CONFIGURATION — M7
// ============================================

export const WORKSHOP_CONFIG = Object.freeze({

    sessionType: "workshop",

    deliveryMode: "offline",

    timezone: "Asia/Kolkata",

    // Monday to Friday
    workingDays: Object.freeze([1, 2, 3, 4, 5]),

    workingHours: Object.freeze({
        start: "11:00",
        end: "17:00"
    }),

    // Supported durations in minutes
    durations: Object.freeze([60, 90, 180]),

    maxSessionsPerDay: 1,

    organizationTypes: Object.freeze([
        "institution",
        "college",
        "organization",
        "ngo",
        "other"
    ]),

    // Indicative pricing in paise
    pricing: Object.freeze({

        currency: "INR",

        quotationRequired: true,

        // NGO: Starting from ₹100 per workshop
        ngoStartingPricePaise: 10000,

        // Other organizations: ₹500 per workshop
        standardPricePaise: 50000,

        pricingUnit: "per_workshop"

    }),

    // Minimum three days' advance notice
    minimumAdvanceHours: 72,

    // Maximum booking window
    availabilityWindowDays: 30,

    // One primary date + two alternative dates
    maxAlternativeDates: 0,

    // Maximum active pending requests per client
    maxPendingRequests: 5,

    // M7 booking workflow enabled
    bookingRequestsEnabled: true,

    // Availability does not guarantee confirmation
    availabilityIsIndicative: true

});


// ============================================
// BLOCKING BOOKING STATUSES
// ============================================

export const BLOCKING_BOOKING_STATUSES =
    Object.freeze([
        "confirmed",
        "in_progress",
        "completed",
        "reschedule_requested"
    ]);


// ============================================
// PENDING BOOKING STATUSES
// ============================================

export const PENDING_BOOKING_STATUSES =
    Object.freeze([
        "requested",
        "under_review",
        "negotiating",
        "awaiting_confirmation",
        "awaiting_payment"
    ]);


// ============================================
// ALL BOOKING STATUSES
// ============================================

export const BOOKING_STATUSES =
    Object.freeze([
        ...PENDING_BOOKING_STATUSES,
        ...BLOCKING_BOOKING_STATUSES,
        "cancelled",
        "expired",
        "rejected"
    ]);