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