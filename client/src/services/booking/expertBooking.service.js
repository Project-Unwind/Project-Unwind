import expertApi from "./expertApi";

const BASE = "/booking/expert/bookings";

const requestPath = reference =>
    `${BASE}/requests/${encodeURIComponent(reference)}`;


// ============================================
// DASHBOARD
// ============================================

export async function getExpertDashboard(signal) {

    const response = await expertApi.get(
        `${BASE}/dashboard`,
        { signal }
    );

    return response.data.data;

}


// ============================================
// BOOKING REQUESTS
// ============================================

export async function getExpertBookings(
    filters = {},
    signal
) {

    const params = {

        page: filters.page ?? 1,

        limit: filters.limit ?? 10,

        sort: filters.sort || "newest"

    };

    if (filters.status) {

        params.status = filters.status;

    }

    if (filters.search?.trim()) {

        params.search = filters.search.trim();

    }

    const response = await expertApi.get(
        `${BASE}/requests`,
        { params, signal }
    );

    return response.data.data;

}


export async function getExpertBooking(
    reference,
    signal
) {

    const response = await expertApi.get(
        requestPath(reference),
        { signal }
    );

    return response.data.data;

}


// ============================================
// BOOKING ACTIONS
// ============================================

export async function startBookingReview(reference) {

    const response = await expertApi.post(
        `${requestPath(reference)}/review`,
        {}
    );

    return response.data.data;

}


export async function acceptExpertBooking(reference) {

    const response = await expertApi.post(
        `${requestPath(reference)}/accept`,
        {}
    );

    return response.data.data;

}


export async function rejectExpertBooking(
    reference,
    rejection
) {

    const response = await expertApi.post(
        `${requestPath(reference)}/reject`,
        {

            reasonCode: rejection.reasonCode,

            explanation: rejection.explanation.trim()

        }
    );

    return response.data.data;

}


// ============================================
// AVAILABILITY
// ============================================

export async function getExpertAvailability(signal) {

    const response = await expertApi.get(
        `${BASE}/availability`,
        { signal }
    );

    return response.data.data;

}


export async function createAvailabilityBlock(input) {

    const payload = {

        startDate: input.startDate,

        endDate: input.endDate

    };

    if (input.reasonCode) {

        payload.reasonCode = input.reasonCode;

    }

    const response = await expertApi.post(
        `${BASE}/availability/unavailability`,
        payload
    );

    return response.data.data;

}


export async function removeAvailabilityBlock(id) {

    const response = await expertApi.delete(
        `${BASE}/availability/unavailability/${encodeURIComponent(id)}`
    );

    return response.data.data;

}

export async function getExpertCalendar(month, signal) {

    const response = await expertApi.get(
        `${BASE}/calendar`,
        {
            params: { month },
            signal
        }
    );

    return response.data.data;

}

// ============================================
// M11 — WORKSHOP EXECUTION
// ============================================

export async function markExpertArrival(reference) {

    const response = await expertApi.post(

        `${requestPath(reference)}/arrive`,

        {}

    );

    return response.data.data;

}


export async function acknowledgeExpertBalance(
    reference,
    payload
) {

    const response = await expertApi.post(

        `${requestPath(reference)}/balance`,

        payload

    );

    return response.data.data;

}


export async function startExpertWorkshop(reference) {

    const response = await expertApi.post(

        `${requestPath(reference)}/start`,

        {}

    );

    return response.data.data;

}


export async function completeExpertWorkshop(reference) {

    const response = await expertApi.post(

        `${requestPath(reference)}/complete`,

        {}

    );

    return response.data.data;

}


export async function cancelExpertBooking(
    reference,
    payload
) {

    const response = await expertApi.post(

        `${requestPath(reference)}/cancel`,

        payload

    );

    return response.data.data;

}