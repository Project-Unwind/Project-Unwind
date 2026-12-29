import api from "../api";


const BASE_PATH = "/booking/public/experts";


export async function getWorkshopConfig(signal) {

    const response = await api.get(
        `${BASE_PATH}/config`,
        { signal }
    );

    return response.data.data;

}


export async function getPublicExperts(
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


export async function getPublicExpert(
    expertId,
    signal
) {

    const response = await api.get(
        `${BASE_PATH}/${encodeURIComponent(expertId)}`,
        { signal }
    );

    return response.data.data;

}


export async function getPublicExpertAvailability(
    expertId,
    signal
) {

    const response = await api.get(
        `${BASE_PATH}/${encodeURIComponent(expertId)}/availability`,
        { signal }
    );

    return response.data.data;

}