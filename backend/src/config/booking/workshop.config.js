export const WORKSHOP_CONFIG = Object.freeze({

    sessionType: "workshop",

    deliveryMode: "offline",

    timezone: "Asia/Kolkata",

    workingDays: Object.freeze([1, 2, 3, 4, 5]),

    workingHours: Object.freeze({
        start: "11:00",
        end: "17:00"
    }),

    durations: Object.freeze([60, 90, 180]),

    maxSessionsPerDay: 1,

    organizationTypes: Object.freeze([
        "institution",
        "college",
        "organization",
        "ngo",
        "other"
    ]),

    pricing: Object.freeze({
        currency: "INR",
        quotationRequired: true
    }),

    availabilityWindowDays: 30,

    bookingRequestsEnabled: false,

    availabilityIsIndicative: true

});


export const BLOCKING_BOOKING_STATUSES = Object.freeze([
    "confirmed",
    "in_progress",
    "completed",
    "reschedule_requested"
]);