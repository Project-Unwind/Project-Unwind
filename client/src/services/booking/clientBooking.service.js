import api from "../api";

const BASE_PATH = "/booking/client/requests";


export async function createBookingRequest(payload) {

    const response = await api.post(
        BASE_PATH,
        payload
    );

    return response.data.data;

}


export async function getClientBookings(
    filters = {},
    signal
) {

    const params = Object.fromEntries(
        Object.entries(filters).filter(
            ([, value]) =>
                value !== "" &&
                value !== undefined &&
                value !== null
        )
    );

    const response = await api.get(
        BASE_PATH,
        { params, signal }
    );

    return response.data.data;

}


export async function getClientBooking(
    reference,
    signal
) {

    const response = await api.get(
        `${BASE_PATH}/${encodeURIComponent(reference)}`,
        { signal }
    );

    return response.data.data;

}


export async function withdrawBooking(reference) {

    const response = await api.post(
        `${BASE_PATH}/${encodeURIComponent(reference)}/withdraw`,
        {}
    );

    return response.data.data;

}


export async function confirmBooking(reference, payload) {

    const response = await api.post(
        `${BASE_PATH}/${encodeURIComponent(reference)}/confirm`,
        payload
    );

    return response.data.data;

}


// ============================================
// M11 — PAYMENT STATUS
// ============================================

export async function getBookingPayment(
    reference,
    signal
) {

    const response = await api.get(
        `${BASE_PATH}/${encodeURIComponent(reference)}/payment`,
        { signal }
    );

    return response.data.data;

}


// ============================================
// M11 — SECURE PAYMENT QR
// ============================================

export async function getBookingPaymentQr(
    reference,
    signal
) {

    const response = await api.get(
        `${BASE_PATH}/${encodeURIComponent(reference)}/payment/qr`,
        {
            responseType: "blob",
            signal
        }
    );

    return response.data;

}


// ============================================
// M11 — PAYMENT SUBMISSION
// ============================================

export async function submitBookingPayment(
    reference,
    {
        paymentReference,
        paymentProof,
        idempotencyKey
    }
) {

    const formData = new FormData();

    formData.append(
        "paymentReference",
        paymentReference
    );

    formData.append(
        "idempotencyKey",
        idempotencyKey
    );

    formData.append(
        "paymentProof",
        paymentProof
    );

    const response = await api.post(
        `${BASE_PATH}/${encodeURIComponent(reference)}/payment`,
        formData
    );

    return response.data.data;

}


// ============================================
// M11 — PDF RECEIPT
// ============================================

export async function downloadBookingReceipt(
    reference,
    signal
) {

    const response = await api.get(
        `${BASE_PATH}/${encodeURIComponent(reference)}/payment/receipt`,
        {
            responseType: "blob",
            signal
        }
    );

    return response.data;

}

export async function cancelBooking(reference, payload) {

    const response = await api.post(

        `${BASE_PATH}/${encodeURIComponent(reference)}/cancel`,

        payload

    );

    return response.data.data;

}